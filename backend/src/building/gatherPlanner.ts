import { randomUUID } from 'node:crypto';
import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import type {
  BuildBlueprint,
  ChestMemoryEntry,
  GatherDependencyInfo,
  GatherMethod,
  GatherQueueItem,
  GatherQueueState,
  Vec3 as Vec3Dto,
} from '../../../shared/types/index.ts';
import {
  BiomeResourceMemory,
  getPreferredBiomesForResource,
  normalizeBiomeName,
  normalizeDimensionName,
} from '../world/biomeResourceMemory.ts';

const BLOCK_TO_ITEM_ALIASES: Record<string, string> = {
  wall_torch: 'torch',
  soul_wall_torch: 'soul_torch',
  redstone_wall_torch: 'redstone_torch',
  oak_wall_sign: 'oak_sign',
  spruce_wall_sign: 'spruce_sign',
  birch_wall_sign: 'birch_sign',
  jungle_wall_sign: 'jungle_sign',
  acacia_wall_sign: 'acacia_sign',
  dark_oak_wall_sign: 'dark_oak_sign',
  farmland: 'dirt',
  dirt_path: 'dirt',
  grass_block: 'dirt',
};

export function resolveSchematicItemName(blockName: string): string {
  const clean = blockName.replace(/^minecraft:/, '').toLowerCase();
  return BLOCK_TO_ITEM_ALIASES[clean] ?? clean;
}

const WOOD_SPECIES = [
  'dark_oak',
  'oak',
  'spruce',
  'birch',
  'jungle',
  'acacia',
  'mangrove',
  'cherry',
  'bamboo',
  'crimson',
  'warped',
] as const;

export interface WoodCraftPlan {
  targetItem: string;
  species: string | null;
  logName: string | null;
  plankName: string;
  craftTimes: number;
  yieldTotal: number;
  planksNeeded: number;
  sticksNeeded: number;
  logsNeeded: number;
  requiresTable: boolean;
  isRawLog: boolean;
}

