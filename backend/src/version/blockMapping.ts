import minecraftData from 'minecraft-data';
import { compareVersions } from './featureSupport.ts';

const LEGACY_TO_MODERN_BLOCKS: Record<string, string[]> = {
  grass_block: ['grass_block', 'grass'],
  oak_log: ['oak_log', 'log'],
  spruce_log: ['spruce_log', 'log'],
  birch_log: ['birch_log', 'log'],
  oak_planks: ['oak_planks', 'planks'],
  oak_leaves: ['oak_leaves', 'leaves'],
  oak_door: ['oak_door', 'wooden_door'],
  crafting_table: ['crafting_table'],
  furnace: ['furnace', 'lit_furnace'],
  chest: ['chest', 'trapped_chest'],
  coal_ore: ['coal_ore', 'deepslate_coal_ore'],
  iron_ore: ['iron_ore', 'deepslate_iron_ore'],
  gold_ore: ['gold_ore', 'deepslate_gold_ore'],
  diamond_ore: ['diamond_ore', 'deepslate_diamond_ore'],
  emerald_ore: ['emerald_ore', 'deepslate_emerald_ore'],
  redstone_ore: ['redstone_ore', 'deepslate_redstone_ore', 'lit_redstone_ore'],
  lapis_ore: ['lapis_ore', 'deepslate_lapis_ore'],
  copper_ore: ['copper_ore', 'deepslate_copper_ore'],
  ancient_debris: ['ancient_debris'],
  cobblestone: ['cobblestone'],
  stone: ['stone'],
  dirt: ['dirt'],
  water: ['water', 'flowing_water'],
  lava: ['lava', 'flowing_lava'],
};

export class BlockMapping {
  private mcData: ReturnType<typeof minecraftData> | null;
  public readonly version: string;

  constructor(version: string) {
    this.version = version;
    this.mcData = minecraftData(version) ?? null;
  }

  resolveBlockIds(canonicalName: string): number[] {
    if (!this.mcData) return [];
    const clean = canonicalName.replace(/^minecraft:/, '').toLowerCase();
    const candidates = LEGACY_TO_MODERN_BLOCKS[clean] ?? [clean];
    const ids = new Set<number>();

    for (const candidate of candidates) {
      const block = this.mcData.blocksByName[candidate];
      if (block) {
        ids.add(block.id);
      }
    }

    // Fallback fuzzy match for wood variants or ore variants
    if (ids.size === 0) {
      for (const [name, blk] of Object.entries(this.mcData.blocksByName)) {
        if (name === clean || name.endsWith(`_${clean}`) || (clean === 'log' && name.endsWith('_log'))) {
          ids.add(blk.id);
        }
      }
    }

    return Array.from(ids);
  }

  getTreeLogIds(): number[] {
    if (!this.mcData) return [];
    const ids: number[] = [];
    for (const [name, blk] of Object.entries(this.mcData.blocksByName)) {
      if (
        name === 'log' ||
        name === 'log2' ||
        (name.endsWith('_log') && !name.startsWith('stripped_'))
      ) {
        ids.push(blk.id);
      }
    }
    return ids;
  }

  getDoorIds(): number[] {
    if (!this.mcData) return [];
    const ids: number[] = [];
    for (const [name, blk] of Object.entries(this.mcData.blocksByName)) {
      if (name.endsWith('_door') && !name.includes('iron')) {
        ids.push(blk.id);
      }
    }
    return ids;
  }

  isHazardBlock(blockName: string): boolean {
    const clean = blockName.replace(/^minecraft:/, '');
    return (
      clean === 'lava' ||
      clean === 'flowing_lava' ||
      clean === 'fire' ||
      clean === 'soul_fire' ||
      clean === 'magma_block' ||
      clean === 'cactus' ||
      clean === 'sweet_berry_bush' ||
      clean === 'wither_rose'
    );
  }

  usesPreFlattening(): boolean {
    return compareVersions(this.version, '1.13') < 0;
  }
}
