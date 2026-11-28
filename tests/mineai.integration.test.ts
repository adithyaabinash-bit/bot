import { EventEmitter } from 'events';
import { describe, it, expect, afterAll } from 'vitest';
import { versionManager } from '../backend/src/version/compatibility.ts';
import { BlockMapping } from '../backend/src/version/blockMapping.ts';
import { ItemMapping } from '../backend/src/version/itemMapping.ts';
import { detectServerVersion } from '../backend/src/version/detectVersion.ts';
import { LocalMinecraftTestServer } from '../backend/src/world/sandboxServer.ts';
import { WorldChunkStreamer } from '../backend/src/world/chunkStreamer.ts';
import { RestrictedZoneManager } from '../backend/src/world/restrictedZones.ts';
import { SavedLocationManager } from '../backend/src/world/savedLocations.ts';
import { eventBus } from '../backend/src/events/eventBus.ts';
import { BotConnectionManager } from '../backend/src/connection/connectionManager.ts';
import { functionRegistry } from '../backend/src/bot/functionRegistry.ts';
import { executeConsoleCommand } from '../backend/src/commands/commandConsole.ts';
import { PluginManager } from '../backend/src/plugins/pluginManager.ts';
import {
  InGameChatTaskListener,
  parseAddressedChatTask,
  parsePluginFormattedChatLine,
} from '../backend/src/chat/chatTaskListener.ts';
import { PathfindingEngine } from '../backend/src/pathfinding/pathfindingEngine.ts';
import { AutomationEngine } from '../backend/src/automation/automationEngine.ts';
import { BuildingEngine } from '../backend/src/building/buildingEngine.ts';
import { getWoodCraftPlan, buildOrderedGatherQueue } from '../backend/src/building/gatherPlanner.ts';
import { SchematicGatherManager } from '../backend/src/building/gatherManager.ts';
import { BiomeResourceMemory } from '../backend/src/world/biomeResourceMemory.ts';
import { parseSchematicBuffer } from '../backend/src/building/schematicParser.ts';
import { Vec3 } from 'vec3';

describe('MINEAI Version Compatibility Manager', () => {
  it('validates 1.8.8 through 1.21.x compatibility matrix and version features', () => {
    const matrix = versionManager.getCompatibilityMatrix();
    expect(matrix.length).toBeGreaterThanOrEqual(15);

    const v18 = versionManager.checkCompatibility('1.8.8');
    expect(v18.supportLevel).toBe('full');
    expect(v18.features.offhandSlot).toBe(false);
    expect(v18.minY).toBe(0);

    const v120 = versionManager.checkCompatibility('1.20.1');
    expect(v120.supportLevel).toBe('full');
    expect(v120.features.offhandSlot).toBe(true);
    expect(v120.features.worldHeightExtended).toBe(true);
    expect(v120.minY).toBe(-64);
    expect(v120.maxY).toBe(319);

    const vUnsupported = versionManager.checkCompatibility('9.99.9');
    expect(vUnsupported.supportLevel).toBe('unsupported');
  }, 15000);

  it('resolves legacy vs modern block and item mappings accurately', () => {
    const legacyBlocks = new BlockMapping('1.12.2');
    const modernBlocks = new BlockMapping('1.20.1');
    expect(legacyBlocks.usesPreFlattening()).toBe(true);
    expect(modernBlocks.usesPreFlattening()).toBe(false);
    expect(legacyBlocks.resolveBlockIds('grass_block').length).toBeGreaterThan(0);
    expect(modernBlocks.resolveBlockIds('iron_ore').length).toBeGreaterThanOrEqual(2); // iron_ore + deepslate_iron_ore

    const items = new ItemMapping('1.20.1');
    expect(items.getArmorScore('diamond_chestplate').slot).toBe('torso');
    expect(items.getWeaponScore('iron_sword', 'sword')).toBeGreaterThan(items.getWeaponScore('stone_sword', 'sword'));
    expect(items.isFood('bread')).toBe(true);
  });
});

describe('MINEAI Plugin Architecture', () => {
  it('enforces dependency constraints when toggling plugins', () => {
    const pm = new PluginManager();
    expect(pm.isEnabled('core-navigation')).toBe(true);

    // Cannot disable core-navigation while dependent plugins are enabled
    expect(() => pm.setPluginEnabled('core-navigation', false)).toThrow(/depends on it/);

    // Can disable leaf plugin
    const disabled = pm.setPluginEnabled('advanced-mining', false);
    expect(disabled.enabled).toBe(false);
    expect(disabled.status).toBe('disabled');
  });
});

