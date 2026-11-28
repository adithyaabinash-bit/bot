import { create } from 'zustand';
import type {
  BiomeMemorySnapshot,
  BlockUpdatePayload,
  BotTelemetry,
  BuildPreviewBlock,
  ChatTaskConfig,
  ChatTaskRecord,
  ChestMemoryEntry,
  ChunkDataPayload,
  CombatPolicy,
  ConnectionConfig,
  ConsoleLogEntry,
  EntitySnapshot,
  FishingLoopState,
  GatherQueueState,
  InitialSyncPayload,
  InspectedBlockInfo,
  InventorySnapshot,
  MicrosoftAuthPrompt,
  OpenContainerState,
  PathfindingState,
  PluginMetadata,
  RestrictedZone,
  SavedLocation,
  SandboxServerState,
  SavedServerProfile,
  TaskRecord,
  Vec3,
  VersionCompatibilityReport,
  WsServerEvent,
} from '../../shared/types/index.ts';
import { SAVED_TEST_SERVERS } from '../../shared/constants/minecraft.ts';

export type NavSection =
  | 'dashboard'
  | 'viewer'
  | 'pathfinding'
  | 'entities'
  | 'inventory'
  | 'automation'
  | 'ai'
  | 'console'
  | 'settings';

export type CameraMode = 'follow' | 'third_person' | 'first_person' | 'free' | 'top_down';

interface MineAIStore {
  // Transport state
  wsConnected: boolean;
  setWsConnected: (connected: boolean) => void;

  // Navigation & UI state
  activeNav: NavSection;
  setActiveNav: (nav: NavSection) => void;
  bottomPanelOpen: boolean;
  setBottomPanelOpen: (open: boolean) => void;

  // Viewer preferences
  cameraMode: CameraMode;
  setCameraMode: (mode: CameraMode) => void;
  showGrid: boolean;
  setShowGrid: (show: boolean) => void;
  showCoords: boolean;
  setShowCoords: (show: boolean) => void;
  cameraResetCounter: number;
  triggerCameraReset: () => void;

  // Selection state
  selectedBlock: InspectedBlockInfo | null;
  setSelectedBlock: (blk: InspectedBlockInfo | null) => void;
  selectedEntityId: number | null;
  setSelectedEntityId: (id: number | null) => void;

  // Server-authoritative bot & world state
  telemetry: BotTelemetry;
  connectionConfig: ConnectionConfig;
  compatibility: VersionCompatibilityReport | null;
  msAuthPrompt: MicrosoftAuthPrompt | null;
  chunks: Record<string, ChunkDataPayload>;
  chunkVersion: number;
  entities: EntitySnapshot[];
  inventory: InventorySnapshot;
  pathfinding: PathfindingState;
  combatPolicy: CombatPolicy;
  tasks: TaskRecord[];
  plugins: PluginMetadata[];
  logs: ConsoleLogEntry[];
  sandbox: SandboxServerState;
  buildPreview: {
    origin: Vec3 | null;
    blocks: BuildPreviewBlock[];
    blueprintName: string | null;
  };
  chatTaskConfig: ChatTaskConfig;
  chatTaskHistory: ChatTaskRecord[];
  savedServers: SavedServerProfile[];
  fishing: FishingLoopState;
  openContainer: OpenContainerState | null;
  restrictedZones: RestrictedZone[];
  savedLocations: SavedLocation[];
  chestMemory: ChestMemoryEntry[];
  gatherQueue: GatherQueueState;
  biomeMemory: BiomeMemorySnapshot;

  // Actions
  applyServerEvent: (event: WsServerEvent) => void;
  setCombatPolicyLocal: (policy: CombatPolicy) => void;
  clearLogsLocal: () => void;
  setRestrictedZonesLocal: (zones: RestrictedZone[]) => void;
  setSavedLocationsLocal: (locations: SavedLocation[]) => void;
  setChestMemoryLocal: (chests: ChestMemoryEntry[]) => void;
  setGatherQueueLocal: (queue: GatherQueueState) => void;
  setBiomeMemoryLocal: (memory: BiomeMemorySnapshot) => void;
}

