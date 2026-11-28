import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import type {
  BiomeMemorySnapshot,
  BiomeResourceLocation,
  Vec3 as Vec3Dto,
} from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';
import { BlockMapping } from '../version/blockMapping.ts';

/**
 * Natural biome affinities for common Minecraft resources across versions.
 */
export const RESOURCE_BIOME_AFFINITIES: Record<string, string[]> = {
  oak_log: ['forest', 'plains', 'flower_forest', 'meadow', 'swamp', 'river', 'wooded_badlands'],
  birch_log: ['birch_forest', 'old_growth_birch_forest', 'forest', 'meadow'],
  spruce_log: ['taiga', 'old_growth_pine_taiga', 'old_growth_spruce_taiga', 'snowy_taiga', 'grove', 'snowy_plains'],
  jungle_log: ['jungle', 'bamboo_jungle', 'sparse_jungle'],
  acacia_log: ['savanna', 'savanna_plateau', 'windswept_savanna'],
  dark_oak_log: ['dark_forest'],
  mangrove_log: ['mangrove_swamp'],
  cherry_log: ['cherry_grove'],
  bamboo_block: ['bamboo_jungle', 'jungle'],
  crimson_stem: ['crimson_forest'],
  warped_stem: ['warped_forest'],
  sand: ['desert', 'beach', 'river', 'lukewarm_ocean', 'warm_ocean'],
  red_sand: ['badlands', 'eroded_badlands', 'wooded_badlands'],
  sandstone: ['desert', 'beach'],
  red_sandstone: ['badlands', 'eroded_badlands'],
  terracotta: ['badlands', 'eroded_badlands', 'wooded_badlands'],
  clay: ['lush_caves', 'swamp', 'river', 'mangrove_swamp'],
  mud: ['mangrove_swamp'],
  gravel: ['windswept_gravelly_hills', 'river', 'ocean', 'plains', 'stony_shore'],
  dirt: ['plains', 'forest', 'meadow', 'taiga', 'savanna'],
  stone: ['plains', 'forest', 'taiga', 'stony_peaks', 'jagged_peaks', 'windswept_hills'],
  cobblestone: ['plains', 'forest', 'taiga', 'stony_peaks', 'windswept_hills'],
  deepslate: ['plains', 'forest', 'deep_dark', 'dripstone_caves'],
  cobbled_deepslate: ['plains', 'forest', 'deep_dark', 'dripstone_caves'],
  coal_ore: ['plains', 'forest', 'taiga', 'windswept_hills', 'stony_peaks'],
  iron_ore: ['plains', 'forest', 'taiga', 'stony_peaks', 'jagged_peaks', 'dripstone_caves'],
  copper_ore: ['dripstone_caves', 'plains', 'forest', 'meadow'],
  gold_ore: ['badlands', 'eroded_badlands', 'plains', 'forest'],
  snow_block: ['snowy_plains', 'snowy_taiga', 'grove', 'ice_spikes', 'frozen_peaks'],
  ice: ['frozen_ocean', 'ice_spikes', 'frozen_river', 'snowy_plains'],
  cactus: ['desert', 'badlands'],
  sugar_cane: ['river', 'swamp', 'desert', 'beach'],
  netherrack: ['nether_wastes', 'crimson_forest', 'warped_forest'],
  quartz_ore: ['nether_wastes', 'soul_sand_valley'],
  glowstone: ['nether_wastes'],
};

const TRACKED_SCAN_RESOURCES = [
  'oak_log',
  'spruce_log',
  'birch_log',
  'jungle_log',
  'acacia_log',
  'dark_oak_log',
  'mangrove_log',
  'cherry_log',
  'sand',
  'red_sand',
  'gravel',
  'clay',
  'terracotta',
  'stone',
  'deepslate',
  'coal_ore',
  'iron_ore',
  'copper_ore',
  'gold_ore',
  'diamond_ore',
  'snow_block',
  'cactus',
];

export function normalizeBiomeName(raw: string | undefined | null): string {
  if (!raw) return 'unknown';
  return raw.replace(/^minecraft:/, '').toLowerCase().trim() || 'unknown';
}

export function normalizeDimensionName(raw: string | undefined | null): string {
  const clean = (raw || 'overworld').replace(/^minecraft:/, '').toLowerCase().trim();
  if (clean.includes('nether')) return 'the_nether';
  if (clean.includes('end')) return 'the_end';
  return 'overworld';
}

