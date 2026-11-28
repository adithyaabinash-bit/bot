import express from 'express';
import { LOCAL_SESSION_TOKEN, isLocalRequest, requireLocalAuth } from './authMiddleware.ts';
import { connectionManager } from '../connection/connectionManager.ts';
import { detectServerVersion } from '../version/detectVersion.ts';
import { versionManager } from '../version/compatibility.ts';
import { functionRegistry } from '../bot/functionRegistry.ts';
import { aiCommandEngine } from '../ai/aiCommandEngine.ts';
import { executeConsoleCommand } from '../commands/commandConsole.ts';
import { pluginManager } from '../plugins/pluginManager.ts';
import { localTestServer } from '../world/sandboxServer.ts';
import { logger } from '../utils/logger.ts';
import { BlockMapping } from '../version/blockMapping.ts';
import { parseSchematicBuffer } from '../building/schematicParser.ts';

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '16mb' }));

  // Bootstrap local session token for authorized client
  router.get('/auth/session', (req, res) => {
    if (!isLocalRequest(req)) {
      res.status(403).json({ error: 'Unauthorized client origin' });
      return;
    }
    res.json({ token: LOCAL_SESSION_TOKEN });
  });

  // Public health check
  router.get('/health', (_req, res) => {
    res.json({ ok: true, status: connectionManager.getStatus() });
  });

  // All operational API routes require local session authentication
  router.use(requireLocalAuth);

  // ── STATUS ────────────────────────────────────────────────────────────
  router.get('/status', (_req, res) => {
    const bot = connectionManager.getBot();
    res.json({
      telemetry: connectionManager.getTelemetry(),
      connectionConfig: connectionManager.getConfig(),
      compatibility: connectionManager.getCompatibility(),
      entities: connectionManager.entities.getNearbyEntities(bot, 64),
      inventory: connectionManager.inventory.getSnapshot(bot),
      pathfinding: connectionManager.pathfinder.getState(),
      combatPolicy: connectionManager.combat.getPolicy(),
      tasks: aiCommandEngine.listTasks(),
      plugins: pluginManager.listPlugins(),
      logs: logger.getRecent(150),
      sandbox: localTestServer.getState(),
      buildPreview: connectionManager.building.getPreviewState(),
      chatTaskConfig: connectionManager.chatTasks.getConfig(),
      chatTaskHistory: connectionManager.chatTasks.getHistory(),
      savedServers: connectionManager.getSavedServers(),
      fishing: connectionManager.fishing.getState(),
      restrictedZones: connectionManager.restrictedZones.listZones(),
      chestMemory: connectionManager.building.listChestMemory(),
      gatherQueue: connectionManager.gatherManager.getQueueState(),
      biomeMemory: connectionManager.biomeMemory.getSnapshot(),
    });
  });

  // ── CONNECTION ────────────────────────────────────────────────────────
  router.post('/connection/ping', async (req, res) => {
    const host = String(req.body?.host || '127.0.0.1');
    const port = Number(req.body?.port || 25565);
    const result = await detectServerVersion(host, port, 5000);
    const compatibility = result.detectedVersion ? versionManager.checkCompatibility(result.detectedVersion) : null;
    res.json({ ping: result, compatibility });
  });

  router.post('/connection/connect', async (req, res) => {
    try {
      const telemetry = await connectionManager.connect(req.body || {});
      res.json({ success: true, telemetry, compatibility: connectionManager.getCompatibility() });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : String(err),
        telemetry: connectionManager.getTelemetry(),
      });
    }
  });

  router.post('/connection/disconnect', async (_req, res) => {
    const telemetry = await connectionManager.disconnect();
    res.json({ success: true, telemetry });
  });

  router.post('/connection/reconnect', async (_req, res) => {
    try {
      const telemetry = await connectionManager.reconnect();
      res.json({ success: true, telemetry });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.patch('/connection/config', (req, res) => {
    const config = connectionManager.updateConfig(req.body || {});
    res.json({ success: true, config });
  });

  // ── VERSION COMPATIBILITY ─────────────────────────────────────────────
  router.get('/version/matrix', (_req, res) => {
    res.json({
      matrix: versionManager.getCompatibilityMatrix(),
      selectable: versionManager.getSelectableVersions(),
    });
  });

  router.get('/version/check/:version', (req, res) => {
    res.json(versionManager.checkCompatibility(req.params.version));
  });

  // ── WORLD INSPECTION ──────────────────────────────────────────────────
  router.get('/world/chunks', (_req, res) => {
    res.json({ chunks: connectionManager.world.getCachedChunks() });
  });

  router.post('/world/inspect', (req, res) => {
    const { x, y, z } = req.body || {};
    const info = connectionManager.world.inspectBlock(Number(x), Number(y), Number(z));
    if (!info) {
      res.status(404).json({ success: false, error: 'Block not in loaded observed chunks' });
      return;
    }
    res.json({ success: true, block: info });
  });

  // ── PATHFINDING ───────────────────────────────────────────────────────
  router.post('/pathfinding/goto', async (req, res) => {
    const { x, y, z, range } = req.body || {};
    const task = await aiCommandEngine.runSingleFunctionTask(
      'ui',
      `Go to (${x}, ${y}, ${z})`,
      'goTo',
      { x: Number(x), y: Number(y), z: Number(z), range: range !== undefined ? Number(range) : 1 },
      connectionManager.getRuntimeContext()
    );
    res.json({ success: task.status === 'completed', task, error: task.error });
  });

  router.post('/pathfinding/nearest', async (req, res) => {
    const targetType = String(req.body?.targetType || 'tree');
    const ctx = connectionManager.getRuntimeContext();
    const bot = ctx.getBot();
    if (!bot?.entity) {
      res.status(400).json({ success: false, error: 'Bot is not connected' });
      return;
    }

    try {
      if (targetType === 'village') {
        const task = await aiCommandEngine.runSingleFunctionTask('ui', 'Go to nearest village', 'findVillage', {}, ctx);
        res.json({ success: task.status === 'completed', task, error: task.error });
        return;
      }

      const mapper = new BlockMapping(bot.version || '1.20.1');
      let ids: number[] = [];
      let label = targetType;
      if (targetType === 'tree') {
        ids = mapper.getTreeLogIds();
        label = 'nearest tree';
      } else if (targetType === 'iron_ore') {
        ids = mapper.resolveBlockIds('iron_ore');
        label = 'nearest iron ore';
      } else if (targetType === 'crafting_table') {
        ids = mapper.resolveBlockIds('crafting_table');
        label = 'nearest crafting table';
      } else {
        ids = mapper.resolveBlockIds(targetType);
      }

      const found = bot.findBlock({ matching: ids, maxDistance: 64 });
      if (!found) {
        res.status(404).json({ success: false, error: `No ${label} observed within 64 blocks` });
        return;
      }

      const task = await aiCommandEngine.runSingleFunctionTask(
        'ui',
        `Go to ${label} (${found.position.x}, ${found.position.y}, ${found.position.z})`,
        'goTo',
        { x: found.position.x, y: found.position.y, z: found.position.z, range: 2 },
        ctx
      );
      res.json({ success: task.status === 'completed', task, blockPosition: found.position, error: task.error });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/pathfinding/follow', async (req, res) => {
    const { entityId, username, distance } = req.body || {};
    const ctx = connectionManager.getRuntimeContext();
    const result =
      entityId !== undefined
        ? await functionRegistry.execute('followEntity', { entityId: Number(entityId), distance: Number(distance || 3) }, ctx)
        : await functionRegistry.execute('followPlayer', { username: String(username || ''), distance: Number(distance || 3) }, ctx);
    res.status(result.success ? 200 : 400).json(result);
  });

  router.post('/pathfinding/stop', (_req, res) => {
    connectionManager.mining.cancel();
    connectionManager.building.cancel();
    connectionManager.fishing.stop();
    connectionManager.pathfinder.stop();
    res.json({ success: true, pathfinding: connectionManager.pathfinder.getState() });
  });

  router.patch('/pathfinding/policy', (req, res) => {
    const policy = connectionManager.pathfinder.setPolicy(req.body || {});
    res.json({ success: true, policy });
  });

  // ── INVENTORY ─────────────────────────────────────────────────────────
  router.get('/inventory', (_req, res) => {
    res.json(connectionManager.inventory.getSnapshot(connectionManager.getBot()));
  });

  router.post('/inventory/action', async (req, res) => {
    const { action, itemName, destination, count, fromSlot, toSlot } = req.body || {};
    const bot = connectionManager.getBot();
    if (!bot?.entity) {
      res.status(400).json({ success: false, error: 'Bot is not connected' });
      return;
    }
    try {
      let data: unknown;
      switch (action) {
        case 'equip':
          data = await connectionManager.inventory.equipItem(bot, String(itemName), destination || 'hand');
          break;
        case 'equip_best_armor':
          data = await connectionManager.inventory.equipBestArmor(bot);
          break;
        case 'equip_best_weapon':
          data = await connectionManager.inventory.equipBestWeapon(bot, 'sword');
          break;
        case 'eat':
          data = await connectionManager.inventory.eatBestFood(bot);
          break;
        case 'drop':
          data = await connectionManager.inventory.dropItem(bot, String(itemName), count ? Number(count) : undefined);
          break;
        case 'move':
          await connectionManager.inventory.moveSlot(bot, Number(fromSlot), Number(toSlot));
          data = { moved: true };
          break;
        case 'collect':
          data = await connectionManager.inventory.collectNearbyItems(bot, connectionManager.pathfinder, 16);
          break;
        case 'deposit':
          data = await connectionManager.inventory.depositToNearestChest(bot, connectionManager.pathfinder, String(itemName), Number(count || 64));
          break;
        case 'withdraw':
          data = await connectionManager.inventory.withdrawFromNearestChest(bot, connectionManager.pathfinder, String(itemName), Number(count || 16));
          break;
        case 'craft':
          data = await connectionManager.inventory.craftItem(bot, connectionManager.pathfinder, String(itemName), Number(count || 1));
          break;
        default:
          res.status(400).json({ success: false, error: `Unknown inventory action "${action}"` });
          return;
      }
      res.json({ success: true, data, inventory: connectionManager.inventory.getSnapshot(bot) });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── COMBAT ────────────────────────────────────────────────────────────
  router.patch('/combat/policy', (req, res) => {
    const policy = connectionManager.combat.updatePolicy(req.body || {});
    res.json({ success: true, policy });
  });

  router.post('/combat/attack', async (req, res) => {
    const result = await functionRegistry.execute(
      'attackEntity',
      { entityId: Number(req.body?.entityId) },
      connectionManager.getRuntimeContext()
    );
    res.status(result.success ? 200 : 400).json(result);
  });

  // ── MINING ────────────────────────────────────────────────────────────
  router.post('/mining/start', async (req, res) => {
    const { targetOre, count, mode, maxDistance, avoidLava, returnToChest } = req.body || {};
    const task = await aiCommandEngine.runSingleFunctionTask(
      'ui',
      `Mine ${count || 4}x ${targetOre || 'iron'} (${mode || 'resource'})`,
      'mineResource',
      {
        resource: String(targetOre || 'iron'),
        count: Number(count || 4),
        mode: String(mode || 'resource'),
        maxDistance: Number(maxDistance || 48),
        avoidLava: avoidLava !== false,
        returnToChest: Boolean(returnToChest),
      },
      connectionManager.getRuntimeContext()
    );
    res.json({ success: task.status === 'completed', task, error: task.error });
  });

  // ── FISHING AUTOMATION ────────────────────────────────────────────────
  router.get('/automation/fishing/status', (_req, res) => {
    res.json({ success: true, fishing: connectionManager.fishing.getState() });
  });

  router.post('/automation/fishing/start', (req, res) => {
    const bot = connectionManager.getBot();
    if (!bot?.entity) {
      res.status(400).json({ success: false, error: 'Bot is not connected to a Minecraft server' });
      return;
    }
    try {
      const fishing = connectionManager.fishing.startLoop(
        bot,
        connectionManager.pathfinder,
        connectionManager.inventory,
        {
          maxCatches: Number(req.body?.maxCatches ?? 0) || 0,
          delayMs: Number(req.body?.delayMs ?? 800) || 800,
          autoEat: req.body?.autoEat !== false,
          walkToWater: req.body?.walkToWater !== false,
        }
      );
      res.json({ success: true, fishing });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/automation/fishing/stop', (_req, res) => {
    const fishing = connectionManager.fishing.stop();
    res.json({ success: true, fishing });
  });

  // ── WANDER AUTOMATION ────────────────────────────────────────────────
  router.get('/automation/wander/status', (_req, res) => {
    res.json({ success: true, wander: connectionManager.automation.getWanderState() });
  });

  router.post('/automation/wander/start', (req, res) => {
    const bot = connectionManager.getBot();
    if (!bot?.entity) {
      res.status(400).json({ success: false, error: 'Bot is not connected to a Minecraft server' });
      return;
    }
    try {
      const wander = connectionManager.automation.startWandering(bot, connectionManager.pathfinder, {
        radius: Number(req.body?.radius ?? 32) || 32,
        delayMs: Number(req.body?.delayMs ?? 1500) || 1500,
        autoRespawn: req.body?.autoRespawn !== false,
      });
      res.json({ success: true, wander });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/automation/wander/stop', (_req, res) => {
    const wander = connectionManager.automation.stopWandering(connectionManager.pathfinder);
    res.json({ success: true, wander });
  });

  // ── BUILDING ──────────────────────────────────────────────────────────
  router.get('/building/blueprints', (_req, res) => {
    res.json({
      blueprints: connectionManager.building.listBlueprints(),
      preview: connectionManager.building.getPreviewState(),
    });
  });

  router.post('/building/upload-schematic', async (req, res) => {
    try {
      const { filename, base64 } = req.body || {};
      if (typeof base64 !== 'string' || !base64.trim()) {
        res.status(400).json({ success: false, error: 'Missing schematic file data' });
        return;
      }
      const cleanB64 = base64.includes(',') ? base64.split(',').pop()! : base64;
      const buffer = Buffer.from(cleanB64, 'base64');
      const parsed = await parseSchematicBuffer(buffer, String(filename || 'uploaded.schem'));
      if (parsed.blocks.length === 0) {
        res.status(400).json({ success: false, error: 'Schematic contains zero non-air blocks' });
        return;
      }
      const blueprint = connectionManager.building.registerBlueprint(parsed);
      const bot = connectionManager.getBot();
      const materials = connectionManager.building.checkAvailableMaterials(bot, blueprint.id, []);
      const gatherQueue = connectionManager.gatherManager.planForSchematic({
        blueprint,
        skipBlocks: [],
        bot,
        building: connectionManager.building,
        biomeMemory: connectionManager.biomeMemory,
        isNewSchematic: true,
      });
      res.json({
        success: true,
        blueprint,
        blueprints: connectionManager.building.listBlueprints(),
        materials,
        gatherQueue,
      });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/building/materials', (req, res) => {
    try {
      const { blueprintId, skipBlocks, reserveExtra } = req.body || {};
      const bot = connectionManager.getBot();
      const skip = Array.isArray(skipBlocks) ? skipBlocks.map(String) : [];
      const materials = connectionManager.building.checkAvailableMaterials(bot, String(blueprintId), skip);
      const bp = connectionManager.building.getBlueprint(String(blueprintId));
      const gatherQueue = bp
        ? connectionManager.gatherManager.planForSchematic({
            blueprint: bp,
            skipBlocks: skip,
            reserveExtra: reserveExtra !== undefined ? Number(reserveExtra) || 0 : 0,
            bot,
            building: connectionManager.building,
            biomeMemory: connectionManager.biomeMemory,
            isNewSchematic: false,
          })
        : connectionManager.gatherManager.getQueueState();
      res.json({ success: true, materials, gatherQueue });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/building/blueprints/:id', (req, res) => {
    const deleted = connectionManager.building.deleteBlueprint(req.params.id);
    res.json({
      success: deleted,
      blueprints: connectionManager.building.listBlueprints(),
    });
  });

  router.post('/building/preview', (req, res) => {
    try {
      const { blueprintId, origin, skipBlocks, rotation } = req.body || {};
      const bot = connectionManager.getBot();
      const targetOrigin = origin ?? (bot?.entity
        ? {
            x: Math.floor(bot.entity.position.x) + 2,
            y: Math.floor(bot.entity.position.y),
            z: Math.floor(bot.entity.position.z) + 2,
          }
        : { x: 0, y: 64, z: 0 });
      const skip = Array.isArray(skipBlocks) ? skipBlocks.map(String) : [];
      const rot = rotation === 90 || rotation === 180 || rotation === 270 ? rotation : 0;
      const blocks = connectionManager.building.setPreview(String(blueprintId), targetOrigin, {
        skipBlocks: skip,
        rotation: rot,
      });
      const materials = connectionManager.building.checkAvailableMaterials(bot, String(blueprintId), skip);
      res.json({ success: true, blocks, materials, preview: connectionManager.building.getPreviewState() });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/building/clear-preview', (_req, res) => {
    connectionManager.building.clearPreview();
    res.json({ success: true });
  });

  router.get('/building/chests', (_req, res) => {
    res.json({ chests: connectionManager.building.listChestMemory() });
  });

  router.post('/building/gather/plan', (req, res) => {
    try {
      const { blueprintId, origin, skipBlocks, reserveExtra, isNewSchematic } = req.body || {};
      const bp = connectionManager.building.getBlueprint(String(blueprintId || 'wall_5x3'));
      if (!bp) {
        res.status(404).json({ success: false, error: `Unknown blueprint "${blueprintId}"` });
        return;
      }
      const skip = Array.isArray(skipBlocks) ? skipBlocks.map(String) : [];
      const queue = connectionManager.gatherManager.planForSchematic({
        blueprint: bp,
        skipBlocks: skip,
        reserveExtra: reserveExtra !== undefined ? Number(reserveExtra) || 0 : 0,
        buildOrigin: origin ? { x: Number(origin.x), y: Number(origin.y), z: Number(origin.z) } : null,
        bot: connectionManager.getBot(),
        building: connectionManager.building,
        biomeMemory: connectionManager.biomeMemory,
        isNewSchematic: Boolean(isNewSchematic),
      });
      res.json({ success: true, gatherQueue: queue });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/building/gather', async (req, res) => {
    const { blueprintId, origin, skipBlocks, reserveExtra, resume } = req.body || {};
    const args: Record<string, unknown> = {
      blueprintId: String(blueprintId || 'wall_5x3'),
      skipBlocks: Array.isArray(skipBlocks) ? skipBlocks.map(String) : [],
      reserveExtra: reserveExtra !== undefined ? Number(reserveExtra) || 0 : 0,
      resume: Boolean(resume),
    };
    if (origin) {
      args.x = Number(origin.x);
      args.y = Number(origin.y);
      args.z = Number(origin.z);
    }
    const task = await aiCommandEngine.runSingleFunctionTask(
      'ui',
      `Gather items for ${blueprintId}`,
      'gatherBuildMaterials',
      args,
      connectionManager.getRuntimeContext()
    );
    res.json({
      success: task.status === 'completed',
      task,
      error: task.error,
      chests: connectionManager.building.listChestMemory(),
      gatherQueue: connectionManager.gatherManager.getQueueState(),
      biomeMemory: connectionManager.biomeMemory.getSnapshot(),
    });
  });

  router.post('/building/gather/stop', (_req, res) => {
    connectionManager.mining.cancel();
    connectionManager.pathfinder.stop();
    const gatherQueue = connectionManager.gatherManager.stop();
    res.json({ success: true, gatherQueue });
  });

  router.get('/building/biomes', (_req, res) => {
    res.json({ biomeMemory: connectionManager.biomeMemory.getSnapshot() });
  });

  router.post('/building/biomes/scan', (_req, res) => {
    const bot = connectionManager.getBot();
    const discovered = connectionManager.biomeMemory.observeSurroundings(bot, 48);
    res.json({ success: true, discovered, biomeMemory: connectionManager.biomeMemory.getSnapshot() });
  });

  // ── RESTRICTED ZONES (NO-BREAK) ────────────────────────────────────────
  router.get('/zones', (_req, res) => {
    res.json({ zones: connectionManager.restrictedZones.listZones() });
  });

  router.post('/zones', (req, res) => {
    try {
      const { name, minX, maxX, minY, maxY, minZ, maxZ } = req.body || {};
      if (!Number.isFinite(Number(minX)) || !Number.isFinite(Number(maxX)) || !Number.isFinite(Number(minZ)) || !Number.isFinite(Number(maxZ))) {
        res.status(400).json({ success: false, error: 'minX, maxX, minZ, maxZ are required numbers' });
        return;
      }
      const zone = connectionManager.restrictedZones.addZone({
        name: name ? String(name) : undefined,
        minX: Number(minX),
        maxX: Number(maxX),
        minY: minY !== undefined ? Number(minY) : -64,
        maxY: maxY !== undefined ? Number(maxY) : 320,
        minZ: Number(minZ),
        maxZ: Number(maxZ),
      });
      connectionManager.pathfinder.refreshMovements();
      res.json({ success: true, zone, zones: connectionManager.restrictedZones.listZones() });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/zones/:id', (req, res) => {
    const removed = connectionManager.restrictedZones.removeZone(req.params.id);
    connectionManager.pathfinder.refreshMovements();
    res.json({ success: removed, zones: connectionManager.restrictedZones.listZones() });
  });

  // ── SAVED BASE & LANDMARK COORDINATES ──────────────────────────────────
  router.get('/locations', (_req, res) => {
    res.json({ locations: connectionManager.savedLocations.listLocations() });
  });

  router.post('/locations', (req, res) => {
    try {
      const bot = connectionManager.getBot();
      const body = req.body || {};
      const x = body.x !== undefined && body.x !== '' ? Number(body.x) : bot?.entity?.position.x;
      const y = body.y !== undefined && body.y !== '' ? Number(body.y) : bot?.entity?.position.y;
      const z = body.z !== undefined && body.z !== '' ? Number(body.z) : bot?.entity?.position.z;
      const dimension =
        typeof body.dimension === 'string' && body.dimension.trim()
          ? body.dimension.trim()
          : String((bot?.game as any)?.dimension || 'overworld').replace(/^minecraft:/, '');

      const location = connectionManager.savedLocations.saveLocation({
        id: body.id ? String(body.id) : undefined,
        name: String(body.name || ''),
        category: body.category ? String(body.category) : 'base',
        x: Number(x),
        y: Number(y),
        z: Number(z),
        dimension,
        notes: body.notes ? String(body.notes) : undefined,
      });
      res.json({
        success: true,
        location,
        locations: connectionManager.savedLocations.listLocations(),
      });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/locations/:id/goto', async (req, res) => {
    try {
      const loc = connectionManager.savedLocations.findByNameOrId(req.params.id);
      if (!loc) {
        res.status(404).json({ success: false, error: 'Saved location not found' });
        return;
      }
      const range = req.body?.range !== undefined ? Number(req.body.range) : 2;
      const result = await connectionManager.pathfinder.gotoCoordinates(loc.x, loc.y, loc.z, range);
      res.json({ success: true, location: loc, data: result });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.delete('/locations/:id', (req, res) => {
    const removed = connectionManager.savedLocations.removeLocation(req.params.id);
    res.json({ success: removed, locations: connectionManager.savedLocations.listLocations() });
  });

  router.post('/building/build', async (req, res) => {
    const { blueprintId, origin, skipBlocks, rotation } = req.body || {};
    const args: Record<string, unknown> = {
      blueprintId: String(blueprintId || 'wall_5x3'),
      skipBlocks: Array.isArray(skipBlocks) ? skipBlocks.map(String) : [],
      rotation: rotation === 90 || rotation === 180 || rotation === 270 ? rotation : 0,
    };
    if (origin) {
      args.x = Number(origin.x);
      args.y = Number(origin.y);
      args.z = Number(origin.z);
    }
    const task = await aiCommandEngine.runSingleFunctionTask(
      'ui',
      `Build ${blueprintId}`,
      'buildStructure',
      args,
      connectionManager.getRuntimeContext()
    );
    res.json({ success: task.status === 'completed', task, error: task.error });
  });

  // ── PRELOADED FUNCTION LIBRARY ────────────────────────────────────────
  router.post('/functions/execute', async (req, res) => {
    const { functionName, args } = req.body || {};
    const result = await functionRegistry.execute(
      String(functionName || ''),
      (args && typeof args === 'object' ? args : {}) as Record<string, unknown>,
      connectionManager.getRuntimeContext()
    );
    res.status(result.success ? 200 : 400).json(result);
  });

  // ── AI COMMAND ENGINE ─────────────────────────────────────────────────
  router.post('/ai/command', async (req, res) => {
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) {
      res.status(400).json({ success: false, error: 'Prompt is required' });
      return;
    }
    try {
      const result = await aiCommandEngine.planAndExecuteNaturalLanguage(prompt, connectionManager.getRuntimeContext());
      res.json({ success: result.task.status !== 'failed', ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('AIPlanner', msg);
      res.status(500).json({ success: false, error: msg });
    }
  });

  // ── TASKS ─────────────────────────────────────────────────────────────
  router.get('/tasks', (_req, res) => {
    res.json({ tasks: aiCommandEngine.listTasks(), paused: aiCommandEngine.isPaused() });
  });

  router.post('/tasks/pause', (_req, res) => {
    aiCommandEngine.pause();
    res.json({ success: true, paused: true });
  });

  router.post('/tasks/resume', (_req, res) => {
    aiCommandEngine.resume();
    res.json({ success: true, paused: false });
  });

  router.post('/tasks/:id/cancel', (req, res) => {
    const task = aiCommandEngine.cancelTask(req.params.id, connectionManager.getRuntimeContext());
    res.json({ success: Boolean(task), task });
  });

  // ── CONSOLE ───────────────────────────────────────────────────────────
  router.post('/console/execute', async (req, res) => {
    const input = String(req.body?.input || '');
    const mode = (req.body?.mode as 'auto' | 'app' | 'server') || 'auto';
    const output = await executeConsoleCommand(input, connectionManager.getRuntimeContext(), mode);
    res.json(output);
  });

  router.post('/console/clear', (_req, res) => {
    logger.clear();
    res.json({ success: true });
  });

  // ── IN-GAME CHAT TASKS ────────────────────────────────────────────────
  router.get('/chat-tasks/config', (_req, res) => {
    res.json({
      config: connectionManager.chatTasks.getConfig(),
      history: connectionManager.chatTasks.getHistory(),
    });
  });

  router.patch('/chat-tasks/config', (req, res) => {
    const config = connectionManager.chatTasks.updateConfig(req.body || {});
    res.json({ success: true, config });
  });

  router.get('/chat-tasks/history', (_req, res) => {
    res.json({ history: connectionManager.chatTasks.getHistory() });
  });

  // ── PLUGINS ───────────────────────────────────────────────────────────
  router.get('/plugins', (_req, res) => {
    res.json({ plugins: pluginManager.listPlugins() });
  });

  router.post('/plugins/:id/toggle', (req, res) => {
    try {
      const plugin = pluginManager.setPluginEnabled(req.params.id, Boolean(req.body?.enabled));
      res.json({ success: true, plugin, plugins: pluginManager.listPlugins() });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── LOCAL MINECRAFT JAVA PROTOCOL TEST SERVER ─────────────────────────
  router.get('/sandbox/status', (_req, res) => {
    res.json(localTestServer.getState());
  });

  router.post('/sandbox/start', async (req, res) => {
    try {
      const state = await localTestServer.start({
        port: req.body?.port ? Number(req.body.port) : 25565,
        version: req.body?.version ? String(req.body.version) : '1.20.1',
      });
      res.json({ success: true, sandbox: state });
    } catch (err) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/sandbox/stop', async (_req, res) => {
    const state = await localTestServer.stop();
    res.json({ success: true, sandbox: state });
  });

  return router;
}
