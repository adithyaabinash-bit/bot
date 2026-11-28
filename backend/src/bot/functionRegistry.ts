import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import type { BotFunctionResult } from '../../../shared/types/index.ts';
import { BlockMapping } from '../version/blockMapping.ts';
import { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import { InventoryManager } from '../inventory/inventoryManager.ts';
import { EntityTracker } from '../entities/entityTracker.ts';
import { WorldChunkStreamer } from '../world/chunkStreamer.ts';
import { RestrictedZoneManager } from '../world/restrictedZones.ts';
import { SavedLocationManager } from '../world/savedLocations.ts';
import { BiomeResourceMemory } from '../world/biomeResourceMemory.ts';
import { MiningEngine } from '../mining/miningEngine.ts';
import { BuildingEngine } from '../building/buildingEngine.ts';
import { SchematicGatherManager } from '../building/gatherManager.ts';
import { CombatSystem } from '../combat/combatSystem.ts';
import { AutomationEngine } from '../automation/automationEngine.ts';
import { FishingEngine } from '../automation/fishingEngine.ts';
import { pluginManager } from '../plugins/pluginManager.ts';

export interface BotRuntimeContext {
  getBot: () => Bot | null;
  pathfinder: PathfindingEngine;
  inventory: InventoryManager;
  entities: EntityTracker;
  world: WorldChunkStreamer;
  mining: MiningEngine;
  building: BuildingEngine;
  combat: CombatSystem;
  automation: AutomationEngine;
  fishing: FishingEngine;
  restrictedZones: RestrictedZoneManager;
  savedLocations?: SavedLocationManager;
  biomeMemory?: BiomeResourceMemory;
  gatherManager?: SchematicGatherManager;
  getRecentChat: (limit?: number) => Array<{ timestamp: number; username: string; message: string }>;
}

type FunctionHandler = (args: Record<string, unknown>, ctx: BotRuntimeContext) => Promise<unknown>;

function requireBot(ctx: BotRuntimeContext): Bot {
  const bot = ctx.getBot();
  if (!bot || !bot.entity) {
    throw new Error('Bot is not connected to a Minecraft server');
  }
  return bot;
}

function num(val: unknown, fallback?: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (Number.isFinite(n)) return n;
  if (fallback !== undefined) return fallback;
  throw new Error(`Invalid numeric argument: ${String(val)}`);
}

function str(val: unknown, fallback?: string): string {
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required string argument`);
}

function bool(val: unknown, fallback = true): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') return val.toLowerCase() === 'true';
  return fallback;
}

export class BotFunctionRegistry {
  private handlers = new Map<string, FunctionHandler>();

  constructor() {
    this.registerAll();
  }

  has(name: string): boolean {
    return this.handlers.has(name);
  }

  listNames(): string[] {
    return Array.from(this.handlers.keys());
  }

  async execute(
    functionName: string,
    args: Record<string, unknown>,
    ctx: BotRuntimeContext
  ): Promise<BotFunctionResult> {
    const start = Date.now();
    const handler = this.handlers.get(functionName);
    if (!handler) {
      return {
        success: false,
        functionName,
        error: `Unknown bot function "${functionName}"`,
        durationMs: Date.now() - start,
      };
    }

    try {
      const data = await handler(args || {}, ctx);
      return {
        success: true,
        functionName,
        data,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      return {
        success: false,
        functionName,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - start,
      };
    }
  }

  private registerAll(): void {
    // ── MOVEMENT ──────────────────────────────────────────────────────────
    this.handlers.set('moveTo', async (args, ctx) => {
      requireBot(ctx);
      return ctx.pathfinder.gotoCoordinates(num(args.x), num(args.y), num(args.z), 0);
    });

    this.handlers.set('goTo', async (args, ctx) => {
      requireBot(ctx);
      return ctx.pathfinder.gotoCoordinates(num(args.x), num(args.y), num(args.z), num(args.range, 2));
    });

    this.handlers.set('followPlayer', async (args, ctx) => {
      requireBot(ctx);
      return ctx.pathfinder.followPlayer(str(args.username), num(args.distance, 3));
    });

    this.handlers.set('stopFollowing', async (_args, ctx) => {
      ctx.pathfinder.stop();
      return { stopped: true };
    });

    this.handlers.set('explore', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.automation.exploreArea(bot, ctx.pathfinder, num(args.radius, 24));
    });

    this.handlers.set('jump', async (_args, ctx) => {
      const bot = requireBot(ctx);
      bot.setControlState('jump', true);
      await new Promise((r) => setTimeout(r, 250));
      bot.setControlState('jump', false);
      return { jumped: true };
    });

    this.handlers.set('sprint', async (args, ctx) => {
      const bot = requireBot(ctx);
      const enabled = bool(args.enabled, true);
      bot.setControlState('sprint', enabled);
      return { sprinting: enabled };
    });

    this.handlers.set('sneak', async (args, ctx) => {
      const bot = requireBot(ctx);
      const enabled = bool(args.enabled, true);
      bot.setControlState('sneak', enabled);
      return { sneaking: enabled };
    });

    this.handlers.set('swim', async (args, ctx) => {
      const bot = requireBot(ctx);
      const ms = Math.min(num(args.durationMs, 1000), 5000);
      bot.setControlState('jump', true);
      bot.setControlState('forward', true);
      await new Promise((r) => setTimeout(r, ms));
      bot.setControlState('jump', false);
      bot.setControlState('forward', false);
      return { swamMs: ms };
    });

    this.handlers.set('climb', async (args, ctx) => {
      const bot = requireBot(ctx);
      const ms = Math.min(num(args.durationMs, 1000), 5000);
      bot.setControlState('forward', true);
      bot.setControlState('jump', true);
      await new Promise((r) => setTimeout(r, ms));
      bot.setControlState('forward', false);
      bot.setControlState('jump', false);
      return { climbedMs: ms };
    });

    this.handlers.set('stopMovement', async (_args, ctx) => {
      ctx.mining.cancel();
      ctx.building.cancel();
      ctx.gatherManager?.stop();
      ctx.fishing.stop();
      ctx.automation.stopWandering(ctx.pathfinder);
      ctx.pathfinder.stop();
      return { stopped: true };
    });

    // ── WORLD INTERACTION ────────────────────────────────────────────────
    this.handlers.set('digBlock', async (args, ctx) => {
      const bot = requireBot(ctx);
      const pos = new Vec3(Math.floor(num(args.x)), Math.floor(num(args.y)), Math.floor(num(args.z)));
      if (ctx.restrictedZones.isRestricted(pos)) {
        throw new Error(`Block at (${pos.x},${pos.y},${pos.z}) is inside a restricted no-break zone`);
      }
      const blk = bot.blockAt(pos);
      if (!blk || blk.name === 'air') throw new Error(`No solid block at (${pos.x},${pos.y},${pos.z})`);
      if (bot.entity.position.distanceTo(pos) > 4.2) {
        await ctx.pathfinder.gotoCoordinates(pos.x, pos.y, pos.z, 3);
      }
      const bestTool = bot.pathfinder?.bestHarvestTool?.(blk);
      if (bestTool) await bot.equip(bestTool, 'hand');
      if (!bot.canDigBlock(blk)) throw new Error(`Cannot dig ${blk.name} at (${pos.x},${pos.y},${pos.z})`);
      await bot.dig(blk, true);
      return { dug: blk.name, position: { x: pos.x, y: pos.y, z: pos.z } };
    });

    this.handlers.set('placeBlock', async (args, ctx) => {
      const bot = requireBot(ctx);
      const blockName = str(args.blockName, bot.heldItem?.name || 'cobblestone');
      const placed = await ctx.building.placeSingleBlock(
        bot,
        ctx.pathfinder,
        num(args.x),
        num(args.y),
        num(args.z),
        blockName
      );
      return { placed, blockName };
    });

    this.handlers.set('inspectBlock', async (args, ctx) => {
      requireBot(ctx);
      const info = ctx.world.inspectBlock(num(args.x), num(args.y), num(args.z));
      if (!info) throw new Error('Block is in an unloaded chunk');
      return info;
    });

    this.handlers.set('findBlock', async (args, ctx) => {
      const bot = requireBot(ctx);
      const name = str(args.blockName);
      const maxDistance = num(args.maxDistance, 48);
      const mapper = new BlockMapping(bot.version || '1.20.1');
      const ids = mapper.resolveBlockIds(name);
      if (ids.length === 0) throw new Error(`Block "${name}" is unknown in Minecraft ${bot.version}`);
      const blk = bot.findBlock({ matching: ids, maxDistance });
      if (!blk) return { found: false, blockName: name };
      return {
        found: true,
        name: blk.name,
        position: { x: blk.position.x, y: blk.position.y, z: blk.position.z },
        distance: Math.round(bot.entity.position.distanceTo(blk.position) * 10) / 10,
      };
    });

    this.handlers.set('findBlocks', async (args, ctx) => {
      const bot = requireBot(ctx);
      const name = str(args.blockName);
      const maxDistance = num(args.maxDistance, 48);
      const count = Math.min(num(args.count, 16), 64);
      const mapper = new BlockMapping(bot.version || '1.20.1');
      const ids = mapper.resolveBlockIds(name);
      if (ids.length === 0) throw new Error(`Block "${name}" is unknown in Minecraft ${bot.version}`);
      const positions = bot.findBlocks({ matching: ids, maxDistance, count });
      return {
        blockName: name,
        count: positions.length,
        positions: positions.map((p) => ({ x: p.x, y: p.y, z: p.z })),
      };
    });

    this.handlers.set('activateBlock', async (args, ctx) => {
      const bot = requireBot(ctx);
      const pos = new Vec3(Math.floor(num(args.x)), Math.floor(num(args.y)), Math.floor(num(args.z)));
      const blk = bot.blockAt(pos);
      if (!blk) throw new Error(`No block loaded at (${pos.x},${pos.y},${pos.z})`);
      if (bot.entity.position.distanceTo(pos) > 4) {
        await ctx.pathfinder.gotoCoordinates(pos.x, pos.y, pos.z, 2);
      }
      await bot.activateBlock(blk);
      return { activated: blk.name, position: { x: pos.x, y: pos.y, z: pos.z } };
    });

    this.handlers.set('setRespawnPoint', async (args, ctx) => {
      const bot = requireBot(ctx);
      const maxDistance = num(args.maxDistance, 48);
      const mapper = new BlockMapping(bot.version || '1.20.1');
      const bedIds = mapper.resolveBlockIds('bed');
      const bedBlock = bot.findBlock({
        matching: (blk) => {
          if (!blk) return false;
          if (bedIds.length > 0 && bedIds.includes(blk.type)) return true;
          return blk.name === 'bed' || blk.name.endsWith('_bed');
        },
        maxDistance,
      });

      if (!bedBlock) {
        throw new Error(`No bed found within ${maxDistance} blocks`);
      }

      if (bot.entity.position.distanceTo(bedBlock.position) > 3.5) {
        await ctx.pathfinder.gotoCoordinates(bedBlock.position.x, bedBlock.position.y, bedBlock.position.z, 2);
      }

      await bot.activateBlock(bedBlock);
      return {
        respawnSet: true,
        bed: bedBlock.name,
        position: { x: bedBlock.position.x, y: bedBlock.position.y, z: bedBlock.position.z },
        distance: Math.round(bot.entity.position.distanceTo(bedBlock.position) * 10) / 10,
      };
    });

    this.handlers.set('openDoor', async (args, ctx) => {
      const bot = requireBot(ctx);
      const pos = new Vec3(Math.floor(num(args.x)), Math.floor(num(args.y)), Math.floor(num(args.z)));
      const blk = bot.blockAt(pos);
      if (!blk || !blk.name.includes('door')) throw new Error(`No door at (${pos.x},${pos.y},${pos.z})`);
      const props = blk.getProperties?.() ?? {};
      if (props.open === true) return { alreadyOpen: true };
      await ctx.pathfinder.gotoCoordinates(pos.x, pos.y, pos.z, 2);
      await bot.activateBlock(blk);
      return { opened: true };
    });

    this.handlers.set('closeDoor', async (args, ctx) => {
      const bot = requireBot(ctx);
      const pos = new Vec3(Math.floor(num(args.x)), Math.floor(num(args.y)), Math.floor(num(args.z)));
      const blk = bot.blockAt(pos);
      if (!blk || !blk.name.includes('door')) throw new Error(`No door at (${pos.x},${pos.y},${pos.z})`);
      const props = blk.getProperties?.() ?? {};
      if (props.open === false) return { alreadyClosed: true };
      await ctx.pathfinder.gotoCoordinates(pos.x, pos.y, pos.z, 2);
      await bot.activateBlock(blk);
      return { closed: true };
    });

    this.handlers.set('useItem', async (_args, ctx) => {
      const bot = requireBot(ctx);
      bot.activateItem();
      await new Promise((r) => setTimeout(r, 300));
      bot.deactivateItem();
      return { used: bot.heldItem?.name ?? 'hand' };
    });

    // ── INVENTORY ────────────────────────────────────────────────────────
    this.handlers.set('getInventory', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.inventory.getSnapshot(bot);
    });

    this.handlers.set('equipItem', async (args, ctx) => {
      const bot = requireBot(ctx);
      const dest = str(args.destination, 'hand') as 'hand' | 'head' | 'torso' | 'legs' | 'feet' | 'off-hand';
      return ctx.inventory.equipItem(bot, str(args.itemName), dest);
    });

    this.handlers.set('unequipItem', async (args, ctx) => {
      const bot = requireBot(ctx);
      const dest = str(args.destination, 'hand') as 'hand' | 'head' | 'torso' | 'legs' | 'feet' | 'off-hand';
      await ctx.inventory.unequipItem(bot, dest);
      return { unequipped: dest };
    });

    this.handlers.set('dropItem', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.inventory.dropItem(bot, str(args.itemName), args.count !== undefined ? num(args.count) : undefined);
    });

    this.handlers.set('collectItems', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.inventory.collectNearbyItems(bot, ctx.pathfinder, num(args.maxDistance, 16));
    });

    this.handlers.set('depositItems', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.inventory.depositToNearestChest(bot, ctx.pathfinder, str(args.itemName), num(args.count, 64));
    });

    this.handlers.set('withdrawItems', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.inventory.withdrawFromNearestChest(bot, ctx.pathfinder, str(args.itemName), num(args.count, 16));
    });

    this.handlers.set('craftItem', async (args, ctx) => {
      const bot = requireBot(ctx);
      if (!pluginManager.isEnabled('auto-crafting')) {
        throw new Error('Plugin "Automated Crafting & Smelting" is disabled');
      }
      return ctx.inventory.craftItem(bot, ctx.pathfinder, str(args.itemName), num(args.count, 1));
    });

    // ── ENTITY ───────────────────────────────────────────────────────────
    this.handlers.set('getNearbyEntities', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.entities.getNearbyEntities(bot, num(args.maxDistance, 48));
    });

    this.handlers.set('findEntity', async (args, ctx) => {
      const bot = requireBot(ctx);
      const needle = str(args.name).toLowerCase();
      const list = ctx.entities.getNearbyEntities(bot, 64);
      const match = list.find(
        (e) =>
          e.name.toLowerCase().includes(needle) ||
          e.displayName.toLowerCase().includes(needle) ||
          e.category === needle
      );
      if (!match) return { found: false, query: needle };
      return { found: true, entity: match };
    });

    this.handlers.set('followEntity', async (args, ctx) => {
      requireBot(ctx);
      return ctx.pathfinder.followEntity(num(args.entityId), num(args.distance, 3));
    });

    this.handlers.set('attackEntity', async (args, ctx) => {
      const bot = requireBot(ctx);
      if (!pluginManager.isEnabled('advanced-combat')) {
        throw new Error('Plugin "Tactical Combat & Defense" is disabled');
      }
      return ctx.combat.attackEntityById(bot, ctx.pathfinder, ctx.inventory, num(args.entityId));
    });

    this.handlers.set('defend', async (args, ctx) => {
      requireBot(ctx);
      const enabled = bool(args.enabled, true);
      const username = typeof args.username === 'string' && args.username.trim() ? args.username.trim() : null;
      return ctx.combat.updatePolicy({
        enabled,
        attackHostiles: enabled,
        autoDefendPlayer: Boolean(username && enabled),
        protectUsername: username,
      });
    });

    this.handlers.set('inspectEntity', async (args, ctx) => {
      const bot = requireBot(ctx);
      const snap = ctx.entities.inspectEntity(bot, num(args.entityId));
      if (!snap) throw new Error(`Entity #${args.entityId} not found`);
      return snap;
    });

    // ── PLAYER ───────────────────────────────────────────────────────────
    this.handlers.set('getHealth', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return { health: bot.health, maxHealth: 20 };
    });

    this.handlers.set('getFood', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return { food: bot.food, saturation: bot.foodSaturation };
    });

    this.handlers.set('getPosition', async (_args, ctx) => {
      const bot = requireBot(ctx);
      const p = bot.entity.position;
      return { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, z: Math.round(p.z * 100) / 100 };
    });

    this.handlers.set('getRotation', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return { yaw: bot.entity.yaw, pitch: bot.entity.pitch };
    });

    this.handlers.set('getGameMode', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return { gameMode: bot.game?.gameMode || 'survival' };
    });

    this.handlers.set('getExperience', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return {
        level: bot.experience?.level ?? 0,
        points: bot.experience?.points ?? 0,
        progress: bot.experience?.progress ?? 0,
      };
    });

    this.handlers.set('getEquipment', async (_args, ctx) => {
      const bot = requireBot(ctx);
      const snap = ctx.inventory.getSnapshot(bot);
      return {
        heldItem: bot.heldItem?.name ?? null,
        helmet: snap.helmet?.name ?? null,
        chestplate: snap.chestplate?.name ?? null,
        leggings: snap.leggings?.name ?? null,
        boots: snap.boots?.name ?? null,
        offhand: snap.offhand?.name ?? null,
      };
    });

    // ── WORLD ────────────────────────────────────────────────────────────
    this.handlers.set('getBlock', async (args, ctx) => {
      requireBot(ctx);
      const info = ctx.world.inspectBlock(num(args.x), num(args.y), num(args.z));
      if (!info) throw new Error('Block is outside loaded chunks');
      return info;
    });

    this.handlers.set('getBiome', async (_args, ctx) => {
      const bot = requireBot(ctx);
      const blk = bot.blockAt(bot.entity.position.floored());
      return { biome: blk?.biome?.name || 'unknown' };
    });

    this.handlers.set('getLightLevel', async (_args, ctx) => {
      const bot = requireBot(ctx);
      const blk = bot.blockAt(bot.entity.position.floored());
      return { light: blk?.light ?? 0, skyLight: blk?.skyLight ?? 0 };
    });

    this.handlers.set('getTime', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return { timeOfDay: bot.time?.timeOfDay ?? 0, age: bot.time?.age ?? 0, isDay: bot.time?.isDay ?? true };
    });

    this.handlers.set('getWeather', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return { isRaining: bot.isRaining, thunderState: bot.thunderState };
    });

    this.handlers.set('getNearbyBlocks', async (args, ctx) => {
      const bot = requireBot(ctx);
      const r = Math.min(num(args.radius, 8), 16);
      const base = bot.entity.position.floored();
      const counts: Record<string, number> = {};
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -Math.min(r, 6); dy <= Math.min(r, 6); dy++) {
          for (let dz = -r; dz <= r; dz++) {
            const blk = bot.blockAt(base.offset(dx, dy, dz));
            if (blk && blk.name !== 'air' && blk.name !== 'cave_air') {
              counts[blk.name] = (counts[blk.name] || 0) + 1;
            }
          }
        }
      }
      return counts;
    });

    this.handlers.set('getChunkInfo', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return {
        loadedChunks: ctx.world.getLoadedChunkCount(),
        currentChunkX: Math.floor(bot.entity.position.x / 16),
        currentChunkZ: Math.floor(bot.entity.position.z / 16),
      };
    });

    // ── CHAT ─────────────────────────────────────────────────────────────
    this.handlers.set('sendChat', async (args, ctx) => {
      const bot = requireBot(ctx);
      const message = str(args.message);
      bot.chat(message);
      return { sent: message };
    });

    this.handlers.set('listenChat', async (args, ctx) => {
      return ctx.getRecentChat(num(args.limit, 20));
    });

    this.handlers.set('sendCommand', async (args, ctx) => {
      const bot = requireBot(ctx);
      const raw = str(args.command);
      const cmd = raw.startsWith('/') ? raw : `/${raw}`;
      bot.chat(cmd);
      return { executedServerCommand: cmd };
    });

    this.handlers.set('getTabList', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return Object.values(bot.players).map((p) => ({
        username: p.username,
        uuid: p.uuid,
        ping: p.ping,
        gamemode: p.gamemode,
      }));
    });

    // ── AUTOMATION ───────────────────────────────────────────────────────
    this.handlers.set('mineResource', async (args, ctx) => {
      const bot = requireBot(ctx);
      if (!pluginManager.isEnabled('advanced-mining')) {
        throw new Error('Plugin "Advanced Mining Suite" is disabled');
      }
      const mode = (str(args.mode, 'resource') as 'single' | 'resource' | 'branch' | 'surface' | 'cave');
      return ctx.mining.mine(
        bot,
        ctx.pathfinder,
        ctx.inventory,
        {
          targetOre: str(args.resource),
          count: num(args.count, 8),
          mode,
          maxDistance: num(args.maxDistance, 48),
          avoidLava: bool(args.avoidLava, true),
          returnToChest: bool(args.returnToChest, false),
          chestPosition: null,
        },
        undefined,
        ctx.restrictedZones
      );
    });

    this.handlers.set('chopTrees', async (args, ctx) => {
      const bot = requireBot(ctx);
      if (!pluginManager.isEnabled('farming-automation')) {
        throw new Error('Plugin "Crop Farming & Forestry" is disabled');
      }
      return ctx.automation.chopTrees(bot, ctx.pathfinder, ctx.inventory, num(args.count, 8), (p) =>
        ctx.restrictedZones.isRestricted(p)
      );
    });

    this.handlers.set('farmCrops', async (args, ctx) => {
      const bot = requireBot(ctx);
      if (!pluginManager.isEnabled('farming-automation')) {
        throw new Error('Plugin "Crop Farming & Forestry" is disabled');
      }
      return ctx.automation.farmCrops(bot, ctx.pathfinder, num(args.radius, 16), (p) =>
        ctx.restrictedZones.isRestricted(p)
      );
    });

    this.handlers.set('buildStructure', async (args, ctx) => {
      const bot = requireBot(ctx);
      if (!pluginManager.isEnabled('schematic-builder')) {
        throw new Error('Plugin "Schematic Building Engine" is disabled');
      }
      const origin =
        args.x !== undefined && args.y !== undefined && args.z !== undefined
          ? { x: num(args.x), y: num(args.y), z: num(args.z) }
          : undefined;
      const skipBlocks = Array.isArray(args.skipBlocks)
        ? args.skipBlocks.map((s) => String(s))
        : typeof args.skipBlocks === 'string' && args.skipBlocks.trim()
        ? args.skipBlocks.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
      const rawRot = args.rotation !== undefined ? num(args.rotation, 0) : 0;
      const rotation = rawRot === 90 || rawRot === 180 || rawRot === 270 ? rawRot : 0;
      return ctx.building.buildBlueprint(bot, ctx.pathfinder, str(args.blueprintId, 'wall_5x3'), origin, undefined, {
        skipBlocks,
        rotation,
      });
    });

    this.handlers.set('gatherBuildMaterials', async (args, ctx) => {
      const bot = requireBot(ctx);
      if (!pluginManager.isEnabled('schematic-builder')) {
        throw new Error('Plugin "Schematic Building Engine" is disabled');
      }
      if (!ctx.gatherManager || !ctx.biomeMemory) {
        throw new Error('Gather manager is unavailable in current runtime context');
      }
      const bpId = str(args.blueprintId, 'wall_5x3');
      const bp = ctx.building.getBlueprint(bpId);
      if (!bp) throw new Error(`Unknown blueprint "${bpId}"`);
      const skipBlocks = Array.isArray(args.skipBlocks)
        ? args.skipBlocks.map((s) => String(s))
        : typeof args.skipBlocks === 'string' && args.skipBlocks.trim()
        ? args.skipBlocks.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
      const origin =
        args.x !== undefined && args.y !== undefined && args.z !== undefined
          ? { x: num(args.x), y: num(args.y), z: num(args.z) }
          : undefined;
      return ctx.gatherManager.startGather(
        {
          bot,
          building: ctx.building,
          pathfinder: ctx.pathfinder,
          inventory: ctx.inventory,
          mining: ctx.mining,
          automation: ctx.automation,
          biomeMemory: ctx.biomeMemory,
          restrictedZones: ctx.restrictedZones,
        },
        {
          blueprint: bp,
          skipBlocks,
          reserveExtra: args.reserveExtra !== undefined ? num(args.reserveExtra, 0) : 0,
          buildOrigin: origin ?? null,
          resume: Boolean(args.resume),
        }
      );
    });

    this.handlers.set('smeltItems', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.automation.smeltItems(
        bot,
        ctx.pathfinder,
        str(args.itemName),
        str(args.fuelName, 'coal'),
        num(args.count, 4)
      );
    });

    this.handlers.set('huntAnimals', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.automation.huntAnimals(bot, ctx.pathfinder, ctx.inventory, ctx.combat, num(args.count, 2));
    });

    this.handlers.set('collectFood', async (_args, ctx) => {
      const bot = requireBot(ctx);
      const eat = await ctx.inventory.eatBestFood(bot);
      if (eat.ate) return eat;
      return ctx.automation.huntAnimals(bot, ctx.pathfinder, ctx.inventory, ctx.combat, 2);
    });

    this.handlers.set('findVillage', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.automation.findVillage(bot, ctx.pathfinder);
    });

    this.handlers.set('exploreCave', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.automation.exploreCave(bot, ctx.pathfinder, num(args.maxDistance, 32));
    });

    this.handlers.set('createShelter', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.automation.createShelter(bot, ctx.pathfinder, ctx.building);
    });

    this.handlers.set('survive', async (_args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.automation.surviveCheck(bot, ctx.inventory, ctx.combat);
    });

    this.handlers.set('fish', async (args, ctx) => {
      const bot = requireBot(ctx);
      const count = num(args.count, 1);
      if (count <= 0) {
        return ctx.fishing.startLoop(bot, ctx.pathfinder, ctx.inventory, { maxCatches: 0 });
      }
      return ctx.fishing.fishCount(bot, ctx.pathfinder, ctx.inventory, count);
    });

    this.handlers.set('startFishing', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.fishing.startLoop(bot, ctx.pathfinder, ctx.inventory, {
        maxCatches: num(args.maxCatches, 0),
        delayMs: num(args.delayMs, 800),
        autoEat: bool(args.autoEat, true),
        walkToWater: bool(args.walkToWater, true),
      });
    });

    this.handlers.set('stopFishing', async (_args, ctx) => {
      return ctx.fishing.stop();
    });

    this.handlers.set('wander', async (args, ctx) => {
      const bot = requireBot(ctx);
      return ctx.automation.startWandering(bot, ctx.pathfinder, {
        radius: num(args.radius, 32),
        delayMs: num(args.delayMs, 1500),
        autoRespawn: bool(args.autoRespawn, true),
      });
    });

    this.handlers.set('stopWandering', async (_args, ctx) => {
      return ctx.automation.stopWandering(ctx.pathfinder);
    });

    // ── SAVED BASE & COORDINATE LOCATIONS ─────────────────────────────────
    this.handlers.set('saveLocation', async (args, ctx) => {
      if (!ctx.savedLocations) {
        throw new Error('SavedLocationManager unavailable');
      }
      const bot = ctx.getBot();
      const x = args.x !== undefined ? num(args.x) : bot?.entity?.position.x;
      const y = args.y !== undefined ? num(args.y) : bot?.entity?.position.y;
      const z = args.z !== undefined ? num(args.z) : bot?.entity?.position.z;
      if (x === undefined || y === undefined || z === undefined) {
        throw new Error('Provide x, y, z coordinates or connect the bot first');
      }
      const dimension = String((bot?.game as any)?.dimension || 'overworld').replace(/^minecraft:/, '');
      return ctx.savedLocations.saveLocation({
        name: str(args.name, 'Main Base'),
        category: str(args.category, 'base'),
        x,
        y,
        z,
        dimension,
        notes: args.notes ? str(args.notes) : undefined,
      });
    });

    this.handlers.set('listSavedLocations', async (_args, ctx) => {
      return ctx.savedLocations?.listLocations() ?? [];
    });

    this.handlers.set('gotoSavedLocation', async (args, ctx) => {
      requireBot(ctx);
      if (!ctx.savedLocations) throw new Error('SavedLocationManager unavailable');
      const query = str(args.name || args.id);
      const loc = ctx.savedLocations.findByNameOrId(query);
      if (!loc) {
        throw new Error(`No saved base/location matching "${query}"`);
      }
      const nav = await ctx.pathfinder.gotoCoordinates(loc.x, loc.y, loc.z, num(args.range, 2));
      return { location: loc, ...nav };
    });

    this.handlers.set('deleteSavedLocation', async (args, ctx) => {
      if (!ctx.savedLocations) throw new Error('SavedLocationManager unavailable');
      const query = str(args.name || args.id);
      return { removed: ctx.savedLocations.removeLocation(query), target: query };
    });
  }
}

export const functionRegistry = new BotFunctionRegistry();
