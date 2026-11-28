import type { Bot } from 'mineflayer';
import type { EntitySnapshot } from '../../../shared/types/index.ts';
import { EntityMapping } from '../version/entityMapping.ts';

export class EntityTracker {
  private readonly mapper = new EntityMapping();

  getNearbyEntities(bot: Bot | null, maxDistance = 64): EntitySnapshot[] {
    if (!bot || !bot.entity) return [];
    const botPos = bot.entity.position;
    const snapshots: EntitySnapshot[] = [];

    for (const entity of Object.values(bot.entities)) {
      if (!entity || entity === bot.entity || !entity.position) continue;
      const dist = botPos.distanceTo(entity.position);
      if (dist > maxDistance) continue;

      const category = this.mapper.classifyEntity(entity);
      const { health, maxHealth } = this.mapper.extractHealth(entity as unknown as Record<string, unknown>);
      const name =
        entity.type === 'player'
          ? entity.username || entity.name || `Player#${entity.id}`
          : entity.name || entity.displayName || entity.type || `Entity#${entity.id}`;

      snapshots.push({
        id: entity.id,
        uuid: entity.uuid,
        name,
        displayName: entity.displayName || name,
        type: entity.type || 'unknown',
        category,
        position: {
          x: Math.round(entity.position.x * 100) / 100,
          y: Math.round(entity.position.y * 100) / 100,
          z: Math.round(entity.position.z * 100) / 100,
        },
        velocity: {
          x: Math.round((entity.velocity?.x ?? 0) * 100) / 100,
          y: Math.round((entity.velocity?.y ?? 0) * 100) / 100,
          z: Math.round((entity.velocity?.z ?? 0) * 100) / 100,
        },
        yaw: entity.yaw ?? 0,
        pitch: entity.pitch ?? 0,
        distance: Math.round(dist * 10) / 10,
        health,
        maxHealth,
        isOnFire: Boolean((entity as any).onFire),
        heldItem: entity.heldItem?.name ?? null,
      });
    }

    snapshots.sort((a, b) => a.distance - b.distance);
    return snapshots;
  }

  inspectEntity(bot: Bot | null, entityId: number): EntitySnapshot | null {
    const all = this.getNearbyEntities(bot, 128);
    return all.find((e) => e.id === entityId) ?? null;
  }
}
