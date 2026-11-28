import type { Bot } from 'mineflayer';
import type { CombatPolicy } from '../../../shared/types/index.ts';
import { EntityMapping } from '../version/entityMapping.ts';
import { ProtocolAdapter } from '../version/protocolAdapter.ts';
import { InventoryManager } from '../inventory/inventoryManager.ts';
import { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import { logger } from '../utils/logger.ts';

export const DEFAULT_COMBAT_POLICY: CombatPolicy = {
  enabled: false,
  autoDefendPlayer: false,
  attackHostiles: true,
  maxEngageDistance: 12,
  retreatHealthThreshold: 7,
  autoEatThreshold: 14,
  preferredWeapon: 'sword',
  protectUsername: null,
};

export class CombatSystem {
  private policy: CombatPolicy = { ...DEFAULT_COMBAT_POLICY };
  private entityMapper = new EntityMapping();
  private loopTimer: NodeJS.Timeout | null = null;
  private tickBusy = false;
  private lastAttackAt = 0;
  private activeTargetId: number | null = null;

  getPolicy(): CombatPolicy {
    return { ...this.policy };
  }

  updatePolicy(partial: Partial<CombatPolicy>): CombatPolicy {
    this.policy = { ...this.policy, ...partial };
    return this.getPolicy();
  }

  startLoop(bot: Bot, pathfinder: PathfindingEngine, inventory: InventoryManager): void {
    this.stopLoop();
    const adapter = new ProtocolAdapter(bot.version || '1.20.1');
    const cooldownMs = adapter.getPhysicsProfile().attackCooldownMs;

    this.loopTimer = setInterval(async () => {
      const alive = (bot as unknown as { isAlive?: boolean }).isAlive;
      if (
        !this.policy.enabled ||
        !bot.entity ||
        alive === false ||
        (typeof bot.health === 'number' && bot.health <= 0) ||
        this.tickBusy
      ) {
        return;
      }
      this.tickBusy = true;

      try {
        // 1. Auto-eat when food is below threshold (skip while opening container or actively digging)
        if (typeof bot.food === 'number' && bot.food <= this.policy.autoEatThreshold && !bot.currentWindow && !bot.targetDigBlock) {
          await inventory.eatBestFood(bot).catch(() => undefined);
        }

        // 2. Retreat if health is critically low (pick an angle outside restricted zones)
        if (typeof bot.health === 'number' && bot.health <= this.policy.retreatHealthThreshold) {
          const threat = this.findNearestHostile(bot, this.policy.maxEngageDistance);
          if (threat) {
            const baseAngle = Math.atan2(
              bot.entity.position.z - threat.position.z,
              bot.entity.position.x - threat.position.x
            );
            const angles = [0, 0.78, -0.78, 1.57, -1.57, 2.35, -2.35, Math.PI];
            let retreatTarget: { x: number; z: number } | null = null;
            for (const off of angles) {
              const rx = bot.entity.position.x + Math.cos(baseAngle + off) * 8;
              const rz = bot.entity.position.z + Math.sin(baseAngle + off) * 8;
              if (!pathfinder.isPoseRestricted({ x: rx, y: bot.entity.position.y, z: rz })) {
                retreatTarget = { x: rx, z: rz };
                break;
              }
            }
            if (retreatTarget) {
              logger.warn('Combat', `Health low (${bot.health.toFixed(1)} HP), retreating from ${threat.name}`);
              try {
                await pathfinder.gotoCoordinates(retreatTarget.x, bot.entity.position.y, retreatTarget.z, 2);
              } catch {
                // ignore retreat navigation failure
              }
            }
          }
          return;
        }

        // 3. Find hostile target near self or protected player
        let anchorPos = bot.entity.position;
        if (this.policy.autoDefendPlayer && this.policy.protectUsername) {
          const protectedPlayer = bot.players[this.policy.protectUsername]?.entity;
          if (protectedPlayer) anchorPos = protectedPlayer.position;
        }

        if (!this.policy.attackHostiles) return;

        const target = this.findNearestHostile(bot, this.policy.maxEngageDistance, anchorPos);
        if (!target) {
          this.activeTargetId = null;
          return;
        }

        this.activeTargetId = target.id;
        const dist = bot.entity.position.distanceTo(target.position);

        // Avoid chasing targets into restricted zones and avoid hijacking active tasks unless close
        const pfActive = pathfinder.getState().active && pathfinder.getFollowingEntityId() !== target.id;
        if (dist > 3.2) {
          if ((!pfActive || dist <= 5.5) && !pathfinder.isPoseRestricted(target.position)) {
            pathfinder.followEntity(target.id, 2);
          }
        } else if (Date.now() - this.lastAttackAt >= cooldownMs) {
          await inventory.equipBestWeapon(bot, this.policy.preferredWeapon);
          await bot.lookAt(target.position.offset(0, (target.height || 1.6) * 0.75, 0), true);
          bot.attack(target);
          this.lastAttackAt = Date.now();
        }
      } catch (err) {
        logger.debug('Combat', `Combat tick skipped: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.tickBusy = false;
      }
    }, 350);
  }

  stopLoop(): void {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    this.activeTargetId = null;
  }

  async attackEntityById(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    entityId: number
  ): Promise<{ attacked: boolean; targetName: string; distance: number }> {
    const entity = bot.entities[entityId];
    if (!entity || !entity.position) {
      throw new Error(`Entity #${entityId} is no longer present or visible`);
    }

    await inventory.equipBestArmor(bot);
    await inventory.equipBestWeapon(bot, this.policy.preferredWeapon);

    const dist = bot.entity.position.distanceTo(entity.position);
    if (dist > 3.5) {
      await pathfinder.gotoCoordinates(entity.position.x, entity.position.y, entity.position.z, 2);
    }

    const refreshed = bot.entities[entityId];
    if (!refreshed) {
      throw new Error(`Entity #${entityId} disappeared before engagement`);
    }

    await bot.lookAt(refreshed.position.offset(0, (refreshed.height || 1.6) * 0.75, 0), true);
    bot.attack(refreshed);
    this.lastAttackAt = Date.now();

    return {
      attacked: true,
      targetName: refreshed.username || refreshed.name || `Entity#${entityId}`,
      distance: Math.round(bot.entity.position.distanceTo(refreshed.position) * 10) / 10,
    };
  }

  getActiveTargetId(): number | null {
    return this.activeTargetId;
  }

  private findNearestHostile(bot: Bot, maxDist: number, anchor = bot.entity.position): any | null {
    let best: any = null;
    let bestDist = maxDist;

    for (const ent of Object.values(bot.entities)) {
      if (!ent || ent === bot.entity || !ent.position) continue;
      const cat = this.entityMapper.classifyEntity(ent);
      if (cat !== 'hostile') continue;
      const d = anchor.distanceTo(ent.position);
      if (d <= bestDist) {
        best = ent;
        bestDist = d;
      }
    }
    return best;
  }
}