export function getWoodCraftPlan(rawItemName: string, qty: number): WoodCraftPlan | null {
  const item = rawItemName.replace(/^minecraft:/, '').toLowerCase();
  const count = Math.max(1, Math.ceil(qty));

  let matchedSpecies: string | null = null;
  for (const sp of WOOD_SPECIES) {
    if (item === `${sp}_log` || item === `${sp}_stem` || item === `${sp}_block` || item.startsWith(`${sp}_`)) {
      matchedSpecies = sp;
      break;
    }
  }

  const defaultLogFor = (sp: string | null): string | null => {
    if (!sp) return null;
    if (sp === 'bamboo') return 'bamboo_block';
    if (sp === 'crimson' || sp === 'warped') return `${sp}_stem`;
    return `${sp}_log`;
  };

  if (matchedSpecies) {
    const suffix = item.slice(matchedSpecies.length + 1);
    const logName = defaultLogFor(matchedSpecies);
    const plankName = `${matchedSpecies}_planks`;

    if (suffix === 'log' || suffix === 'stem' || (matchedSpecies === 'bamboo' && suffix === 'block')) {
      return {
        targetItem: item,
        species: matchedSpecies,
        logName: item,
        plankName,
        craftTimes: count,
        yieldTotal: count,
        planksNeeded: 0,
        sticksNeeded: 0,
        logsNeeded: count,
        requiresTable: false,
        isRawLog: true,
      };
    }
    if (suffix === 'planks') {
      const craftTimes = Math.ceil(count / 4);
      return {
        targetItem: item,
        species: matchedSpecies,
        logName,
        plankName,
        craftTimes,
        yieldTotal: craftTimes * 4,
        planksNeeded: 0,
        sticksNeeded: 0,
        logsNeeded: craftTimes,
        requiresTable: false,
        isRawLog: false,
      };
    }
    if (suffix === 'wood' || suffix === 'hyphae') {
      const craftTimes = Math.ceil(count / 3);
      return {
        targetItem: item,
        species: matchedSpecies,
        logName,
        plankName,
        craftTimes,
        yieldTotal: craftTimes * 3,
        planksNeeded: 0,
        sticksNeeded: 0,
        logsNeeded: craftTimes * 4,
        requiresTable: false,
        isRawLog: false,
      };
    }

    const recipes: Record<string, { out: number; planks: number; sticks: number; table: boolean }> = {
      door: { out: 3, planks: 6, sticks: 0, table: true },
      trapdoor: { out: 2, planks: 6, sticks: 0, table: true },
      stairs: { out: 4, planks: 6, sticks: 0, table: true },
      slab: { out: 6, planks: 3, sticks: 0, table: true },
      fence: { out: 3, planks: 4, sticks: 2, table: true },
      fence_gate: { out: 1, planks: 2, sticks: 4, table: true },
      sign: { out: 3, planks: 6, sticks: 1, table: true },
      hanging_sign: { out: 6, planks: 6, sticks: 0, table: true },
      boat: { out: 1, planks: 5, sticks: 0, table: true },
      button: { out: 1, planks: 1, sticks: 0, table: false },
      pressure_plate: { out: 1, planks: 2, sticks: 0, table: false },
    };

    const r = recipes[suffix];
    if (r) {
      const craftTimes = Math.ceil(count / r.out);
      const planksNeeded = craftTimes * r.planks;
      const sticksNeeded = craftTimes * r.sticks;
      const stickPlanks = Math.ceil(sticksNeeded / 4) * 2;
      return {
        targetItem: item,
        species: matchedSpecies,
        logName,
        plankName,
        craftTimes,
        yieldTotal: craftTimes * r.out,
        planksNeeded,
        sticksNeeded,
        logsNeeded: Math.ceil((planksNeeded + stickPlanks) / 4),
        requiresTable: r.table,
        isRawLog: false,
      };
    }
  }

  const generic: Record<string, { out: number; planks: number; sticks: number; table: boolean }> = {
    stick: { out: 4, planks: 2, sticks: 0, table: false },
    crafting_table: { out: 1, planks: 4, sticks: 0, table: false },
    chest: { out: 1, planks: 8, sticks: 0, table: true },
    trapped_chest: { out: 1, planks: 8, sticks: 0, table: true },
    barrel: { out: 1, planks: 9, sticks: 0, table: true },
    ladder: { out: 3, planks: 0, sticks: 7, table: true },
    bowl: { out: 4, planks: 3, sticks: 0, table: true },
    composter: { out: 1, planks: 7, sticks: 0, table: true },
    bookshelf: { out: 1, planks: 6, sticks: 0, table: true },
    lectern: { out: 1, planks: 7, sticks: 0, table: true },
  };

  const gr = generic[item];
  if (!gr) return null;

  const craftTimes = Math.ceil(count / gr.out);
  const planksNeeded = craftTimes * gr.planks;
  const sticksNeeded = craftTimes * gr.sticks;
  const stickPlanks = Math.ceil(sticksNeeded / 4) * 2;
  return {
    targetItem: item,
    species: null,
    logName: null,
    plankName: 'oak_planks',
    craftTimes,
    yieldTotal: craftTimes * gr.out,
    planksNeeded,
    sticksNeeded,
    logsNeeded: Math.ceil((planksNeeded + stickPlanks) / 4),
    requiresTable: gr.table,
    isRawLog: false,
  };
}

const SMELT_DEPENDENCIES: Record<string, { raw: string; ratio: number }> = {
  iron_ingot: { raw: 'iron_ore', ratio: 1 },
  gold_ingot: { raw: 'gold_ore', ratio: 1 },
  copper_ingot: { raw: 'copper_ore', ratio: 1 },
  glass: { raw: 'sand', ratio: 1 },
  glass_pane: { raw: 'sand', ratio: 0.375 },
  smooth_stone: { raw: 'stone', ratio: 1 },
  stone: { raw: 'cobblestone', ratio: 1 },
  brick: { raw: 'clay', ratio: 0.25 },
  bricks: { raw: 'clay', ratio: 1 },
  terracotta: { raw: 'clay', ratio: 1 },
  charcoal: { raw: 'oak_log', ratio: 1 },
};

