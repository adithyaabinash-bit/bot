import type { Bot } from 'mineflayer';
import pathfinderPkg from 'mineflayer-pathfinder';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import type { PathfindingPolicy, PathfindingState, Vec3 as Vec3Dto } from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';
import { ItemMapping } from '../version/itemMapping.ts';
import type { RestrictedZoneManager } from '../world/restrictedZones.ts';

const { pathfinder, Movements, goals } = pathfinderPkg;

export const DEFAULT_PATHFINDING_POLICY: PathfindingPolicy = {
  allowSprinting: true,
  allowParkour: true,
  canDig: true,
  canOpenDoors: true,
  allow1by1towers: true,
  avoidLava: true,
  avoidWater: false,
  maxDropDown: 4,
  scaffoldingBlocks: ['cobblestone', 'dirt', 'oak_planks', 'netherrack'],
  autoRecoverStuck: true,
  stuckTimeoutMs: 2500,
  maxRecoveryAttempts: 3,
  thinkTimeoutMs: 4000,
  tickTimeoutMs: 35,
};

interface ActiveGoalTracker {
  kind: 'coords' | 'follow';
  x?: number;
  y?: number;
  z?: number;
  range?: number;
  entityId?: number;
  distance?: number;
}

export class PathfindingEngine {
  private bot: Bot | null = null;
  private policy: PathfindingPolicy = { ...DEFAULT_PATHFINDING_POLICY };
  private state: PathfindingState = {
    active: false,
    status: 'idle',
    goalDescription: null,
    target: null,
    waypoints: [],
    currentWaypointIndex: 0,
    distanceRemaining: 0,
    estimatedTimeMs: 0,
    recoveryAttempts: 0,
    totalRecoveries: 0,
    lastRecoveryAction: null,
    lastFailureReason: null,
    policy: { ...DEFAULT_PATHFINDING_POLICY },
  };
  private followingEntityId: number | null = null;
  private activeGoal: ActiveGoalTracker | null = null;
  private stuckMonitorTimer: NodeJS.Timeout | null = null;
  private zoneGuardTimer: NodeJS.Timeout | null = null;
  private lastProgressPos: Vec3Dto | null = null;
  private restrictedZones: RestrictedZoneManager | null = null;
  private manualControlActive = false;
  private lastZoneGuardLogAt = 0;

  setRestrictedZoneManager(manager: RestrictedZoneManager): void {
    this.restrictedZones = manager;
    this.applyMovements(this.shouldPreferSurfaceForActiveGoal());
  }

  setManualControlActive(active: boolean): void {
    this.manualControlActive = active;
  }

  isRestricted(pos: Vec3Dto | { x: number; y: number; z: number } | null | undefined): boolean {
    if (!this.restrictedZones || !pos) return false;
    return this.restrictedZones.isRestricted(pos);
  }

  isPoseRestricted(pos: Vec3Dto | { x: number; y: number; z: number } | null | undefined): boolean {
    if (!this.restrictedZones || !pos) return false;
    const bx = Math.floor(pos.x);
    const by = Math.floor(pos.y);
    const bz = Math.floor(pos.z);
    return (
      this.restrictedZones.isRestricted({ x: bx, y: by, z: bz }) ||
      this.restrictedZones.isRestricted({ x: bx, y: by + 1, z: bz })
    );
  }