describe('MINEAI WorldChunkStreamer Block-Update Batching & Deduplication', () => {
  it('coalesces rapid blockUpdate bursts into a single block_updates_batch and drops no-op or out-of-bounds updates', () => {
    const streamer = new WorldChunkStreamer();
    const fakeBot = new EventEmitter() as any;
    fakeBot.entity = { position: { x: 8, y: 64, z: 8 } };
    fakeBot.world = { getColumn: () => true };
    fakeBot.blockAt = (v: { x: number; y: number; z: number }) => {
      if (v.y === 64) {
        return { name: 'stone', stateId: 1, displayName: 'Stone', hardness: 1.5, diggable: true, boundingBox: 'block', light: 15 };
      }
      return { name: 'air', stateId: 0, displayName: 'Air', hardness: 0, diggable: false, boundingBox: 'empty', light: 15 };
    };

    const emitted: any[] = [];
    const listener = (ev: any) => {
      if (ev.type === 'block_update' || ev.type === 'block_updates_batch') {
        emitted.push(ev);
      }
    };
    eventBus.on('ws_event', listener);

    try {
      streamer.attach(fakeBot, 0, 255);
      // Seed chunk (0,0) into loadedChunks
      (streamer as any).loadedChunks.set('0,0', {
        chunkX: 0,
        chunkZ: 0,
        key: '0,0',
        minY: 40,
        maxY: 92,
        timestamp: Date.now(),
        blocks: [{ x: 2, y: 64, z: 2, name: 'stone', stateId: 1, light: 15 }],
      });

      // 1. Burst 50 rapid updates to the SAME coordinate (2, 64, 2)
      for (let i = 0; i < 50; i++) {
        fakeBot.emit(
          'blockUpdate',
          { position: { x: 2, y: 64, z: 2 }, name: 'stone', stateId: 1 },
          { position: { x: 2, y: 64, z: 2 }, name: i % 2 === 0 ? 'cobblestone' : 'oak_planks', stateId: 10 + (i % 2) }
        );
      }

      // 2. Unchanged no-op update (should be ignored)
      fakeBot.emit(
        'blockUpdate',
        { position: { x: 3, y: 64, z: 3 }, name: 'dirt', stateId: 5 },
        { position: { x: 3, y: 64, z: 3 }, name: 'dirt', stateId: 5 }
      );

      // 3. Out-of-chunk / out-of-Y-band updates (should be ignored)
      fakeBot.emit(
        'blockUpdate',
        { position: { x: 500, y: 64, z: 500 }, name: 'air', stateId: 0 },
        { position: { x: 500, y: 64, z: 500 }, name: 'stone', stateId: 1 }
      );
      fakeBot.emit(
        'blockUpdate',
        { position: { x: 4, y: 10, z: 4 }, name: 'air', stateId: 0 },
        { position: { x: 4, y: 10, z: 4 }, name: 'stone', stateId: 1 }
      );

      // Nothing emitted synchronously per-packet
      expect(emitted.length).toBe(0);

      // Flush once: all 50 updates to (2,64,2) should coalesce to 1 entry in 1 batch event
      const flushed = streamer.flushBlockUpdates();
      expect(flushed).toBe(1);
      expect(emitted.length).toBe(1);
      expect(emitted[0].type).toBe('block_updates_batch');
      expect(emitted[0].payload.length).toBe(1);
      expect(emitted[0].payload[0].name).toBe('oak_planks');
    } finally {
      eventBus.removeListener('ws_event', listener);
      streamer.detach();
    }
  });

  it('streams newly entered chunks as the bot moves and unloads stale distant chunks', async () => {
    const streamer = new WorldChunkStreamer();
    const fakeBot = new EventEmitter() as any;
    fakeBot.entity = { position: { x: 8, y: 64, z: 8 } };
    const availableCols = new Set<string>(['0,0', '1,0', '10,0', '11,0']);
    fakeBot.world = {
      getColumn: (cx: number, cz: number) => (availableCols.has(`${cx},${cz}`) ? { cx, cz } : null),
    };
    fakeBot.blockAt = (v: { x: number; y: number; z: number }) => {
      if (v.y === 64) {
        return { name: 'grass_block', stateId: 9, transparent: false, light: 15, skyLight: 15 };
      }
      return { name: 'air', stateId: 0, transparent: true, light: 15, skyLight: 15 };
    };

    const chunkEvents: Array<{ type: string; key: string }> = [];
    const listener = (ev: any) => {
      if (ev.type === 'chunk_load' || ev.type === 'chunk_unload') {
        chunkEvents.push({ type: ev.type, key: ev.payload.key });
      }
    };
    eventBus.on('ws_event', listener);

    try {
      streamer.attach(fakeBot, 0, 255);
      streamer.scanInitialChunks();
      // Wait for drainChunkQueue to emit (0,0) and (1,0)
      await new Promise((r) => setTimeout(r, 150));
      expect(chunkEvents.some((e) => e.type === 'chunk_load' && e.key === '0,0')).toBe(true);
      expect(chunkEvents.some((e) => e.type === 'chunk_load' && e.key === '1,0')).toBe(true);

      // Simulate server delivering (2,0) AFTER initial spawn while bot stands in (0,0)
      availableCols.add('2,0');
      (streamer as any).syncAroundBotPosition();
      await new Promise((r) => setTimeout(r, 120));
      expect(chunkEvents.some((e) => e.type === 'chunk_load' && e.key === '2,0')).toBe(true);

      // Move bot far to chunk (10,0) and verify new chunks stream while (0,0) unloads
      fakeBot.entity.position = { x: 168, y: 64, z: 8 };
      (streamer as any).syncAroundBotPosition();
      await new Promise((r) => setTimeout(r, 150));
      expect(chunkEvents.some((e) => e.type === 'chunk_load' && e.key === '10,0')).toBe(true);
      expect(chunkEvents.some((e) => e.type === 'chunk_load' && e.key === '11,0')).toBe(true);
      expect(chunkEvents.some((e) => e.type === 'chunk_unload' && e.key === '0,0')).toBe(true);
    } finally {
      eventBus.removeListener('ws_event', listener);
      streamer.detach();
    }
  });
});

describe('MINEAI In-Game Chat Task Listener', () => {
  it('parses prefix triggers, bot-name mentions, and plugin-formatted server chat lines', () => {
    const cfg = { prefix: '!bot', allowBotNameMention: true };
    expect(parseAddressedChatTask('!bot mine iron 8', 'MineAI_Unit01', cfg)).toEqual({
      matched: true,
      taskText: 'mine iron 8',
    });
    expect(parseAddressedChatTask('MineAI_Unit01: come here', 'MineAI_Unit01', cfg)).toEqual({
      matched: true,
      taskText: 'come here',
    });
    expect(parseAddressedChatTask('@mineai_unit01 follow me', 'MineAI_Unit01', cfg)).toEqual({
      matched: true,
      taskText: 'follow me',
    });
    expect(parseAddressedChatTask('hello everyone', 'MineAI_Unit01', cfg)).toEqual({
      matched: false,
      taskText: '',
    });

    expect(parsePluginFormattedChatLine('[Admin] Steve: !bot status')).toEqual({
      sender: 'Steve',
      message: '!bot status',
    });
    expect(parsePluginFormattedChatLine('§a[VIP] §fAlex » !bot chop 5')).toEqual({
      sender: 'Alex',
      message: '!bot chop 5',
    });
    expect(parsePluginFormattedChatLine('<Notch> !bot help')).toEqual({
      sender: 'Notch',
      message: '!bot help',
    });
    expect(parsePluginFormattedChatLine('Server: Backup completed')).toBeNull();
  });

  it('executes instant in-game commands, ignores self-messages, enforces allowlist, and sends brief replies', async () => {
    const listener = new InGameChatTaskListener();
    const sentReplies: string[] = [];
    const fakeBot = new EventEmitter() as any;
    fakeBot.username = 'MineAI_ChatTest';
    fakeBot.health = 20;
    fakeBot.food = 18;
    fakeBot.entity = { position: new Vec3(12, 64, -4) };
    fakeBot.chat = (msg: string) => {
      sentReplies.push(msg);
    };

    const fakeCtx = {
      pathfinder: {
        getState: () => ({ status: 'idle' }),
        stop: () => {},
      },
      mining: { cancel: () => {} },
      building: { cancel: () => {} },
      inventory: {
        getSnapshot: () => ({ slots: [], totalItems: 0, emptySlots: 36 }),
      },
    } as any;

    listener.attach(fakeBot, fakeCtx);

    try {
      // Self-message must be ignored
      const selfRes = await listener.handleIncomingMessage('MineAI_ChatTest', '!bot status');
      expect(selfRes).toBeNull();
      expect(sentReplies.length).toBe(0);

      // Anyone mode (default): instant status command succeeds and replies briefly
      const statusRes = await listener.handleIncomingMessage('Steve', '!bot status');
      expect(statusRes).not.toBeNull();
      expect(statusRes!.status).toBe('completed');
      expect(statusRes!.mode).toBe('instant');
      expect(sentReplies.length).toBe(1);
      expect(sentReplies[0]).toContain('Pos (12, 64, -4)');

      // Allowlist mode blocks unlisted players and allows listed players
      listener.updateConfig({ accessMode: 'allowlist', allowlist: ['Alex'], cooldownMs: 500 });
      const blockedRes = await listener.handleIncomingMessage('Griefer', '!bot help');
      expect(blockedRes).not.toBeNull();
      expect(blockedRes!.status).toBe('ignored');

      await new Promise((r) => setTimeout(r, 700));
      const allowedRes = await listener.handleIncomingMessage('Alex', '@MineAI_ChatTest help');
      expect(allowedRes).not.toBeNull();
      expect(allowedRes!.status).toBe('completed');
      expect(sentReplies.length).toBe(2);
      expect(sentReplies[1]).toContain('Commands (!bot)');
    } finally {
      listener.detach();
    }
  });
});

