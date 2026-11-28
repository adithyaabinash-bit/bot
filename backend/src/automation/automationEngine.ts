import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { BlockMapping } from '../version/blockMapping.ts';
import { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import { InventoryManager } from '../inventory/inventoryManager.ts';
import { CombatSystem } from '../combat/combatSystem.ts';
import { BuildingEngine } from '../building/buildingEngine.ts';
import { EntityMapping } from '../version/entityMapping.ts';
import { logger } from '../utils/logger.ts';

export interface WanderState {
  active: boolean;
  radius: number;
  delayMs: number;
  autoRespawn: boolean;
  stepsCompleted: number;
  respawns: number;
  lastDestination: { x: number; y: number; z: number } | null;
  lastError: string | null;
}

export class AutomationEngine {
  private entityMapper = new EntityMapping();
  private wanderState: WanderState = {
    active: false,
    radius: 32,
    delayMs: 1500,
    autoRespawn: true,
    stepsCompleted: 0,
    respawns: 0,
    lastDestination: null,
    lastError: null,
  };
  private wanderToken = 0;

  getWanderState(): WanderState {
    return { ...this.wanderState };
  }

  startWandering(
    bot: Bot,
    pathfinder: PathfindingEngine,
    options: { radius?: number; delayMs?: number; autoRespawn?: boolean } = {}
  ): WanderState {
    if (!bot || !bot.entity) {
      throw new Error('Bot is not connected to a Minecraft server');
    }

    const token = ++this.wanderToken;
    this.wanderState = {
      active: true,
      radius: Math.max(8, Math.min(96, Number(options.radius ?? 32) || 32)),
      delayMs: Math.max(300, Math.min(15000, Number(options.delayMs ?? 1500) || 1500)),
      autoRespawn: options.autoRespawn ?? true,
      stepsCompleted: 0,
      respawns: 0,
      lastDestination: null,
      lastError: null,
    };

    logger.info(
      'Wander',
      `Started wandering loop (radius=${this.wanderState.radius}m, autoRespawn=${this.wanderState.autoRespawn})`
    );

    void this.runWanderLoop(token, bot, pathfinder);
    return this.getWanderState();
  }

  stopWandering(pathfinder?: PathfindingEngine): WanderState {
    if (this.wanderState.active) {
      this.wanderToken++;
      this.wanderState.active = false;
      pathfinder?.stop();
      logger.info(
        'Wander',
        `Stopped wandering (steps=${this.wanderState.stepsCompleted}, respawns=${this.wanderState.respawns})`
      );
    }
    return this.getWanderState();
  }

  private isBotAlive(bot: Bot): boolean {
    const aliveFlag = (bot as unknown as { isAlive?: boolean }).isAlive;
    return aliveFlag !== false && (bot.health ?? 20) > 0;
  }

  private async waitForRespawnIfDead(token: number, bot: Bot): Promise<boolean> {
    if (this.isBotAlive(bot)) return true;
    if (!this.wanderState.autoRespawn) return false;

    logger.warn('Wander', 'Bot died while wandering; triggering respawn...');
    try {
      bot.respawn?.();
    } catch {
      // Mineflayer auto-respawn may already have sent client_command
    }

    const deadline = Date.now() + 15000;
    let lastRetryAt = Date.now();
    while (this.wanderState.active && this.wanderToken === token && Date.now() < deadline) {
      if (this.isBotAlive(bot) && bot.entity) {
        this.wanderState.respawns++;
        logger.info('Wander', `Respawned (#${this.wanderState.respawns}); resuming wander`);
        await new Promise((r) => setTimeout(r, 700));
        return true;
      }
      if (Date.now() - lastRetryAt >= 900) {
        lastRetryAt = Date.now();
        try {
          bot.respawn?.();
        } catch {
          // ignore
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }

  private async runWanderLoop(token: number, bot: Bot, pathfinder: PathfindingEngine): Promise<void> {
    const onDeath = () => {
      if (this.wanderState.active && this.wanderToken === token) {
        pathfinder.stop();
        try {
          bot.clearControlStates?.();
        } catch {
          // ignore
        }
        if (this.wanderState.autoRespawn) {
          try {
            bot.respawn?.();
          } catch {
            // ignore
          }
        }
      }
    };
    const onEnd = () => {
      if (this.wanderToken === token) {
        this.stopWandering(pathfinder);
      }
    };

    bot.on('death', onDeath);
    bot.once('end', onEnd);

    try {
      while (this.wanderState.active && this.wanderToken === token) {
        if (!bot.entity) break;

        if (!this.isBotAlive(bot)) {
          const alive = await this.waitForRespawnIfDead(token, bot);
          if (!alive) break;
          continue;
        }

        try {
          const res = await this.exploreArea(bot, pathfinder, this.wanderState.radius);
          if (!this.wanderState.active || this.wanderToken !== token) break;
          this.wanderState.stepsCompleted++;
          this.wanderState.lastDestination = res.destination;
          this.wanderState.lastError = null;
        } catch (err) {
          if (!this.wanderState.active || this.wanderToken !== token) break;
          if (!this.isBotAlive(bot)) {
            const alive = await this.waitForRespawnIfDead(token, bot);
            if (!alive) break;
            continue;
          }
          const msg = err instanceof Error ? err.message : String(err);
          this.wanderState.lastError = msg;
          logger.debug('Wander', `Step skipped: ${msg}`);
        }

        if (!this.wanderState.active || this.wanderToken !== token) break;
        await new Promise((r) => setTimeout(r, this.wanderState.delayMs));
      }
    } finally {
      bot.removeListener('death', onDeath);
      bot.removeListener('end', onEnd);
      if (this.wanderToken === token) {
        this.wanderState.active = false;
      }
    }
  }

  async chopTrees(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    count = 8,
    isRestricted?: (pos: { x: number; y: number; z: number }) => boolean,
    preferredLogNames?: string[]
  ): Promise<{ chopped: number }> {
    const mapper = new BlockMapping(bot.version || '1.20.1');
    const mcData = minecraftData(bot.version || '1.20.1');
    const allLogIds = mapper.getTreeLogIds();
    if (allLogIds.length === 0) throw new Error('No tree log block IDs found for current version');

    const preferredIds = (preferredLogNames || [])
      .map((name) => mcData?.blocksByName[name.replace(/^minecraft:/, '')]?.id)
      .filter((id): id is number => typeof id === 'number');

    let chopped = 0;
    for (let i = 0; i < count; i++) {
      let targetPos: { x: number; y: number; z: number } | undefined;
      if (preferredIds.length > 0) {
        const prefPositions = bot.findBlocks({ matching: preferredIds, maxDistance: 48, count: 16 });
        targetPos = prefPositions.find((p) => !isRestricted?.(p));
      }
      if (!targetPos) {
        const logPositions = bot.findBlocks({ matching: allLogIds, maxDistance: 48, count: 16 });
        targetPos = logPositions.find((p) => !isRestricted?.(p));
      }
      const logBlock = targetPos ? bot.blockAt(new Vec3(targetPos.x, targetPos.y, targetPos.z)) : null;
      if (!logBlock) break;

      await pathfinder.gotoCoordinates(logBlock.position.x, logBlock.position.y, logBlock.position.z, 3);
      const bestTool = bot.pathfinder?.bestHarvestTool?.(logBlock);
      if (bestTool) await bot.equip(bestTool, 'hand');

      const fresh = bot.blockAt(logBlock.position);
      if (fresh && fresh.name !== 'air' && !isRestricted?.(fresh.position) && bot.canDigBlock(fresh)) {
        await bot.dig(fresh, true);
        chopped++;
      }
    }
    await inventory.collectNearbyItems(bot, pathfinder, 8).catch(() => undefined);
    return { chopped };
  }

  async farmCrops(
    bot: Bot,
    pathfinder: PathfindingEngine,
    radius = 16,
    isRestricted?: (pos: { x: number; y: number; z: number }) => boolean
  ): Promise<{ harvested: number }> {
    const mcData = minecraftData(bot.version || '1.20.1');
    const cropNames = ['wheat', 'carrots', 'potatoes', 'beetroots'];
    const cropIds = cropNames
      .map((n) => mcData?.blocksByName[n]?.id)
      .filter((id): id is number => typeof id === 'number');

    const blocks = bot.findBlocks({ matching: cropIds, maxDistance: radius, count: 24 });
    let harvested = 0;

    for (const pos of blocks) {
      if (isRestricted?.(pos)) continue;
      const blk = bot.blockAt(pos);
      if (!blk) continue;
      // Check maturity (age 7 for wheat/carrots/potatoes, 3 for beetroots)
      const maxAge = blk.name === 'beetroots' ? 3 : 7;
      const age = (blk.metadata ?? 0);
      if (age < maxAge) continue;

      await pathfinder.gotoCoordinates(pos.x, pos.y, pos.z, 2);
      await bot.dig(blk, true);
      harvested++;
    }

    return { harvested };
  }

  async smeltItems(
    bot: Bot,
    pathfinder: PathfindingEngine,
    itemName: string,
    fuelName = 'coal',
    count = 4
  ): Promise<{ started: boolean; itemName: string; count: number }> {
    const mcData = minecraftData(bot.version || '1.20.1');
    const furnaceId = mcData?.blocksByName['furnace']?.id;
    if (furnaceId === undefined) throw new Error('Furnace block unavailable in minecraft-data');

    const furnaceBlock = bot.findBlock({
      matching: furnaceId,
      maxDistance: 32,
      useExtraInfo: (b) => !pathfinder.isRestricted?.(b.position),
    });
    if (!furnaceBlock) throw new Error('No unrestricted furnace observed within 32 blocks');

    await pathfinder.gotoCoordinates(furnaceBlock.position.x, furnaceBlock.position.y, furnaceBlock.position.z, 2);
    const furnace = await bot.openFurnace(furnaceBlock);
    try {
      const inputItem = bot.inventory.items().find((i) => i.name.includes(itemName.toLowerCase()));
      const fuelItem = bot.inventory.items().find((i) => i.name.includes(fuelName.toLowerCase()));
      if (!inputItem) throw new Error(`No "${itemName}" in inventory to smelt`);
      if (!fuelItem) throw new Error(`No "${fuelName}" fuel in inventory`);

      const qty = Math.min(count, inputItem.count);
      await furnace.putFuel(fuelItem.type, null, Math.min(2, fuelItem.count));
      await furnace.putInput(inputItem.type, null, qty);
      return { started: true, itemName: inputItem.name, count: qty };
    } finally {
      furnace.close();
    }
  }

  async huntAnimals(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    combat: CombatSystem,
    count = 2
  ): Promise<{ engaged: number }> {
    let engaged = 0;
    const foodMobs = new Set(['cow', 'pig', 'sheep', 'chicken', 'rabbit']);
    for (let i = 0; i < count; i++) {
      const target = Object.values(bot.entities)
        .filter((e) => e && e.position && foodMobs.has((e.name || '').toLowerCase()) && !pathfinder.isPoseRestricted?.(e.position))
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
      if (!target) break;
      await combat.attackEntityById(bot, pathfinder, inventory, target.id);
      engaged++;
    }
    return { engaged };
  }

  async findVillage(bot: Bot, pathfinder: PathfindingEngine): Promise<{ found: boolean; location: { x: number; y: number; z: number } | null; evidence: string }> {
    // Search observed villagers first (outside restricted zones)
    const villager = Object.values(bot.entities).find(
      (e) => e && e.position && this.entityMapper.classifyEntity(e) === 'villager' && !pathfinder.isPoseRestricted?.(e.position)
    );
    if (villager) {
      const loc = {
        x: Math.floor(villager.position.x),
        y: Math.floor(villager.position.y),
        z: Math.floor(villager.position.z),
      };
      await pathfinder.gotoCoordinates(loc.x, loc.y, loc.z, 3);
      return { found: true, location: loc, evidence: `Observed villager at (${loc.x}, ${loc.y}, ${loc.z})` };
    }

    // Search village structure blocks (bell, hay_block, composter, lectern)
    const mcData = minecraftData(bot.version || '1.20.1');
    const villageBlockIds = ['bell', 'hay_block', 'composter', 'lectern', 'oak_door']
      .map((n) => mcData?.blocksByName[n]?.id)
      .filter((id): id is number => typeof id === 'number');

    const block = bot.findBlock({
      matching: villageBlockIds,
      maxDistance: 96,
      useExtraInfo: (b) => !pathfinder.isRestricted?.(b.position),
    });
    if (block) {
      const loc = { x: block.position.x, y: block.position.y, z: block.position.z };
      await pathfinder.gotoCoordinates(loc.x, loc.y, loc.z, 3);
      return { found: true, location: loc, evidence: `Observed ${block.name} at (${loc.x}, ${loc.y}, ${loc.z})` };
    }

    return {
      found: false,
      location: null,
      evidence: 'No villagers or village blocks observed in loaded chunks',
    };
  }

  async exploreArea(bot: Bot, pathfinder: PathfindingEngine, radius = 24): Promise<{ destination: { x: number; y: number; z: number } }> {
    const distBase = Math.max(6, Math.min(radius, 36));
    let chosen: { x: number; y: number; z: number } | null = null;

    for (let attempt = 0; attempt < 16; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = Math.max(6, distBase * (0.65 + Math.random() * 0.35));
      const tx = Math.floor(bot.entity.position.x + Math.cos(angle) * dist);
      const tz = Math.floor(bot.entity.position.z + Math.sin(angle) * dist);

      // Find open sky-lit ground surface at (tx, tz) within observed world (skip cave pockets!)
      let ty = Math.floor(bot.entity.position.y);
      let sawLoadedBlock = false;
      let foundSkyGround = false;
      for (let y = ty + 18; y >= ty - 12; y--) {
        const blk = bot.blockAt(new Vec3(tx, y, tz));
        if (!blk) continue;
        sawLoadedBlock = true;
        const above = bot.blockAt(new Vec3(tx, y + 1, tz));
        const head = bot.blockAt(new Vec3(tx, y + 2, tz));
        const bodyOpen = !above || (above.boundingBox === 'empty' && above.name !== 'cave_air' && above.name !== 'water' && above.name !== 'lava');
        const headOpen = !head || (head.boundingBox === 'empty' && head.name !== 'cave_air' && head.name !== 'water' && head.name !== 'lava');
        const skyLit = (above && typeof above.skyLight === 'number' ? above.skyLight : 15) >= 8;
        if (blk.boundingBox === 'block' && bodyOpen && headOpen && skyLit) {
          ty = y + 1;
          foundSkyGround = true;
          break;
        }
      }
      if (sawLoadedBlock && !foundSkyGround) {
        continue;
      }

      // Never pick a wander/explore point inside or directly bordering a restricted zone
      if (
        pathfinder.isPoseRestricted?.({ x: tx, y: ty, z: tz }) ||
        pathfinder.isRestricted?.({ x: tx, y: ty - 1, z: tz }) ||
        pathfinder.isPoseRestricted?.({ x: tx + 1, y: ty, z: tz }) ||
        pathfinder.isPoseRestricted?.({ x: tx - 1, y: ty, z: tz }) ||
        pathfinder.isPoseRestricted?.({ x: tx, y: ty, z: tz + 1 }) ||
        pathfinder.isPoseRestricted?.({ x: tx, y: ty, z: tz - 1 })
      ) {
        continue;
      }

      chosen = { x: tx, y: ty, z: tz };
      break;
    }

    if (!chosen) {
      throw new Error('No unrestricted exploration destination available nearby');
    }

    await pathfinder.gotoCoordinates(chosen.x, chosen.y, chosen.z, 2);
    return { destination: chosen };
  }

  async exploreCave(bot: Bot, pathfinder: PathfindingEngine, maxDistance = 32): Promise<{ explored: boolean; target: { x: number; y: number; z: number } | null }> {
    const pos = bot.entity.position;
    let bestSpot: { x: number; y: number; z: number } | null = null;
    let lowestY = pos.y;

    for (let dx = -Math.min(maxDistance, 20); dx <= Math.min(maxDistance, 20); dx += 3) {
      for (let dz = -Math.min(maxDistance, 20); dz <= Math.min(maxDistance, 20); dz += 3) {
        for (let dy = -12; dy <= -2; dy += 2) {
          const candidate = pos.offset(dx, dy, dz).floored();
          if (pathfinder.isPoseRestricted?.(candidate)) continue;
          const floor = bot.blockAt(candidate.offset(0, -1, 0));
          const body = bot.blockAt(candidate);
          const head = bot.blockAt(candidate.offset(0, 1, 0));
          if (
            floor?.boundingBox === 'block' &&
            body?.name === 'air' &&
            head?.name === 'air' &&
            (body.skyLight ?? 15) <= 4 &&
            candidate.y < lowestY
          ) {
            lowestY = candidate.y;
            bestSpot = { x: candidate.x, y: candidate.y, z: candidate.z };
          }
        }
      }
    }

    if (!bestSpot) {
      return { explored: false, target: null };
    }

    await pathfinder.gotoCoordinates(bestSpot.x, bestSpot.y, bestSpot.z, 2);
    return { explored: true, target: { x: bestSpot.x, y: bestSpot.y, z: bestSpot.z } };
  }

  async surviveCheck(
    bot: Bot,
    inventory: InventoryManager,
    combat: CombatSystem
  ): Promise<{ armorEquipped: string[]; weaponEquipped: string | null; ateFood: boolean; combatActive: boolean }> {
    const { equipped } = await inventory.equipBestArmor(bot);
    const weapon = await inventory.equipBestWeapon(bot, 'sword');
    let ateFood = false;
    if ((bot.food ?? 20) < 18) {
      const eatRes = await inventory.eatBestFood(bot);
      ateFood = eatRes.ate;
    }
    combat.updatePolicy({ enabled: true, attackHostiles: true });
    return {
      armorEquipped: equipped,
      weaponEquipped: weapon,
      ateFood,
      combatActive: true,
    };
  }

  async createShelter(bot: Bot, pathfinder: PathfindingEngine, builder: BuildingEngine) {
    return builder.buildBlueprint(bot, pathfinder, 'shelter_3x3');
  }
}
