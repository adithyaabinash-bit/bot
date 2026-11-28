import minecraftData from 'minecraft-data';
import { FOOD_ITEMS } from '../../../shared/constants/minecraft.ts';

const ARMOR_TIER_SCORE: Record<string, number> = {
  netherite: 60,
  diamond: 50,
  iron: 35,
  chainmail: 28,
  golden: 22,
  gold: 22,
  turtle: 25,
  leather: 15,
};

const WEAPON_TIER_SCORE: Record<string, number> = {
  netherite: 60,
  diamond: 50,
  iron: 38,
  stone: 26,
  golden: 18,
  gold: 18,
  wooden: 12,
  wood: 12,
};

export class ItemMapping {
  private mcData: ReturnType<typeof minecraftData> | null;
  public readonly version: string;

  constructor(version: string) {
    this.version = version;
    this.mcData = minecraftData(version) ?? null;
  }

  resolveItemId(canonicalName: string): number | null {
    if (!this.mcData) return null;
    const clean = canonicalName.replace(/^minecraft:/, '').toLowerCase();
    const direct = this.mcData.itemsByName[clean];
    if (direct) return direct.id;

    // Legacy aliases (e.g. wooden_sword vs wood_sword, golden_apple, oak_planks vs planks)
    const aliases: Record<string, string[]> = {
      oak_planks: ['planks'],
      oak_log: ['log'],
      crafting_table: ['crafting_table'],
      wooden_pickaxe: ['wood_pickaxe'],
      wooden_sword: ['wood_sword'],
      wooden_axe: ['wood_axe'],
      golden_sword: ['gold_sword'],
      golden_pickaxe: ['gold_pickaxe'],
      cooked_beef: ['cooked_beef', 'steak'],
    };

    for (const alias of aliases[clean] ?? []) {
      const found = this.mcData.itemsByName[alias];
      if (found) return found.id;
    }

    return null;
  }

  getArmorScore(itemName: string): { slot: 'head' | 'torso' | 'legs' | 'feet' | null; score: number } {
    const clean = itemName.replace(/^minecraft:/, '').toLowerCase();
    let slot: 'head' | 'torso' | 'legs' | 'feet' | null = null;
    if (clean.endsWith('_helmet') || clean === 'turtle_helmet') slot = 'head';
    else if (clean.endsWith('_chestplate')) slot = 'torso';
    else if (clean.endsWith('_leggings')) slot = 'legs';
    else if (clean.endsWith('_boots')) slot = 'feet';
    if (!slot) return { slot: null, score: 0 };

    const tier = clean.split('_')[0] ?? '';
    return { slot, score: ARMOR_TIER_SCORE[tier] ?? 10 };
  }

  getWeaponScore(itemName: string, preference: 'sword' | 'axe' | 'any' = 'sword'): number {
    const clean = itemName.replace(/^minecraft:/, '').toLowerCase();
    const isSword = clean.endsWith('_sword');
    const isAxe = clean.endsWith('_axe');
    if (!isSword && !isAxe) return 0;

    const tier = clean.split('_')[0] ?? '';
    const base = WEAPON_TIER_SCORE[tier] ?? 8;
    if (preference === 'sword') return base + (isSword ? 15 : 5);
    if (preference === 'axe') return base + (isAxe ? 15 : 5);
    return base + (isSword ? 10 : 8);
  }

  isFood(itemName: string): boolean {
    const clean = itemName.replace(/^minecraft:/, '').toLowerCase();
    if (FOOD_ITEMS.has(clean)) return true;
    if (this.mcData?.foodsByName && this.mcData.foodsByName[clean]) return true;
    return false;
  }

  getScaffoldingItemNames(): string[] {
    if (!this.mcData) return ['cobblestone', 'dirt'];
    const preferred = ['cobblestone', 'dirt', 'netherrack', 'stone', 'deepslate', 'oak_planks', 'planks'];
    return preferred.filter((name) => Boolean(this.mcData?.itemsByName[name]));
  }
}