export function resolveItemDependency(itemName: string, qty: number, version = '1.20.1'): GatherDependencyInfo {
  const clean = resolveSchematicItemName(itemName);
  const count = Math.max(1, Math.ceil(qty));

  const woodPlan = getWoodCraftPlan(clean, count);
  if (woodPlan) {
    if (woodPlan.isRawLog) {
      return {
        rawMaterial: woodPlan.logName || clean,
        rawRequired: woodPlan.logsNeeded,
        processType: 'direct',
      };
    }
    return {
      rawMaterial: woodPlan.logName || 'oak_log',
      rawRequired: woodPlan.logsNeeded,
      processType: 'craft',
      station: woodPlan.requiresTable ? 'crafting_table' : undefined,
    };
  }

  const smelt = SMELT_DEPENDENCIES[clean];
  if (smelt) {
    return {
      rawMaterial: smelt.raw,
      rawRequired: Math.max(1, Math.ceil(count * smelt.ratio)),
      processType: 'smelt',
      station: 'furnace',
    };
  }

  if (clean === 'cobblestone') {
    return { rawMaterial: 'stone', rawRequired: count, processType: 'direct' };
  }
  if (clean === 'cobbled_deepslate') {
    return { rawMaterial: 'deepslate', rawRequired: count, processType: 'direct' };
  }
  if (clean === 'coal') {
    return { rawMaterial: 'coal_ore', rawRequired: count, processType: 'direct' };
  }

  const stoneDerived = clean.match(
    /^(cobblestone|stone|stone_brick|cobbled_deepslate|deepslate_brick|andesite|diorite|granite|sandstone|red_sandstone)_(stairs|slab|wall|bricks?)$/
  );
  if (stoneDerived || clean === 'stone_bricks' || clean === 'furnace' || clean === 'sandstone' || clean === 'red_sandstone') {
    const rawMaterial =
      clean.startsWith('cobbled_deepslate') || clean.startsWith('deepslate')
        ? 'deepslate'
        : clean.startsWith('sandstone')
        ? 'sand'
        : clean.startsWith('red_sandstone')
        ? 'red_sand'
        : clean.startsWith('andesite')
        ? 'andesite'
        : clean.startsWith('diorite')
        ? 'diorite'
        : clean.startsWith('granite')
        ? 'granite'
        : 'stone';
    const rawRequired =
      clean.endsWith('_slab')
        ? Math.ceil(count / 2)
        : clean.endsWith('_stairs')
        ? Math.ceil(count * 1.5)
        : clean === 'sandstone' || clean === 'red_sandstone'
        ? count * 4
        : clean === 'furnace'
        ? count * 8
        : count;
    return {
      rawMaterial,
      rawRequired: Math.max(1, rawRequired),
      processType: 'craft',
      station: 'crafting_table',
    };
  }

  // Consult minecraft-data recipe graph for general items
  const mcData = minecraftData(version);
  const itemDef = mcData?.itemsByName[clean];
  if (itemDef && mcData?.recipes?.[itemDef.id]?.[0]) {
    const rec = mcData.recipes[itemDef.id][0] as any;
    const outCount = Math.max(1, Number(rec.result?.count ?? 1));
    const craftTimes = Math.ceil(count / outCount);
    const ingredientCounts = new Map<number, number>();
    if (Array.isArray(rec.ingredients)) {
      for (const ing of rec.ingredients) {
        const id = typeof ing === 'number' ? ing : ing?.id;
        if (typeof id === 'number' && id >= 0) ingredientCounts.set(id, (ingredientCounts.get(id) || 0) + 1);
      }
    } else if (Array.isArray(rec.inShape)) {
      for (const row of rec.inShape) {
        if (!Array.isArray(row)) continue;
        for (const cell of row) {
          const id = typeof cell === 'number' ? cell : cell?.id;
          if (typeof id === 'number' && id >= 0) ingredientCounts.set(id, (ingredientCounts.get(id) || 0) + 1);
        }
      }
    }
    let primaryRaw = clean;
    let maxIngCount = 0;
    for (const [id, c] of ingredientCounts.entries()) {
      const ingItem = mcData.items[id];
      if (ingItem && c >= maxIngCount) {
        maxIngCount = c;
        primaryRaw = ingItem.name;
      }
    }
    if (primaryRaw !== clean && maxIngCount > 0) {
      return {
        rawMaterial: primaryRaw,
        rawRequired: craftTimes * maxIngCount,
        processType: 'craft',
        station: rec.requiresTable === false ? undefined : 'crafting_table',
      };
    }
  }

  return { rawMaterial: clean, rawRequired: count, processType: 'direct' };
}

export function calculateSchematicRequirements(
  bp: BuildBlueprint,
  skipBlocks: string[] = []
): Record<string, number> {
  const skipSet = new Set(skipBlocks.map((s) => s.replace(/^minecraft:/, '').toLowerCase()));
  const required: Record<string, number> = {};
  for (const b of bp.blocks) {
    const clean = b.blockName.replace(/^minecraft:/, '').toLowerCase();
    const itemName = resolveSchematicItemName(clean);
    if (skipSet.has(clean) || skipSet.has(itemName)) continue;
    required[itemName] = (required[itemName] || 0) + 1;
  }
  return required;
}