const EMPTY_TELEMETRY: BotTelemetry = {
  status: 'disconnected',
  username: 'MineAI_Unit01',
  uuid: null,
  serverHost: 'tamilcraft-BrkB.aternos.me',
  serverPort: 31294,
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

const EMPTY_INVENTORY: InventorySnapshot = {
  slots: Array(46).fill(null),
  quickBarSlot: 0,
  helmet: null,
  chestplate: null,
  leggings: null,
  boots: null,
  offhand: null,
  emptySlots: 36,
  totalItems: 0,
};

const EMPTY_PATHFINDING: PathfindingState = {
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
  policy: {
    allowSprinting: true,
    allowParkour: true,
    canDig: true,
    canOpenDoors: true,
    allow1by1towers: true,
    avoidLava: true,
    avoidWater: false,
    maxDropDown: 4,
    scaffoldingBlocks: ['cobblestone', 'dirt', 'oak_planks'],
    autoRecoverStuck: true,
    stuckTimeoutMs: 2500,
    maxRecoveryAttempts: 3,
    thinkTimeoutMs: 4000,
    tickTimeoutMs: 35,
  },
};

const DEFAULT_CHAT_TASK_CONFIG: ChatTaskConfig = {
  enabled: true,
  prefix: '!bot',
  allowBotNameMention: true,
  accessMode: 'anyone',
  allowlist: [],
  replyInChat: true,
  cooldownMs: 2500,
  useAiFallback: true,
};

export const useMineAIStore = create<MineAIStore>((set) => ({
  wsConnected: false,
  setWsConnected: (wsConnected) => set({ wsConnected }),

  activeNav: 'dashboard',
  setActiveNav: (activeNav) => set({ activeNav }),
  bottomPanelOpen: true,
  setBottomPanelOpen: (bottomPanelOpen) => set({ bottomPanelOpen }),

  cameraMode: 'follow',
  setCameraMode: (cameraMode) => set({ cameraMode }),
  showGrid: true,
  setShowGrid: (showGrid) => set({ showGrid }),
  showCoords: true,
  setShowCoords: (showCoords) => set({ showCoords }),
  cameraResetCounter: 0,
  triggerCameraReset: () => set((s) => ({ cameraResetCounter: s.cameraResetCounter + 1 })),

  selectedBlock: null,
  setSelectedBlock: (selectedBlock) => set({ selectedBlock }),
  selectedEntityId: null,
  setSelectedEntityId: (selectedEntityId) => set({ selectedEntityId }),

  telemetry: EMPTY_TELEMETRY,
  connectionConfig: {
    host: 'tamilcraft-BrkB.aternos.me',
    port: 31294,
    username: 'MineAI_Unit01',
    auth: 'offline',
    version: '26.3',
    timeoutMs: 20000,
    keepAliveTimeoutMs: 60000,
    autoReconnect: false,
    reconnectDelayMs: 5000,
  },
  compatibility: null,
  msAuthPrompt: null,
  chunks: {},
  chunkVersion: 0,
  entities: [],
  inventory: EMPTY_INVENTORY,
  pathfinding: EMPTY_PATHFINDING,
  combatPolicy: {
    enabled: false,
    autoDefendPlayer: false,
    attackHostiles: true,
    maxEngageDistance: 12,
    retreatHealthThreshold: 7,
    autoEatThreshold: 14,
    preferredWeapon: 'sword',
    protectUsername: null,
  },
  tasks: [],
  plugins: [],
  logs: [],
  sandbox: {
    running: false,
    host: '127.0.0.1',
    port: 25565,
    version: '1.20.1',
    connectedClients: 0,
    uptimeMs: 0,
  },
  buildPreview: {
    origin: null,
    blocks: [],
    blueprintName: null,
  },
  chatTaskConfig: DEFAULT_CHAT_TASK_CONFIG,
  chatTaskHistory: [],
  savedServers: SAVED_TEST_SERVERS,
  fishing: {
    active: false,
    catches: 0,
    casts: 0,
    errors: 0,
    maxCatches: 0,
    delayMs: 800,
    autoEat: true,
    walkToWater: true,
    lastCatchAt: null,
    lastError: null,
  },
  openContainer: null,
  restrictedZones: [],
  savedLocations: [],
  chestMemory: [],
  gatherQueue: {
    active: false,
    paused: false,
    blueprintId: null,
    blueprintName: null,
    buildOrigin: null,
    skipBlocks: [],
    reserveExtra: 0,
    currentBiome: 'unknown',
    currentTaskDescription: null,
    nextDestination: null,
    totalNeeded: 0,
    totalCollected: 0,
    remainingTotal: 0,
    allReady: false,
    items: [],
    updatedAt: 0,
  },
  biomeMemory: { resource_locations: {} },

  setCombatPolicyLocal: (combatPolicy) => set({ combatPolicy }),
  clearLogsLocal: () => set({ logs: [] }),
  setRestrictedZonesLocal: (restrictedZones) => set({ restrictedZones }),
  setSavedLocationsLocal: (savedLocations) => set({ savedLocations }),
  setChestMemoryLocal: (chestMemory) => set({ chestMemory }),
  setGatherQueueLocal: (gatherQueue) => set({ gatherQueue }),
  setBiomeMemoryLocal: (biomeMemory) => set({ biomeMemory }),

  applyServerEvent: (event) => {
    switch (event.type) {
      case 'init_state': {
        const p: InitialSyncPayload = event.payload;
        const chunksMap: Record<string, ChunkDataPayload> = {};
        for (const c of p.chunks) chunksMap[c.key] = c;
        set({
          telemetry: p.telemetry,
          connectionConfig: p.connectionConfig,
          compatibility: p.compatibility,
          chunks: chunksMap,
          chunkVersion: Date.now(),
          entities: p.entities,
          inventory: p.inventory,
          pathfinding: p.pathfinding,
          combatPolicy: p.combatPolicy,
          tasks: p.tasks,
          plugins: p.plugins,
          logs: p.logs,
          sandbox: p.sandbox,
          buildPreview: p.buildPreview,
          chatTaskConfig: p.chatTaskConfig ?? DEFAULT_CHAT_TASK_CONFIG,
          chatTaskHistory: p.chatTaskHistory ?? [],
          savedServers: p.savedServers ?? SAVED_TEST_SERVERS,
          fishing: p.fishing ?? {
            active: false,
            catches: 0,
            casts: 0,
            errors: 0,
            maxCatches: 0,
            delayMs: 800,
            autoEat: true,
            walkToWater: true,
            lastCatchAt: null,
            lastError: null,
          },
          openContainer: p.openContainer ?? null,
          restrictedZones: p.restrictedZones ?? [],
          savedLocations: p.savedLocations ?? [],
          chestMemory: p.chestMemory ?? [],
          gatherQueue: p.gatherQueue ?? {
            active: false,
            paused: false,
            blueprintId: null,
            blueprintName: null,
            buildOrigin: null,
            skipBlocks: [],
            reserveExtra: 0,
            currentBiome: 'unknown',
            currentTaskDescription: null,
            nextDestination: null,
            totalNeeded: 0,
            totalCollected: 0,
            remainingTotal: 0,
            allReady: false,
            items: [],
            updatedAt: 0,
          },
          biomeMemory: p.biomeMemory ?? { resource_locations: {} },
        });
        break;
      }

      case 'telemetry':
        set((state) => ({
          telemetry: event.payload,
          // Clear chunks if bot disconnected cleanly
          chunks: event.payload.status === 'disconnected' ? {} : state.chunks,
          chunkVersion: event.payload.status === 'disconnected' ? state.chunkVersion + 1 : state.chunkVersion,
        }));
        break;

      case 'chunk_load':
        set((state) => ({
          chunks: { ...state.chunks, [event.payload.key]: event.payload },
          chunkVersion: state.chunkVersion + 1,
        }));
        break;

      case 'chunk_unload':
        set((state) => {
          const next = { ...state.chunks };
          delete next[event.payload.key];
          return { chunks: next, chunkVersion: state.chunkVersion + 1 };
        });
        break;

      case 'block_update':
        set((state) => {
          const upd: BlockUpdatePayload = event.payload;
          const cx = Math.floor(upd.x / 16);
          const cz = Math.floor(upd.z / 16);
          const key = `${cx},${cz}`;
          const existing = state.chunks[key];
          if (!existing) return state;
          const lx = ((upd.x % 16) + 16) % 16;
          const lz = ((upd.z % 16) + 16) % 16;
          const filtered = existing.blocks.filter((b) => !(b.x === lx && b.y === upd.y && b.z === lz));
          if (upd.name !== 'air' && upd.name !== 'cave_air' && upd.name !== 'void_air') {
            filtered.push({ x: lx, y: upd.y, z: lz, name: upd.name, stateId: upd.stateId, light: upd.light });
          }
          return {
            chunks: {
              ...state.chunks,
              [key]: { ...existing, blocks: filtered, timestamp: Date.now() },
            },
            chunkVersion: state.chunkVersion + 1,
          };
        });
        break;

      case 'block_updates_batch':
        set((state) => {
          const batch: BlockUpdatePayload[] = event.payload;
          if (!batch || batch.length === 0) return state;

          // Group updates by chunk key so each affected chunk is scanned at most once
          const byChunk = new Map<string, Map<string, BlockUpdatePayload>>();
          for (const upd of batch) {
            const cx = Math.floor(upd.x / 16);
            const cz = Math.floor(upd.z / 16);
            const key = `${cx},${cz}`;
            if (!state.chunks[key]) continue;
            let map = byChunk.get(key);
            if (!map) {
              map = new Map();
              byChunk.set(key, map);
            }
            const lx = ((upd.x % 16) + 16) % 16;
            const lz = ((upd.z % 16) + 16) % 16;
            map.set(`${lx},${upd.y},${lz}`, upd);
          }

          if (byChunk.size === 0) return state;

          const now = Date.now();
          const nextChunks = { ...state.chunks };
          for (const [key, localMap] of byChunk) {
            const existing = state.chunks[key];
            if (!existing) continue;
            const nextBlocks = existing.blocks.filter((b) => !localMap.has(`${b.x},${b.y},${b.z}`));
            for (const upd of localMap.values()) {
              if (upd.name !== 'air' && upd.name !== 'cave_air' && upd.name !== 'void_air') {
                const lx = ((upd.x % 16) + 16) % 16;
                const lz = ((upd.z % 16) + 16) % 16;
                nextBlocks.push({
                  x: lx,
                  y: upd.y,
                  z: lz,
                  name: upd.name,
                  stateId: upd.stateId,
                  light: upd.light,
                });
              }
            }
            nextChunks[key] = { ...existing, blocks: nextBlocks, timestamp: now };
          }

          return {
            chunks: nextChunks,
            chunkVersion: state.chunkVersion + 1,
          };
        });
        break;

      case 'entities':
        set({ entities: event.payload });
        break;

      case 'inventory':
        set({ inventory: event.payload });
        break;

      case 'path_update':
        set({ pathfinding: event.payload });
        break;

      case 'build_preview':
        set({ buildPreview: event.payload });
        break;

      case 'task_update':
        set((state) => {
          const exists = state.tasks.some((t) => t.id === event.payload.id);
          const nextTasks = exists
            ? state.tasks.map((t) => (t.id === event.payload.id ? event.payload : t))
            : [event.payload, ...state.tasks].slice(0, 50);
          return { tasks: nextTasks };
        });
        break;

      case 'tasks_snapshot':
        set({ tasks: event.payload });
        break;

      case 'plugins_update':
        set({ plugins: event.payload });
        break;

      case 'log':
        set((state) => {
          if (state.logs.some((l) => l.id === event.payload.id)) return state;
          return { logs: [...state.logs, event.payload].slice(-300) };
        });
        break;

      case 'logs_batch':
        set((state) => {
          const incoming = event.payload;
          if (!incoming || incoming.length === 0) return state;
          const seen = new Set(state.logs.map((l) => l.id));
          const uniqueNew = incoming.filter((l) => !seen.has(l.id));
          if (uniqueNew.length === 0) return state;
          return { logs: [...state.logs, ...uniqueNew].slice(-300) };
        });
        break;

      case 'microsoft_auth':
        set({ msAuthPrompt: event.payload });
        break;

      case 'sandbox_status':
        set({ sandbox: event.payload });
        break;

      case 'compatibility':
        set({ compatibility: event.payload });
        break;

      case 'chat_task_config':
        set({ chatTaskConfig: event.payload });
        break;

      case 'chat_task_event':
        set((state) => {
          const exists = state.chatTaskHistory.some((r) => r.id === event.payload.id);
          const next = exists
            ? state.chatTaskHistory.map((r) => (r.id === event.payload.id ? event.payload : r))
            : [event.payload, ...state.chatTaskHistory].slice(0, 40);
          return { chatTaskHistory: next };
        });
        break;

      case 'fishing_state':
        set({ fishing: event.payload });
        break;

      case 'container_state':
        set({ openContainer: event.payload });
        break;

      case 'restricted_zones':
        set({ restrictedZones: event.payload });
        break;

      case 'saved_locations':
        set({ savedLocations: event.payload });
        break;

      case 'chest_memory':
        set({ chestMemory: event.payload });
        break;

      case 'gather_queue':
        set({ gatherQueue: event.payload });
        break;

      case 'biome_memory':
        set({ biomeMemory: event.payload });
        break;
    }
  },
}));
