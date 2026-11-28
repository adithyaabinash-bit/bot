import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { Vec3 } from 'vec3';
import type { InitialSyncPayload, WsServerEvent } from '../../../shared/types/index.ts';
import { LOCAL_SESSION_TOKEN } from './authMiddleware.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';
import { connectionManager } from '../connection/connectionManager.ts';
import { aiCommandEngine } from '../ai/aiCommandEngine.ts';
import { pluginManager } from '../plugins/pluginManager.ts';
import { localTestServer } from '../world/sandboxServer.ts';
import { executeConsoleCommand } from '../commands/commandConsole.ts';

export function attachWebSocketBridge(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', 'http://localhost');
    if (url.pathname !== '/ws') {
      // Allow other upgrade paths (e.g. Vite) to pass through untouched
      return;
    }

    const token = url.searchParams.get('token');
    if (token !== LOCAL_SESSION_TOKEN) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  const DROPPABLE_TYPES = new Set<WsServerEvent['type']>([
    'block_update',
    'block_updates_batch',
    'telemetry',
    'entities',
  ]);
  const MAX_BUFFERED_BYTES = 512 * 1024;

  const broadcast = (event: WsServerEvent) => {
    if (wss.clients.size === 0) return;
    const isDroppable = DROPPABLE_TYPES.has(event.type);
    const serialized = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (isDroppable && client.bufferedAmount > MAX_BUFFERED_BYTES) continue;
      client.send(serialized);
    }
  };

  eventBus.on('ws_event', broadcast);

  // Batch rapid console log bursts so heavy traffic cannot stall the frontend UI
  let pendingLogs: Array<Extract<WsServerEvent, { type: 'log' }>['payload']> = [];
  let logFlushTimer: NodeJS.Timeout | null = null;
  const flushLogs = () => {
    logFlushTimer = null;
    if (pendingLogs.length === 0) return;
    const batch = pendingLogs;
    pendingLogs = [];
    if (batch.length === 1) {
      broadcast({ type: 'log', payload: batch[0] });
    } else {
      broadcast({ type: 'logs_batch', payload: batch });
    }
  };

  logger.on('log', (entry) => {
    pendingLogs.push(entry);
    if (pendingLogs.length >= 25) {
      if (logFlushTimer) clearTimeout(logFlushTimer);
      flushLogs();
    } else if (!logFlushTimer) {
      logFlushTimer = setTimeout(flushLogs, 100);
    }
  });

  wss.on('connection', (ws) => {
    // Initial full state synchronization
    const bot = connectionManager.getBot();
    const initPayload: InitialSyncPayload = {
      telemetry: connectionManager.getTelemetry(),
      connectionConfig: connectionManager.getConfig(),
      compatibility: connectionManager.getCompatibility(),
      chunks: connectionManager.world.getCachedChunks(),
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
      openContainer: connectionManager.getOpenContainerState(),
      restrictedZones: connectionManager.restrictedZones.listZones(),
      savedLocations: connectionManager.savedLocations.listLocations(),
      chestMemory: connectionManager.building.listChestMemory(),
      gatherQueue: connectionManager.gatherManager.getQueueState(),
      biomeMemory: connectionManager.biomeMemory.getSnapshot(),
    };

    const initEvent: WsServerEvent = { type: 'init_state', payload: initPayload };
    ws.send(JSON.stringify(initEvent));

    // Bi-directional client -> server packet handling
    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; payload?: any };
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        } else if (msg.type === 'console_command' && msg.payload?.input) {
          await executeConsoleCommand(
            String(msg.payload.input),
            connectionManager.getRuntimeContext(),
            msg.payload.mode || 'auto'
          );
        } else if (msg.type === 'stop_bot') {
          connectionManager.mining.cancel();
          connectionManager.building.cancel();
          connectionManager.gatherManager.stop();
          connectionManager.fishing.stop();
          connectionManager.automation.stopWandering(connectionManager.pathfinder);
          connectionManager.pathfinder.stop();
        } else if (msg.type === 'bot_control' && msg.payload) {
          await handleBotControl(msg.payload);
        }
      } catch (err) {
        logger.debug('WebSocket', `Invalid client WS message: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  });

  return wss;
}

const INTERACTIVE_BLOCK_PATTERNS = [
  '_door',
  'trapdoor',
  'fence_gate',
  '_button',
  'lever',
  'chest',
  'barrel',
  'furnace',
  'smoker',
  'crafting_table',
  '_bed',
  'anvil',
  'enchanting_table',
  'smithing_table',
  'grindstone',
  'stonecutter',
  'loom',
  'cartography_table',
  'shulker_box',
  'dispenser',
  'dropper',
  'hopper',
  'brewing_stand',
  'beacon',
  'lectern',
  'repeater',
  'comparator',
  'note_block',
  'bell',
];

function isInteractiveBlockName(name: string): boolean {
  if (name === 'bed') return true;
  return INTERACTIVE_BLOCK_PATTERNS.some((p) => name.includes(p));
}

async function handleBotControl(payload: Record<string, any>): Promise<void> {
  const bot = connectionManager.getBot();
  if (!bot || !bot.entity) return;

  const action = String(payload.action || '');

  switch (action) {
    case 'state': {
      const controls = payload.controls && typeof payload.controls === 'object' ? payload.controls : {};
      const moveKeys = ['forward', 'back', 'left', 'right', 'jump'] as const;
      const anyMovePressed = moveKeys.some((k) => Boolean(controls[k]));
      if (anyMovePressed) {
        if (connectionManager.automation.getWanderState().active) {
          connectionManager.automation.stopWandering(connectionManager.pathfinder);
        }
        if (connectionManager.pathfinder.getState().active) {
          connectionManager.pathfinder.stop();
        }
      }
      for (const key of ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'] as const) {
        if (key in controls) {
          bot.setControlState(key, Boolean(controls[key]));
        }
      }
      const manualMoveActive = moveKeys.some((k) => Boolean((bot.controlState as any)?.[k]));
      connectionManager.pathfinder.setManualControlActive(manualMoveActive);
      break;
    }

    case 'look': {
      const yaw = Number(payload.yaw);
      const pitch = Number(payload.pitch);
      if (Number.isFinite(yaw) && Number.isFinite(pitch)) {
        const clampedPitch = Math.max(-Math.PI / 2 + 0.002, Math.min(Math.PI / 2 - 0.002, pitch));
        await bot.look(yaw, clampedPitch, true);
      }
      break;
    }

    case 'hotbar': {
      const slot = Math.max(0, Math.min(8, Math.floor(Number(payload.slot) || 0)));
      bot.setQuickBarSlot(slot);
      eventBus.emitWs({ type: 'inventory', payload: connectionManager.inventory.getSnapshot(bot) });
      eventBus.emitWs({ type: 'telemetry', payload: connectionManager.getTelemetry() });
      break;
    }

    case 'dig': {
      const x = Math.floor(Number(payload.x));
      const y = Math.floor(Number(payload.y));
      const z = Math.floor(Number(payload.z));
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
      if (connectionManager.restrictedZones.isRestricted({ x, y, z })) {
        logger.warn('Zones', `Blocked manual dig inside restricted zone at (${x}, ${y}, ${z})`);
        return;
      }
      const blk = bot.blockAt(new Vec3(x, y, z));
      if (!blk || blk.name === 'air' || !bot.canDigBlock(blk)) return;
      if (bot.entity.position.offset(0, 1.62, 0).distanceTo(blk.position.offset(0.5, 0.5, 0.5)) > 5.5) return;
      try {
        await bot.dig(blk, true);
        eventBus.emitWs({ type: 'inventory', payload: connectionManager.inventory.getSnapshot(bot) });
      } catch {
        // Ignore aborted dig
      }
      break;
    }

    case 'abort_dig': {
      try {
        bot.stopDigging();
      } catch {
        // ignore
      }
      break;
    }

    case 'place_or_use': {
      const x = Number(payload.x);
      const y = Number(payload.y);
      const z = Number(payload.z);
      const sneaking = Boolean(payload.sneaking);

      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        const blk = bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z)));
        const inReach =
          blk &&
          bot.entity.position.offset(0, 1.62, 0).distanceTo(blk.position.offset(0.5, 0.5, 0.5)) <= 5.5;

        if (blk && inReach) {
          try {
            await bot.lookAt(blk.position.offset(0.5, 0.5, 0.5), true);
          } catch {
            // ignore
          }

          if (isInteractiveBlockName(blk.name) && !sneaking) {
            try {
              connectionManager.setLastOpenedContainerBlock(blk.position, blk.name);
              if (blk.name === 'enchanting_table') {
                await bot.openEnchantmentTable(blk).catch(() => bot.activateBlock(blk));
              } else {
                await bot.activateBlock(blk);
              }
            } catch (err) {
              logger.debug('Container', `activateBlock failed: ${err instanceof Error ? err.message : String(err)}`);
            }
            return;
          }

          const fx = Number(payload.faceX);
          const fy = Number(payload.faceY);
          const fz = Number(payload.faceZ);
          if (bot.heldItem && Number.isFinite(fx) && Number.isFinite(fy) && Number.isFinite(fz)) {
            try {
              await bot.placeBlock(blk, new Vec3(fx, fy, fz));
              eventBus.emitWs({ type: 'inventory', payload: connectionManager.inventory.getSnapshot(bot) });
              return;
            } catch {
              // Fall back to activating held item (e.g. food/tool)
            }
          }
        }
      }

      if (bot.heldItem) {
        try {
          bot.activateItem();
          setTimeout(() => {
            try {
              bot.deactivateItem();
            } catch {
              // ignore
            }
          }, 250);
        } catch {
          // ignore
        }
      }
      break;
    }

    case 'attack': {
      const entityId = Number(payload.entityId);
      const ent = Number.isFinite(entityId) ? bot.entities[entityId] : undefined;
      if (ent && bot.entity.position.distanceTo(ent.position) <= 5.0) {
        bot.attack(ent);
      } else {
        bot.swingArm('right');
      }
      break;
    }

    case 'swing': {
      bot.swingArm('right');
      break;
    }

    case 'drop_item': {
      if (bot.heldItem) {
        const count = payload.all ? bot.heldItem.count : 1;
        await bot.toss(bot.heldItem.type, null, count).catch(() => undefined);
        eventBus.emitWs({ type: 'inventory', payload: connectionManager.inventory.getSnapshot(bot) });
      }
      break;
    }

    case 'container_click': {
      const win = bot.currentWindow;
      if (!win) return;
      const slot = Math.floor(Number(payload.slot));
      const mouseButton = payload.mouseButton === 1 ? 1 : 0;
      const mode = payload.shift ? 1 : 0;
      if (!Number.isFinite(slot) || slot < 0 || slot >= win.slots.length) return;
      try {
        await bot.clickWindow(slot, mouseButton, mode);
        const opened = connectionManager.getLastOpenedContainerBlock();
        if (opened && /chest|barrel|shulker/.test(opened.name)) {
          connectionManager.building.updateChestFromWindow(opened, win, opened.name);
        }
        eventBus.emitWs({ type: 'container_state', payload: connectionManager.getOpenContainerState() });
        eventBus.emitWs({ type: 'inventory', payload: connectionManager.inventory.getSnapshot(bot) });
      } catch (err) {
        logger.debug('Container', `clickWindow error: ${err instanceof Error ? err.message : String(err)}`);
      }
      break;
    }

    case 'container_enchant': {
      const win = bot.currentWindow as any;
      if (!win) return;
      const choice = Math.floor(Number(payload.choice));
      if (choice < 0 || choice > 2) return;
      try {
        if (typeof win.enchant === 'function') {
          await win.enchant(choice);
        } else {
          bot._client.write('enchant_item', {
            windowId: win.id,
            enchantment: choice,
          });
        }
        setTimeout(() => {
          eventBus.emitWs({ type: 'container_state', payload: connectionManager.getOpenContainerState() });
          eventBus.emitWs({ type: 'inventory', payload: connectionManager.inventory.getSnapshot(bot) });
        }, 120);
      } catch (err) {
        logger.debug('Container', `enchant error: ${err instanceof Error ? err.message : String(err)}`);
      }
      break;
    }

    case 'craft_recipe': {
      const itemName = String(payload.itemName || '').trim();
      const count = Math.max(1, Math.min(64, Math.floor(Number(payload.count || 1))));
      if (!itemName) return;
      try {
        const reopenBlock = connectionManager.getLastOpenedContainerBlock();
        if (bot.currentWindow) {
          try {
            bot.closeWindow(bot.currentWindow);
          } catch {
            // ignore
          }
        }
        await connectionManager.inventory.craftItem(bot, connectionManager.pathfinder, itemName, count);
        eventBus.emitWs({ type: 'inventory', payload: connectionManager.inventory.getSnapshot(bot) });
        if (reopenBlock && reopenBlock.name === 'crafting_table') {
          const tbl = bot.blockAt(new Vec3(reopenBlock.x, reopenBlock.y, reopenBlock.z));
          if (tbl && tbl.name === 'crafting_table') {
            connectionManager.setLastOpenedContainerBlock(tbl.position, tbl.name);
            await bot.activateBlock(tbl).catch(() => undefined);
          }
        }
      } catch (err) {
        logger.warn('Container', `Craft recipe "${itemName}" failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      break;
    }

    case 'container_close': {
      if (bot.currentWindow) {
        try {
          bot.closeWindow(bot.currentWindow);
        } catch {
          // ignore
        }
      }
      eventBus.emitWs({ type: 'container_state', payload: null });
      break;
    }

    case 'release_all': {
      connectionManager.pathfinder.setManualControlActive(false);
      bot.clearControlStates();
      try {
        bot.stopDigging();
      } catch {
        // ignore
      }
      try {
        bot.deactivateItem();
      } catch {
        // ignore
      }
      break;
    }
  }
}
