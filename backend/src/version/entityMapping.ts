import { HOSTILE_MOBS } from '../../../shared/constants/minecraft.ts';
import type { EntityCategory } from '../../../shared/types/index.ts';

const PASSIVE_MOBS = new Set([
  'cow',
  'pig',
  'sheep',
  'chicken',
  'rabbit',
  'horse',
  'donkey',
  'mule',
  'wolf',
  'cat',
  'ocelot',
  'fox',
  'bee',
  'llama',
  'goat',
  'frog',
  'axolotl',
  'squid',
  'glow_squid',
  'cod',
  'salmon',
  'turtle',
  'mooshroom',
  'sniffer',
  'camel',
  'armadillo',
]);

const VEHICLES = new Set([
  'boat',
  'chest_boat',
  'minecart',
  'chest_minecart',
  'furnace_minecart',
  'hopper_minecart',
  'tnt_minecart',
]);

const PROJECTILES = new Set([
  'arrow',
  'spectral_arrow',
  'trident',
  'snowball',
  'egg',
  'fireball',
  'small_fireball',
  'ender_pearl',
  'potion',
  'experience_bottle',
  'fishing_bobber',
]);

export class EntityMapping {
  classifyEntity(entity: { type?: string; name?: string; mobType?: string; displayName?: string }): EntityCategory {
    const rawType = (entity.type || '').toLowerCase();
    const rawName = (entity.name || entity.displayName || '').toLowerCase().replace(/^minecraft:/, '');

    if (rawType === 'player') return 'player';
    if (rawName === 'item' || rawType === 'object' && rawName.includes('item')) return 'item';
    if (rawName === 'villager' || rawName === 'wandering_trader') return 'villager';
    if (HOSTILE_MOBS.has(rawName) || rawType === 'hostile') return 'hostile';
    if (PASSIVE_MOBS.has(rawName) || rawType === 'passive' || rawType === 'animal') return 'passive';
    if (PROJECTILES.has(rawName) || rawType === 'projectile') return 'projectile';
    if (VEHICLES.has(rawName) || rawName.includes('boat') || rawName.includes('minecart')) return 'vehicle';

    // Mineflayer older versions classify many mobs as 'mob'
    if (rawType === 'mob') {
      if (HOSTILE_MOBS.has(rawName)) return 'hostile';
      return 'passive';
    }
    return 'other';
  }

  extractHealth(entity: Record<string, unknown>): { health: number | null; maxHealth: number | null } {
    if (typeof entity.health === 'number' && Number.isFinite(entity.health)) {
      return {
        health: Math.round(entity.health * 10) / 10,
        maxHealth: typeof entity.maxHealth === 'number' ? entity.maxHealth : 20,
      };
    }
    // Version-varying metadata index fallback (1.17+ LivingEntity health is index 9; 1.14-1.16 is 8; 1.10-1.13 is 7; 1.8 is 6)
    const metadata = entity.metadata;
    if (Array.isArray(metadata)) {
      for (const idx of [9, 8, 7, 6]) {
        const val = metadata[idx];
        if (typeof val === 'number' && val > 0 && val <= 1024 && !Number.isInteger(val * 1000000) === false) {
          // Only trust float health values if within normal mob HP bounds
          if (val <= 200) {
            return { health: Math.round(val * 10) / 10, maxHealth: null };
          }
        }
      }
    }
    return { health: null, maxHealth: null };
  }
}
