import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import type { MiningConfig, MiningMode } from '../../../shared/types/index.ts';
import { TARGET_ORE_BLOCKS } from '../../../shared/constants/minecraft.ts';
import { BlockMapping } from '../version/blockMapping.ts';
import { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import { InventoryManager } from '../inventory/inventoryManager.ts';
import type { RestrictedZoneManager } from '../world/restrictedZones.ts';
import { logger } from '../utils/logger.ts';

export interface MiningResult {
  minedCount: number;
  target: string;
  mode: MiningMode;
  stoppedReason?: string;
  coordinatesMined: Array<{ x: number; y: number; z: number }>;
}

export class MiningEngine {
  private cancelled = false;

  cancel(): void {
    this.cancelled = true;
  }

  private hasAdjacentLava(bot: Bot, pos: { x: number; y: number; z: number }): boolean {
    const base = new Vec3(pos.x, pos.y, pos.z);
    const dirs: Array<[number, number, number]> = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    for (const [dx, dy, dz] of dirs) {
      const nb = bot.blockAt(base.offset(dx, dy, dz));
      if (nb && (nb.name === 'lava' || nb.name === 'flowing_lava')) {
        return true;
      }
    }
    return false;
  }

  private isDangerousDropBelow(bot: Bot, pos: { x: number; y: number; z: number }): boolean {
    const base = new Vec3(pos.x, pos.y, pos.z);
    let airDepth = 0;
    for (let dy = 1; dy <= 5; dy++) {
      const below = bot.blockAt(base.offset(0, -dy, 0));
      if (!below || below.name === 'air' || below.name === 'cave_air') {
        airDepth++;
      } else {
        if (below.name === 'lava' || below.name === 'flowing_lava') return true;
        break;
      }
    }
    return airDepth >= 4;
  }

  async mine(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    config: MiningConfig,
    onProgress?: (mined: number, total: number, detail: string) => void,
    restrictedZones?: RestrictedZoneManager
  ): Promise<MiningResult> {
    this.cancelled = false;
    const blockMapper = new BlockMapping(bot.version || '1.20.1');
    const cleanTarget = config.targetOre.replace(/^minecraft:/, '').toLowerCase();

    // Resolve target block IDs from real minecraft-data for this version
    const candidateNames = TARGET_ORE_BLOCKS[cleanTarget] ?? [cleanTarget];
    const targetIds = new Set<number>();
    for (const name of candidateNames) {
      for (const id of blockMapper.resolveBlockIds(name)) {
        targetIds.add(id);
      }
    }

    if (targetIds.size === 0) {
      throw new Error(`No matching block IDs found for "${config.targetOre}" in Minecraft ${bot.version}`);
    }

    const idsArray = Array.from(targetIds);
    const maxCount = config.mode === 'single' ? 1 : Math.max(1, config.count);
    const coordinatesMined: Array<{ x: number; y: number; z: number }> = [];
    let stoppedReason: string | undefined;

    for (let i = 0; i < maxCount; i++) {
      if (this.cancelled) {
        stoppedReason = 'Cancelled by operator';
        break;
      }

      if (inventory.getSnapshot(bot).emptySlots === 0) {
        if (config.returnToChest) {
          try {
            await inventory.depositToNearestChest(bot, pathfinder, cleanTarget, 64);
          } catch (err) {
            stoppedReason = `Inventory full and chest deposit failed: ${err instanceof Error ? err.message : String(err)}`;
            break;
          }
        } else {
          stoppedReason = 'Bot inventory is full';
          break;
        }
      }

      // Search ONLY observed blocks in bot.world
      const foundPositions = bot.findBlocks({
        matching: idsArray,
        maxDistance: config.maxDistance || 48,
        count: 16,
      });

      const safeTarget = foundPositions.find((pos) => {
        if (restrictedZones?.isRestricted(pos)) return false;
        if (config.mode === 'surface') {
          const above = bot.blockAt(pos.offset(0, 1, 0));
          if (above && above.name !== 'air' && above.skyLight === 0) return false;
        }
        if (config.avoidLava && this.hasAdjacentLava(bot, pos)) return false;
        if (this.isDangerousDropBelow(bot, pos)) return false;
        return true;
      });

      if (!safeTarget) {
        stoppedReason =
          foundPositions.length > 0
            ? `Found ${foundPositions.length} "${config.targetOre}" block(s), but all were unsafe (adjacent lava or dangerous drop)`
            : `No observed "${config.targetOre}" blocks within ${config.maxDistance || 48} blocks`;
        break;
      }

      const block = bot.blockAt(safeTarget);
      if (!block || block.name === 'air') continue;

      onProgress?.(
        coordinatesMined.length,
        maxCount,
        `Navigating to ${block.name} at (${safeTarget.x}, ${safeTarget.y}, ${safeTarget.z})`
      );

      // Navigate within digging reach (3 blocks)
      await pathfinder.gotoCoordinates(safeTarget.x, safeTarget.y, safeTarget.z, 3);

      // Select best suitable tool
      const bestTool = bot.pathfinder?.bestHarvestTool?.(block);
      if (bestTool) {
        await bot.equip(bestTool, 'hand');
      } else if (block.harvestTools && Object.keys(block.harvestTools).length > 0) {
        const heldId = bot.heldItem?.type;
        if (!heldId || !block.harvestTools[heldId]) {
          stoppedReason = `Missing required harvest tool to mine ${block.name}`;
          logger.warn('Mining', stoppedReason);
          break;
        }
      }

      const freshBlock = bot.blockAt(safeTarget);
      if (!freshBlock || freshBlock.name === 'air') continue;
      if (!bot.canDigBlock(freshBlock)) {
        stoppedReason = `Cannot reach or dig ${freshBlock.name} at (${safeTarget.x}, ${safeTarget.y}, ${safeTarget.z})`;
        break;
      }

      await bot.dig(freshBlock, true);
      coordinatesMined.push({ x: safeTarget.x, y: safeTarget.y, z: safeTarget.z });
      onProgress?.(coordinatesMined.length, maxCount, `Mined ${freshBlock.name} (${coordinatesMined.length}/${maxCount})`);

      // Collect nearby dropped items briefly
      try {
        await inventory.collectNearbyItems(bot, pathfinder, 6);
      } catch {
        // non-fatal
      }
    }

    if (config.returnToChest && config.chestPosition && coordinatesMined.length > 0) {
      try {
        await pathfinder.gotoCoordinates(
          config.chestPosition.x,
          config.chestPosition.y,
          config.chestPosition.z,
          2
        );
      } catch {
        // non-fatal
      }
    }

    return {
      minedCount: coordinatesMined.length,
      target: config.targetOre,
      mode: config.mode,
      stoppedReason,
      coordinatesMined,
    };
  }
}
