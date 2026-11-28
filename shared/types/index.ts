export type AuthMode = 'offline' | 'microsoft';

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface ConnectionConfig {
  host: string;
  port: number;
  username: string;
  auth: AuthMode;
  version: string; // 'auto' or explicit e.g. '1.20.4'
  timeoutMs: number; // Initial login/spawn handshake timeout
  keepAliveTimeoutMs: number; // Keep-alive inactivity timeout (must be >= 30000ms)
  autoReconnect: boolean;
  reconnectDelayMs: number;
}

export interface SavedServerProfile {
  id: string;
  label: string;
  edition: 'java' | 'bedrock_ref';
  host: string;
  port: number;
  version: string;
  auth: AuthMode;
  notes: string;
  connectable: boolean;
}

export interface MicrosoftAuthPrompt {
  userCode: string;
  verificationUri: string;
  message: string;
  expiresAt: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BotMovementState {
  onGround: boolean;
  isInWater: boolean;
  isInLava: boolean;
  isSprinting: boolean;
  isSneaking: boolean;
  isClimbing: boolean;
  velocity: Vec3;
}

export interface BotTelemetry {
  status: ConnectionStatus;
  username: string;
  uuid: string | null;
  serverHost: string;
  serverPort: number;
  serverVersion: string | null;
  protocolVersion: number | null;
  ping: number;
  dimension: string;
  gameMode: string;
  difficulty: string;
  timeOfDay: number;
  isRaining: boolean;
  isThundering: boolean;
  biome: string;
  lightLevel: number;
  health: number;
  maxHealth: number;
  food: number;
  saturation: number;
  oxygen: number;
  experience: {
    level: number;
    points: number;
    progress: number;
  };
  position: Vec3;
  yaw: number;
  pitch: number;
  heldItem: InventoryItem | null;
  movement: BotMovementState;
  playerList: PlayerListEntry[];
  lastError: string | null;
}

export interface PlayerListEntry {
  username: string;
  uuid: string;
  ping: number;
  gamemode: number;
  displayName?: string;
}

export type VersionFeatureSupportLevel = 'full' | 'partial' | 'unsupported';

export interface VersionFeatureFlags {
  offhandSlot: boolean;
  newBlockStates: boolean; // 1.13+ flattening
  worldHeightExtended: boolean; // 1.18+ (-64 to 319)
  copperAndDeepslate: boolean; // 1.17+
  netheriteAndBastions: boolean; // 1.16+
  signedChat: boolean; // 1.19+
  modernEntityMetadata: boolean;
  modernInventoryProtocol: boolean;
  swimmingPhysics: boolean; // 1.13+
}

export interface VersionCompatibilityReport {
  version: string;
  majorMinor: string;
  protocolVersion: number;
  isTestedByMineflayer: boolean;
  isSupportedByMcData: boolean;
  supportLevel: VersionFeatureSupportLevel;
  minY: number;
  maxY: number;
  features: VersionFeatureFlags;
  warnings: string[];
  unsupportedFeatures: string[];
  notes: string;
}

export interface BlockPaletteEntry {
  name: string;
  displayName: string;
  color: string;
  transparent: boolean;
  fluid: boolean;
  solid: boolean;
}

/**
 * Compact chunk surface/exposed block slice sent over WebSocket.
 * Never invents blocks: contains only non-air exposed blocks observed in bot.world.
 */
export interface ChunkBlockRecord {
  // Local coordinates relative to chunk origin: x (0..15), y (-64..319), z (0..15)
  x: number;
  y: number;
  z: number;
  name: string;
  stateId: number;
  light?: number;
}

export interface ChunkDataPayload {
  chunkX: number;
  chunkZ: number;
  key: string;
  minY: number;
  maxY: number;
  timestamp: number;
  blocks: ChunkBlockRecord[];
}

export interface BlockUpdatePayload {
  x: number;
  y: number;
  z: number;
  name: string;
  stateId: number;
  displayName: string;
  hardness: number;
  diggable: boolean;
  boundingBox: string;
  light: number;
  biome: string;
}

export interface InspectedBlockInfo extends BlockUpdatePayload {
  metadata: number;
  properties: Record<string, string | number | boolean>;
  canHarvest: boolean;
  recommendedTool: string | null;
}

export type EntityCategory =
  | 'player'
  | 'hostile'
  | 'passive'
  | 'villager'
  | 'item'
  | 'projectile'
  | 'vehicle'
  | 'other';

export interface EntitySnapshot {
  id: number;
  uuid?: string;
  name: string;
  displayName: string;
  type: string;
  category: EntityCategory;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  pitch: number;
  distance: number;
  health: number | null;
  maxHealth: number | null;
  isOnFire: boolean;
  heldItem: string | null;
}

export interface InventoryItem {
  slot: number;
  type: number;
  name: string;
  displayName: string;
  count: number;
  stackSize: number;
  durabilityUsed?: number;
  maxDurability?: number;
  enchants?: Array<{ name: string; lvl: number }>;
}

export interface InventorySnapshot {
  slots: Array<InventoryItem | null>;
  quickBarSlot: number;
  helmet: InventoryItem | null;
  chestplate: InventoryItem | null;
  leggings: InventoryItem | null;
  boots: InventoryItem | null;
  offhand: InventoryItem | null;
  emptySlots: number;
  totalItems: number;
}

export interface PathfindingPolicy {
  allowSprinting: boolean;
  allowParkour: boolean;
  canDig: boolean;
  canOpenDoors: boolean;
  allow1by1towers: boolean;
  avoidLava: boolean;
  avoidWater: boolean;
  maxDropDown: number;
  scaffoldingBlocks: string[];
  autoRecoverStuck: boolean;
  stuckTimeoutMs: number;
  maxRecoveryAttempts: number;
  thinkTimeoutMs: number;
  tickTimeoutMs: number;
}

export interface PathfindingState {
  active: boolean;
  status: 'idle' | 'computing' | 'moving' | 'recalculating' | 'recovering' | 'reached' | 'blocked' | 'unreachable' | 'error';
  goalDescription: string | null;
  target: Vec3 | null;
  waypoints: Vec3[];
  currentWaypointIndex: number;
  distanceRemaining: number;
  estimatedTimeMs: number;
  recoveryAttempts: number;
  totalRecoveries: number;
  lastRecoveryAction: string | null;
  lastFailureReason: string | null;
  policy: PathfindingPolicy;
}

export type MiningMode = 'single' | 'resource' | 'branch' | 'surface' | 'cave';

export interface MiningConfig {
  targetOre: string;
  count: number;
  mode: MiningMode;
  maxDistance: number;
  avoidLava: boolean;
  returnToChest: boolean;
  chestPosition: Vec3 | null;
}

export interface CombatPolicy {
  enabled: boolean;
  autoDefendPlayer: boolean;
  attackHostiles: boolean;
  maxEngageDistance: number;
  retreatHealthThreshold: number;
  autoEatThreshold: number;
  preferredWeapon: 'sword' | 'axe' | 'any';
  protectUsername: string | null;
}

export interface BlueprintBlock {
  dx: number;
  dy: number;
  dz: number;
  blockName: string;
}

export interface BuildBlueprint {
  id: string;
  name: string;
  description: string;
  author: string;
  dimensions: Vec3;
  blocks: BlueprintBlock[];
}

export interface BuildPreviewBlock {
  x: number;
  y: number;
  z: number;
  blockName: string;
  status: 'pending' | 'placed' | 'failed' | 'missing_material';
}

export interface TaskStep {
  id: string;
  functionName: string;
  args: Record<string, unknown>;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  resultSummary?: string;
  error?: string;
}

export interface TaskRecord {
  id: string;
  source: 'ai' | 'console' | 'ui' | 'plugin' | 'ingame_chat';
  title: string;
  prompt?: string;
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  progress: number; // 0..100
  currentStepIndex: number;
  steps: TaskStep[];
  createdAt: number;
  updatedAt: number;
  error?: string;
}

export type ChatTaskAccessMode = 'anyone' | 'allowlist';

export interface ChatTaskConfig {
  enabled: boolean;
  prefix: string;
  allowBotNameMention: boolean;
  accessMode: ChatTaskAccessMode;
  allowlist: string[];
  replyInChat: boolean;
  cooldownMs: number;
  useAiFallback: boolean;
}

export interface ChatTaskRecord {
  id: string;
  sender: string;
  rawMessage: string;
  parsedCommand: string;
  mode: 'instant' | 'ai';
  status: 'accepted' | 'completed' | 'failed' | 'ignored';
  reply: string | null;
  timestamp: number;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'debug' | 'packet' | 'chat';

export interface ConsoleLogEntry {
  id: string;
  timestamp: number;
  level: LogLevel;
  source: string;
  message: string;
  details?: string;
}

export interface PluginMetadata {
  id: string;
  name: string;
  version: string;
  description: string;
  supportedVersions: string[];
  dependencies: string[];
  permissions: string[];
  enabled: boolean;
  builtIn: boolean;
  status: 'active' | 'disabled' | 'incompatible' | 'error';
  lastError?: string;
}

export interface BotFunctionResult<T = unknown> {
  success: boolean;
  functionName: string;
  data?: T;
  error?: string;
  durationMs: number;
}

export interface SandboxServerState {
  running: boolean;
  host: string;
  port: number;
  version: string;
  connectedClients: number;
  uptimeMs: number;
}

export interface EnchantmentOption {
  index: number;
  level: number;
  expectedEnchant: number;
  expectedLevel: number;
}

export interface RestrictedZone {
  id: string;
  name: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  createdAt: number;
}

export type SavedLocationCategory = 'base' | 'farm' | 'mine' | 'portal' | 'village' | 'storage' | 'landmark';

export interface SavedLocation {
  id: string;
  name: string;
  category: SavedLocationCategory;
  x: number;
  y: number;
  z: number;
  dimension: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChestMemoryEntry {
  key: string;
  x: number;
  y: number;
  z: number;
  label: string;
  items: Record<string, number>;
  updatedAt: number;
}

export type GatherTaskStatus =
  | 'pending'
  | 'travelling'
  | 'searching'
  | 'collecting'
  | 'returning'
  | 'processing'
  | 'completed'
  | 'failed';

export type GatherMethod = 'storage' | 'mine' | 'chop' | 'craft' | 'smelt' | 'explore';

export interface BiomeResourceLocation {
  id: string;
  resource: string;
  biome: string;
  dimension: string;
  coordinates: Vec3;
  landmark?: string;
  estimatedQuantity?: number;
  visited: boolean;
  accessible: boolean;
  status: 'known' | 'exhausted' | 'inaccessible' | 'failed';
  lastVisited: string | null;
  collectionHistory: Array<{ timestamp: number; collected: number; note?: string }>;
}

export interface BiomeMemorySnapshot {
  resource_locations: Record<string, BiomeResourceLocation[]>;
}

export interface GatherDependencyInfo {
  rawMaterial: string;
  rawRequired: number;
  processType: 'craft' | 'smelt' | 'direct';
  station?: 'crafting_table' | 'furnace';
}

export interface GatherQueueItem {
  id: string;
  order: number;
  resource: string;
  required: number;
  availableAtStart: number;
  needToCollect: number;
  collected: number;
  reserve: number;
  status: GatherTaskStatus;
  method: GatherMethod;
  preferredBiomes: string[];
  targetBiome: string | null;
  targetCoordinates: Vec3 | null;
  dependency: GatherDependencyInfo | null;
  priorityScore: number;
  error?: string;
}

export interface GatherQueueState {
  active: boolean;
  paused: boolean;
  blueprintId: string | null;
  blueprintName: string | null;
  buildOrigin: Vec3 | null;
  skipBlocks: string[];
  reserveExtra: number;
  currentBiome: string;
  currentTaskDescription: string | null;
  nextDestination: string | null;
  totalNeeded: number;
  totalCollected: number;
  remainingTotal: number;
  allReady: boolean;
  items: GatherQueueItem[];
  updatedAt: number;
}

export interface GatherReport {
  blueprintId: string;
  blueprintName: string;
  gathered: Record<string, number>;
  withdrawnFromChests: Record<string, number>;
  depositedSurplus: Record<string, number>;
  chestUsed: { x: number; y: number; z: number } | null;
  stillMissing: Array<{ item: string; needed: number; available: number; missing: number }>;
  notes: string[];
  queue?: GatherQueueState;
}

export interface OpenContainerState {
  open: boolean;
  windowId: number;
  type: string;
  title: string;
  inventoryStart: number;
  slots: Array<InventoryItem | null>;
  cursorItem?: InventoryItem | null;
  enchantments?: EnchantmentOption[];
}

export interface FishingLoopState {
  active: boolean;
  catches: number;
  casts: number;
  errors: number;
  maxCatches: number;
  delayMs: number;
  autoEat: boolean;
  walkToWater: boolean;
  lastCatchAt: number | null;
  lastError: string | null;
}

export type WsServerEvent =
  | { type: 'init_state'; payload: InitialSyncPayload }
  | { type: 'telemetry'; payload: BotTelemetry }
  | { type: 'chunk_load'; payload: ChunkDataPayload }
  | { type: 'chunk_unload'; payload: { key: string; chunkX: number; chunkZ: number } }
  | { type: 'block_update'; payload: BlockUpdatePayload }
  | { type: 'block_updates_batch'; payload: BlockUpdatePayload[] }
  | { type: 'entities'; payload: EntitySnapshot[] }
  | { type: 'inventory'; payload: InventorySnapshot }
  | { type: 'path_update'; payload: PathfindingState }
  | { type: 'build_preview'; payload: { origin: Vec3 | null; blocks: BuildPreviewBlock[]; blueprintName: string | null } }
  | { type: 'task_update'; payload: TaskRecord }
  | { type: 'tasks_snapshot'; payload: TaskRecord[] }
  | { type: 'plugins_update'; payload: PluginMetadata[] }
  | { type: 'log'; payload: ConsoleLogEntry }
  | { type: 'logs_batch'; payload: ConsoleLogEntry[] }
  | { type: 'microsoft_auth'; payload: MicrosoftAuthPrompt | null }
  | { type: 'sandbox_status'; payload: SandboxServerState }
  | { type: 'compatibility'; payload: VersionCompatibilityReport }
  | { type: 'chat_task_config'; payload: ChatTaskConfig }
  | { type: 'chat_task_event'; payload: ChatTaskRecord }
  | { type: 'fishing_state'; payload: FishingLoopState }
  | { type: 'container_state'; payload: OpenContainerState | null }
  | { type: 'restricted_zones'; payload: RestrictedZone[] }
  | { type: 'saved_locations'; payload: SavedLocation[] }
  | { type: 'chest_memory'; payload: ChestMemoryEntry[] }
  | { type: 'gather_queue'; payload: GatherQueueState }
  | { type: 'biome_memory'; payload: BiomeMemorySnapshot };

export interface InitialSyncPayload {
  telemetry: BotTelemetry;
  connectionConfig: ConnectionConfig;
  compatibility: VersionCompatibilityReport | null;
  chunks: ChunkDataPayload[];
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
  fishing?: FishingLoopState;
  openContainer?: OpenContainerState | null;
  restrictedZones?: RestrictedZone[];
  savedLocations?: SavedLocation[];
  chestMemory?: ChestMemoryEntry[];
  gatherQueue?: GatherQueueState;
  biomeMemory?: BiomeMemorySnapshot;
}