describe('MINEAI Pathfinder Stuck Detection & Tiered Recovery', () => {
  it('detects stalled movement, skips while digging, triggers Tier 1 jump+strafe and Tier 2 snag avoidance', async () => {
    const engine = new PathfindingEngine();
    const controlCalls: Array<[string, boolean]> = [];
    const fakeBot = new EventEmitter() as any;
    fakeBot.version = '1.20.1';
    fakeBot.entity = { position: new Vec3(10, 64, 10), yaw: 0 };
    fakeBot.targetDigBlock = null;
    fakeBot.entities = {};
    fakeBot.clearControlStates = () => {};
    fakeBot.setControlState = (control: string, val: boolean) => {
      controlCalls.push([control, val]);
    };
    fakeBot.pathfinder = {
      thinkTimeout: 5000,
      tickTimeout: 40,
      setMovements: () => {},
      setGoal: () => {},
      stop: () => {},
    };

    engine.attach(fakeBot);
    try {
      engine.setPolicy({ autoRecoverStuck: true, stuckTimeoutMs: 1200, maxRecoveryAttempts: 3 });

      // Simulate active navigation stalled at (10, 64, 10) for 2000ms
      (engine as any).activeGoal = { kind: 'coords', x: 30, y: 64, z: 10, range: 1 };
      (engine as any).state.active = true;
      (engine as any).state.status = 'moving';
      (engine as any).lastProgressPos = new Vec3(10, 64, 10);
      (engine as any).lastProgressAt = Date.now() - 2000;

      // Should NOT trigger recovery while actively digging a block
      fakeBot.targetDigBlock = { name: 'stone' };
      expect(await engine.checkStuckAndRecover()).toBe(false);
      fakeBot.targetDigBlock = null;

      // Trigger Tier 1 recovery
      (engine as any).lastProgressPos = new Vec3(10, 64, 10);
      (engine as any).lastProgressAt = Date.now() - 2000;
      const tier1 = await engine.checkStuckAndRecover();
      expect(tier1).toBe(true);
      expect(engine.getState().status).toBe('recovering');
      expect(engine.getState().totalRecoveries).toBe(1);
      expect(engine.getState().lastRecoveryAction).toContain('Jump');
      expect(controlCalls.some(([ctrl, val]) => ctrl === 'jump' && val === true)).toBe(true);

      // Trigger Tier 2 recovery (obstacle coordinate penalization)
      (engine as any).lastProgressPos = new Vec3(10, 64, 10);
      (engine as any).lastProgressAt = Date.now() - 2000;
      const tier2 = await engine.checkStuckAndRecover();
      expect(tier2).toBe(true);
      expect(engine.getState().totalRecoveries).toBe(2);
      expect(engine.getState().lastRecoveryAction).toContain('Penalized obstacle');
      expect((engine as any).avoidedCoords.size).toBeGreaterThanOrEqual(2);
    } finally {
      engine.detach();
    }
  });

  it('selects the right harvest tool for each block and returns null when no tool is faster than hand', async () => {
    const engine = new PathfindingEngine();
    const mcData = (await import('minecraft-data')).default('26.3');
    const PrismarineBlock = (await import('prismarine-block')).default('26.3');

    const stone = PrismarineBlock.fromStateId(mcData.blocksByName.stone.defaultState, 0);
    const dirt = PrismarineBlock.fromStateId(mcData.blocksByName.dirt.defaultState, 0);
    const oakLog = PrismarineBlock.fromStateId(mcData.blocksByName.oak_log.defaultState, 0);
    const ironOre = PrismarineBlock.fromStateId(mcData.blocksByName.iron_ore.defaultState, 0);

    const makeItem = (name: string) => ({
      name,
      type: mcData.itemsByName[name].id,
      enchants: [],
    });

    const items = [
      makeItem('cobblestone'),
      makeItem('iron_shovel'),
      makeItem('iron_sword'),
      makeItem('wooden_pickaxe'),
      makeItem('iron_pickaxe'),
      makeItem('iron_axe'),
    ];

    const fakeBot = {
      entity: { effects: {} },
      inventory: { items: () => items },
    } as any;

    expect(engine.selectBestHarvestTool(fakeBot, stone)?.name).toBe('iron_pickaxe');
    expect(engine.selectBestHarvestTool(fakeBot, dirt)?.name).toBe('iron_shovel');
    expect(engine.selectBestHarvestTool(fakeBot, oakLog)?.name).toBe('iron_axe');
    expect(engine.selectBestHarvestTool(fakeBot, ironOre)?.name).toBe('iron_pickaxe');

    // When only unrelated tools/blocks are in inventory, return null (bare hand) instead of equipping them
    const onlyShovelAndBlock = {
      entity: { effects: {} },
      inventory: { items: () => [makeItem('cobblestone'), makeItem('iron_shovel')] },
    } as any;
    expect(engine.selectBestHarvestTool(onlyShovelAndBlock, stone)).toBeNull();
    expect(engine.selectBestHarvestTool(onlyShovelAndBlock, oakLog)).toBeNull();
  });

  it('wanders continuously and auto-respawns then resumes wandering after death', async () => {
    const automation = new AutomationEngine();
    let gotoCalls = 0;
    let respawnCalls = 0;

    const fakeBot = new EventEmitter() as any;
    fakeBot.entity = { position: new Vec3(0, 64, 0) };
    fakeBot.isAlive = true;
    fakeBot.health = 20;
    fakeBot.blockAt = () => null;
    fakeBot.respawn = () => {
      respawnCalls++;
      setTimeout(() => {
        fakeBot.isAlive = true;
        fakeBot.health = 20;
        fakeBot.emit('spawn');
      }, 60);
    };

    const fakePathfinder = {
      stop: () => {},
      gotoCoordinates: async (x: number, y: number, z: number) => {
        gotoCalls++;
        if (gotoCalls === 1) {
          // Simulate bot dying during first wander step
          fakeBot.isAlive = false;
          fakeBot.health = 0;
          fakeBot.emit('death');
          throw new Error('Died during pathfinding');
        }
        return { arrived: true, position: { x, y, z } };
      },
    } as any;

    const initial = automation.startWandering(fakeBot, fakePathfinder, {
      radius: 16,
      delayMs: 300,
      autoRespawn: true,
    });
    expect(initial.active).toBe(true);

    // Wait enough time for step 1 death -> respawn -> step 2 completion
    await new Promise((r) => setTimeout(r, 1500));

    const midState = automation.getWanderState();
    expect(midState.active).toBe(true);
    expect(respawnCalls).toBeGreaterThanOrEqual(1);
    expect(midState.respawns).toBeGreaterThanOrEqual(1);
    expect(midState.stepsCompleted).toBeGreaterThanOrEqual(1);

    const stopped = automation.stopWandering(fakePathfinder);
    expect(stopped.active).toBe(false);
  });

  it('parses Sponge .schem schematic, computes material requirements, skips blocks, and rotates preview area', async () => {
    const nbt = (await import('prismarine-nbt')).default;
    const zlib = await import('node:zlib');

    // 2x2x1 Sponge v2 schematic: (0,0,0)=cobblestone, (1,0,0)=oak_stairs[facing=north], (0,1,0)=torch, (1,1,0)=air
    const rawNbt = {
      type: 'compound',
      name: 'Schematic',
      value: {
        Version: { type: 'int', value: 2 },
        Width: { type: 'short', value: 2 },
        Height: { type: 'short', value: 2 },
        Length: { type: 'short', value: 1 },
        Palette: {
          type: 'compound',
          value: {
            'minecraft:air': { type: 'int', value: 0 },
            'minecraft:cobblestone': { type: 'int', value: 1 },
            'minecraft:oak_stairs[facing=north]': { type: 'int', value: 2 },
            'minecraft:torch': { type: 'int', value: 3 },
          },
        },
        BlockData: {
          type: 'byteArray',
          value: [1, 2, 3, 0],
        },
      },
    } as any;

    const gzBuf = zlib.gzipSync(nbt.writeUncompressed(rawNbt));
    const bp = await parseSchematicBuffer(gzBuf, 'mini_hut.schem');

    expect(bp.name).toBe('mini_hut');
    expect(bp.dimensions).toEqual({ x: 2, y: 2, z: 1 });
    expect(bp.blocks.length).toBe(3);
    expect(bp.blocks.map((b) => b.blockName)).toEqual(['cobblestone', 'oak_stairs', 'torch']);

    const builder = new BuildingEngine();
    builder.registerBlueprint(bp);

    const fakeBot = {
      inventory: {
        items: () => [{ name: 'cobblestone', count: 5 }],
      },
    } as any;

    // Without skipping: missing oak_stairs & torch
    const fullCheck = builder.checkAvailableMaterials(fakeBot, bp.id, []);
    expect(fullCheck.sufficient).toBe(false);
    expect(fullCheck.required).toEqual({ cobblestone: 1, oak_stairs: 1, torch: 1 });

    // Skip oak_stairs & torch -> only cobblestone required -> sufficient!
    const filteredCheck = builder.checkAvailableMaterials(fakeBot, bp.id, ['oak_stairs', 'torch']);
    expect(filteredCheck.sufficient).toBe(true);
    expect(filteredCheck.totalRequiredBlocks).toBe(1);
    expect(filteredCheck.totalSkippedBlocks).toBe(2);

    // Preview with skipBlocks + 90-degree rotation at chosen area (100, 64, 200)
    const preview = builder.setPreview(
      bp.id,
      { x: 100, y: 64, z: 200 },
      { skipBlocks: ['torch'], rotation: 90 }
    );
    expect(preview.length).toBe(2);
    expect(preview.some((p) => p.blockName === 'torch')).toBe(false);
    // At rotation=90, dx=1,dz=0 -> rx=0, rz=1 -> (100, 64, 201)
    expect(preview.find((p) => p.blockName === 'oak_stairs')).toMatchObject({ x: 100, y: 64, z: 201 });
  });

  it('computes surplus build materials, remembers chest contents, and blocks restricted zone breaks', async () => {
    const builder = new BuildingEngine();
    // wall_5x3 requires 15 cobblestone
    const surplus = builder.computeSurplusMaterials(
      [
        { name: 'cobblestone', count: 32 },
        { name: 'oak_planks', count: 10 },
      ],
      'wall_5x3',
      []
    );
    expect(surplus).toEqual([{ item: 'cobblestone', surplus: 17, required: 15, available: 32 }]);

    const recorded = builder.recordChestContents({ x: 12, y: 64, z: -4 }, { oak_planks: 17, cobblestone: 4 }, 'Build Stash');
    expect(recorded.key).toBe('12,64,-4');
    expect(builder.listChestMemory()[0].items.oak_planks).toBe(17);

    const rz = new RestrictedZoneManager();
    const zone = rz.addZone({ name: 'Spawn Shrine', minX: 5, maxX: 15, minZ: -5, maxZ: 5 });
    expect(rz.isRestricted({ x: 10, y: 64, z: 0 })).toBe(true);
    expect(rz.isRestricted({ x: 20, y: 64, z: 0 })).toBe(false);

    // Wire RestrictedZoneManager into PathfindingEngine and verify safeToBreak blocks it
    const pf = new PathfindingEngine();
    pf.setRestrictedZoneManager(rz);
    const mcData = (await import('minecraft-data')).default('1.20.1');
    let capturedMovements: any = null;
    const fakeBot = {
      version: '1.20.1',
      registry: mcData,
      pathfinder: {
        setMovements: (m: any) => {
          capturedMovements = m;
        },
      },
    } as any;
    (pf as any).bot = fakeBot;
    (pf as any).applyMovements();

    expect(capturedMovements).not.toBeNull();
    expect(capturedMovements.exclusionAreasBreak.length).toBeGreaterThanOrEqual(1);
    expect(capturedMovements.exclusionAreasStep.length).toBeGreaterThanOrEqual(1);
    const insideBlock = { name: 'stone', position: new Vec3(10, 64, 0), diggable: true, type: mcData.blocksByName.stone.id };
    expect(capturedMovements.safeToBreak(insideBlock)).toBe(false);
    expect(capturedMovements.exclusionStep(insideBlock)).toBeGreaterThanOrEqual(1000);

    // Neighbor generator must never emit moves entering the restricted zone
    const fakeWorldBot = {
      ...fakeBot,
      entity: { position: new Vec3(4.5, 64, 0.5), effects: {} },
      game: { minY: 0 },
      inventory: { items: () => [] },
      entities: {},
      blockAt: (p: any) => {
        if (p.y <= 63) {
          return {
            type: mcData.blocksByName.stone.id,
            name: 'stone',
            boundingBox: 'block',
            shapes: [[0, 0, 0, 1, 1, 1]],
            position: p,
            digTime: () => 500,
          };
        }
        return { type: 0, name: 'air', boundingBox: 'empty', shapes: [], position: p, digTime: () => 0 };
      },
    };
    fakeWorldBot.pathfinder.bestHarvestTool = () => null;
    (pf as any).bot = fakeWorldBot;
    (pf as any).applyMovements();
    const neighbors = capturedMovements.getNeighbors({ x: 4, y: 64, z: 0, remainingBlocks: 0 });
    expect(neighbors.some((m: any) => rz.isRestricted({ x: m.x, y: m.y, z: m.z }))).toBe(false);
    await expect(pf.gotoCoordinates(10, 64, 0, 0)).rejects.toThrow(/restricted zone/i);

    expect(rz.removeZone(zone.id)).toBe(true);
    expect(rz.isRestricted({ x: 10, y: 64, z: 0 })).toBe(false);

    // Surface pathfinding must refuse entering cave_air / low-skyLight caves when heading to a surface target
    const caveBot = {
      ...fakeWorldBot,
      blockAt: (p: any) => {
        if (p.y <= 63) {
          return {
            type: mcData.blocksByName.stone.id,
            name: 'stone',
            boundingBox: 'block',
            shapes: [[0, 0, 0, 1, 1, 1]],
            position: p,
            digTime: () => 500,
            skyLight: 0,
          };
        }
        // (5, 64..65, 0) is a cave mouth (cave_air, skyLight=2); other surface blocks are air with skyLight=15
        if (p.x === 5 && p.z === 0 && (p.y === 64 || p.y === 65)) {
          return { type: 0, name: 'cave_air', boundingBox: 'empty', shapes: [], position: p, digTime: () => 0, skyLight: 2 };
        }
        return { type: 0, name: 'air', boundingBox: 'empty', shapes: [], position: p, digTime: () => 0, skyLight: 15 };
      },
    };
    let caveMovements: any = null;
    caveBot.pathfinder = {
      setMovements: (m: any) => {
        caveMovements = m;
      },
      bestHarvestTool: () => null,
    };
    (pf as any).bot = caveBot;
    (pf as any).applyMovements(true);
    const surfaceNeighbors = caveMovements.getNeighbors({ x: 4, y: 64, z: 0, remainingBlocks: 0 });
    expect(surfaceNeighbors.some((m: any) => m.x === 5 && m.z === 0)).toBe(false);

    // When intentionally routing to an underground goal (preferSurface=false), cave entry IS permitted
    (pf as any).applyMovements(false);
    const undergroundNeighbors = caveMovements.getNeighbors({ x: 4, y: 64, z: 0, remainingBlocks: 0 });
    expect(undergroundNeighbors.some((m: any) => m.x === 5 && m.z === 0)).toBe(true);
  });

  it('verifies wood dependencies, chest stash, ordered biome-aware queue, biome memory, explore, inventory-full & restart recovery (10 acceptance scenarios)', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mineai-gather-'));
    const biomeFile = path.join(tmpDir, 'biomes.json');
    const queueFile = path.join(tmpDir, 'queue.json');

    try {
      // Craft plan math check
      expect(getWoodCraftPlan('oak_door', 2)).toMatchObject({
        species: 'oak',
        logName: 'oak_log',
        plankName: 'oak_planks',
        planksNeeded: 6,
        logsNeeded: 2,
        requiresTable: true,
      });
      expect(getWoodCraftPlan('spruce_fence', 3)).toMatchObject({
        species: 'spruce',
        logName: 'spruce_log',
        planksNeeded: 4,
        sticksNeeded: 2,
        requiresTable: true,
      });

      const builder = new BuildingEngine();
      const biomeMem = new BiomeResourceMemory(biomeFile);
      biomeMem.recordDiscovery({ resource: 'oak_log', biome: 'forest', coordinates: { x: 120, y: 70, z: -40 } });
      biomeMem.recordDiscovery({ resource: 'stone', biome: 'forest', coordinates: { x: 130, y: 66, z: -35 } });
      biomeMem.recordDiscovery({ resource: 'sand', biome: 'desert', coordinates: { x: 2400, y: 65, z: 800 } });
      biomeMem.recordDiscovery({ resource: 'iron_ore', biome: 'forest', coordinates: { x: 115, y: 55, z: -38 } });

      const bpA = builder.registerBlueprint({
        id: 'test-complex-bp',
        name: 'Multi-Biome Outpost',
        description: 'Acceptance test schematic',
        author: 'Test',
        dimensions: { x: 4, y: 2, z: 4 },
        blocks: [
          ...Array.from({ length: 8 }, (_, i) => ({ dx: i % 4, dy: 0, dz: 0, blockName: 'oak_planks' })),
          { dx: 0, dy: 1, dz: 0, blockName: 'oak_door' },
          { dx: 1, dy: 1, dz: 0, blockName: 'oak_door' },
          ...Array.from({ length: 4 }, (_, i) => ({ dx: i, dy: 0, dz: 1, blockName: 'stone' })),
          ...Array.from({ length: 4 }, (_, i) => ({ dx: i, dy: 0, dz: 2, blockName: 'sand' })),
          { dx: 0, dy: 1, dz: 1, blockName: 'spruce_log' },
        ],
      });

      const invMap: Record<string, number> = { cobblestone: 0 };
      const addInv = (name: string, n: number) => {
        invMap[name] = (invMap[name] || 0) + n;
        if (invMap[name] <= 0) delete invMap[name];
      };
      const chestMap: Record<string, number> = {};
      let simEmptySlots = 20;
      const visitedCoords: Array<{ x: number; y: number; z: number }> = [];
      let spruceMined = 0;

      const makeBot = (startPos = { x: 100, y: 68, z: -30 }) => {
        const botPos = new Vec3(startPos.x, startPos.y, startPos.z);
        const botObj: any = {
          version: '1.20.1',
          entity: { position: botPos },
          game: { dimension: 'overworld' },
          inventory: {
            items: () =>
              Object.entries(invMap).map(([name, count], idx) => ({
                type: idx + 1,
                name,
                count,
                maxDurability: 250,
                durabilityUsed: 10,
              })),
          },
          findBlocks: ({ matching }: any) => {
            // Test 5: discover spruce_log in taiga after bot moves away
            const mcData = (botObj as any).__mcData;
            const spruceId = mcData?.blocksByName?.spruce_log?.id;
            if (Array.isArray(matching) && spruceId && matching.includes(spruceId) && botObj.entity.position.x > 120) {
              return [new Vec3(145, 72, -10)];
            }
            return [];
          },
          findBlock: ({ matching }: any) => {
            const ids = Array.isArray(matching) ? matching : [matching];
            const mcData = (botObj as any).__mcData;
            if (ids.includes(mcData?.blocksByName?.spruce_log?.id) && botObj.entity.position.x > 120) {
              return { name: 'spruce_log', biome: { name: 'taiga' }, position: new Vec3(145, 72, -10) };
            }
            if (ids.length === 1 && ids[0] === mcData?.blocksByName?.furnace?.id) {
              return { name: 'furnace', position: new Vec3(101, 68, -30) };
            }
            if (ids.length === 1 && ids[0] === mcData?.blocksByName?.crafting_table?.id) {
              return { name: 'crafting_table', position: new Vec3(102, 68, -30) };
            }
            return { name: 'chest', position: new Vec3(103, 68, -30) };
          },
          openFurnace: async () => {
            let smeltedOutput: { name: string; count: number } | null = null;
            return {
              putFuel: async (typeId: number, _m: any, qty: number) => {
                const it = botObj.inventory.items().find((x: any) => x.type === typeId);
                if (it) addInv(it.name, -qty);
              },
              putInput: async (typeId: number, _m: any, qty: number) => {
                const it = botObj.inventory.items().find((x: any) => x.type === typeId);
                if (it) {
                  addInv(it.name, -qty);
                  const outName =
                    it.name === 'cobblestone'
                      ? 'stone'
                      : it.name.includes('iron')
                      ? 'iron_ingot'
                      : it.name === 'sand'
                      ? 'glass'
                      : it.name;
                  smeltedOutput = { name: outName, count: qty };
                }
              },
              outputItem: () => smeltedOutput,
              takeOutput: async () => {
                if (smeltedOutput) {
                  addInv(smeltedOutput.name, smeltedOutput.count);
                  smeltedOutput = null;
                }
              },
              close: () => undefined,
            };
          },
          blockAt: (pos: Vec3) => {
            if (pos.x === 103 && pos.y === 68 && pos.z === -30) {
              return { name: 'chest', biome: { name: 'forest' }, boundingBox: 'block', position: pos };
            }
            if (pos.x === 145 && pos.y === 72 && pos.z === -10) {
              return { name: 'spruce_log', biome: { name: 'taiga' }, boundingBox: 'block', position: pos };
            }
            const curBiome = pos.x > 2000 ? 'desert' : pos.x > 135 ? 'taiga' : 'forest';
            return { name: 'air', biome: { name: curBiome }, boundingBox: pos.y <= 64 ? 'block' : 'empty', position: pos };
          },
          openContainer: async () => ({
            inventoryStart: 27,
            get slots() {
              const entries = Object.entries(chestMap);
              return Array.from({ length: 27 }, (_, i) =>
                entries[i] ? { name: entries[i][0], count: entries[i][1] } : null
              );
            },
            containerItems: () => Object.entries(chestMap).map(([name, count], i) => ({ type: i + 1, name, count })),
            deposit: async (typeId: number, _meta: any, qty: number) => {
              const item = botObj.inventory.items().find((it: any) => it.type === typeId);
              if (item) {
                addInv(item.name, -qty);
                chestMap[item.name] = (chestMap[item.name] || 0) + qty;
                simEmptySlots = Math.min(36, simEmptySlots + 1);
              }
            },
            withdraw: async () => undefined,
            close: () => undefined,
          }),
        };
        return botObj;
      };

      const mcData = (await import('minecraft-data')).default('1.20.1');
      const bot = makeBot();
      bot.__mcData = mcData;

      // Test 1 & Test 2 & Test 6: Fresh ordered queue + subtract existing inventory + biome grouping
      addInv('stone', 2); // Only 2 more stone needed instead of 4!
      const planned = buildOrderedGatherQueue({
        blueprint: bpA,
        bot,
        chestMemory: builder.listChestMemory(),
        biomeMemory: biomeMem,
      });
      const stoneQ = planned.items.find((i) => i.resource === 'stone')!;
      expect(stoneQ.availableAtStart).toBe(2);
      expect(stoneQ.needToCollect).toBe(2);
      // Forest cluster items (stone, oak_planks, oak_door) must sort BEFORE distant desert sand (2400,800) & unknown spruce_log!
      const stoneIdx = planned.items.findIndex((i) => i.resource === 'stone');
      const sandIdx = planned.items.findIndex((i) => i.resource === 'sand');
      const spruceIdx = planned.items.findIndex((i) => i.resource === 'spruce_log');
      expect(stoneIdx).toBeLessThan(sandIdx);
      expect(sandIdx).toBeLessThan(spruceIdx);

      const fakePathfinder: any = {
        gotoCoordinates: async (x: number, y: number, z: number) => {
          bot.entity.position = new Vec3(x, y, z);
          visitedCoords.push({ x, y, z });
          return { reached: true, position: { x, y, z } };
        },
      };
      const fakeInventory: any = {
        getSnapshot: () => ({ emptySlots: simEmptySlots, slots: [], quickBarSlot: 0, totalItems: 0 }),
        craftItem: async (_b: any, _pf: any, itemName: string, qty: number) => {
          const plan = getWoodCraftPlan(itemName, qty)!;
          if (itemName === 'oak_planks') {
            const t = Math.ceil(qty / 4);
            addInv('oak_log', -t);
            addInv('oak_planks', t * 4);
            return { crafted: t * 4, itemName };
          }
          addInv('oak_planks', -plan.planksNeeded);
          addInv(itemName, plan.yieldTotal);
          return { crafted: plan.yieldTotal, itemName };
        },
      };
      const fakeAutomation: any = {
        chopTrees: async (_b: any, _pf: any, _inv: any, count: number, _ir: any, pref?: string[]) => {
          const log = pref?.[0] || 'oak_log';
          addInv(log, count);
          if (log === 'spruce_log') spruceMined += count;
          return { chopped: count };
        },
      };
      const fakeMining: any = {
        mine: async (_b: any, _pf: any, _inv: any, cfg: any) => {
          // Test 8: trigger inventory full once during sand mining to verify deposit + resume
          if (cfg.targetOre === 'sand' && (invMap['sand'] || 0) === 0) {
            simEmptySlots = 1; // Triggers returning + chest deposit before continuing
          }
          const dropName =
            cfg.targetOre === 'stone'
              ? 'cobblestone'
              : cfg.targetOre === 'coal_ore'
              ? 'coal'
              : cfg.targetOre === 'iron_ore'
              ? 'raw_iron'
              : cfg.targetOre;
          addInv(dropName, cfg.count);
          return { minedCount: cfg.count, target: cfg.targetOre, mode: cfg.mode, coordinatesMined: [] };
        },
      };

      const gatherMgr = new SchematicGatherManager(queueFile);
      const report = await gatherMgr.startGather(
        {
          bot,
          building: builder,
          pathfinder: fakePathfinder,
          inventory: fakeInventory,
          mining: fakeMining,
          automation: fakeAutomation,
          biomeMemory: biomeMem,
        },
        { blueprint: bpA }
      );

      // Test 3: Bot travelled to stored desert coords (2400, 65, 800) for sand
      expect(visitedCoords.some((c) => c.x === 2400 && c.z === 800)).toBe(true);
      // Test 5: Bot explored, discovered spruce_log in taiga, and persisted it into biome memory
      expect(spruceMined).toBe(1);
      expect(biomeMem.getLocationsForResource('spruce_log').some((l) => l.biome === 'taiga')).toBe(true);
      // Test 8 + Test 10: Deposit to chest worked AND report verified complete preparation (1 surplus oak_door stored in chest!)
      expect(report.stillMissing).toEqual([]);
      expect(report.queue?.allReady).toBe(true);
      expect(builder.listChestMemory().length).toBeGreaterThanOrEqual(1);

      // Test 4: Reload BiomeResourceMemory from disk and confirm desert coords survived restart
      const biomeReloaded = new BiomeResourceMemory(biomeFile);
      const reloadedSand = biomeReloaded.findNearestKnownLocation('sand', { x: 0, y: 64, z: 0 });
      expect(reloadedSand?.biome).toBe('desert');
      expect(reloadedSand?.coordinates).toMatchObject({ x: 2400, y: 65, z: 800 });

      // Test 7: Upload a new schematic -> resets old queue cleanly while preserving inventory & biome memory
      const bpB = builder.registerBlueprint({
        id: 'test-bp-b',
        name: 'Small Sand Wall',
        description: 'New schematic test',
        author: 'Test',
        dimensions: { x: 2, y: 1, z: 1 },
        blocks: [
          { dx: 0, dy: 0, dz: 0, blockName: 'sand' },
          { dx: 1, dy: 0, dz: 0, blockName: 'sand' },
        ],
      });
      const qNew = gatherMgr.planForSchematic({
        blueprint: bpB,
        bot,
        building: builder,
        biomeMemory: biomeReloaded,
        isNewSchematic: true,
      });
      expect(qNew.blueprintId).toBe('test-bp-b');
      expect(qNew.items.length).toBe(1);
      expect(qNew.allReady).toBe(true); // Inventory already holds collected sand from Test 1-6!

      // Test 9: Restart recovery preserves paused/interrupted queue without repeating completed tasks
      fs.writeFileSync(
        queueFile,
        JSON.stringify({
          ...qNew,
          active: true,
          blueprintId: bpA.id,
          blueprintName: bpA.name,
          items: [
            { ...qNew.items[0], resource: 'stone', required: 4, availableAtStart: 4, needToCollect: 0, collected: 4, status: 'completed' },
            { ...qNew.items[0], id: 'rem-1', resource: 'spruce_log', required: 1, availableAtStart: 0, needToCollect: 1, collected: 0, status: 'pending' },
          ],
        }),
        'utf8'
      );
      const restoredMgr = new SchematicGatherManager(queueFile);
      const restoredState = restoredMgr.getQueueState();
      expect(restoredState.paused).toBe(true);
      expect(restoredState.currentTaskDescription).toContain('Paused on restart');
      expect(restoredState.items[0].status).toBe('completed');
      expect(restoredState.items[1].status).toBe('pending');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('MINEAI End-to-End Integration against Local Minecraft Java Protocol Server', () => {
  const testServer = new LocalMinecraftTestServer();
  const manager = new BotConnectionManager({ dataDir: null });

  afterAll(async () => {
    await manager.disconnect();
    await testServer.stop();
  });

  it('detects version, connects, streams chunks, tracks entities, reads inventory, navigates, digs, and disconnects on MC 1.20.1', async () => {
    // 1. Start real local Minecraft Java 1.20.1 server on ephemeral port
    const sb = await testServer.start({ port: 0, version: '1.20.1' });
    expect(sb.running).toBe(true);
    expect(sb.port).toBeGreaterThan(0);

    // 2. Auto-detect server version via minecraft-protocol ping
    const ping = await detectServerVersion(sb.host, sb.port, 4000);
    expect(ping.reachable).toBe(true);
    expect(ping.detectedVersion).toBe('1.20.1');

    // 3. Connect real Mineflayer bot with version='auto'
    const telemetry = await manager.connect({
      host: sb.host,
      port: sb.port,
      username: 'MineAI_TestBot',
      auth: 'offline',
      version: 'auto',
      timeoutMs: 10000,
    });
    expect(telemetry.status).toBe('connected');
    expect(telemetry.serverVersion).toBe('1.20.1');

    // Allow initial chunk queue & starter slots to sync
    await new Promise((r) => setTimeout(r, 450));

    // 4. Verify real observed chunks were extracted (no fabricated terrain)
    const chunks = manager.world.getCachedChunks();
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.some((c) => c.blocks.length > 0)).toBe(true);

    // 5. Verify entity radar detected spawned protocol entities
    const ctx = manager.getRuntimeContext();
    const nearbyRes = await functionRegistry.execute('getNearbyEntities', { maxDistance: 64 }, ctx);
    expect(nearbyRes.success).toBe(true);
    const ents = nearbyRes.data as Array<{ name: string; category: string }>;
    expect(ents.length).toBeGreaterThanOrEqual(3);
    expect(ents.some((e) => e.category === 'hostile')).toBe(true);
    expect(ents.some((e) => e.category === 'villager')).toBe(true);

    // 6. Verify block detection & inspection
    const findTable = await functionRegistry.execute('findBlock', { blockName: 'crafting_table', maxDistance: 32 }, ctx);
    expect(findTable.success).toBe(true);
    expect((findTable.data as any).found).toBe(true);

    const inspectRes = await functionRegistry.execute(
      'inspectBlock',
      { x: 10, y: 64, z: 8 },
      ctx
    );
    expect(inspectRes.success).toBe(true);
    expect((inspectRes.data as any).name).toBe('crafting_table');

    // 7. Verify inventory reading & equipping
    const invRes = await functionRegistry.execute('getInventory', {}, ctx);
    expect(invRes.success).toBe(true);
    expect((invRes.data as any).totalItems).toBeGreaterThan(0);

    const equipRes = await functionRegistry.execute('equipItem', { itemName: 'iron_pickaxe', destination: 'hand' }, ctx);
    expect(equipRes.success).toBe(true);

    // 8. Verify real pathfinding movement
    const navRes = await functionRegistry.execute('goTo', { x: 10, y: 64, z: 10, range: 2 }, ctx);
    expect(navRes.success).toBe(true);

    // 9. Verify console command execution (/status, /nearby) & live in-game chat task
    const statusOut = await executeConsoleCommand('/status', ctx, 'app');
    expect(statusOut.success).toBe(true);
    expect(statusOut.message).toContain('MC 1.20.1');

    const chatRec = await manager.chatTasks.handleIncomingMessage('Steve', '!bot status');
    expect(chatRec).not.toBeNull();
    expect(chatRec!.status).toBe('completed');
    expect(chatRec!.reply).toContain('Pos (');

    // 10. Verify keep-alive timeout floor & saved test server registry (no Bedrock protocol enabled)
    expect(manager.getConfig().keepAliveTimeoutMs).toBeGreaterThanOrEqual(30000);
    const saved = manager.getSavedServers();
    expect(saved.some((s) => s.edition === 'java' && s.host === 'sharp-rod-147.anvil-mc.app' && s.connectable)).toBe(true);
    expect(saved.some((s) => s.edition === 'bedrock_ref' && s.host === 'sg-2.anvil-mc.com' && s.port === 7878 && !s.connectable)).toBe(true);

    // 10b. Verify Restricted Zone blocks bot.canDigBlock, bot.dig, digBlock function, and raw block_dig packet
    const testZone = manager.restrictedZones.addZone({
      name: 'Temp Test Protected Block',
      minX: 9,
      maxX: 11,
      minZ: 7,
      maxZ: 9,
    });
    manager.pathfinder.refreshMovements();
    try {
      const liveBot = manager.getBot()!;
      const targetBlk = liveBot.blockAt(new Vec3(10, 64, 8))!;
      expect(liveBot.canDigBlock(targetBlk)).toBe(false);
      await expect(liveBot.dig(targetBlk, true)).rejects.toThrow(/restricted zone/i);

      const digFnRes = await functionRegistry.execute('digBlock', { x: 10, y: 64, z: 8 }, ctx);
      expect(digFnRes.success).toBe(false);

      // Even direct client packet write (status 0/2/3 including MC 26.3 finish=3) must be dropped by protocol guard
      liveBot._client.write('block_dig', { status: 0, location: { x: 10, y: 64, z: 8 }, face: 1 });
      liveBot._client.write('block_dig', { status: 2, location: { x: 10, y: 64, z: 8 }, face: 1 });
      liveBot._client.write('block_dig', { status: 3, location: { x: 10, y: 64, z: 8 }, face: 1 });
      await new Promise((r) => setTimeout(r, 120));
      expect(liveBot.blockAt(new Vec3(10, 64, 8))?.name).toBe('crafting_table');
    } finally {
      manager.restrictedZones.removeZone(testZone.id);
    }

    // 10c. Verify RestrictedZoneManager persistence across restarts
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const tmpZoneFile = path.join(os.tmpdir(), `mineai-zones-${Date.now()}.json`);
    const rzA = new RestrictedZoneManager(tmpZoneFile);
    rzA.addZone({ name: 'Home Base', minX: -10, maxX: 10, minZ: -10, maxZ: 10 });
    const rzB = new RestrictedZoneManager(tmpZoneFile);
    expect(rzB.listZones().length).toBe(1);
    expect(rzB.isRestricted({ x: 0, y: 64, z: 0 })).toBe(true);
    try {
      fs.unlinkSync(tmpZoneFile);
    } catch {
      // ignore
    }

    // 10d. Verify SavedLocationManager CRUD, disk persistence, console commands & gotoSavedLocation
    const tmpLocFile = path.join(os.tmpdir(), `mineai-locations-${Date.now()}.json`);
    const locMgrA = new SavedLocationManager(tmpLocFile);
    const savedLoc = locMgrA.saveLocation({
      name: 'Main Base',
      category: 'base',
      x: 10,
      y: 64,
      z: 10,
      dimension: 'overworld',
      notes: 'Primary starter hut',
    });
    expect(savedLoc.name).toBe('Main Base');
    const locMgrB = new SavedLocationManager(tmpLocFile);
    expect(locMgrB.listLocations().length).toBe(1);
    expect(locMgrB.findByNameOrId('main base')?.x).toBe(10);
    expect(locMgrB.removeLocation(savedLoc.id)).toBe(true);
    expect(locMgrB.listLocations().length).toBe(0);
    try {
      fs.unlinkSync(tmpLocFile);
    } catch {
      // ignore
    }

    const saveCmdRes = await executeConsoleCommand('/savebase Spawn Camp', ctx, 'app');
    expect(saveCmdRes.success).toBe(true);
    const listCmdRes = await executeConsoleCommand('/bases', ctx, 'app');
    expect(listCmdRes.success).toBe(true);
    expect(listCmdRes.message).toContain('Spawn Camp');
    const gotoSavedRes = await functionRegistry.execute('gotoSavedLocation', { name: 'Spawn Camp', range: 2 }, ctx);
    expect(gotoSavedRes.success).toBe(true);
    const delSavedRes = await functionRegistry.execute('deleteSavedLocation', { name: 'Spawn Camp' }, ctx);
    expect(delSavedRes.success).toBe(true);

    // 11. Clean disconnect
    const afterDisc = await manager.disconnect();
    expect(afterDisc.status).toBe('disconnected');
  }, 20000);

  it('connects and spawns cleanly on legacy Minecraft 1.12.2 protocol', async () => {
    const sb = await testServer.start({ port: 0, version: '1.12.2' });
    const telemetry = await manager.connect({
      host: sb.host,
      port: sb.port,
      username: 'MineAI_LegacyBot',
      auth: 'offline',
      version: 'auto',
      timeoutMs: 10000,
    });
    expect(telemetry.status).toBe('connected');
    expect(telemetry.serverVersion).toBe('1.12.2');
    await manager.disconnect();
  }, 15000);
});