export function getAccessibleResourceCounts(
  bot: Bot | null,
  chestMemory: ChestMemoryEntry[]
): { inventoryCounts: Record<string, number>; chestCounts: Record<string, number>; totalCounts: Record<string, number> } {
  const inventoryCounts: Record<string, number> = {};
  const chestCounts: Record<string, number> = {};
  const totalCounts: Record<string, number> = {};

  for (const item of bot?.inventory?.items?.() ?? []) {
    const clean = resolveSchematicItemName(item.name);
    inventoryCounts[clean] = (inventoryCounts[clean] || 0) + item.count;
    totalCounts[clean] = (totalCounts[clean] || 0) + item.count;
  }

  for (const chest of chestMemory) {
    for (const [rawName, count] of Object.entries(chest.items || {})) {
      if (count <= 0) continue;
      const clean = resolveSchematicItemName(rawName);
      chestCounts[clean] = (chestCounts[clean] || 0) + count;
      totalCounts[clean] = (totalCounts[clean] || 0) + count;
    }
  }

  return { inventoryCounts, chestCounts, totalCounts };
}

export function getBotCurrentBiome(bot: Bot | null): string {
  if (!bot || !bot.entity) return 'unknown';
  try {
    const blk = bot.blockAt(bot.entity.position.floored());
    if (blk?.biome?.name) return normalizeBiomeName(blk.biome.name);
  } catch {
    // ignore
  }
  return 'plains';
}

