import path from 'node:path';
import mineflayer, { type Bot } from 'mineflayer';
import type {
  BotTelemetry,
  ConnectionConfig,
  ConnectionStatus,
  EnchantmentOption,
  InventoryItem,
  MicrosoftAuthPrompt,
  OpenContainerState,
  PlayerListEntry,
  Vec3,
  VersionCompatibilityReport,
} from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';
import { detectServerVersion, formatNetworkError, shouldUseSrvLookup } from '../version/detectVersion.ts';
import { versionManager } from '../version/compatibility.ts';
import { WorldChunkStreamer } from '../world/chunkStreamer.ts';
import { RestrictedZoneManager } from '../world/restrictedZones.ts';
import { SavedLocationManager } from '../world/savedLocations.ts';
import { BiomeResourceMemory } from '../world/biomeResourceMemory.ts';
import { EntityTracker } from '../entities/entityTracker.ts';
import { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import { InventoryManager } from '../inventory/inventoryManager.ts';
import { MiningEngine } from '../mining/miningEngine.ts';
import { BuildingEngine } from '../building/buildingEngine.ts';
import { SchematicGatherManager } from '../building/gatherManager.ts';
import { CombatSystem } from '../combat/combatSystem.ts';
import { AutomationEngine } from '../automation/automationEngine.ts';
import { FishingEngine } from '../automation/fishingEngine.ts';
import { InGameChatTaskListener } from '../chat/chatTaskListener.ts';
import { pluginManager } from '../plugins/pluginManager.ts';
import type { BotRuntimeContext } from '../bot/functionRegistry.ts';
import { SAVED_TEST_SERVERS } from '../../../shared/constants/minecraft.ts';

const DEFAULT_CONFIG: ConnectionConfig = {
  host: 'tamilcraft-BrkB.aternos.me',
  port: 31294,
  username: 'MineAI_Unit01',
  auth: 'offline',
  version: '26.3',
  timeoutMs: 20000,
  keepAliveTimeoutMs: 60000,
  autoReconnect: false,
  reconnectDelayMs: 5000,
};

function createEmptyTelemetry(cfg: ConnectionConfig): BotTelemetry {
  return {
    status: 'disconnected',
    username: cfg.username,
    uuid: null,
    serverHost: cfg.host,
    serverPort: cfg.port,
    serverVersion: null,
    protocolVersion: null,
    ping: 0,
    dimension: 'overworld',
    gameMode: 'survival',
    difficulty: 'normal',
    timeOfDay: 0,
    isRaining: false,
    isThundering: false,
    biome: 'unknown',
    lightLevel: 0,
    health: 0,
    maxHealth: 20,
    food: 0,
    saturation: 0,
    oxygen: 20,
    experience: { level: 0, points: 0, progress: 0 },
    position: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    heldItem: null,
    movement: {
      onGround: false,
      isInWater: false,
      isInLava: false,
      isSprinting: false,
      isSneaking: false,
      isClimbing: false,
      velocity: { x: 0, y: 0, z: 0 },
    },
    playerList: [],
    lastError: null,
  };
}

export class BotConnectionManager {
  private bot: Bot | null = null;
  private config: ConnectionConfig = { ...DEFAULT_CONFIG };
  private status: ConnectionStatus = 'disconnected';
  private lastError: string | null = null;
  private compatibility: VersionCompatibilityReport | null = null;
  private msAuthPrompt: MicrosoftAuthPrompt | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private telemetryTimer: NodeJS.Timeout | null = null;
  private entityTimer: NodeJS.Timeout | null = null;
  private packetSummaryTimer: NodeJS.Timeout | null = null;
  private inventoryDebounceTimer: NodeJS.Timeout | null = null;
  private packetStats = { total: 0, map_chunk: 0, block_change: 0, multi_block_change: 0 };
  private lastKeepAliveAt = 0;
  private lastDeathAt = 0;
  private respawnRetryTimers: NodeJS.Timeout[] = [];
  private pendingResumeWander: { radius: number; delayMs: number; autoRespawn: boolean } | null = null;
  private manualDisconnect = false;
  private connectSeq = 0;
  private recentChat: Array<{ timestamp: number; username: string; message: string }> = [];
  private lastOpenedContainerBlock: { x: number; y: number; z: number; name: string } | null = null;
  private enchantOptionsByWindow: Map<number, EnchantmentOption[]> = new Map();

  public readonly world = new WorldChunkStreamer();
  public readonly entities = new EntityTracker();
  public readonly pathfinder = new PathfindingEngine();
  public readonly inventory = new InventoryManager();
  public readonly mining = new MiningEngine();
  public readonly building: BuildingEngine;
  public readonly combat = new CombatSystem();
  public readonly automation = new AutomationEngine();
  public readonly fishing = new FishingEngine();
  public readonly chatTasks = new InGameChatTaskListener();
  public readonly restrictedZones: RestrictedZoneManager;
  public readonly savedLocations: SavedLocationManager;
  public readonly biomeMemory: BiomeResourceMemory;
  public readonly gatherManager: SchematicGatherManager;
  private biomeScanTimer: NodeJS.Timeout | null = null;

  constructor(options: { dataDir?: string | null } = {}) {
    const dir = options.dataDir === undefined ? path.resolve(process.cwd(), 'data') : options.dataDir;
    this.building = new BuildingEngine(dir ? path.join(dir, 'chest-memory.json') : undefined);
    this.restrictedZones = new RestrictedZoneManager(dir ? path.join(dir, 'restricted-zones.json') : undefined);
    this.savedLocations = new SavedLocationManager(dir ? path.join(dir, 'saved-locations.json') : undefined);
    this.biomeMemory = new BiomeResourceMemory(dir ? path.join(dir, 'biome-resource-memory.json') : undefined);
    this.gatherManager = new SchematicGatherManager(dir ? path.join(dir, 'gather-queue.json') : undefined);
    this.pathfinder.setRestrictedZoneManager(this.restrictedZones);
  }

  getSavedServers() {
    return SAVED_TEST_SERVERS;
  }

  getRuntimeContext(): BotRuntimeContext {
    return {
      getBot: () => this.bot,
      pathfinder: this.pathfinder,
      inventory: this.inventory,
      entities: this.entities,
      world: this.world,
      mining: this.mining,
      building: this.building,
      combat: this.combat,
      automation: this.automation,
      fishing: this.fishing,
      restrictedZones: this.restrictedZones,
      savedLocations: this.savedLocations,
      biomeMemory: this.biomeMemory,
      gatherManager: this.gatherManager,
      getRecentChat: (limit = 20) => this.recentChat.slice(-limit),
    };
  }

  getBot(): Bot | null {
    return this.bot;
  }

  getConfig(): ConnectionConfig {
    return { ...this.config };
  }

  getCompatibility(): VersionCompatibilityReport | null {
    return this.compatibility;
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  setLastOpenedContainerBlock(pos: Vec3 | null, name = 'Container'): void {
    this.lastOpenedContainerBlock = pos
      ? { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), name }
      : null;
  }

  getLastOpenedContainerBlock(): { x: number; y: number; z: number; name: string } | null {
    return this.lastOpenedContainerBlock;
  }

  private mapItem(item: any, idx: number): InventoryItem | null {
    if (!item) return null;
    return {
      slot: idx,
      type: item.type,
      name: item.name,
      displayName: item.displayName || item.name,
      count: item.count,
      stackSize: item.stackSize ?? 64,
      durabilityUsed: item.durabilityUsed,
      maxDurability: item.maxDurability,
      enchants: item.enchants,
    };
  }

  getOpenContainerState(): OpenContainerState | null {
    const win = this.bot?.currentWindow as any;
    if (!this.bot || !win) return null;

    const rawTitle = win.title;
    let title = String(win.type || 'Container');
    if (typeof rawTitle === 'string') {
      try {
        const parsed = JSON.parse(rawTitle);
        title = parsed?.text || parsed?.translate || rawTitle;
      } catch {
        title = rawTitle;
      }
    } else if (rawTitle && typeof rawTitle === 'object') {
      title = rawTitle.text || rawTitle.translate || String(win.type || 'Container');
    }

    const slots: Array<InventoryItem | null> = (win.slots || []).map((item: any, idx: number) => this.mapItem(item, idx));
    const cursorItem = this.mapItem(win.selectedItem ?? null, -1);

    const winId = Number(win.id ?? 0);
    let enchantments: EnchantmentOption[] | undefined;
    if (String(win.type || '').includes('enchant')) {
      const fromWin = Array.isArray(win.enchantments)
        ? win.enchantments.map((e: any, idx: number) => ({
            index: idx,
            level: Number(e?.level ?? -1),
            expectedEnchant: Number(e?.expected?.enchant ?? -1),
            expectedLevel: Number(e?.expected?.level ?? -1),
          }))
        : null;
      enchantments = fromWin || this.enchantOptionsByWindow.get(winId) || [
        { index: 0, level: -1, expectedEnchant: -1, expectedLevel: -1 },
        { index: 1, level: -1, expectedEnchant: -1, expectedLevel: -1 },
        { index: 2, level: -1, expectedEnchant: -1, expectedLevel: -1 },
      ];
    }

    return {
      open: true,
      windowId: winId,
      type: String(win.type || 'minecraft:generic_9x3'),
      title: String(title || 'Chest'),
      inventoryStart: Number(win.inventoryStart ?? Math.max(0, slots.length - 36)),
      slots,
      cursorItem,
      enchantments,
    };
  }

  getTelemetry(): BotTelemetry {
    if (!this.bot || !this.bot.entity) {
      const effectiveStatus: ConnectionStatus =
        this.status === 'connected' && !this.bot
          ? this.lastError
            ? 'error'
            : 'disconnected'
          : this.status;
      return {
        ...createEmptyTelemetry(this.config),
        status: effectiveStatus,
        lastError: this.lastError,
      };
    }

    const b = this.bot;
    const pos = b.entity.position;
    const vel = b.entity.velocity;
    const standingBlock = b.blockAt(pos.floored());
    const invSnap = this.inventory.getSnapshot(b);

    const playerList: PlayerListEntry[] = Object.values(b.players || {}).map((p) => ({
      username: p.username,
      uuid: p.uuid,
      ping: p.ping ?? 0,
      gamemode: p.gamemode ?? 0,
      displayName: p.displayName?.toString?.() || p.username,
    }));

    const selfPlayer = b.players?.[b.username];

    return {
      status: this.status,
      username: b.username,
      uuid: b.player?.uuid ?? null,
      serverHost: this.config.host,
      serverPort: this.config.port,
      serverVersion: b.version || null,
      protocolVersion: b.protocolVersion ? Number(b.protocolVersion) || null : null,
      ping: selfPlayer?.ping ?? 0,
      dimension: String(b.game?.dimension ?? 'overworld'),
      gameMode: String(b.game?.gameMode ?? 'survival'),
      difficulty: String(b.game?.difficulty ?? 'normal'),
      timeOfDay: b.time?.timeOfDay ?? 0,
      isRaining: Boolean(b.isRaining),
      isThundering: (b.thunderState ?? 0) > 0,
      biome: standingBlock?.biome?.name || 'unknown',
      lightLevel: Math.max(standingBlock?.light ?? 0, standingBlock?.skyLight ?? 0),
      health: Math.round((b.health ?? 0) * 10) / 10,
      maxHealth: 20,
      food: Math.round((b.food ?? 0) * 10) / 10,
      saturation: Math.round((b.foodSaturation ?? 0) * 10) / 10,
      oxygen: b.oxygenLevel ?? 20,
      experience: {
        level: b.experience?.level ?? 0,
        points: b.experience?.points ?? 0,
        progress: Math.round((b.experience?.progress ?? 0) * 100) / 100,
      },
      position: {
        x: Math.round(pos.x * 100) / 100,
        y: Math.round(pos.y * 100) / 100,
        z: Math.round(pos.z * 100) / 100,
      },
      yaw: b.entity.yaw ?? 0,
      pitch: b.entity.pitch ?? 0,
      heldItem: invSnap.slots[36 + (b.quickBarSlot ?? 0)] ?? null,
      movement: {
        onGround: Boolean(b.entity.onGround),
        isInWater: Boolean((b.entity as any).isInWater),
        isInLava: Boolean((b.entity as any).isInLava),
        isSprinting: Boolean(b.controlState?.sprint),
        isSneaking: Boolean(b.controlState?.sneak),
        isClimbing: Boolean(standingBlock && (standingBlock.name === 'ladder' || standingBlock.name === 'vine')),
        velocity: {
          x: Math.round((vel?.x ?? 0) * 100) / 100,
          y: Math.round((vel?.y ?? 0) * 100) / 100,
          z: Math.round((vel?.z ?? 0) * 100) / 100,
        },
      },
      playerList,
      lastError: this.lastError,
    };
  }

  async connect(partialConfig: Partial<ConnectionConfig>): Promise<BotTelemetry> {
    const attemptSeq = ++this.connectSeq;
    this.clearReconnectTimer();
    this.manualDisconnect = false;
    await this.cleanupBot();

    this.config = {
      ...this.config,
      ...partialConfig,
      port: Number(partialConfig.port ?? this.config.port) || 25565,
      timeoutMs: Math.max(5000, Number(partialConfig.timeoutMs ?? this.config.timeoutMs) || 20000),
      keepAliveTimeoutMs: Math.max(
        30000,
        Number(partialConfig.keepAliveTimeoutMs ?? this.config.keepAliveTimeoutMs) || 60000
      ),
    };

    this.lastError = null;
    this.msAuthPrompt = null;
    this.lastKeepAliveAt = 0;
    this.setStatus('connecting');

    let targetVersion: string | false = false;
    if (this.config.version && this.config.version !== 'auto') {
      targetVersion = this.config.version;
      this.compatibility = versionManager.checkCompatibility(targetVersion);
      eventBus.emitWs({ type: 'compatibility', payload: this.compatibility });
    } else {
      logger.info('Connection', `Probing server ${this.config.host}:${this.config.port} for Minecraft version...`);
      const ping = await detectServerVersion(this.config.host, this.config.port, Math.min(this.config.timeoutMs, 6000));
      if (ping.reachable && ping.detectedVersion) {
        targetVersion = ping.detectedVersion;
        this.compatibility = versionManager.checkCompatibility(targetVersion);
        eventBus.emitWs({ type: 'compatibility', payload: this.compatibility });
        logger.info(
          'Connection',
          `Detected server version ${ping.detectedVersion} (protocol ${ping.protocolVersion}, ${ping.latencyMs}ms)`
        );
      } else if (!ping.reachable) {
        logger.warn('Connection', `Pre-connect status ping failed (${ping.error}); attempting direct handshake...`);
      }
    }

    if (this.compatibility && this.compatibility.supportLevel === 'unsupported') {
      const latestSupported = versionManager.getSelectableVersions().slice(-1)[0] || '26.3';
      const errMsg = `Server advertises Minecraft Java ${this.compatibility.version}, which is not yet in installed minecraft-data (latest supported: ${latestSupported}). If the server runs ViaVersion, pick a supported version like 1.21.4 or ${latestSupported} manually.`;
      this.lastError = errMsg;
      this.setStatus('error');
      logger.error('Connection', errMsg);
      throw new Error(errMsg);
    }

    const effectiveKeepAliveMs = Math.max(30000, this.config.keepAliveTimeoutMs);
    logger.info(
      'Connection',
      `Connecting bot "${this.config.username}" to ${this.config.host}:${this.config.port} (${this.config.auth} mode, version=${targetVersion || 'auto'}, keepAliveTimeout=${effectiveKeepAliveMs}ms)`
    );

    return new Promise<BotTelemetry>((resolve, reject) => {
      let settled = false;

      const timeoutHandle = setTimeout(() => {
        if (!settled) {
          settled = true;
          const msg = `Initial login/spawn handshake timed out after ${this.config.timeoutMs}ms`;
          this.lastError = msg;
          this.setStatus('error');
          logger.error('Connection', msg);
          this.cleanupBot();
          reject(new Error(msg));
        }
      }, this.config.timeoutMs);

      try {
        const botOptions: any = {
          host: this.config.host,
          // Omit port when 25565 on a domain name so minecraft-protocol resolves _minecraft._tcp SRV records
          ...(shouldUseSrvLookup(this.config.host, this.config.port) ? {} : { port: this.config.port }),
          username: this.config.username,
          auth: this.config.auth,
          version: targetVersion || false,
          // CRITICAL: keepAliveTimeoutMs (>=60s) must be separate from short initial connect timeoutMs
          // so Mineflayer does not self-disconnect with a timeout error during normal play!
          keepAlive: true,
          checkTimeoutInterval: effectiveKeepAliveMs,
          respawn: true,
          hideErrors: false,
          // Never persist plaintext Microsoft auth tokens to workspace disk
          profilesFolder: undefined,
          onMsaCode: (data: { user_code: string; verification_uri: string; message: string; expires_in?: number }) => {
            this.setStatus('authenticating');
            this.msAuthPrompt = {
              userCode: data.user_code,
              verificationUri: data.verification_uri,
              message: data.message,
              expiresAt: Date.now() + (data.expires_in ?? 900) * 1000,
            };
            logger.info('Auth', `Microsoft OAuth required: visit ${data.verification_uri} and enter code ${data.user_code}`);
            eventBus.emitWs({ type: 'microsoft_auth', payload: this.msAuthPrompt });
          },
        };

        const bot = mineflayer.createBot(botOptions);
        if (attemptSeq !== this.connectSeq) {
          try {
            bot.end();
          } catch {
            // ignore
          }
          reject(new Error('Connection superseded by a newer connect request'));
          return;
        }
        this.bot = bot;

        // Hard protocol-layer block_dig guard so NO action (Play, Pathfinder, Mining, Plugin, MC 26.3 status=3 finish) can ever dig inside a restricted zone
        if (bot._client && typeof bot._client.write === 'function') {
          const origWrite = bot._client.write.bind(bot._client);
          bot._client.write = ((name: string, params: any) => {
            if (name === 'block_dig') {
              const st = Number(params?.status);
              const targetLoc = params?.location ?? (bot as any).targetDigBlock?.position;
              if (
                Number.isFinite(st) &&
                st >= 0 &&
                st <= 3 &&
                targetLoc &&
                this.restrictedZones.isRestricted(targetLoc)
              ) {
                logger.warn(
                  'Zones',
                  `Protocol guard dropped block_dig (status=${st}) inside restricted zone at (${targetLoc.x}, ${targetLoc.y}, ${targetLoc.z})`
                );
                return;
              }
            }
            return origWrite(name, params);
          }) as typeof bot._client.write;
        }

        bot.once('login', () => {
          if (this.bot !== bot) return;
          this.msAuthPrompt = null;
          eventBus.emitWs({ type: 'microsoft_auth', payload: null });
          const actualVer = bot.version;
          this.compatibility = versionManager.checkCompatibility(actualVer);
          pluginManager.setServerVersion(actualVer);
          eventBus.emitWs({ type: 'compatibility', payload: this.compatibility });
          logger.info('Connection', `Authenticated & logged in to ${this.config.host}:${this.config.port} as ${bot.username} (MC ${actualVer})`);
        });

        bot.once('spawn', () => {
          if (this.bot !== bot) return;
          if (settled) return;
          settled = true;
          clearTimeout(timeoutHandle);

          this.setStatus('connected');
          this.lastKeepAliveAt = Date.now();
          const compat = this.compatibility ?? versionManager.checkCompatibility(bot.version || '1.20.1');
          this.world.attach(bot, compat.minY, compat.maxY);
          this.pathfinder.setRestrictedZoneManager(this.restrictedZones);
          this.pathfinder.attach(bot);
          const origCanDig = bot.canDigBlock.bind(bot);
          bot.canDigBlock = ((block: any) => {
            if (block?.position && this.restrictedZones.isRestricted(block.position)) {
              return false;
            }
            return origCanDig(block);
          }) as typeof bot.canDigBlock;

          const origDig = bot.dig.bind(bot);
          bot.dig = (async (block: any, forceLook?: any, digFace?: any) => {
            if (block?.position && this.restrictedZones.isRestricted(block.position)) {
              const p = block.position;
              logger.warn('Zones', `Blocked breaking ${block.name || 'block'} inside restricted zone at (${p.x}, ${p.y}, ${p.z})`);
              throw new Error(`Blocked breaking ${block.name || 'block'} inside restricted zone at (${p.x}, ${p.y}, ${p.z})`);
            }
            return origDig(block, forceLook, digFace);
          }) as typeof bot.dig;
          this.chatTasks.attach(bot, this.getRuntimeContext());
          this.combat.startLoop(bot, this.pathfinder, this.inventory);
          this.world.scanInitialChunks();

          this.startBroadcastLoops();
          this.broadcastFullBotState();

          if (this.biomeScanTimer) clearInterval(this.biomeScanTimer);
          setTimeout(() => {
            if (this.bot === bot) this.biomeMemory.observeSurroundings(bot, 44);
          }, 1200);
          this.biomeScanTimer = setInterval(() => {
            if (this.bot === bot && bot.entity) {
              this.biomeMemory.observeSurroundings(bot, 40);
            }
          }, 8000);

          // Restore & auto-resume an interrupted schematic gathering task if server restarted mid-collection
          const qState = this.gatherManager.getQueueState();
          if (
            qState.paused &&
            qState.currentTaskDescription === 'Paused on restart — ready to resume' &&
            qState.blueprintId
          ) {
            const bp = this.building.getBlueprint(qState.blueprintId);
            if (bp) {
              setTimeout(() => {
                if (this.bot === bot && bot.entity) {
                  void this.gatherManager
                    .startGather(
                      {
                        bot,
                        building: this.building,
                        pathfinder: this.pathfinder,
                        inventory: this.inventory,
                        mining: this.mining,
                        automation: this.automation,
                        biomeMemory: this.biomeMemory,
                        restrictedZones: this.restrictedZones,
                      },
                      {
                        blueprint: bp,
                        skipBlocks: qState.skipBlocks,
                        reserveExtra: qState.reserveExtra,
                        buildOrigin: qState.buildOrigin,
                        resume: true,
                      }
                    )
                    .catch((err) => logger.warn('GatherQueue', `Auto-resume error: ${err instanceof Error ? err.message : String(err)}`));
                }
              }, 1800);
            }
          }

          logger.info(
            'Bot',
            `Spawned at (${bot.entity.position.x.toFixed(1)}, ${bot.entity.position.y.toFixed(1)}, ${bot.entity.position.z.toFixed(1)})`
          );

          this.clearRespawnTimers();
          if (this.pendingResumeWander) {
            const resumeCfg = this.pendingResumeWander;
            this.pendingResumeWander = null;
            setTimeout(() => {
              if (this.bot === bot && bot.entity) {
                try {
                  this.automation.startWandering(bot, this.pathfinder, resumeCfg);
                  logger.info('Wander', 'Resumed wandering after death-reconnect');
                } catch (e) {
                  logger.warn('Wander', `Failed to resume wander: ${e instanceof Error ? e.message : String(e)}`);
                }
              }
            }, 1000);
          }

          // Subsequent spawns (respawn after death, world/dimension switch) & server teleports
          let lastDim = String((bot.game as any)?.dimension ?? '');
          let spawnSeen = true;
          bot.on('spawn', () => {
            if (this.bot !== bot) return;
            this.clearRespawnTimers();
            if (spawnSeen) {
              // On first spawn listener registration right inside once('spawn'), do not double-trigger synchronously
              spawnSeen = false;
              return;
            }
            const curDim = String((bot.game as any)?.dimension ?? '');
            const dimChanged = curDim !== lastDim;
            lastDim = curDim;
            this.world.resyncAroundBot(dimChanged);
            setTimeout(() => {
              if (this.bot === bot) this.world.resyncAroundBot(false);
            }, 900);
          });
          // Mark spawnSeen = false right after registration so future spawns resync!
          spawnSeen = false;

          bot.on('forcedMove', () => {
            if (this.bot !== bot) return;
            this.world.resyncAroundBot(false);
          });

          resolve(this.getTelemetry());
        });

        // Chat & system events
        bot.on('chat', (username, message) => {
          this.recentChat.push({ timestamp: Date.now(), username, message });
          if (this.recentChat.length > 100) this.recentChat.shift();
          logger.chat('Chat', `<${username}> ${message}`);
        });

        bot.on('messagestr', (message) => {
          if (message.trim()) {
            logger.chat('Server', message.trim());
          }
        });

        bot.on('health', () => {
          eventBus.emitWs({ type: 'telemetry', payload: this.getTelemetry() });
        });

        bot.on('death', () => {
          if (this.bot !== bot) return;
          this.lastDeathAt = Date.now();
          logger.warn('Bot', 'Bot died in-game; sending respawn');
          this.pathfinder.stop();
          try {
            bot.clearControlStates?.();
          } catch {
            // ignore
          }
          try {
            (bot as any).stopDigging?.();
          } catch {
            // ignore
          }
          this.scheduleRespawn(bot);
        });

        // Debounced inventory delta updates (avoids 40+ slot bursts on login / chest open)
        const pushInventory = () => {
          if (this.inventoryDebounceTimer) return;
          this.inventoryDebounceTimer = setTimeout(() => {
            this.inventoryDebounceTimer = null;
            if (this.bot) {
              eventBus.emitWs({ type: 'inventory', payload: this.inventory.getSnapshot(this.bot) });
            }
          }, 150);
        };
        bot.inventory?.on?.('updateSlot', pushInventory);
        bot.on('heldItemChanged', pushInventory);

        let containerDebounce: NodeJS.Timeout | null = null;
        const pushContainer = () => {
          if (this.bot !== bot) return;
          if (containerDebounce) return;
          containerDebounce = setTimeout(() => {
            containerDebounce = null;
            if (this.bot === bot) {
              eventBus.emitWs({ type: 'container_state', payload: this.getOpenContainerState() });
            }
          }, 80);
        };
        bot.on('windowOpen', (window: any) => {
          if (this.bot !== bot) return;
          const wid = Number(window?.id ?? 0);
          if (!this.enchantOptionsByWindow.has(wid)) {
            this.enchantOptionsByWindow.set(wid, [
              { index: 0, level: -1, expectedEnchant: -1, expectedLevel: -1 },
              { index: 1, level: -1, expectedEnchant: -1, expectedLevel: -1 },
              { index: 2, level: -1, expectedEnchant: -1, expectedLevel: -1 },
            ]);
          }
          window?.on?.('updateSlot', pushContainer);
          window?.on?.('ready', pushContainer);
          const openedBlock = this.lastOpenedContainerBlock;
          if (openedBlock && /chest|barrel|shulker/.test(openedBlock.name)) {
            this.building.updateChestFromWindow(openedBlock, window, openedBlock.name);
          }
          eventBus.emitWs({ type: 'container_state', payload: this.getOpenContainerState() });
          logger.info('Container', `Opened container: ${this.getOpenContainerState()?.title || 'Window'}`);
        });
        bot.on('windowClose', (window: any) => {
          if (this.bot !== bot) return;
          const wid = Number(window?.id ?? 0);
          const openedBlock = this.lastOpenedContainerBlock;
          if (openedBlock && window && /chest|barrel|shulker/.test(openedBlock.name)) {
            this.building.updateChestFromWindow(openedBlock, window, openedBlock.name);
          }
          this.enchantOptionsByWindow.delete(wid);
          this.lastOpenedContainerBlock = null;
          eventBus.emitWs({ type: 'container_state', payload: null });
          eventBus.emitWs({ type: 'inventory', payload: this.inventory.getSnapshot(bot) });
        });

        // Track craft_progress_bar updates for enchanting options & furnace progress
        bot._client.on('craft_progress_bar', (pkt: { windowId: number; property: number; value: number }) => {
          if (this.bot !== bot) return;
          const win = bot.currentWindow as any;
          if (!win || Number(win.id) !== Number(pkt.windowId)) return;
          if (String(win.type || '').includes('enchant')) {
            const opts = this.enchantOptionsByWindow.get(pkt.windowId) ?? [
              { index: 0, level: -1, expectedEnchant: -1, expectedLevel: -1 },
              { index: 1, level: -1, expectedEnchant: -1, expectedLevel: -1 },
              { index: 2, level: -1, expectedEnchant: -1, expectedLevel: -1 },
            ];
            if (pkt.property >= 0 && pkt.property < 3) {
              opts[pkt.property].level = pkt.value;
            } else if (pkt.property >= 4 && pkt.property < 7) {
              opts[pkt.property - 4].expectedEnchant = pkt.value;
            } else if (pkt.property >= 7 && pkt.property < 10) {
              opts[pkt.property - 7].expectedLevel = pkt.value;
            }
            this.enchantOptionsByWindow.set(pkt.windowId, opts);
            pushContainer();
          }
        });

        // Rate-limited packet monitoring: log rare control packets immediately,
        // aggregate high-frequency world/block_change packets into 5s summaries
        this.packetStats = { total: 0, map_chunk: 0, block_change: 0, multi_block_change: 0 };
        bot._client.on('packet', (_data: unknown, meta: { name: string }) => {
          this.packetStats.total++;
          if (meta.name === 'keep_alive') {
            this.lastKeepAliveAt = Date.now();
          } else if (meta.name === 'block_change') {
            this.packetStats.block_change++;
          } else if (meta.name === 'multi_block_change' || meta.name === 'section_blocks_update') {
            this.packetStats.multi_block_change++;
          } else if (meta.name === 'map_chunk') {
            this.packetStats.map_chunk++;
          } else if (
            meta.name === 'respawn' ||
            meta.name === 'kick_disconnect' ||
            meta.name === 'open_window'
          ) {
            logger.packet('Protocol', `RX ${meta.name} (#${this.packetStats.total})`);
          }
        });

        bot.on('kicked', (reason) => {
          if (this.bot !== bot) return;
          const text = typeof reason === 'string' ? reason : JSON.stringify(reason);
          this.lastError = `Kicked by server: ${text}`;
          logger.error('Connection', this.lastError);
          if (!settled) {
            settled = true;
            clearTimeout(timeoutHandle);
            this.setStatus('error');
            reject(new Error(this.lastError));
          } else {
            this.setStatus('error');
          }
        });

        bot.on('error', (err) => {
          if (this.bot !== bot) return;
          const formatted = formatNetworkError(err);
          const kaGap = this.lastKeepAliveAt ? ` (last keep_alive ${Math.round((Date.now() - this.lastKeepAliveAt) / 1000)}s ago)` : '';
          this.lastError = `${formatted}${formatted.toLowerCase().includes('timed out') ? kaGap : ''}`;
          logger.error('Connection', `Bot socket error: ${this.lastError}`);
          if (!settled) {
            settled = true;
            clearTimeout(timeoutHandle);
            this.setStatus('error');
            reject(new Error(this.lastError));
          }
        });

        bot.on('end', (reason) => {
          if (this.bot !== bot) return;
          this.clearRespawnTimers();
          const diedRecently = this.lastDeathAt > 0 && Date.now() - this.lastDeathAt < 12000;
          const wanderState = this.automation.getWanderState();
          if (diedRecently && wanderState.active) {
            this.pendingResumeWander = {
              radius: wanderState.radius,
              delayMs: wanderState.delayMs,
              autoRespawn: wanderState.autoRespawn,
            };
          }

          const msg = `Disconnected from server${reason ? `: ${reason}` : ''}`;
          logger.warn('Connection', msg);
          this.stopBroadcastLoops();
          this.fishing.stop();
          this.automation.stopWandering(this.pathfinder);
          this.chatTasks.detach();
          this.world.detach();
          this.pathfinder.detach();
          this.combat.stopLoop();
          this.bot = null;
          pluginManager.setServerVersion(null);

          if (!this.manualDisconnect && (this.config.autoReconnect || diedRecently)) {
            const delayMs = diedRecently
              ? Math.min(this.config.reconnectDelayMs, 1500)
              : this.config.reconnectDelayMs;
            this.setStatus('reconnecting');
            logger.info(
              'Connection',
              diedRecently
                ? `Disconnected after death; auto-reconnecting to respawn in ${delayMs}ms`
                : `Auto-reconnect scheduled in ${delayMs}ms`
            );
            this.reconnectTimer = setTimeout(() => {
              this.connect(this.config).catch((e) => {
                logger.error('Connection', `Auto-reconnect failed: ${e instanceof Error ? e.message : String(e)}`);
              });
            }, delayMs);
          } else {
            this.setStatus('disconnected');
          }
        });
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timeoutHandle);
          const msg = err instanceof Error ? err.message : String(err);
          this.lastError = msg;
          this.setStatus('error');
          reject(new Error(msg));
        }
      }
    });
  }

  async disconnect(): Promise<BotTelemetry> {
    this.manualDisconnect = true;
    this.pendingResumeWander = null;
    this.clearRespawnTimers();
    this.clearReconnectTimer();
    await this.cleanupBot();
    this.lastError = null;
    this.setStatus('disconnected');
    logger.info('Connection', 'Disconnected by operator');
    return this.getTelemetry();
  }

  async reconnect(): Promise<BotTelemetry> {
    await this.disconnect();
    return this.connect(this.config);
  }

  updateConfig(partial: Partial<ConnectionConfig>): ConnectionConfig {
    this.config = { ...this.config, ...partial };
    return this.getConfig();
  }

  private async cleanupBot(): Promise<void> {
    if (this.biomeScanTimer) {
      clearInterval(this.biomeScanTimer);
      this.biomeScanTimer = null;
    }
    this.stopBroadcastLoops();
    this.mining.cancel();
    this.building.cancel();
    this.gatherManager.stop();
    this.fishing.stop();
    this.combat.stopLoop();
    this.chatTasks.detach();
    this.pathfinder.detach();
    this.world.detach();

    if (this.bot) {
      const old = this.bot;
      this.bot = null;
      try {
        old.quit('MINEAI disconnect');
      } catch {
        try {
          old.end();
        } catch {
          // ignore
        }
      }
    }
  }

  private startBroadcastLoops(): void {
    this.stopBroadcastLoops();
    let lastSig = '';
    let lastEmitAt = 0;
    this.telemetryTimer = setInterval(() => {
      if (!this.bot || !this.bot.entity) return;
      const p = this.bot.entity.position;
      const sig = `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)},${(this.bot.entity.yaw ?? 0).toFixed(2)},${(this.bot.entity.pitch ?? 0).toFixed(2)},${this.bot.health},${this.bot.food},${this.bot.quickBarSlot}`;
      const now = Date.now();
      if (sig !== lastSig || now - lastEmitAt >= 250) {
        lastSig = sig;
        lastEmitAt = now;
        eventBus.emitWs({ type: 'telemetry', payload: this.getTelemetry() });
      }
    }, 50);

    this.entityTimer = setInterval(() => {
      if (this.bot && this.bot.entity && pluginManager.isEnabled('entity-radar')) {
        eventBus.emitWs({ type: 'entities', payload: this.entities.getNearbyEntities(this.bot, 64) });
      }
    }, 400);

    this.packetSummaryTimer = setInterval(() => {
      const { map_chunk, block_change, multi_block_change, total } = this.packetStats;
      if (map_chunk === 0 && block_change === 0 && multi_block_change === 0) return;
      const parts: string[] = [];
      if (block_change > 0) parts.push(`${block_change} block_change`);
      if (multi_block_change > 0) parts.push(`${multi_block_change} multi_block_change`);
      if (map_chunk > 0) parts.push(`${map_chunk} map_chunk`);
      this.packetStats.map_chunk = 0;
      this.packetStats.block_change = 0;
      this.packetStats.multi_block_change = 0;
      logger.packet('Protocol', `RX 5s summary: ${parts.join(', ')} (total #${total})`);
    }, 5000);
  }

  private stopBroadcastLoops(): void {
    if (this.telemetryTimer) {
      clearInterval(this.telemetryTimer);
      this.telemetryTimer = null;
    }
    if (this.entityTimer) {
      clearInterval(this.entityTimer);
      this.entityTimer = null;
    }
    if (this.packetSummaryTimer) {
      clearInterval(this.packetSummaryTimer);
      this.packetSummaryTimer = null;
    }
    if (this.inventoryDebounceTimer) {
      clearTimeout(this.inventoryDebounceTimer);
      this.inventoryDebounceTimer = null;
    }
  }

  private broadcastFullBotState(): void {
    eventBus.emitWs({ type: 'telemetry', payload: this.getTelemetry() });
    eventBus.emitWs({ type: 'entities', payload: this.entities.getNearbyEntities(this.bot, 64) });
    eventBus.emitWs({ type: 'inventory', payload: this.inventory.getSnapshot(this.bot) });
    eventBus.emitWs({ type: 'path_update', payload: this.pathfinder.getState() });
  }

  private setStatus(status: ConnectionStatus): void {
    this.status = status;
    eventBus.emitWs({ type: 'telemetry', payload: this.getTelemetry() });
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearRespawnTimers(): void {
    for (const t of this.respawnRetryTimers) {
      clearTimeout(t);
    }
    this.respawnRetryTimers = [];
  }

  private scheduleRespawn(bot: Bot): void {
    this.clearRespawnTimers();
    const attemptRespawn = () => {
      if (this.bot !== bot) return;
      const alive = (bot as unknown as { isAlive?: boolean }).isAlive;
      if (alive === true) return;
      try {
        bot.respawn?.();
      } catch {
        // ignore; fallback direct client_command below if needed
      }
    };

    attemptRespawn();
    for (const delayMs of [150, 600, 1500, 3000]) {
      const timer = setTimeout(attemptRespawn, delayMs);
      this.respawnRetryTimers.push(timer);
    }
  }
}

export const connectionManager = new BotConnectionManager();