  private hasUnrestrictedApproach(x: number, y: number, z: number, range: number): boolean {
    if (!this.restrictedZones) return true;
    const rz = this.restrictedZones;
    if (range <= 0) {
      return !this.isPoseRestricted({ x, y, z });
    }
    const r = Math.ceil(range);
    const rSq = range * range + 0.01;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx * dx + dy * dy + dz * dz > rSq) continue;
          const cx = x + dx;
          const cy = y + dy;
          const cz = z + dz;
          if (!rz.isRestricted({ x: cx, y: cy, z: cz }) && !rz.isRestricted({ x: cx, y: cy + 1, z: cz })) {
            return true;
          }
        }
      }
    }
    return false;
  }

  refreshMovements(): void {
    this.applyMovements(this.shouldPreferSurfaceForActiveGoal());
    // If the bot is currently navigating through a newly created restricted zone, immediately reroute
    if (this.bot && this.activeGoal && this.restrictedZones && this.restrictedZones.listZones().length > 0) {
      const rz = this.restrictedZones;
      const intersectsPath = this.state.waypoints.some(
        (wp) => rz.isRestricted(wp) || rz.isRestricted({ x: wp.x, y: wp.y + 1, z: wp.z })
      );
      const targetBlocked =
        this.activeGoal.kind === 'coords' &&
        !this.hasUnrestrictedApproach(
          this.activeGoal.x ?? 0,
          this.activeGoal.y ?? 64,
          this.activeGoal.z ?? 0,
          this.activeGoal.range ?? 1
        );

      if (targetBlocked) {
        this.stop();
        return;
      }

      if (intersectsPath) {
        if (this.activeGoal.kind === 'coords') {
          this.recoveryInterruptFlag = true;
          try {
            this.bot.pathfinder?.setGoal(null);
          } catch {
            // ignore
          }
        } else if (this.activeGoal.kind === 'follow' && this.activeGoal.entityId !== undefined) {
          const targetEnt = this.bot.entities[this.activeGoal.entityId];
          if (targetEnt) {
            this.bot.pathfinder.setGoal(new goals.GoalFollow(targetEnt, this.activeGoal.distance ?? 3), true);
          }
        }
      }
    }
  }
  private lastProgressAt = 0;
  private recovering = false;
  private recoveryInterruptFlag = false;
  private avoidedCoords = new Map<string, number>(); // "x,y,z" -> expiresAt

  attach(bot: Bot): void {
    this.detach();
    this.bot = bot;

    if (!bot.pathfinder) {
      bot.loadPlugin(pathfinder);
    }

    bot.pathfinder.bestHarvestTool = (block) => this.selectBestHarvestTool(bot, block);

    this.applyMovements(this.shouldPreferSurfaceForActiveGoal());

    bot.on('path_update', this.onPathUpdate);
    bot.on('goal_reached', this.onGoalReached);
    bot.on('path_reset', this.onPathReset);
    bot.on('path_stop', this.onPathStop);

    this.stuckMonitorTimer = setInterval(() => {
      void this.checkStuckAndRecover();
    }, 500);
    this.zoneGuardTimer = setInterval(() => {
      this.enforceRestrictedZoneGuard();
    }, 150);
  }

  detach(): void {
    if (this.stuckMonitorTimer) {
      clearInterval(this.stuckMonitorTimer);
      this.stuckMonitorTimer = null;
    }
    if (this.zoneGuardTimer) {
      clearInterval(this.zoneGuardTimer);
      this.zoneGuardTimer = null;
    }
    if (this.bot) {
      this.bot.removeListener('path_update', this.onPathUpdate);
      this.bot.removeListener('goal_reached', this.onGoalReached);
      this.bot.removeListener('path_reset', this.onPathReset);
      this.bot.removeListener('path_stop', this.onPathStop);
      try {
        this.bot.pathfinder?.stop();
      } catch {
        // ignore
      }
      this.bot = null;
    }
    this.followingEntityId = null;
    this.activeGoal = null;
    this.lastProgressPos = null;
    this.lastProgressAt = 0;
    this.recovering = false;
    this.recoveryInterruptFlag = false;
    this.avoidedCoords.clear();
    this.updateState({
      active: false,
      status: 'idle',
      goalDescription: null,
      target: null,
      waypoints: [],
      distanceRemaining: 0,
      estimatedTimeMs: 0,
      recoveryAttempts: 0,
    });
  }

  getState(): PathfindingState {
    return { ...this.state, policy: { ...this.policy } };
  }

  /**
   * Selects the fastest appropriate tool in inventory for breaking `block`.
   * Unlike mineflayer-pathfinder's default implementation, this uses bare-hand
   * digTime as the baseline so unrelated tools/items are never chosen, and reads
   * modern `item.enchants` (1.20.5+ / 26.3 data components) when computing speed.
   */
  selectBestHarvestTool(bot: Bot, block: Parameters<NonNullable<Bot['pathfinder']>['bestHarvestTool']>[0]): ReturnType<NonNullable<Bot['pathfinder']>['bestHarvestTool']> {
    if (!block || typeof block.digTime !== 'function') return null;

    const availableTools = bot.inventory?.items?.() ?? [];
    const effects = bot.entity?.effects ?? {};
    const handDigTime = block.digTime(null, false, false, false, [], effects);

    let fastest = handDigTime;
    let bestTool: ReturnType<NonNullable<Bot['pathfinder']>['bestHarvestTool']> = null;
    let bestCanHarvest = false;

    const harvestTools = (block as unknown as { harvestTools?: Record<number, boolean> }).harvestTools;
    const requiresHarvestTool = Boolean(harvestTools && Object.keys(harvestTools).length > 0);

    for (const tool of availableTools) {
      if (!tool) continue;
      const enchants = Array.isArray((tool as unknown as { enchants?: unknown[] }).enchants)
        ? ((tool as unknown as { enchants: Array<{ name: string; lvl: number }> }).enchants)
        : [];
      const digTime = block.digTime(tool.type, false, false, false, enchants, effects);
      if (digTime >= handDigTime) continue;

      const canHarvest = !requiresHarvestTool || Boolean(harvestTools?.[tool.type]);

      // Prefer tools that can actually harvest the block; otherwise pick strictly faster digTime
      if ((canHarvest && !bestCanHarvest) || (canHarvest === bestCanHarvest && digTime < fastest)) {
        fastest = digTime;
        bestTool = tool;
        bestCanHarvest = canHarvest;
      }
    }

    return bestTool;
  }

  setPolicy(partial: Partial<PathfindingPolicy>): PathfindingPolicy {
    this.policy = {
      ...this.policy,
      ...partial,
      stuckTimeoutMs:
        partial.stuckTimeoutMs !== undefined
          ? Math.max(1200, Math.min(15000, Number(partial.stuckTimeoutMs) || 2500))
          : this.policy.stuckTimeoutMs,
      maxRecoveryAttempts:
        partial.maxRecoveryAttempts !== undefined
          ? Math.max(1, Math.min(8, Number(partial.maxRecoveryAttempts) || 3))
          : this.policy.maxRecoveryAttempts,
      thinkTimeoutMs:
        partial.thinkTimeoutMs !== undefined
          ? Math.max(1000, Math.min(15000, Number(partial.thinkTimeoutMs) || 4000))
          : this.policy.thinkTimeoutMs,
      tickTimeoutMs:
        partial.tickTimeoutMs !== undefined
          ? Math.max(15, Math.min(60, Number(partial.tickTimeoutMs) || 35))
          : this.policy.tickTimeoutMs,
    };
    this.state.policy = { ...this.policy };
    this.applyMovements(this.shouldPreferSurfaceForActiveGoal());
    this.emitState();
    return { ...this.policy };
  }

  private shouldPreferSurfaceForActiveGoal(): boolean {
    if (!this.activeGoal) return true;
    if (this.activeGoal.kind === 'coords') {
      return !this.isTargetUnderground({
        x: this.activeGoal.x ?? 0,
        y: this.activeGoal.y ?? 64,
        z: this.activeGoal.z ?? 0,
      });
    }
    if (this.activeGoal.kind === 'follow' && this.activeGoal.entityId !== undefined && this.bot) {
      const ent = this.bot.entities[this.activeGoal.entityId];
      if (ent?.position) {
        return !this.isTargetUnderground({
          x: Math.floor(ent.position.x),
          y: Math.floor(ent.position.y),
          z: Math.floor(ent.position.z),
        });
      }
    }
    return true;
  }

  private isTargetUnderground(pos: Vec3Dto): boolean {
    if (!this.bot || typeof this.bot.blockAt !== 'function') return false;
    const feet = this.bot.blockAt(new Vec3(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)));
    const head = this.bot.blockAt(new Vec3(Math.floor(pos.x), Math.floor(pos.y) + 1, Math.floor(pos.z)));
    if (feet?.name === 'cave_air' || head?.name === 'cave_air') return true;
    const sky = head && typeof head.skyLight === 'number'
      ? head.skyLight
      : feet && typeof feet.skyLight === 'number'
      ? feet.skyLight
      : null;
    return sky !== null && sky <= 6;
  }

  private applyMovements(preferSurface = true): void {
    if (!this.bot || !this.bot.version || !this.bot.pathfinder) return;
    try {
      const mcData = minecraftData(this.bot.version);
      const movements = new Movements(this.bot);
      movements.allowSprinting = this.policy.allowSprinting;
      movements.allowParkour = this.policy.allowParkour;
      movements.canDig = this.policy.canDig;
      movements.canOpenDoors = this.policy.canOpenDoors;
      movements.allow1by1towers = this.policy.allow1by1towers;
      movements.maxDropDown = this.policy.maxDropDown;
      movements.dontMineUnderFallingBlock = true;
      movements.dontCreateFlow = true;
      if (preferSurface) {
        // Discourage burrowing into hills/caves when a surface route is available
        movements.digCost = Math.max(movements.digCost, 4);
        movements.placeCost = Math.max(movements.placeCost, 3);
      }
      (movements as unknown as { liquidCost?: number }).liquidCost = this.policy.avoidWater ? 18 : 2;

      // Keep A* per-tick CPU budget strictly bounded so Minecraft keep_alive packets never time out
      this.bot.pathfinder.thinkTimeout = this.policy.thinkTimeoutMs;
      this.bot.pathfinder.tickTimeout = this.policy.tickTimeoutMs;

      if (mcData) {
        if (this.policy.avoidLava) {
          const hazards = [
            'lava',
            'flowing_lava',
            'fire',
            'soul_fire',
            'magma_block',
            'cactus',
            'sweet_berry_bush',
            'wither_rose',
            'campfire',
            'soul_campfire',
            'powder_snow',
          ];
          for (const name of hazards) {
            const blk = mcData.blocksByName[name];
            if (blk) movements.blocksToAvoid.add(blk.id);
          }
        }
        if (this.policy.avoidWater) {
          for (const name of ['water', 'flowing_water']) {
            const blk = mcData.blocksByName[name];
            if (blk) movements.blocksToAvoid.add(blk.id);
          }
        }

        // Scaffolding blocks resolved for this Minecraft version
        const itemMapper = new ItemMapping(this.bot.version);
        const scaffoldIds: number[] = [];
        const names =
          this.policy.scaffoldingBlocks.length > 0
            ? this.policy.scaffoldingBlocks
            : itemMapper.getScaffoldingItemNames();
        for (const name of names) {
          const id = itemMapper.resolveItemId(name);
          if (id !== null) scaffoldIds.push(id);
        }
        if (scaffoldIds.length > 0) {
          movements.scafoldingBlocks = scaffoldIds;
        }
      }

      // Hook temporary stuck-snag coordinate avoidance and permanent restricted zones
      const avoidedSnapshot =
        this.avoidedCoords.size > 0
          ? (() => {
              const now = Date.now();
              for (const [key, exp] of this.avoidedCoords) {
                if (exp <= now) this.avoidedCoords.delete(key);
              }
              return new Set(this.avoidedCoords.keys());
            })()
          : new Set<string>();

      const rz = this.restrictedZones;
      if (rz) {
        movements.exclusionAreasStep.push((block) => {
          if (!block?.position) return 0;
          if (rz.isRestricted(block.position) || rz.isRestricted(block.position.offset(0, 1, 0))) {
            return 1000;
          }
          return 0;
        });
        movements.exclusionAreasBreak.push((block) => {
          if (!block?.position) return 0;
          return rz.isRestricted(block.position) ? 1000 : 0;
        });
        movements.exclusionAreasPlace.push((block) => {
          if (!block?.position) return 0;
          return rz.isRestricted(block.position) ? 1000 : 0;
        });
      }

      if (avoidedSnapshot.size > 0) {
        movements.exclusionAreasStep.push((block) => {
          if (!block?.position) return 0;
          const key = `${Math.floor(block.position.x)},${Math.floor(block.position.y)},${Math.floor(block.position.z)}`;
          return avoidedSnapshot.has(key) ? 80 : 0;
        });
      }

      if (avoidedSnapshot.size > 0 || rz) {
        const baseSafe = movements.safeToBreak.bind(movements);
        movements.safeToBreak = (block) => {
          if (block?.position) {
            if (rz?.isRestricted(block.position)) return false;
            if (avoidedSnapshot.size > 0) {
              const key = `${Math.floor(block.position.x)},${Math.floor(block.position.y)},${Math.floor(block.position.z)}`;
              if (avoidedSnapshot.has(key)) return false;
            }
          }
          return baseSafe(block);
        };
      }

      // Hard neighbor filter so A* (including parkour, diagonals, dropdowns, jump-ups) NEVER generates a move inside a restricted zone
      // and avoids diving into caves when navigating toward surface goals
      const hasZones = Boolean(rz && rz.listZones().length > 0);
      if (hasZones || preferSurface) {
        const botRef = this.bot;
        const origGetNeighbors = (movements as any).getNeighbors.bind(movements);
        (movements as any).getNeighbors = (node: any) => {
          const rawMoves = origGetNeighbors(node);
          let nodeSky = 15;
          if (preferSurface && node && typeof botRef.blockAt === 'function') {
            const nHead = botRef.blockAt(new Vec3(node.x, node.y + 1, node.z));
            const nFeet = botRef.blockAt(new Vec3(node.x, node.y, node.z));
            nodeSky =
              nHead && typeof nHead.skyLight === 'number'
                ? nHead.skyLight
                : nFeet && typeof nFeet.skyLight === 'number'
                ? nFeet.skyLight
                : 15;
          }

          return rawMoves.filter((m: any) => {
            if (hasZones && rz) {
              if (rz.isRestricted({ x: m.x, y: m.y, z: m.z }) || rz.isRestricted({ x: m.x, y: m.y + 1, z: m.z })) {
                return false;
              }
              if (node && m.x !== node.x && m.z !== node.z) {
                if (
                  rz.isRestricted({ x: node.x, y: m.y, z: m.z }) ||
                  rz.isRestricted({ x: node.x, y: m.y + 1, z: m.z }) ||
                  rz.isRestricted({ x: m.x, y: m.y, z: node.z }) ||
                  rz.isRestricted({ x: m.x, y: m.y + 1, z: node.z }) ||
                  rz.isRestricted({ x: node.x, y: node.y, z: m.z }) ||
                  rz.isRestricted({ x: m.x, y: node.y, z: node.z })
                ) {
                  return false;
                }
              }
              if (Array.isArray(m.toBreak)) {
                for (const bp of m.toBreak) {
                  if (rz.isRestricted(bp)) return false;
                }
              }
              if (Array.isArray(m.toPlace)) {
                for (const pp of m.toPlace) {
                  const targetPlace = {
                    x: pp.x + (pp.dx ?? 0),
                    y: pp.y + (pp.dy ?? 0),
                    z: pp.z + (pp.dz ?? 0),
                  };
                  if (rz.isRestricted(pp) || rz.isRestricted(targetPlace)) return false;
                }
              }
            }

            if (preferSurface && typeof botRef.blockAt === 'function') {
              const mFeet = botRef.blockAt(new Vec3(m.x, m.y, m.z));
              const mHead = botRef.blockAt(new Vec3(m.x, m.y + 1, m.z));
              const isCaveAir = mFeet?.name === 'cave_air' || mHead?.name === 'cave_air';
              const mSky =
                mHead && typeof mHead.skyLight === 'number'
                  ? mHead.skyLight
                  : mFeet && typeof mFeet.skyLight === 'number'
                  ? mFeet.skyLight
                  : 15;

              if (nodeSky >= 7) {
                // Never walk from open surface into cave_air, deep dark tunnels, or drop down into cave mouths/pits
                if (isCaveAir || mSky <= 5) {
                  return false;
                }
                if (node && m.y < node.y - 1 && mSky <= 8) {
                  return false;
                }
                if (mSky < 11) {
                  m.cost += (11 - mSky) * 10;
                }
              } else {
                // Bot is currently inside a cave/overhang trying to reach a surface goal: forbid going deeper, prefer exiting toward sky
                if (node && m.y < node.y - 1) return false;
                if (mSky < nodeSky - 1) return false;
                if (mSky < 10) {
                  m.cost += (10 - mSky) * 6;
                }
              }
            }

            return true;
          });
        };
      }

      this.bot.pathfinder.setMovements(movements);
    } catch (err) {
      logger.warn('Pathfinder', `Failed to apply movement policy: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private resetProgressTracking(): void {
    if (this.bot?.entity) {
      const p = this.bot.entity.position;
      this.lastProgressPos = { x: p.x, y: p.y, z: p.z };
    } else {
      this.lastProgressPos = null;
    }
    this.lastProgressAt = Date.now();
  }

  async gotoCoordinates(x: number, y: number, z: number, range = 1): Promise<{ reached: boolean; position: Vec3Dto }> {
    if (!this.bot || !this.bot.entity) {
      throw new Error('Bot is not connected to a Minecraft server');
    }

    const target: Vec3Dto = { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) };
    let currentRange = Math.max(0, Math.floor(range));

    if (this.restrictedZones) {
      const zone = this.restrictedZones.getZoneAt(target) ?? this.restrictedZones.getZoneAt({ x: target.x, y: target.y + 1, z: target.z });
      if (zone && !this.hasUnrestrictedApproach(target.x, target.y, target.z, currentRange)) {
        throw new Error(`Navigation blocked: target (${target.x}, ${target.y}, ${target.z}) is inside restricted zone "${zone.name}"`);
      }
    }

    const preferSurface = !this.isTargetUnderground(target);
    this.applyMovements(preferSurface);
    this.followingEntityId = null;
    const dist = this.bot.entity.position.distanceTo(new Vec3(target.x, target.y, target.z));

    this.activeGoal = { kind: 'coords', x: target.x, y: target.y, z: target.z, range: currentRange };
    this.resetProgressTracking();

    this.updateState({
      active: true,
      status: 'computing',
      goalDescription: `Navigate to (${target.x}, ${target.y}, ${target.z})`,
      target,
      waypoints: [],
      distanceRemaining: Math.round(dist * 10) / 10,
      recoveryAttempts: 0,
      lastFailureReason: null,
    });

    while (true) {
      if (!this.bot || !this.bot.entity) {
        throw new Error('Bot disconnected during navigation');
      }
      const goal =
        currentRange <= 0
          ? new goals.GoalBlock(target.x, target.y, target.z)
          : new goals.GoalNear(target.x, target.y, target.z, currentRange);

      try {
        await this.bot.pathfinder.goto(goal);
        this.activeGoal = null;
        const pos = this.bot.entity.position;
        this.updateState({
          active: false,
          status: 'reached',
          distanceRemaining: 0,
          estimatedTimeMs: 0,
          recoveryAttempts: 0,
        });
        return {
          reached: true,
          position: {
            x: Math.round(pos.x * 100) / 100,
            y: Math.round(pos.y * 100) / 100,
            z: Math.round(pos.z * 100) / 100,
          },
        };
      } catch (err) {
        // If automatic stuck recovery intentionally reset the goal to reroute, continue cleanly!
        if (this.recoveryInterruptFlag && this.activeGoal?.kind === 'coords') {
          this.recoveryInterruptFlag = false;
          currentRange = this.activeGoal.range ?? currentRange;
          this.applyMovements(!this.isTargetUnderground(target));
          this.resetProgressTracking();
          continue;
        }

        this.activeGoal = null;
        const msg = err instanceof Error ? err.message : String(err);
        const status = msg.toLowerCase().includes('no path') ? 'unreachable' : 'blocked';
        this.updateState({
          active: false,
          status,
          lastFailureReason: msg,
        });
        throw new Error(`Navigation to (${target.x}, ${target.y}, ${target.z}) failed: ${msg}`);
      }
    }
  }

  followEntity(entityId: number, distance = 3): { following: boolean; targetName: string } {
    if (!this.bot || !this.bot.entity) {
      throw new Error('Bot is not connected');
    }
    const entity = this.bot.entities[entityId];
    if (!entity) {
      throw new Error(`Entity #${entityId} is not currently visible to the bot`);
    }
    if (this.restrictedZones && this.isPoseRestricted(entity.position)) {
      const zone = this.restrictedZones.getZoneAt(entity.position);
      if (!this.hasUnrestrictedApproach(Math.floor(entity.position.x), Math.floor(entity.position.y), Math.floor(entity.position.z), distance)) {
        throw new Error(`Follow blocked: target entity is inside restricted zone "${zone?.name || 'No-Break Zone'}"`);
      }
    }

    const entPos = {
      x: Math.floor(entity.position.x),
      y: Math.floor(entity.position.y),
      z: Math.floor(entity.position.z),
    };
    this.applyMovements(!this.isTargetUnderground(entPos));
    this.followingEntityId = entityId;
    this.activeGoal = { kind: 'follow', entityId, distance: Math.max(1, distance) };
    this.resetProgressTracking();

    const goal = new goals.GoalFollow(entity, Math.max(1, distance));
    this.bot.pathfinder.setGoal(goal, true);

    const targetName = entity.username || entity.name || `Entity#${entityId}`;
    this.updateState({
      active: true,
      status: 'moving',
      goalDescription: `Following ${targetName} (range ${distance}m)`,
      target: {
        x: Math.round(entity.position.x * 10) / 10,
        y: Math.round(entity.position.y * 10) / 10,
        z: Math.round(entity.position.z * 10) / 10,
      },
      recoveryAttempts: 0,
      lastFailureReason: null,
    });

    return { following: true, targetName };
  }

  followPlayer(username: string, distance = 3): { following: boolean; targetName: string } {
    if (!this.bot) throw new Error('Bot is not connected');
    const player = this.bot.players[username];
    if (!player || !player.entity) {
      throw new Error(`Player "${username}" is not within observable entity range`);
    }
    return this.followEntity(player.entity.id, distance);
  }

  stop(): void {
    this.followingEntityId = null;
    this.activeGoal = null;
    this.recoveryInterruptFlag = false;
    this.recovering = false;
    if (this.bot) {
      try {
        this.bot.pathfinder?.setGoal(null);
        this.bot.pathfinder?.stop();
        this.bot.clearControlStates();
      } catch {
        // ignore
      }
    }
    this.updateState({
      active: false,
      status: 'idle',
      goalDescription: null,
      waypoints: [],
      distanceRemaining: 0,
      estimatedTimeMs: 0,
      recoveryAttempts: 0,
    });
  }

  getFollowingEntityId(): number | null {
    return this.followingEntityId;
  }

  /**
   * Monitors active navigation progress every 500ms. When the bot stops making
   * meaningful displacement (and is not digging or already next to a followed entity),
   * triggers 3-tier automatic stuck recovery and rerouting.
   */
  async checkStuckAndRecover(): Promise<boolean> {
    if (!this.bot || !this.bot.entity || !this.state.active || !this.policy.autoRecoverStuck || this.recovering) {
      return false;
    }

    // Do not treat legitimate block digging as being stuck
    if (this.bot.targetDigBlock) {
      this.resetProgressTracking();
      return false;
    }

    // If following an entity and already within desired follow distance, standing still is expected
    if (this.activeGoal?.kind === 'follow' && this.activeGoal.entityId !== undefined) {
      const targetEnt = this.bot.entities[this.activeGoal.entityId];
      if (targetEnt && this.bot.entity.position.distanceTo(targetEnt.position) <= (this.activeGoal.distance ?? 3) + 0.8) {
        this.resetProgressTracking();
        return false;
      }
    }

    const pos = this.bot.entity.position;
    if (!this.lastProgressPos) {
      this.resetProgressTracking();
      return false;
    }

    const dx = pos.x - this.lastProgressPos.x;
    const dy = pos.y - this.lastProgressPos.y;
    const dz = pos.z - this.lastProgressPos.z;
    const movedDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (movedDist >= 0.35) {
      this.lastProgressPos = { x: pos.x, y: pos.y, z: pos.z };
      this.lastProgressAt = Date.now();
      if (this.state.recoveryAttempts > 0) {
        this.updateState({ recoveryAttempts: 0 });
      }
      return false;
    }

    const stuckForMs = Date.now() - this.lastProgressAt;
    if (stuckForMs < this.policy.stuckTimeoutMs) {
      return false;
    }

    // Stuck detected — run tiered recovery
    const nextAttempt = this.state.recoveryAttempts + 1;
    if (nextAttempt > this.policy.maxRecoveryAttempts) {
      const reason = `Stuck at (${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}) after ${this.policy.maxRecoveryAttempts} recovery attempts`;
      logger.warn('Pathfinder', reason);
      this.recoveryInterruptFlag = false;
      this.activeGoal = null;
      this.followingEntityId = null;
      try {
        this.bot.pathfinder?.setGoal(null);
        this.bot.pathfinder?.stop();
        this.bot.clearControlStates();
      } catch {
        // ignore
      }
      this.updateState({
        active: false,
        status: 'blocked',
        lastFailureReason: reason,
        lastRecoveryAction: 'Halted after max recovery attempts',
      });
      return false;
    }

    this.recovering = true;
    try {
      const action = await this.executeRecoveryTier(nextAttempt);
      this.resetProgressTracking();
      logger.info('Pathfinder', `Recovery tier ${nextAttempt}/${this.policy.maxRecoveryAttempts}: ${action}`);
      return true;
    } finally {
      this.recovering = false;
    }
  }

  private isDirectionSafeFromRestricted(dirX: number, dirZ: number, stepDist = 1.4): boolean {
    if (!this.bot?.entity || !this.restrictedZones) return true;
    const p = this.bot.entity.position;
    for (const d of [0.6, stepDist]) {
      const tx = Math.floor(p.x + dirX * d);
      const tz = Math.floor(p.z + dirZ * d);
      if (this.isPoseRestricted({ x: tx, y: Math.floor(p.y), z: tz })) {
        return false;
      }
    }
    return true;
  }

  private enforceRestrictedZoneGuard(): void {
    if (this.manualControlActive || !this.bot || !this.bot.entity || !this.restrictedZones) return;
    if (this.restrictedZones.listZones().length === 0) return;

    const p = this.bot.entity.position;
    const zone =
      this.restrictedZones.getZoneAt({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }) ??
      this.restrictedZones.getZoneAt({ x: Math.floor(p.x), y: Math.floor(p.y) + 1, z: Math.floor(p.z) });

    if (zone) {
      // Stop any active autonomous goal/controls immediately and nudge toward nearest exit outside zone
      const wasActive = this.state.active || Boolean(this.bot.controlState?.forward || this.bot.controlState?.back || this.bot.controlState?.left || this.bot.controlState?.right);
      if (wasActive || this.recovering) {
        this.stop();
        if (Date.now() - this.lastZoneGuardLogAt > 2000) {
          this.lastZoneGuardLogAt = Date.now();
          logger.warn('Zones', `Bot entered restricted zone "${zone.name}" — halted autonomous navigation and stepping out`);
        }
        // Pick shortest axis toward nearest outside boundary
        const distMinX = Math.abs(p.x - (zone.minX - 0.8));
        const distMaxX = Math.abs((zone.maxX + 1.8) - p.x);
        const distMinZ = Math.abs(p.z - (zone.minZ - 0.8));
        const distMaxZ = Math.abs((zone.maxZ + 1.8) - p.z);
        const minDist = Math.min(distMinX, distMaxX, distMinZ, distMaxZ);
        let exitX = p.x;
        let exitZ = p.z;
        if (minDist === distMinX) exitX = zone.minX - 1;
        else if (minDist === distMaxX) exitX = zone.maxX + 2;
        else if (minDist === distMinZ) exitZ = zone.minZ - 1;
        else exitZ = zone.maxZ + 2;

        const targetAngle = Math.atan2(-(exitX - p.x), -(exitZ - p.z));
        void this.bot.look(targetAngle, 0, true).catch(() => undefined);
        this.bot.setControlState('forward', true);
        setTimeout(() => {
          this.bot?.setControlState('forward', false);
        }, 280);
      }
      return;
    }

    // Predictive momentum guard while autonomous pathfinding is active: halt before crossing a zone boundary
    if (this.state.active && !this.recovering) {
      const v = this.bot.entity.velocity;
      if (Math.abs(v.x) > 0.04 || Math.abs(v.z) > 0.04) {
        const nextPos = { x: p.x + v.x * 2.5, y: p.y, z: p.z + v.z * 2.5 };
        if (this.isPoseRestricted(nextPos)) {
          this.bot.clearControlStates();
          this.applyMovements(this.shouldPreferSurfaceForActiveGoal());
          if (this.activeGoal?.kind === 'coords') {
            this.recoveryInterruptFlag = true;
            try {
              this.bot.pathfinder?.setGoal(null);
            } catch {
              // ignore
            }
          }
        }
      }
    }
  }

  private async executeRecoveryTier(attempt: number): Promise<string> {
    if (!this.bot || !this.bot.entity) return 'Skipped (disconnected)';

    const pos = this.bot.entity.position;
    const yaw = this.bot.entity.yaw ?? 0;
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const leftX = -Math.cos(yaw);
    const leftZ = Math.sin(yaw);
    const aheadX = Math.floor(pos.x + fwdX);
    const aheadY = Math.floor(pos.y);
    const aheadZ = Math.floor(pos.z + fwdZ);
    const expireAt = Date.now() + 25000;

    let actionLabel = '';

    if (attempt === 1) {
      // Tier 1: Clear stuck inputs, jump + strafe lateral nudge (avoiding restricted zones), recompute route
      actionLabel = 'Jump + lateral strafe unblock & A* recalculate';
      this.updateState({
        status: 'recovering',
        recoveryAttempts: attempt,
        totalRecoveries: this.state.totalRecoveries + 1,
        lastRecoveryAction: actionLabel,
      });

      this.bot.clearControlStates();
      const prefLeft = this.state.totalRecoveries % 2 === 0;
      const candKey = prefLeft ? 'left' : 'right';
      const altKey = prefLeft ? 'right' : 'left';
      const candSafe = prefLeft
        ? this.isDirectionSafeFromRestricted(leftX, leftZ)
        : this.isDirectionSafeFromRestricted(-leftX, -leftZ);
      const altSafe = prefLeft
        ? this.isDirectionSafeFromRestricted(-leftX, -leftZ)
        : this.isDirectionSafeFromRestricted(leftX, leftZ);

      this.bot.setControlState('jump', true);
      if (candSafe) this.bot.setControlState(candKey, true);
      else if (altSafe) this.bot.setControlState(altKey, true);
      await new Promise((r) => setTimeout(r, 320));
      this.bot?.clearControlStates();
    } else if (attempt === 2) {
      // Tier 2: Penalize snag coordinates + safe backstep/jump + reroute around obstacle
      actionLabel = `Penalized obstacle (${aheadX},${aheadY},${aheadZ}) + backstep detour`;
      this.avoidedCoords.set(`${aheadX},${aheadY},${aheadZ}`, expireAt);
      this.avoidedCoords.set(`${aheadX},${aheadY + 1},${aheadZ}`, expireAt);

      this.updateState({
        status: 'recovering',
        recoveryAttempts: attempt,
        totalRecoveries: this.state.totalRecoveries + 1,
        lastRecoveryAction: actionLabel,
      });

      this.bot.clearControlStates();
      if (this.isDirectionSafeFromRestricted(-fwdX, -fwdZ)) {
        this.bot.setControlState('back', true);
      }
      this.bot.setControlState('jump', true);
      await new Promise((r) => setTimeout(r, 360));
      this.bot?.clearControlStates();
    } else {
      // Tier 3: Widen final approach tolerance slightly and push sideways + jump safely
      actionLabel = 'Widened approach range (+1m) + alternate detour';
      this.avoidedCoords.set(`${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`, expireAt);
      this.avoidedCoords.set(`${aheadX},${aheadY},${aheadZ}`, expireAt);

      if (this.activeGoal?.kind === 'coords') {
        this.activeGoal.range = Math.min(4, (this.activeGoal.range ?? 1) + 1);
      }

      this.updateState({
        status: 'recovering',
        recoveryAttempts: attempt,
        totalRecoveries: this.state.totalRecoveries + 1,
        lastRecoveryAction: actionLabel,
      });

      this.bot.clearControlStates();
      if (this.isDirectionSafeFromRestricted(-fwdX, -fwdZ)) {
        this.bot.setControlState('back', true);
      }
      if (this.isDirectionSafeFromRestricted(-leftX, -leftZ)) {
        this.bot.setControlState('right', true);
      } else if (this.isDirectionSafeFromRestricted(leftX, leftZ)) {
        this.bot.setControlState('left', true);
      }
      this.bot.setControlState('jump', true);
      await new Promise((r) => setTimeout(r, 420));
      this.bot?.clearControlStates();
    }

    // Re-apply updated movements (with avoided obstacle coordinates) and trigger reroute
    if (this.bot && this.activeGoal) {
      this.applyMovements(this.shouldPreferSurfaceForActiveGoal());
      if (this.activeGoal.kind === 'coords') {
        // Interrupt current goto so the retry loop seamlessly re-issues the goal with updated movements
        this.recoveryInterruptFlag = true;
        try {
          this.bot.pathfinder?.setGoal(null);
        } catch {
          // ignore
        }
      } else if (this.activeGoal.kind === 'follow' && this.activeGoal.entityId !== undefined) {
        const targetEnt = this.bot.entities[this.activeGoal.entityId];
        if (targetEnt) {
          this.bot.pathfinder.setGoal(new goals.GoalFollow(targetEnt, this.activeGoal.distance ?? 3), true);
        }
      }
    }

    return actionLabel;
  }

  private onPathUpdate = (result: any): void => {
    const rawNodes: Array<{ x: number; y: number; z: number }> = result?.path ?? [];
    const waypoints: Vec3Dto[] = rawNodes.slice(0, 120).map((n) => ({
      x: Math.floor(n.x) + 0.5,
      y: Math.floor(n.y) + 0.15,
      z: Math.floor(n.z) + 0.5,
    }));

    const statusMap: Record<string, PathfindingState['status']> = {
      success: 'moving',
      partial: 'recalculating',
      timeout: 'recalculating',
      noPath: 'unreachable',
    };

    const nextStatus = this.recovering ? 'recovering' : statusMap[result?.status] ?? 'moving';
    const target = this.state.target;
    let distRem = 0;
    if (this.bot?.entity && target) {
      distRem = Math.round(this.bot.entity.position.distanceTo(new Vec3(target.x, target.y, target.z)) * 10) / 10;
    }

    this.updateState({
      active: nextStatus === 'moving' || nextStatus === 'recalculating' || nextStatus === 'recovering',
      status: nextStatus,
      waypoints,
      currentWaypointIndex: 0,
      distanceRemaining: distRem,
      estimatedTimeMs: Math.round(result?.time ?? waypoints.length * 240),
      lastFailureReason: nextStatus === 'unreachable' ? 'No safe path found within current movement policy' : null,
    });
  };

  private onGoalReached = (): void => {
    if (this.followingEntityId !== null) return; // continuous dynamic follow
    this.activeGoal = null;
    this.updateState({
      active: false,
      status: 'reached',
      waypoints: [],
      distanceRemaining: 0,
      estimatedTimeMs: 0,
      recoveryAttempts: 0,
    });
  };

  private onPathReset = (reason: string): void => {
    logger.debug('Pathfinder', `Path reset (${reason})`);
    if (this.state.active && !this.recovering) {
      this.updateState({ status: 'recalculating' });
    }
  };

  private onPathStop = (): void => {
    if (this.recoveryInterruptFlag) return;
    if (this.state.status === 'moving' || this.state.status === 'computing') {
      this.updateState({
        active: false,
        status: 'idle',
      });
    }
  };

  private updateState(patch: Partial<PathfindingState>): void {
    this.state = { ...this.state, ...patch };
    this.emitState();
  }

  private emitState(): void {
    eventBus.emitWs({ type: 'path_update', payload: this.getState() });
  }
}