export function buildOrderedGatherQueue(params: {
  blueprint: BuildBlueprint;
  skipBlocks?: string[];
  reserveExtra?: number;
  buildOrigin?: Vec3Dto | null;
  bot: Bot | null;
  chestMemory: ChestMemoryEntry[];
  biomeMemory: BiomeResourceMemory;
  previousQueue?: GatherQueueState | null;
  preserveExistingProgress?: boolean;
}): GatherQueueState {
  const {
    blueprint,
    skipBlocks = [],
    reserveExtra = 0,
    buildOrigin = null,
    bot,
    chestMemory,
    biomeMemory,
    previousQueue = null,
    preserveExistingProgress = false,
  } = params;

  const version = bot?.version || '1.20.1';
  const dimension = normalizeDimensionName((bot?.game as any)?.dimension);
  const currentBiome = getBotCurrentBiome(bot);
  const botPos: Vec3Dto = bot?.entity
    ? {
        x: Math.floor(bot.entity.position.x),
        y: Math.floor(bot.entity.position.y),
        z: Math.floor(bot.entity.position.z),
      }
    : buildOrigin ?? { x: 0, y: 64, z: 0 };

  const requiredMap = calculateSchematicRequirements(blueprint, skipBlocks);
  const { totalCounts, chestCounts } = getAccessibleResourceCounts(bot, chestMemory);
  const prevByResource = new Map<string, GatherQueueItem>();
  if (preserveExistingProgress && previousQueue) {
    for (const it of previousQueue.items) {
      prevByResource.set(it.resource, it);
    }
  }

  const rawItems: GatherQueueItem[] = [];
  const biomeGroupCount = new Map<string, number>();

  // First pass: resolve each resource's deficit, dependencies, and nearest known biome
  const entries = Object.entries(requiredMap);
  const metaList = entries.map(([resource, required]) => {
    const available = totalCounts[resource] || 0;
    const prev = prevByResource.get(resource);
    const needToCollect = Math.max(0, required - available);
    const dependency = resolveItemDependency(resource, needToCollect > 0 ? needToCollect : required, version);
    const preferredBiomes = getPreferredBiomesForResource(dependency.rawMaterial);
    const knownLoc =
      biomeMemory.findNearestKnownLocation(dependency.rawMaterial, botPos, dimension) ??
      biomeMemory.findNearestKnownLocation(resource, botPos, dimension);

    if (needToCollect > 0 && knownLoc) {
      biomeGroupCount.set(knownLoc.biome, (biomeGroupCount.get(knownLoc.biome) || 0) + 1);
    }

    return { resource, required, available, needToCollect, prev, dependency, preferredBiomes, knownLoc };
  });

  // Second pass: determine collection method + dynamic priority score
  for (const m of metaList) {
    const { resource, required, available, needToCollect, prev, dependency, preferredBiomes, knownLoc } = m;

    if (needToCollect === 0) {
      rawItems.push({
        id: prev?.id ?? randomUUID(),
        order: 0,
        resource,
        required,
        availableAtStart: available,
        needToCollect: 0,
        collected: required,
        reserve: 0,
        status: 'completed',
        method: chestCounts[resource] ? 'storage' : 'craft',
        preferredBiomes,
        targetBiome: knownLoc?.biome ?? null,
        targetCoordinates: knownLoc?.coordinates ?? null,
        dependency,
        priorityScore: -1,
      });
      continue;
    }

    let method: GatherMethod = 'mine';
    if (dependency.processType === 'smelt') {
      method = 'smelt';
    } else if (dependency.processType === 'craft') {
      method = dependency.rawMaterial.endsWith('_log') || dependency.rawMaterial.endsWith('_stem') ? 'chop' : 'craft';
    } else if (dependency.rawMaterial.endsWith('_log') || dependency.rawMaterial.endsWith('_stem')) {
      method = 'chop';
    } else if (!knownLoc) {
      method = 'explore';
    }

    const inCurrentBiome =
      (knownLoc && knownLoc.biome === currentBiome) ||
      (currentBiome !== 'unknown' && preferredBiomes.includes(currentBiome) && !knownLoc);

    const dist = knownLoc
      ? Math.hypot(knownLoc.coordinates.x - botPos.x, knownLoc.coordinates.z - botPos.z)
      : 600;

    // Co-location bonus when multiple needed resources live in the same known biome
    const sharedBiomeBonus = knownLoc ? (biomeGroupCount.get(knownLoc.biome) || 0) * 65 : 0;
    const processPenalty = dependency.processType === 'smelt' ? 140 : dependency.processType === 'craft' ? 35 : 0;
    const unknownPenalty = knownLoc || inCurrentBiome ? 0 : 10000;
    const currentBiomeBonus = inCurrentBiome ? -120 : 0;

    const priorityScore = Math.max(
      1,
      Math.round(dist - sharedBiomeBonus + processPenalty + unknownPenalty + currentBiomeBonus)
    );

    const keepPartial = preserveExistingProgress && prev && prev.status !== 'failed';
    const prevCollected = keepPartial ? Math.min(needToCollect, prev?.collected ?? 0) : 0;

    rawItems.push({
      id: prev?.id ?? randomUUID(),
      order: 0,
      resource,
      required,
      availableAtStart: available,
      needToCollect,
      collected: prevCollected,
      reserve: reserveExtra,
      status: prevCollected >= needToCollect ? 'completed' : 'pending',
      method,
      preferredBiomes,
      targetBiome: knownLoc?.biome ?? (preferredBiomes[0] || null),
      targetCoordinates: knownLoc?.coordinates ? { ...knownLoc.coordinates } : null,
      dependency,
      priorityScore,
    });
  }

  // Sort: completed items first (for clean progress summary), then pending ordered by priorityScore, then same targetBiome grouped cleanly
  const activePending = rawItems
    .filter((i) => i.status !== 'completed')
    .sort((a, b) => {
      const diff = a.priorityScore - b.priorityScore;
      if (Math.abs(diff) > 25) return diff;
      const ba = a.targetBiome || 'zzz';
      const bb = b.targetBiome || 'zzz';
      return ba.localeCompare(bb) || a.resource.localeCompare(b.resource);
    });

  const completedItems = rawItems.filter((i) => i.status === 'completed');
  const sorted = [...completedItems, ...activePending].map((item, idx) => ({
    ...item,
    order: idx + 1,
  }));

  const totalNeeded = sorted.reduce((s, i) => s + (i.needToCollect > 0 ? i.needToCollect : i.required), 0);
  const totalCollected = sorted.reduce(
    (s, i) => s + (i.needToCollect > 0 ? Math.min(i.needToCollect, i.collected) : i.required),
    0
  );
  const remainingTotal = Math.max(0, totalNeeded - totalCollected);
  const nextPending = sorted.find((i) => i.status !== 'completed' && i.status !== 'failed');

  return {
    active: false,
    paused: false,
    blueprintId: blueprint.id,
    blueprintName: blueprint.name,
    buildOrigin: buildOrigin ? { ...buildOrigin } : null,
    skipBlocks: [...skipBlocks],
    reserveExtra,
    currentBiome,
    currentTaskDescription: nextPending ? `Ready to collect ${nextPending.resource}` : 'All materials ready',
    nextDestination: nextPending?.targetBiome || null,
    totalNeeded,
    totalCollected,
    remainingTotal,
    allReady: remainingTotal === 0 && activePending.length === 0,
    items: sorted,
    updatedAt: Date.now(),
  };
}
