import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import type { FishingLoopState } from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';
import { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import { InventoryManager } from '../inventory/inventoryManager.ts';

export interface FishingOptions {
  maxCatches?: number;
  delayMs?: number;
  autoEat?: boolean;
  walkToWater?: boolean;
}

const CAST_TIMEOUT_MS = 45000;

export class FishingEngine {
  private state: FishingLoopState = {
    active: false,
    catches: 0,
    casts: 0,
    errors: 0,
    maxCatches: 0,
    delayMs: 800,
    autoEat: true,
    walkToWater: true,
    lastCatchAt: null,
    lastError: null,
  };

  private runToken = 0;

  getState(): FishingLoopState {
    return { ...this.state };
  }

  private emitState(): void {
    eventBus.emitWs({ type: 'fishing_state', payload: this.getState() });
  }

  private findNearestWater(bot: Bot, maxDistance: number) {
    const mcData = minecraftData(bot.version || '1.20.1');
    const waterId = mcData?.blocksByName?.water?.id;
    if (waterId === undefined) return null;
    return bot.findBlock({ matching: waterId, maxDistance });
  }

  private async prepareAndFishOnce(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    options: { autoEat: boolean; walkToWater: boolean }
  ): Promise<void> {
    if (options.autoEat && (bot.food ?? 20) < 16) {
      await inventory.eatBestFood(bot).catch(() => undefined);
    }

    const rod = bot.inventory.items().find((i) => i.name === 'fishing_rod');
    if (!rod) {
      throw new Error('No fishing_rod found in bot inventory');
    }
    if (bot.heldItem?.type !== rod.type) {
      await bot.equip(rod, 'hand');
    }

    let waterBlock = this.findNearestWater(bot, 6);
    if (!waterBlock && options.walkToWater) {
      const distantWater = this.findNearestWater(bot, 32);
      if (distantWater && !pathfinder.isPoseRestricted(distantWater.position)) {
        await pathfinder.gotoCoordinates(
          distantWater.position.x,
          distantWater.position.y,
          distantWater.position.z,
          3
        );
        waterBlock = this.findNearestWater(bot, 6);
      }
    }

    if (!waterBlock) {
      throw new Error('No water block found nearby for fishing');
    }

    await bot.lookAt(waterBlock.position.offset(0.5, 0.5, 0.5), true);

    this.state.casts++;
    this.emitState();

    let timeoutHandle: NodeJS.Timeout | null = null;
    try {
      await Promise.race([
        bot.fish(),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('Fishing cast timed out after 45s')), CAST_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }

    this.state.catches++;
    this.state.lastCatchAt = Date.now();
    this.state.lastError = null;
    this.emitState();
  }

  async fishCount(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    count = 1,
    options: FishingOptions = {}
  ): Promise<{ catches: number; casts: number }> {
    const target = Math.max(1, Math.min(count, 64));
    const autoEat = options.autoEat ?? true;
    const walkToWater = options.walkToWater ?? true;
    const delayMs = Math.max(200, Math.min(options.delayMs ?? 800, 10000));

    let catches = 0;
    let casts = 0;
    for (let i = 0; i < target; i++) {
      casts++;
      await this.prepareAndFishOnce(bot, pathfinder, inventory, { autoEat, walkToWater });
      catches++;
      if (i < target - 1) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    return { catches, casts };
  }

  startLoop(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    options: FishingOptions = {}
  ): FishingLoopState {
    if (!bot || !bot.entity) {
      throw new Error('Bot is not connected to a Minecraft server');
    }

    const rod = bot.inventory.items().find((i) => i.name === 'fishing_rod');
    if (!rod) {
      throw new Error('No fishing_rod found in bot inventory');
    }

    const token = ++this.runToken;
    this.state = {
      active: true,
      catches: 0,
      casts: 0,
      errors: 0,
      maxCatches: Math.max(0, Number(options.maxCatches ?? 0) || 0),
      delayMs: Math.max(200, Math.min(Number(options.delayMs ?? 800) || 800, 10000)),
      autoEat: options.autoEat ?? true,
      walkToWater: options.walkToWater ?? true,
      lastCatchAt: null,
      lastError: null,
    };
    this.emitState();
    logger.info(
      'Fishing',
      `Started auto-fishing loop (${this.state.maxCatches > 0 ? `target ${this.state.maxCatches} catches` : 'continuous'}, delay ${this.state.delayMs}ms)`
    );

    void this.runLoop(token, bot, pathfinder, inventory);
    return this.getState();
  }

  private async runLoop(
    token: number,
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager
  ): Promise<void> {
    let consecutiveErrors = 0;

    while (this.state.active && this.runToken === token) {
      if (!bot.entity) {
        this.state.lastError = 'Bot disconnected';
        break;
      }

      if (this.state.maxCatches > 0 && this.state.catches >= this.state.maxCatches) {
        logger.info('Fishing', `Completed fishing target (${this.state.catches}/${this.state.maxCatches} catches)`);
        break;
      }

      try {
        await this.prepareAndFishOnce(bot, pathfinder, inventory, {
          autoEat: this.state.autoEat,
          walkToWater: this.state.walkToWater,
        });
        consecutiveErrors = 0;
        logger.info('Fishing', `Caught item #${this.state.catches} (cast #${this.state.casts})`);
      } catch (err) {
        if (!this.state.active || this.runToken !== token) break;
        const msg = err instanceof Error ? err.message : String(err);
        this.state.errors++;
        this.state.lastError = msg;
        consecutiveErrors++;
        this.emitState();
        logger.warn('Fishing', `Cast failed (${consecutiveErrors}/5): ${msg}`);

        if (msg.includes('No fishing_rod') || msg.includes('No water block') || consecutiveErrors >= 5) {
          logger.error('Fishing', `Stopping auto-fishing loop: ${msg}`);
          break;
        }
      }

      if (!this.state.active || this.runToken !== token) break;
      await new Promise((r) => setTimeout(r, this.state.delayMs));
    }

    if (this.runToken === token) {
      this.state.active = false;
      this.emitState();
    }
  }

  stop(): FishingLoopState {
    if (this.state.active) {
      this.runToken++;
      this.state.active = false;
      logger.info('Fishing', `Stopped auto-fishing loop (catches=${this.state.catches}, casts=${this.state.casts})`);
      this.emitState();
    }
    return this.getState();
  }
}