export function normalizeResourceKey(raw: string): string {
  return raw.replace(/^minecraft:/, '').toLowerCase().trim();
}

export function getPreferredBiomesForResource(resource: string): string[] {
  const clean = normalizeResourceKey(resource);
  if (RESOURCE_BIOME_AFFINITIES[clean]) return RESOURCE_BIOME_AFFINITIES[clean];
  if (clean === 'cobblestone') return RESOURCE_BIOME_AFFINITIES.stone;
  if (clean === 'glass' || clean === 'glass_pane') return RESOURCE_BIOME_AFFINITIES.sand;
  if (clean === 'iron_ingot' || clean === 'raw_iron') return RESOURCE_BIOME_AFFINITIES.iron_ore;
  if (clean === 'gold_ingot' || clean === 'raw_gold') return RESOURCE_BIOME_AFFINITIES.gold_ore;
  if (clean === 'copper_ingot' || clean === 'raw_copper') return RESOURCE_BIOME_AFFINITIES.copper_ore;
  if (clean === 'coal' || clean === 'charcoal') return RESOURCE_BIOME_AFFINITIES.coal_ore;
  return ['plains', 'forest'];
}

export class BiomeResourceMemory {
  private locationsByResource: Map<string, BiomeResourceLocation[]> = new Map();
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
      const parsed = JSON.parse(raw) as Partial<BiomeMemorySnapshot>;
      const map = parsed?.resource_locations;
      if (map && typeof map === 'object') {
        for (const [res, entries] of Object.entries(map)) {
          if (!Array.isArray(entries)) continue;
          const cleanRes = normalizeResourceKey(res);
          const valid = entries
            .filter((e) => e && e.coordinates && Number.isFinite(e.coordinates.x))
            .map((e) => ({
              id: e.id || randomUUID(),
              resource: cleanRes,
              biome: normalizeBiomeName(e.biome),
              dimension: normalizeDimensionName(e.dimension),
              coordinates: {
                x: Math.floor(e.coordinates.x),
                y: Math.floor(e.coordinates.y),
                z: Math.floor(e.coordinates.z),
              },
              landmark: e.landmark,
              estimatedQuantity: e.estimatedQuantity,
              visited: Boolean(e.visited),
              accessible: e.accessible !== false,
              status: e.status || 'known',
              lastVisited: e.lastVisited ?? null,
              collectionHistory: Array.isArray(e.collectionHistory) ? e.collectionHistory : [],
            }));
          if (valid.length > 0) {
            this.locationsByResource.set(cleanRes, valid);
          }
        }
        const totalCount = Array.from(this.locationsByResource.values()).reduce((s, a) => s + a.length, 0);
        if (totalCount > 0) {
          logger.info('BiomeMemory', `Loaded ${totalCount} persisted resource location(s) across ${this.locationsByResource.size} resource type(s)`);
        }
      }
    } catch (err) {
      logger.warn('BiomeMemory', `Failed to load biome resource memory: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      fs.writeFileSync(this.persistPath, JSON.stringify(this.getSnapshot(), null, 2), 'utf8');
    } catch (err) {
      logger.warn('BiomeMemory', `Failed to save biome resource memory: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private emit(): void {
    this.saveToDisk();
    eventBus.emitWs({ type: 'biome_memory', payload: this.getSnapshot() });
  }

  getSnapshot(): BiomeMemorySnapshot {
    const resource_locations: Record<string, BiomeResourceLocation[]> = {};
    for (const [k, list] of this.locationsByResource.entries()) {
      resource_locations[k] = list.map((item) => ({
        ...item,
        coordinates: { ...item.coordinates },
        collectionHistory: [...item.collectionHistory],
      }));
    }
    return { resource_locations };
  }

  getLocationsForResource(resource: string): BiomeResourceLocation[] {
    const clean = normalizeResourceKey(resource);
    return (this.locationsByResource.get(clean) ?? []).map((e) => ({
      ...e,
      coordinates: { ...e.coordinates },
      collectionHistory: [...e.collectionHistory],
    }));
  }

  recordDiscovery(input: {
    resource: string;
    biome: string;
    dimension?: string;
    coordinates: Vec3Dto;
    landmark?: string;
    estimatedQuantity?: number;
    visited?: boolean;
  }): BiomeResourceLocation {
    const resource = normalizeResourceKey(input.resource);
    const biome = normalizeBiomeName(input.biome);
    const dimension = normalizeDimensionName(input.dimension);
    const coords: Vec3Dto = {
      x: Math.floor(input.coordinates.x),
      y: Math.floor(input.coordinates.y),
      z: Math.floor(input.coordinates.z),
    };

    const list = this.locationsByResource.get(resource) ?? [];

    // Deduplicate clusters within 24 blocks for the same resource+biome+dimension
    const existing = list.find((loc) => {
      if (loc.dimension !== dimension || loc.biome !== biome) return false;
      const dx = loc.coordinates.x - coords.x;
      const dy = loc.coordinates.y - coords.y;
      const dz = loc.coordinates.z - coords.z;
      return Math.sqrt(dx * dx + dy * dy + dz * dz) <= 24;
    });

    if (existing) {
      let changed = false;
      if (existing.status === 'exhausted' || existing.status === 'failed') {
        // Leave failed/exhausted spots untouched unless far enough away
        return existing;
      }
      if (input.estimatedQuantity !== undefined && input.estimatedQuantity > (existing.estimatedQuantity ?? 0)) {
        existing.estimatedQuantity = input.estimatedQuantity;
        changed = true;
      }
      if (input.landmark && !existing.landmark) {
        existing.landmark = input.landmark;
        changed = true;
      }
      if (input.visited && !existing.visited) {
        existing.visited = true;
        existing.lastVisited = new Date().toISOString();
        changed = true;
      }
      if (changed) this.emit();
      return existing;
    }

    const entry: BiomeResourceLocation = {
      id: randomUUID(),
      resource,
      biome,
      dimension,
      coordinates: coords,
      landmark: input.landmark,
      estimatedQuantity: input.estimatedQuantity,
      visited: Boolean(input.visited),
      accessible: true,
      status: 'known',
      lastVisited: input.visited ? new Date().toISOString() : null,
      collectionHistory: [],
    };
    list.push(entry);
    // Keep up to 24 clusters per resource, preferring known/recent ones
    if (list.length > 24) {
      list.sort((a, b) => {
        if (a.status === 'known' && b.status !== 'known') return -1;
        if (a.status !== 'known' && b.status === 'known') return 1;
        return (b.estimatedQuantity ?? 0) - (a.estimatedQuantity ?? 0);
      });
      list.length = 24;
    }
    this.locationsByResource.set(resource, list);
    this.emit();
    return entry;
  }

  findNearestKnownLocation(
    resource: string,
    fromPos: Vec3Dto,
    dimension = 'overworld'
  ): BiomeResourceLocation | null {
    const cleanRes = normalizeResourceKey(resource);
    const dim = normalizeDimensionName(dimension);
    const affinities = getPreferredBiomesForResource(cleanRes);
    const list = (this.locationsByResource.get(cleanRes) ?? []).filter(
      (loc) => loc.dimension === dim && loc.status === 'known' && loc.accessible
    );
    if (list.length === 0) return null;

    const sorted = [...list].sort((a, b) => {
      const da = Math.hypot(
        a.coordinates.x - fromPos.x,
        a.coordinates.y - fromPos.y,
        a.coordinates.z - fromPos.z
      );
      const db = Math.hypot(
        b.coordinates.x - fromPos.x,
        b.coordinates.y - fromPos.y,
        b.coordinates.z - fromPos.z
      );
      const aAff = affinities.includes(a.biome) ? 0 : 120;
      const bAff = affinities.includes(b.biome) ? 0 : 120;
      return da + aAff - (db + bAff);
    });

    return sorted[0] ?? null;
  }

  findBestKnownBiomeForResources(
    resources: string[],
    fromPos: Vec3Dto,
    dimension = 'overworld'
  ): { biome: string; anchor: Vec3Dto; matchingResources: string[] } | null {
    const dim = normalizeDimensionName(dimension);
    const byBiome = new Map<string, { anchor: Vec3Dto; resources: Set<string>; dist: number }>();

    for (const raw of resources) {
      const clean = normalizeResourceKey(raw);
      const list = (this.locationsByResource.get(clean) ?? []).filter(
        (loc) => loc.dimension === dim && loc.status === 'known' && loc.accessible
      );
      for (const loc of list) {
        const dist = Math.hypot(
          loc.coordinates.x - fromPos.x,
          loc.coordinates.y - fromPos.y,
          loc.coordinates.z - fromPos.z
        );
        const cur = byBiome.get(loc.biome);
        if (!cur) {
          byBiome.set(loc.biome, {
            anchor: { ...loc.coordinates },
            resources: new Set([clean]),
            dist,
          });
        } else {
          cur.resources.add(clean);
          if (dist < cur.dist) {
            cur.anchor = { ...loc.coordinates };
            cur.dist = dist;
          }
        }
      }
    }

    if (byBiome.size === 0) return null;
    const ranked = Array.from(byBiome.entries()).sort((a, b) => {
      // Strongly prefer closer biomes, with bonus for multiple co-located resources
      const scoreA = a[1].dist - a[1].resources.size * 45;
      const scoreB = b[1].dist - b[1].resources.size * 45;
      return scoreA - scoreB;
    });

    const [biome, info] = ranked[0];
    return {
      biome,
      anchor: info.anchor,
      matchingResources: Array.from(info.resources),
    };
  }

  markLocationStatus(
    locationId: string,
    status: 'known' | 'exhausted' | 'inaccessible' | 'failed',
    note?: string
  ): void {
    for (const list of this.locationsByResource.values()) {
      const loc = list.find((l) => l.id === locationId);
      if (!loc) continue;
      loc.status = status;
      loc.accessible = status === 'known';
      loc.lastVisited = new Date().toISOString();
      if (note) {
        loc.collectionHistory.push({
          timestamp: Date.now(),
          collected: 0,
          note,
        });
      }
      this.emit();
      return;
    }
  }

  recordCollectionAtLocation(locationId: string, collected: number, note?: string): void {
    for (const list of this.locationsByResource.values()) {
      const loc = list.find((l) => l.id === locationId);
      if (!loc) continue;
      loc.visited = true;
      loc.lastVisited = new Date().toISOString();
      loc.collectionHistory.push({
        timestamp: Date.now(),
        collected,
        note,
      });
      if (loc.collectionHistory.length > 20) {
        loc.collectionHistory.shift();
      }
      if (typeof loc.estimatedQuantity === 'number') {
        loc.estimatedQuantity = Math.max(0, loc.estimatedQuantity - collected);
        if (loc.estimatedQuantity === 0 && collected > 0) {
          loc.status = 'exhausted';
          loc.accessible = false;
        }
      }
      this.emit();
      return;
    }
  }

  /**
   * Scans real loaded blocks around the bot and records observed natural resource clusters
   * together with their real biome and dimension.
   */
  observeSurroundings(bot: Bot | null, maxDistance = 40): number {
    if (!bot || !bot.entity) return 0;
    const version = bot.version || '1.20.1';
    const mapper = new BlockMapping(version);
    const mcData = minecraftData(version);
    const dimension = normalizeDimensionName((bot.game as any)?.dimension);
    let recorded = 0;

    for (const resource of TRACKED_SCAN_RESOURCES) {
      const ids = mapper.resolveBlockIds(resource);
      if (ids.length === 0) continue;
      let found: Array<{ x: number; y: number; z: number }>;
      try {
        found = bot.findBlocks({ matching: ids, maxDistance, count: 12 });
      } catch {
        continue;
      }
      if (found.length === 0) continue;

      // Group nearby detections by biome name
      const byBiome = new Map<string, { anchor: { x: number; y: number; z: number }; count: number }>();
      for (const pos of found) {
        const blk = bot.blockAt(pos as any);
        if (!blk) continue;
        // Skip leaf/unconnected false hits, normalize legacy names where needed
        const rawBiome = blk.biome?.name || (mcData?.biomes?.[blk.biome?.id as number]?.name) || 'plains';
        const biome = normalizeBiomeName(rawBiome);
        const cur = byBiome.get(biome);
        if (!cur) {
          byBiome.set(biome, { anchor: { x: pos.x, y: pos.y, z: pos.z }, count: 1 });
        } else {
          cur.count++;
        }
      }

      for (const [biome, info] of byBiome.entries()) {
        const prevCount = this.locationsByResource.get(resource)?.length ?? 0;
        this.recordDiscovery({
          resource,
          biome,
          dimension,
          coordinates: info.anchor,
          landmark: `${biome} ${resource.replace(/_/g, ' ')} deposit`,
          estimatedQuantity: Math.max(info.count * 4, 8),
        });
        const newCount = this.locationsByResource.get(resource)?.length ?? 0;
        if (newCount > prevCount) recorded++;
      }
    }

    return recorded;
  }

  clear(): void {
    this.locationsByResource.clear();
    this.emit();
  }
}
