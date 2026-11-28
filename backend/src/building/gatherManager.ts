import fs from 'node:fs';
import path from 'node:path';
import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import type {
  BuildBlueprint,
  GatherQueueItem,
  GatherQueueState,
  GatherReport,
  Vec3 as Vec3Dto,
} from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';
import type { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import type { InventoryManager } from '../inventory/inventoryManager.ts';
import type { MiningEngine } from '../mining/miningEngine.ts';
import type { AutomationEngine } from '../automation/automationEngine.ts';
import type { RestrictedZoneManager } from '../world/restrictedZones.ts';
import {
  BiomeResourceMemory,
  normalizeBiomeName,
  normalizeDimensionName,
} from '../world/biomeResourceMemory.ts';
import { BlockMapping } from '../version/blockMapping.ts';
import type { BuildingEngine } from './buildingEngine.ts';
import {
  buildOrderedGatherQueue,
  calculateSchematicRequirements,
  getAccessibleResourceCounts,
  getBotCurrentBiome,
  getWoodCraftPlan,
  resolveSchematicItemName,
} from './gatherPlanner.ts';

const EMPTY_QUEUE: GatherQueueState = {
  active: false,
  paused: false,
  blueprintId: null,
  blueprintName: null,
  buildOrigin: null,
  skipBlocks: [],
  reserveExtra: 0,
  currentBiome: 'unknown',
  currentTaskDescription: null,
  nextDestination: null,
  totalNeeded: 0,
  totalCollected: 0,
  remainingTotal: 0,
  allReady: false,
  items: [],
  updatedAt: 0,
};

export interface GatherExecutionDeps {
  bot: Bot;
  building: BuildingEngine;
  pathfinder: PathfindingEngine;
  inventory: InventoryManager;
  mining: MiningEngine;
  automation: AutomationEngine;
  biomeMemory: BiomeResourceMemory;
  restrictedZones?: RestrictedZoneManager;
}

export class SchematicGatherManager {
  private queue: GatherQueueState = { ...EMPTY_QUEUE, items: [] };
  private cancelled = false;
  private runningPromise: Promise<GatherReport> | null = null;
  private persistPath: string | null;

  constructor(persistPath?: string) {
    this.persistPath = persistPath ?? null;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.persistPath) return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = fs.readFileSync(this.persistPath, 'utf8');
      const parsed = JSON.parse(raw) as GatherQueueState;
      if (parsed && Array.isArray(parsed.items)) {
        const wasActive = Boolean(parsed.active);
        this.queue = {
          ...EMPTY_QUEUE,
          ...parsed,
          active: false,
          paused: wasActive ? true : Boolean(parsed.paused),
          currentTaskDescription: wasActive ? 'Paused on restart — ready to resume' : parsed.currentTaskDescription,
        };
        if (this.queue.items.length > 0) {
          logger.info('GatherQueue', `Restored queue for "${this.queue.blueprintName}" (${this.queue.items.length} item(s), paused=${this.queue.paused})`);
        }
      }
    } catch (err) {
      logger.warn('GatherQueue', `Failed to load gather queue: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private saveAndEmit(): void {
    this.queue.updatedAt = Date.now();
    this.recomputeTotals();
    if (this.persistPath) {
      try {
        fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
        fs.writeFileSync(this.persistPath, JSON.stringify(this.queue, null, 2), 'utf8');
      } catch (err) {
        logger.warn('GatherQueue', `Failed to save gather queue: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    eventBus.emitWs({ type: 'gather_queue', payload: this.getQueueState() });
  }

  private recomputeTotals(): void {
    let totalNeeded = 0;
    let totalCollected = 0;
    for (const item of this.queue.items) {
      const target = item.needToCollect > 0 ? item.needToCollect : item.required;
      totalNeeded += target;
      totalCollected += item.needToCollect > 0 ? Math.min(target, item.collected) : item.required;
    }
    this.queue.totalNeeded = totalNeeded;
    this.queue.totalCollected = totalCollected;
    this.queue.remainingTotal = Math.max(0, totalNeeded - totalCollected);
    const nextPending = this.queue.items.find((i) => i.status !== 'completed' && i.status !== 'failed');
    this.queue.nextDestination = nextPending?.targetBiome ?? null;
    this.queue.allReady =
      this.queue.items.length > 0 &&
      this.queue.items.every((i) => i.status === 'completed');
  }

  getQueueState(): GatherQueueState {
    return {
      ...this.queue,
      items: this.queue.items.map((i) => ({
        ...i,
        preferredBiomes: [...i.preferredBiomes],
        targetCoordinates: i.targetCoordinates ? { ...i.targetCoordinates } : null,
        dependency: i.dependency ? { ...i.dependency } : null,
      })),
    };
  }

  stop(): GatherQueueState {
    this.cancelled = true;
    if (this.queue.active) {
      this.queue.active = false;
      this.queue.paused = true;
      this.queue.currentTaskDescription = 'Paused by operator';
      this.saveAndEmit();
    }
    return this.getQueueState();
  }

  /**
   * Called whenever a schematic is uploaded or changed.
   * - For a new schematic: stops stale execution, keeps inventory/chests/biome memory, generates fresh ordered queue.
   * - For updates to the same schematic: reconciles changed items cleanly without resetting completed work.
   */
  planForSchematic(params: {
    blueprint: BuildBlueprint;
    skipBlocks?: string[];
    reserveExtra?: number;
    buildOrigin?: Vec3Dto | null;
    bot: Bot | null;
    building: BuildingEngine;
    biomeMemory: BiomeResourceMemory;
    isNewSchematic?: boolean;
  }): GatherQueueState {
    const isSameSchematic =
      !params.isNewSchematic &&
      this.queue.blueprintId === params.blueprint.id &&
      this.queue.items.length > 0;

    if (!isSameSchematic && this.queue.active) {
      this.cancelled = true;
      this.queue.active = false;
    }

    const next = buildOrderedGatherQueue({
      blueprint: params.blueprint,
      skipBlocks: params.skipBlocks ?? [],
      reserveExtra: params.reserveExtra ?? 0,
      buildOrigin: params.buildOrigin ?? null,
      bot: params.bot,
      chestMemory: params.building.listChestMemory(),
      biomeMemory: params.biomeMemory,
      previousQueue: isSameSchematic ? this.queue : null,
      preserveExistingProgress: isSameSchematic,
    });

    this.queue = next;
    this.saveAndEmit();
    return this.getQueueState();
  }

  private countBotItem(bot: Bot, itemName: string): number {
    const clean = resolveSchematicItemName(itemName);
    return bot.inventory
      .items()
      .filter((i) => resolveSchematicItemName(i.name) === clean || i.name === itemName)
      .reduce((s, i) => s + i.count, 0);
  }

  private hasUsableToolForBlock(bot: Bot, blockName: string): boolean {
    const mcData = minecraftData(bot.version || '1.20.1');
    const blk = mcData?.blocksByName[blockName.replace(/^minecraft:/, '')];
    if (!blk || !blk.harvestTools || Object.keys(blk.harvestTools).length === 0) return true;
    return bot.inventory.items().some((it) => {
      if (!blk.harvestTools?.[it.type]) return false;
      if (typeof it.maxDurability === 'number' && typeof it.durabilityUsed === 'number') {
        return it.maxDurability - it.durabilityUsed > 2;
      }
      return true;
    });
  }

  private async depositInventoryToChest(
    deps: GatherExecutionDeps,
    keepItems: Set<string> = new Set(['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'iron_axe', 'stone_axe', 'iron_shovel', 'stone_shovel', 'crafting_table', 'furnace', 'coal', 'charcoal', 'torch']),
    itemsToStore?: Record<string, number>,
    label = 'Build Stash Chest'
  ): Promise<Vec3Dto | null> {
    const { bot, building, pathfinder, inventory, automation, restrictedZones } = deps;
    const chestBlk = await building.findOrCreateStashChest(
      bot,
      pathfinder,
      inventory,
      automation,
      restrictedZones,
      this.queue.buildOrigin ?? undefined
    );
    const pos: Vec3Dto = {
      x: chestBlk.position.x,
      y: chestBlk.position.y,
      z: chestBlk.position.z,
    };
    await pathfinder.gotoCoordinates(pos.x, pos.y, pos.z, 2);
    const container = await bot.openContainer(chestBlk);
    try {
      if (itemsToStore) {
        for (const [itemName, qty] of Object.entries(itemsToStore)) {
          if (qty <= 0) continue;
          const invItem = bot.inventory.items().find((i) => i.name === itemName);
          if (!invItem) continue;
          const depositQty = Math.min(qty, invItem.count);
          if (depositQty > 0) {
            await container.deposit(invItem.type, null, depositQty);
          }
        }
      } else {
        for (const invItem of bot.inventory.items()) {
          if (keepItems.has(invItem.name)) continue;
          if (invItem.name.endsWith('_pickaxe') || invItem.name.endsWith('_axe') || invItem.name.endsWith('_shovel') || invItem.name.endsWith('_sword')) {
            continue;
          }
          await container.deposit(invItem.type, null, invItem.count).catch(() => undefined);
        }
      }
      building.updateChestFromWindow(pos, container, label);
    } finally {
      container.close();
    }
    return pos;
  }

  private async ensureFurnaceNear(deps: GatherExecutionDeps): Promise<any> {
    const { bot, pathfinder, building, inventory, mining, automation, restrictedZones } = deps;
    const mcData = minecraftData(bot.version || '1.20.1');
    const furnaceId = mcData?.blocksByName['furnace']?.id;
    if (furnaceId !== undefined) {
      const existing = bot.findBlock({ matching: furnaceId, maxDistance: 32 });
      if (existing) return existing;
    }

    let furnaceItem = bot.inventory.items().find((i) => i.name === 'furnace');
    if (!furnaceItem) {
      const cobbleCount = this.countBotItem(bot, 'cobblestone');
      if (cobbleCount < 8) {
        await mining
          .mine(
            bot,
            pathfinder,
            inventory,
            {
              targetOre: 'stone',
              count: 8 - cobbleCount,
              mode: 'surface',
              maxDistance: 40,
              avoidLava: true,
              returnToChest: false,
              chestPosition: null,
            },
            undefined,
            restrictedZones
          )
          .catch(() => undefined);
      }
      await building.ensureCraftingTable(bot, pathfinder, inventory, automation, restrictedZones, this.queue.buildOrigin ?? undefined);
      await inventory.craftItem(bot, pathfinder, 'furnace', 1).catch(() => undefined);
      furnaceItem = bot.inventory.items().find((i) => i.name === 'furnace');
    }

    if (!furnaceItem) return null;

    const base = (this.queue.buildOrigin
      ? new Vec3(this.queue.buildOrigin.x, this.queue.buildOrigin.y, this.queue.buildOrigin.z)
      : bot.entity.position.floored());
    const offsets: Array<[number, number, number]> = [
      [1, 0, 1],
      [-1, 0, 1],
      [1, 0, -1],
      [2, 0, 0],
      [-2, 0, 0],
    ];
    for (const [dx, dy, dz] of offsets) {
      const pos = base.offset(dx, dy, dz);
      if (restrictedZones?.isRestricted(pos)) continue;
      const target = bot.blockAt(pos);
      const below = bot.blockAt(pos.offset(0, -1, 0));
      if (target && target.name === 'air' && below && below.boundingBox === 'block') {
        const placed = await building.placeSingleBlock(bot, pathfinder, pos.x, pos.y, pos.z, 'furnace').catch(() => false);
        if (placed) return bot.blockAt(pos);
      }
    }
    return null;
  }

  private async ensureFuelForSmelt(deps: GatherExecutionDeps, smeltCount: number): Promise<string | null> {
    const { bot, pathfinder, inventory, mining, automation, restrictedZones } = deps;
    const fuelNeeded = Math.max(1, Math.ceil(smeltCount / 8));
    const candidates = ['coal', 'charcoal', 'oak_planks', 'spruce_planks', 'birch_planks'];
    for (const name of candidates) {
      if (this.countBotItem(bot, name) >= fuelNeeded) return name;
    }

    // Try mining coal_ore nearby
    const coalRes = await mining
      .mine(
        bot,
        pathfinder,
        inventory,
        {
          targetOre: 'coal_ore',
          count: fuelNeeded,
          mode: 'surface',
          maxDistance: 40,
          avoidLava: true,
          returnToChest: false,
          chestPosition: null,
        },
        undefined,
        restrictedZones
      )
      .catch(() => ({ minedCount: 0 }));

    if (coalRes.minedCount > 0 || this.countBotItem(bot, 'coal') > 0) return 'coal';

    // Fallback: chop a tree & craft planks as furnace fuel
    await automation.chopTrees(bot, pathfinder, inventory, 2, (p) => restrictedZones?.isRestricted(p) ?? false).catch(() => undefined);
    const anyLog = bot.inventory.items().find((i) => i.name.endsWith('_log') || i.name.endsWith('_stem'));
    if (anyLog) {
      const plankName = anyLog.name.replace(/_(log|stem)$/, '_planks');
      await inventory.craftItem(bot, pathfinder, plankName, 4).catch(() => undefined);
      if (this.countBotItem(bot, plankName) > 0) return plankName;
    }
    return null;
  }

  private async exploreToDiscoverResource(
    deps: GatherExecutionDeps,
    rawResource: string,
    preferredBiomes: string[],
    maxSteps = 4
  ): Promise<boolean> {
    const { bot, pathfinder, biomeMemory } = deps;
    const dimension = normalizeDimensionName((bot.game as any)?.dimension);
    const mapper = new BlockMapping(bot.version || '1.20.1');
    const targetIds = mapper.resolveBlockIds(rawResource);

    for (let step = 0; step < maxSteps; step++) {
      if (this.cancelled) return false;
      biomeMemory.observeSurroundings(bot, 44);
      const foundLoc = biomeMemory.findNearestKnownLocation(rawResource, bot.entity.position, dimension);
      if (foundLoc) return true;

      if (targetIds.length > 0) {
        const blk = bot.findBlock({ matching: targetIds, maxDistance: 40 });
        if (blk) {
          const bName = normalizeBiomeName(blk.biome?.name || getBotCurrentBiome(bot));
          biomeMemory.recordDiscovery({
            resource: rawResource,
            biome: bName,
            dimension,
            coordinates: blk.position,
            landmark: `Explored ${bName} discovery`,
            estimatedQuantity: 16,
          });
          return true;
        }
      }

      // Explore outward along rotating bearings (36m radial sweep)
      const bearing = (step * Math.PI) / 2 + Math.PI / 4;
      const dist = 28 + step * 10;
      const tx = Math.floor(bot.entity.position.x + Math.cos(bearing) * dist);
      const tz = Math.floor(bot.entity.position.z + Math.sin(bearing) * dist);
      let ty = Math.floor(bot.entity.position.y);
      let sawLoaded = false;
      let foundSkySurface = false;
      for (let y = ty + 16; y >= ty - 10; y--) {
        const floor = bot.blockAt(new Vec3(tx, y, tz));
        if (!floor) continue;
        sawLoaded = true;
        const above = bot.blockAt(new Vec3(tx, y + 1, tz));
        const head = bot.blockAt(new Vec3(tx, y + 2, tz));
        const bodyOpen = !above || (above.boundingBox === 'empty' && above.name !== 'cave_air' && above.name !== 'water' && above.name !== 'lava');
        const headOpen = !head || (head.boundingBox === 'empty' && head.name !== 'cave_air' && head.name !== 'water' && head.name !== 'lava');
        const skyLit = (above && typeof above.skyLight === 'number' ? above.skyLight : 15) >= 8;
        if (floor.boundingBox === 'block' && bodyOpen && headOpen && skyLit) {
          ty = y + 1;
          foundSkySurface = true;
          break;
        }
      }
      if ((!sawLoaded || foundSkySurface) && !deps.restrictedZones?.isRestricted({ x: tx, y: ty, z: tz })) {
        await pathfinder.gotoCoordinates(tx, ty, tz, 3).catch(() => undefined);
      }
      this.queue.currentBiome = getBotCurrentBiome(bot);
      this.saveAndEmit();
      if (preferredBiomes.includes(this.queue.currentBiome)) {
        biomeMemory.observeSurroundings(bot, 44);
        if (biomeMemory.findNearestKnownLocation(rawResource, bot.entity.position, dimension)) {
          return true;
        }
      }
    }

    biomeMemory.observeSurroundings(bot, 44);
    return Boolean(biomeMemory.findNearestKnownLocation(rawResource, bot.entity.position, dimension));
  }

  private async withdrawFromRememberedChests(
    deps: GatherExecutionDeps,
    requiredMap: Record<string, number>,
    notes: string[],
    withdrawnOut: Record<string, number>
  ): Promise<void> {
    const { bot, pathfinder, building } = deps;
    for (const chestEntry of building.listChestMemory()) {
      if (this.cancelled) break;
      const wanted: Array<[string, number]> = [];
      for (const [reqItem, reqCount] of Object.entries(requiredMap)) {
        const have = this.countBotItem(bot, reqItem);
        const deficit = reqCount - have;
        if (deficit > 0 && (chestEntry.items[reqItem] || 0) > 0) {
          wanted.push([reqItem, deficit]);
        }
      }
      if (wanted.length === 0) continue;

      const chestBlk = bot.blockAt(new Vec3(chestEntry.x, chestEntry.y, chestEntry.z));
      if (!chestBlk) continue;
      try {
        await pathfinder.gotoCoordinates(chestEntry.x, chestEntry.y, chestEntry.z, 2);
        const win = await bot.openContainer(chestBlk);
        try {
          for (const [item, qty] of wanted) {
            const match = win.containerItems().find((ci) => ci.name === item);
            if (!match) continue;
            const take = Math.min(qty, match.count);
            if (take > 0) {
              await win.withdraw(match.type, null, take);
              withdrawnOut[item] = (withdrawnOut[item] || 0) + take;
            }
          }
          building.updateChestFromWindow(chestBlk.position, win, chestEntry.label);
        } finally {
          win.close();
        }
      } catch (err) {
        notes.push(`Skipped remembered chest (${chestEntry.key}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  async startGather(
    deps: GatherExecutionDeps,
    options: {
      blueprint: BuildBlueprint;
      skipBlocks?: string[];
      reserveExtra?: number;
      buildOrigin?: Vec3Dto | null;
      resume?: boolean;
    }
  ): Promise<GatherReport> {
    if (this.runningPromise) {
      return this.runningPromise;
    }

    this.cancelled = false;
    const skipBlocks = options.skipBlocks ?? [];
    const reserveExtra = Math.max(0, options.reserveExtra ?? 0);

    if (!options.resume || this.queue.blueprintId !== options.blueprint.id || this.queue.items.length === 0) {
      this.planForSchematic({
        blueprint: options.blueprint,
        skipBlocks,
        reserveExtra,
        buildOrigin: options.buildOrigin ?? null,
        bot: deps.bot,
        building: deps.building,
        biomeMemory: deps.biomeMemory,
        isNewSchematic: true,
      });
    } else {
      // Refresh inventory & biome counts before resuming without wiping progress
      this.planForSchematic({
        blueprint: options.blueprint,
        skipBlocks,
        reserveExtra,
        buildOrigin: options.buildOrigin ?? this.queue.buildOrigin,
        bot: deps.bot,
        building: deps.building,
        biomeMemory: deps.biomeMemory,
        isNewSchematic: false,
      });
    }

    const run = async (): Promise<GatherReport> => {
      const { bot, building, pathfinder, inventory, mining, automation, biomeMemory, restrictedZones } = deps;
      const notes: string[] = [];
      const gathered: Record<string, number> = {};
      const withdrawnFromChests: Record<string, number> = {};

      this.queue.active = true;
      this.queue.paused = false;
      this.queue.currentBiome = getBotCurrentBiome(bot);
      this.saveAndEmit();

      try {
        // Observe immediate surroundings into persistent biome memory
        biomeMemory.observeSurroundings(bot, 40);

        const requiredMap = calculateSchematicRequirements(options.blueprint, skipBlocks);

        // Withdraw existing stash from remembered chests first
        await this.withdrawFromRememberedChests(deps, requiredMap, notes, withdrawnFromChests);

        for (const item of this.queue.items) {
          if (this.cancelled) break;
          if (item.status === 'completed') continue;

          this.queue.currentBiome = getBotCurrentBiome(bot);
          const remaining = Math.max(0, item.needToCollect - item.collected);
          if (remaining <= 0) {
            item.status = 'completed';
            this.saveAndEmit();
            continue;
          }

          const dep = item.dependency ?? { rawMaterial: item.resource, rawRequired: remaining, processType: 'direct' as const };
          const dimension = normalizeDimensionName((bot.game as any)?.dimension);

          // Check whether direct/chest access already satisfies this item now
          const accessibleNow = getAccessibleResourceCounts(bot, building.listChestMemory()).totalCounts[item.resource] || 0;
          if (accessibleNow >= item.required) {
            item.collected = item.needToCollect;
            item.status = 'completed';
            this.saveAndEmit();
            continue;
          }

          const rawNeededTotal = dep.rawRequired + reserveExtra;
          const reservedForSelfRaw = dep.rawMaterial === item.resource ? 0 : (requiredMap[dep.rawMaterial] || 0);
          const currentFreeRaw = Math.max(0, this.countBotItem(bot, dep.rawMaterial) - reservedForSelfRaw);
          let rawDeficit = Math.max(0, rawNeededTotal - currentFreeRaw);

          // Special case for wood crafts: deduct existing free planks/sticks/logs
          const woodPlan = getWoodCraftPlan(item.resource, remaining);
          if (woodPlan) {
            const rPlank = item.resource === woodPlan.plankName ? 0 : (requiredMap[woodPlan.plankName] || 0);
            const rStick = item.resource === 'stick' ? 0 : (requiredMap['stick'] || 0);
            const rLog = woodPlan.isRawLog || !woodPlan.logName ? 0 : (requiredMap[woodPlan.logName] || 0);
            const freePlanks = Math.max(0, this.countBotItem(bot, woodPlan.plankName) - rPlank);
            const freeSticks = Math.max(0, this.countBotItem(bot, 'stick') - rStick);
            const freeLogs = Math.max(0, (woodPlan.logName ? this.countBotItem(bot, woodPlan.logName) : 0) - rLog);
            const missSticks = Math.max(0, woodPlan.sticksNeeded - freeSticks);
            const planksForSticks = Math.ceil(missSticks / 4) * 2;
            const planksGoal = item.resource.endsWith('_planks') ? remaining : woodPlan.planksNeeded + planksForSticks;
            const planksShort = Math.max(0, planksGoal - freePlanks);
            const logsGoal = woodPlan.isRawLog ? woodPlan.logsNeeded : Math.ceil(planksShort / 4);
            rawDeficit = Math.max(0, logsGoal - freeLogs);
          }

          const worldSourceBlock =
            dep.rawMaterial === 'cobblestone'
              ? 'stone'
              : dep.rawMaterial === 'cobbled_deepslate'
              ? 'deepslate'
              : dep.rawMaterial;
          let activeLoc = biomeMemory.findNearestKnownLocation(worldSourceBlock, bot.entity.position, dimension);

          // Step 1: Travel to known biome OR explore if unknown
          let collectedRawThisStep = 0;
          let attempts = 0;
          while (rawDeficit > 0 && attempts < 3 && !this.cancelled) {
            attempts++;

            // Handle full inventory before mining/chopping more
            if (inventory.getSnapshot(bot).emptySlots <= 1) {
              item.status = 'returning';
              this.queue.currentTaskDescription = `Inventory full — storing items before resuming ${item.resource}`;
              this.saveAndEmit();
              await this.depositInventoryToChest(deps).catch((err) => {
                notes.push(`Stash during gather: ${err instanceof Error ? err.message : String(err)}`);
              });
              // Withdraw doesn't change item completion; resume same task!
            }

            if (!activeLoc) {
              item.status = 'searching';
              this.queue.currentTaskDescription = `Exploring to find biome with ${worldSourceBlock}`;
              this.saveAndEmit();
              await this.exploreToDiscoverResource(deps, worldSourceBlock, item.preferredBiomes, 4);
              activeLoc = biomeMemory.findNearestKnownLocation(worldSourceBlock, bot.entity.position, dimension);
            }

            if (activeLoc) {
              item.status = 'travelling';
              item.targetBiome = activeLoc.biome;
              item.targetCoordinates = { ...activeLoc.coordinates };
              this.queue.currentTaskDescription = `Travelling to ${activeLoc.biome} for ${dep.rawMaterial}`;
              this.saveAndEmit();
              try {
                await pathfinder.gotoCoordinates(
                  activeLoc.coordinates.x,
                  activeLoc.coordinates.y,
                  activeLoc.coordinates.z,
                  6
                );
                this.queue.currentBiome = getBotCurrentBiome(bot);
              } catch (err) {
                biomeMemory.markLocationStatus(
                  activeLoc.id,
                  'inaccessible',
                  err instanceof Error ? err.message : String(err)
                );
                activeLoc = biomeMemory.findNearestKnownLocation(dep.rawMaterial, bot.entity.position, dimension);
                continue;
              }
            }

            item.status = 'collecting';
            this.queue.currentTaskDescription = `Collecting ${dep.rawMaterial} in ${this.queue.currentBiome}`;
            this.saveAndEmit();

            if (!this.hasUsableToolForBlock(bot, dep.rawMaterial)) {
              notes.push(`Missing/broken harvest tool for ${dep.rawMaterial}; will still attempt valid drops`);
            }

            const batchCount = Math.min(rawDeficit, 32);
            let batchCollected = 0;

            if (woodPlan) {
              const res = await automation
                .chopTrees(
                  bot,
                  pathfinder,
                  inventory,
                  Math.min(batchCount, 16),
                  (p) => restrictedZones?.isRestricted(p) ?? false,
                  woodPlan.logName ? [woodPlan.logName] : undefined
                )
                .catch(() => ({ chopped: 0 }));
              batchCollected = res.chopped;
            } else {
              const mineRes = await mining
                .mine(
                  bot,
                  pathfinder,
                  inventory,
                  {
                    targetOre: worldSourceBlock,
                    count: batchCount,
                    mode: worldSourceBlock.includes('ore') ? 'resource' : 'surface',
                    maxDistance: 48,
                    avoidLava: true,
                    returnToChest: false,
                    chestPosition: null,
                  },
                  (minedNow) => {
                    item.collected = Math.min(item.needToCollect, item.collected + minedNow);
                    this.saveAndEmit();
                  },
                  restrictedZones
                )
                .catch((err) => {
                  notes.push(`${item.resource} mine error: ${err instanceof Error ? err.message : String(err)}`);
                  return { minedCount: 0 };
                });
              batchCollected = mineRes.minedCount;
            }

            if (batchCollected > 0) {
              collectedRawThisStep += batchCollected;
              gathered[worldSourceBlock] = (gathered[worldSourceBlock] || 0) + batchCollected;
              rawDeficit = Math.max(0, rawDeficit - batchCollected);
              if (activeLoc) {
                biomeMemory.recordCollectionAtLocation(activeLoc.id, batchCollected, `Collected for ${item.resource}`);
              }
              // Co-discover other nearby resources while in this biome
              biomeMemory.observeSurroundings(bot, 40);
            } else {
              // Source exhausted or empty here — mark exhausted and look elsewhere
              if (activeLoc) {
                biomeMemory.markLocationStatus(activeLoc.id, 'exhausted', `No accessible ${worldSourceBlock} blocks remaining`);
              }
              activeLoc = biomeMemory.findNearestKnownLocation(worldSourceBlock, bot.entity.position, dimension);
              if (!activeLoc) break;
            }
          }

          // Step 2: Processing (Craft / Smelt) if item requires conversion from raw material
          if (dep.processType === 'craft' && !this.cancelled) {
            item.status = 'processing';
            this.queue.currentTaskDescription = `Crafting ${item.resource}`;
            this.saveAndEmit();

            if (dep.station === 'crafting_table') {
              await building.ensureCraftingTable(
                bot,
                pathfinder,
                inventory,
                automation,
                restrictedZones,
                this.queue.buildOrigin ?? undefined
              );
            }

            if (woodPlan && !woodPlan.isRawLog) {
              const rPlank = item.resource === woodPlan.plankName ? 0 : (requiredMap[woodPlan.plankName] || 0);
              const rStick = item.resource === 'stick' ? 0 : (requiredMap['stick'] || 0);
              const freePlanks = Math.max(0, this.countBotItem(bot, woodPlan.plankName) - rPlank);
              const freeSticks = Math.max(0, this.countBotItem(bot, 'stick') - rStick);
              const missSticks = Math.max(0, woodPlan.sticksNeeded - freeSticks);
              const planksForSticks = Math.ceil(missSticks / 4) * 2;
              const planksGoal = item.resource.endsWith('_planks') ? remaining : woodPlan.planksNeeded + planksForSticks;
              const planksToCraft = Math.max(0, planksGoal - freePlanks);
              if (planksToCraft > 0 && woodPlan.species) {
                await inventory.craftItem(bot, pathfinder, woodPlan.plankName, planksToCraft).catch(() => undefined);
              }
              if (woodPlan.sticksNeeded > 0) {
                const curFreeSticks = Math.max(0, this.countBotItem(bot, 'stick') - rStick);
                if (curFreeSticks < woodPlan.sticksNeeded) {
                  await inventory.craftItem(bot, pathfinder, 'stick', woodPlan.sticksNeeded - curFreeSticks).catch(() => undefined);
                }
              }
              if (!item.resource.endsWith('_planks')) {
                await inventory.craftItem(bot, pathfinder, item.resource, remaining).catch(() => undefined);
              }
            } else {
              await inventory.craftItem(bot, pathfinder, item.resource, remaining).catch(() => undefined);
            }
          } else if (dep.processType === 'smelt' && !this.cancelled) {
            item.status = 'processing';
            this.queue.currentTaskDescription = `Smelting ${item.resource}`;
            this.saveAndEmit();

            const furnaceBlk = await this.ensureFurnaceNear(deps);
            if (furnaceBlk) {
              const inputName =
                dep.rawMaterial.endsWith('_ore')
                  ? this.countBotItem(bot, `raw_${dep.rawMaterial.replace(/_ore$/, '')}`) > 0
                    ? `raw_${dep.rawMaterial.replace(/_ore$/, '')}`
                    : dep.rawMaterial
                  : dep.rawMaterial;
              const fuelName = await this.ensureFuelForSmelt(deps, remaining);
              if (fuelName && this.countBotItem(bot, inputName) > 0) {
                await pathfinder.gotoCoordinates(furnaceBlk.position.x, furnaceBlk.position.y, furnaceBlk.position.z, 2);
                const furnace = await bot.openFurnace(furnaceBlk);
                try {
                  const inputItem = bot.inventory.items().find((i) => i.name === inputName);
                  const fuelItem = bot.inventory.items().find((i) => i.name === fuelName);
                  if (inputItem && fuelItem) {
                    const smeltQty = Math.min(remaining, inputItem.count);
                    const fuelQty = Math.min(fuelItem.count, Math.max(1, Math.ceil(smeltQty / 8)));
                    await furnace.putFuel(fuelItem.type, null, fuelQty);
                    await furnace.putInput(inputItem.type, null, smeltQty);
                    const deadline = Date.now() + Math.min(45000, smeltQty * 11000);
                    while (Date.now() < deadline && !this.cancelled) {
                      const out = furnace.outputItem();
                      if (out && out.count >= smeltQty) {
                        await furnace.takeOutput();
                        break;
                      }
                      await new Promise((r) => setTimeout(r, 800));
                    }
                    if (furnace.outputItem()) {
                      await furnace.takeOutput().catch(() => undefined);
                    }
                  }
                } finally {
                  furnace.close();
                }
              }
            } else {
              notes.push(`No furnace available to smelt ${item.resource}`);
            }

            // If item also needs crafting after smelting (e.g. glass -> glass_pane)
            if (item.resource === 'glass_pane' && this.countBotItem(bot, 'glass') >= 6) {
              await building.ensureCraftingTable(bot, pathfinder, inventory, automation, restrictedZones, this.queue.buildOrigin ?? undefined);
              await inventory.craftItem(bot, pathfinder, 'glass_pane', remaining).catch(() => undefined);
            }
          }

          // Step 3: Verify exact gathered count — NEVER mark completed unless truly obtained!
          const nowTotal = getAccessibleResourceCounts(bot, building.listChestMemory()).totalCounts[item.resource] || 0;
          const newlyObtained = Math.max(0, nowTotal - item.availableAtStart);
          item.collected = Math.min(item.needToCollect, Math.max(item.collected, newlyObtained));

          if (nowTotal >= item.required) {
            item.collected = item.needToCollect;
            item.status = 'completed';
            item.error = undefined;
          } else {
            item.status = 'failed';
            item.error = `Collected ${nowTotal}/${item.required} (still need ${item.required - nowTotal})`;
            notes.push(`${item.resource}: ${item.error}`);
          }
          this.saveAndEmit();
        }

        // Return to build area & deposit any surplus above required + reserveExtra into a remembered chest
        const depositedSurplus: Record<string, number> = {};
        let chestUsed: Vec3Dto | null = null;
        const surplusItems = building.computeSurplusMaterials(
          bot.inventory.items().map((i) => ({ name: i.name, count: i.count })),
          options.blueprint.id,
          skipBlocks
        );
        const surplusMap: Record<string, number> = {};
        for (const s of surplusItems) {
          const extraAfterReserve = Math.max(0, s.surplus - reserveExtra);
          if (extraAfterReserve > 0) surplusMap[s.item] = extraAfterReserve;
        }
        if (Object.keys(surplusMap).length > 0 && !this.cancelled) {
          try {
            chestUsed = await this.depositInventoryToChest(
              deps,
              undefined,
              surplusMap,
              `Build Stash (${options.blueprint.name})`
            );
            Object.assign(depositedSurplus, surplusMap);
            notes.push(
              `Stored surplus items in chest at (${chestUsed?.x}, ${chestUsed?.y}, ${chestUsed?.z})`
            );
          } catch (err) {
            notes.push(`Surplus chest storage skipped: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        // Final verification
        const finalCheck = building.checkAvailableMaterials(bot, options.blueprint.id, skipBlocks);
        const { totalCounts: finalTotals } = getAccessibleResourceCounts(bot, building.listChestMemory());
        const stillMissing = Object.entries(finalCheck.required)
          .map(([resName, needed]) => {
            const avail = finalTotals[resName] || 0;
            return {
              item: resName,
              needed,
              available: avail,
              missing: Math.max(0, needed - avail),
            };
          })
          .filter((m) => m.missing > 0);

        // Sync queue item statuses strictly with actual final verification
        for (const qItem of this.queue.items) {
          const avail = finalTotals[qItem.resource] || 0;
          if (avail >= qItem.required) {
            qItem.collected = qItem.needToCollect;
            qItem.status = 'completed';
          } else {
            qItem.status = this.cancelled ? 'pending' : 'failed';
          }
        }

        this.queue.active = false;
        this.queue.paused = this.cancelled;
        this.queue.currentBiome = getBotCurrentBiome(bot);
        this.queue.currentTaskDescription =
          stillMissing.length === 0
            ? 'All schematic resources ready'
            : this.cancelled
            ? 'Gathering paused'
            : `Missing ${stillMissing.length} resource(s)`;
        this.saveAndEmit();

        return {
          blueprintId: options.blueprint.id,
          blueprintName: options.blueprint.name,
          gathered,
          withdrawnFromChests,
          depositedSurplus,
          chestUsed,
          stillMissing,
          notes,
          queue: this.getQueueState(),
        };
      } finally {
        this.queue.active = false;
        this.saveAndEmit();
        this.runningPromise = null;
      }
    };

    this.runningPromise = run();
    return this.runningPromise;
  }
}
