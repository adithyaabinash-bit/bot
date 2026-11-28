import type { BuildBlueprint, SavedServerProfile } from '../types/index.ts';

export const SAVED_TEST_SERVERS: SavedServerProfile[] = [
  {
    id: 'tamilcraft-aternos',
    label: 'TamilCraft Aternos (Default)',
    edition: 'java',
    host: 'tamilcraft-BrkB.aternos.me',
    port: 31294,
    version: '26.3',
    auth: 'offline',
    notes: 'Paper 26.3 (protocol 777) Aternos server — default target',
    connectable: true,
  },
  {
    id: 'anvil-mc-java',
    label: 'Anvil-MC Java Test Server',
    edition: 'java',
    host: 'sharp-rod-147.anvil-mc.app',
    port: 25565,
    version: 'auto',
    auth: 'offline',
    notes: 'Java Edition server (SRV resolves to sg-2.anvil-mc.com:7878)',
    connectable: true,
  },
  {
    id: 'anvil-mc-bedrock-ref',
    label: 'Anvil-MC Bedrock IP (Saved Reference)',
    edition: 'bedrock_ref',
    host: 'sg-2.anvil-mc.com',
    port: 7878,
    version: 'bedrock',
    auth: 'offline',
    notes: 'Saved for future reference — Bedrock protocol support is disabled until requested.',
    connectable: false,
  },
];

export const BLOCK_VISUAL_MAP: Record<
  string,
  { color: string; transparent?: boolean; fluid?: boolean; opacity?: number }
> = {
  grass_block: { color: '#4d8c3f' },
  grass: { color: '#4d8c3f' },
  dirt: { color: '#7a5234' },
  coarse_dirt: { color: '#6b472b' },
  podzol: { color: '#5d4226' },
  stone: { color: '#7b8086' },
  cobblestone: { color: '#696e74' },
  deepslate: { color: '#45484f' },
  bedrock: { color: '#242629' },
  sand: { color: '#d7c98f' },
  red_sand: { color: '#b96734' },
  gravel: { color: '#837f7c' },
  clay: { color: '#9aa3b2' },
  oak_log: { color: '#6b4c2e' },
  spruce_log: { color: '#4a331d' },
  birch_log: { color: '#d5d2c8' },
  jungle_log: { color: '#624f2c' },
  acacia_log: { color: '#6c6862' },
  dark_oak_log: { color: '#3b2917' },
  oak_planks: { color: '#a87d4b' },
  spruce_planks: { color: '#6e4c2b' },
  birch_planks: { color: '#c8b47b' },
  oak_leaves: { color: '#3b6e2c', transparent: true, opacity: 0.92 },
  spruce_leaves: { color: '#2b522a', transparent: true, opacity: 0.92 },
  birch_leaves: { color: '#537b36', transparent: true, opacity: 0.92 },
  leaves: { color: '#3b6e2c', transparent: true, opacity: 0.92 },
  water: { color: '#26658c', transparent: true, fluid: true, opacity: 0.65 },
  flowing_water: { color: '#2d74a1', transparent: true, fluid: true, opacity: 0.65 },
  lava: { color: '#e65a17', transparent: false, fluid: true },
  flowing_lava: { color: '#f26a21', transparent: false, fluid: true },
  coal_ore: { color: '#3d4045' },
  deepslate_coal_ore: { color: '#2f3237' },
  iron_ore: { color: '#b48a73' },
  deepslate_iron_ore: { color: '#9c7865' },
  copper_ore: { color: '#c46c48' },
  gold_ore: { color: '#d6ae3e' },
  diamond_ore: { color: '#3fd4c7' },
  deepslate_diamond_ore: { color: '#33b5a9' },
  emerald_ore: { color: '#2fc965' },
  redstone_ore: { color: '#b83232' },
  lapis_ore: { color: '#335c9c' },
  ancient_debris: { color: '#5e3c32' },
  crafting_table: { color: '#9d683b' },
  furnace: { color: '#5c6066' },
  chest: { color: '#a3712f' },
  oak_door: { color: '#936839' },
  glass: { color: '#c8d6d9', transparent: true, opacity: 0.4 },
  torch: { color: '#f5b841' },
  snow_block: { color: '#eef2f5' },
  snow: { color: '#eef2f5' },
  ice: { color: '#8bb8c4', transparent: true, opacity: 0.78 },
  netherrack: { color: '#6b2a2a' },
  obsidian: { color: '#1b1624' },
  wheat: { color: '#a89f32', transparent: true, opacity: 0.9 },
  farmland: { color: '#593b21' },
};

export function getBlockVisual(name: string): {
  color: string;
  transparent: boolean;
  fluid: boolean;
  opacity: number;
} {
  const clean = name.replace(/^minecraft:/, '');
  const exact = BLOCK_VISUAL_MAP[clean];
  if (exact) {
    return {
      color: exact.color,
      transparent: exact.transparent ?? false,
      fluid: exact.fluid ?? false,
      opacity: exact.opacity ?? 1,
    };
  }
  if (clean.includes('ore')) return { color: '#8d9299', transparent: false, fluid: false, opacity: 1 };
  if (clean.includes('log') || clean.includes('wood')) return { color: '#6e4e2e', transparent: false, fluid: false, opacity: 1 };
  if (clean.includes('planks') || clean.includes('door') || clean.includes('fence')) return { color: '#9e7444', transparent: false, fluid: false, opacity: 1 };
  if (clean.includes('leaves')) return { color: '#3b6e2c', transparent: true, fluid: false, opacity: 0.92 };
  if (clean.includes('stone') || clean.includes('brick') || clean.includes('andesite') || clean.includes('granite') || clean.includes('diorite')) {
    return { color: '#757a80', transparent: false, fluid: false, opacity: 1 };
  }
  if (clean.includes('water')) return { color: '#26658c', transparent: true, fluid: true, opacity: 0.65 };
  if (clean.includes('lava')) return { color: '#e65a17', transparent: false, fluid: true, opacity: 1 };
  if (clean.includes('sand')) return { color: '#d7c98f', transparent: false, fluid: false, opacity: 1 };
  if (clean.includes('dirt')) return { color: '#7a5234', transparent: false, fluid: false, opacity: 1 };
  if (clean.includes('grass')) return { color: '#4d8c3f', transparent: false, fluid: false, opacity: 1 };
  return { color: '#6b7075', transparent: false, fluid: false, opacity: 1 };
}

export const TARGET_ORE_BLOCKS: Record<string, string[]> = {
  coal: ['coal_ore', 'deepslate_coal_ore'],
  iron: ['iron_ore', 'deepslate_iron_ore'],
  copper: ['copper_ore', 'deepslate_copper_ore'],
  gold: ['gold_ore', 'deepslate_gold_ore', 'nether_gold_ore'],
  redstone: ['redstone_ore', 'deepslate_redstone_ore'],
  lapis: ['lapis_ore', 'deepslate_lapis_ore'],
  diamond: ['diamond_ore', 'deepslate_diamond_ore'],
  emerald: ['emerald_ore', 'deepslate_emerald_ore'],
  ancient_debris: ['ancient_debris'],
};

export const HOSTILE_MOBS = new Set([
  'zombie',
  'skeleton',
  'creeper',
  'spider',
  'cave_spider',
  'enderman',
  'witch',
  'slime',
  'drowned',
  'husk',
  'stray',
  'phantom',
  'pillager',
  'vindicator',
  'evoker',
  'blaze',
  'ghast',
  'magma_cube',
  'wither_skeleton',
  'hoglin',
  'piglin_brute',
  'warden',
  'breeze',
]);

export const FOOD_ITEMS = new Set([
  'cooked_beef',
  'steak',
  'cooked_porkchop',
  'cooked_mutton',
  'cooked_chicken',
  'cooked_salmon',
  'cooked_cod',
  'bread',
  'baked_potato',
  'golden_carrot',
  'golden_apple',
  'apple',
  'carrot',
  'melon_slice',
  'sweet_berries',
  'cookie',
  'pumpkin_pie',
]);

export const PREDEFINED_BLUEPRINTS: BuildBlueprint[] = [
  {
    id: 'wall_5x3',
    name: 'Defensive Wall (5x3)',
    description: 'Compact 5-block cobblestone barricade wall, 3 blocks high.',
    author: 'MINEAI Core',
    dimensions: { x: 5, y: 3, z: 1 },
    blocks: Array.from({ length: 5 * 3 }, (_, idx) => ({
      dx: idx % 5,
      dy: Math.floor(idx / 5),
      dz: 0,
      blockName: 'cobblestone',
    })),
  },
  {
    id: 'floor_4x4',
    name: 'Platform Floor (4x4)',
    description: '4x4 oak planks platform deck.',
    author: 'MINEAI Core',
    dimensions: { x: 4, y: 1, z: 4 },
    blocks: Array.from({ length: 16 }, (_, idx) => ({
      dx: idx % 4,
      dy: 0,
      dz: Math.floor(idx / 4),
      blockName: 'oak_planks',
    })),
  },
  {
    id: 'bridge_6x2',
    name: 'Tactical Bridge (6x2)',
    description: '6-block span cobblestone walkway bridge.',
    author: 'MINEAI Core',
    dimensions: { x: 6, y: 1, z: 2 },
    blocks: Array.from({ length: 12 }, (_, idx) => ({
      dx: idx % 6,
      dy: 0,
      dz: Math.floor(idx / 6),
      blockName: 'cobblestone',
    })),
  },
  {
    id: 'stairs_4',
    name: 'Staircase Ascent (4m)',
    description: 'Stepped cobblestone climb ramp rising 4 blocks.',
    author: 'MINEAI Core',
    dimensions: { x: 4, y: 4, z: 1 },
    blocks: [
      { dx: 0, dy: 0, dz: 0, blockName: 'cobblestone' },
      { dx: 1, dy: 0, dz: 0, blockName: 'cobblestone' },
      { dx: 1, dy: 1, dz: 0, blockName: 'cobblestone' },
      { dx: 2, dy: 1, dz: 0, blockName: 'cobblestone' },
      { dx: 2, dy: 2, dz: 0, blockName: 'cobblestone' },
      { dx: 3, dy: 2, dz: 0, blockName: 'cobblestone' },
      { dx: 3, dy: 3, dz: 0, blockName: 'cobblestone' },
    ],
  },
  {
    id: 'shelter_3x3',
    name: 'Small Survival Hut (5x4x5)',
    description: 'Enclosed starter shelter with doorway and roof.',
    author: 'MINEAI Core',
    dimensions: { x: 5, y: 4, z: 5 },
    blocks: (() => {
      const blocks: BuildBlueprint['blocks'] = [];
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 5; x++) {
          for (let z = 0; z < 5; z++) {
            const isEdge = x === 0 || x === 4 || z === 0 || z === 4;
            const isDoor = x === 2 && z === 0 && (y === 0 || y === 1);
            if (isEdge && !isDoor) {
              blocks.push({ dx: x, dy: y, dz: z, blockName: y === 0 ? 'cobblestone' : 'oak_planks' });
            }
          }
        }
      }
      // Roof
      for (let x = 0; x < 5; x++) {
        for (let z = 0; z < 5; z++) {
          blocks.push({ dx: x, dy: 3, dz: z, blockName: 'oak_planks' });
        }
      }
      return blocks;
    })(),
  },
];

export interface PreloadedFunctionMeta {
  name: string;
  category:
    | 'MOVEMENT'
    | 'WORLD_INTERACTION'
    | 'INVENTORY'
    | 'ENTITY'
    | 'PLAYER'
    | 'WORLD'
    | 'CHAT'
    | 'AUTOMATION';
  description: string;
  params: Array<{ name: string; type: 'string' | 'number' | 'boolean'; required: boolean; defaultValue?: string | number | boolean }>;
}

export const PRELOADED_FUNCTIONS: PreloadedFunctionMeta[] = [
  // MOVEMENT
  { name: 'moveTo', category: 'MOVEMENT', description: 'Navigate to exact X Y Z coordinates', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }] },
  { name: 'goTo', category: 'MOVEMENT', description: 'Navigate near X Y Z within range', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }, { name: 'range', type: 'number', required: false, defaultValue: 2 }] },
  { name: 'followPlayer', category: 'MOVEMENT', description: 'Follow a player continuously', params: [{ name: 'username', type: 'string', required: true }, { name: 'distance', type: 'number', required: false, defaultValue: 3 }] },
  { name: 'stopFollowing', category: 'MOVEMENT', description: 'Stop following current target', params: [] },
  { name: 'explore', category: 'MOVEMENT', description: 'Explore surrounding terrain within radius', params: [{ name: 'radius', type: 'number', required: false, defaultValue: 24 }] },
  { name: 'jump', category: 'MOVEMENT', description: 'Trigger jump impulse', params: [] },
  { name: 'sprint', category: 'MOVEMENT', description: 'Toggle sprinting state', params: [{ name: 'enabled', type: 'boolean', required: true, defaultValue: true }] },
  { name: 'sneak', category: 'MOVEMENT', description: 'Toggle sneaking state', params: [{ name: 'enabled', type: 'boolean', required: true, defaultValue: true }] },
  { name: 'swim', category: 'MOVEMENT', description: 'Swim upward/forward when in water', params: [{ name: 'durationMs', type: 'number', required: false, defaultValue: 1000 }] },
  { name: 'climb', category: 'MOVEMENT', description: 'Climb ladder/vine at current location', params: [{ name: 'durationMs', type: 'number', required: false, defaultValue: 1000 }] },
  { name: 'stopMovement', category: 'MOVEMENT', description: 'Halt pathfinder and clear control states', params: [] },

  // WORLD INTERACTION
  { name: 'digBlock', category: 'WORLD_INTERACTION', description: 'Dig block at X Y Z using best tool', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }] },
  { name: 'placeBlock', category: 'WORLD_INTERACTION', description: 'Place held/named block at X Y Z', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }, { name: 'blockName', type: 'string', required: false, defaultValue: 'cobblestone' }] },
  { name: 'inspectBlock', category: 'WORLD_INTERACTION', description: 'Inspect properties of block at X Y Z', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }] },
  { name: 'findBlock', category: 'WORLD_INTERACTION', description: 'Find nearest block by name', params: [{ name: 'blockName', type: 'string', required: true }, { name: 'maxDistance', type: 'number', required: false, defaultValue: 48 }] },
  { name: 'findBlocks', category: 'WORLD_INTERACTION', description: 'Find multiple matching blocks nearby', params: [{ name: 'blockName', type: 'string', required: true }, { name: 'maxDistance', type: 'number', required: false, defaultValue: 48 }, { name: 'count', type: 'number', required: false, defaultValue: 16 }] },
  { name: 'activateBlock', category: 'WORLD_INTERACTION', description: 'Right-click / activate block at X Y Z', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }] },
  { name: 'setRespawnPoint', category: 'WORLD_INTERACTION', description: 'Find nearest bed, walk to it, and set respawn point', params: [{ name: 'maxDistance', type: 'number', required: false, defaultValue: 48 }] },
  { name: 'openDoor', category: 'WORLD_INTERACTION', description: 'Open door at X Y Z', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }] },
  { name: 'closeDoor', category: 'WORLD_INTERACTION', description: 'Close door at X Y Z', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }] },
  { name: 'useItem', category: 'WORLD_INTERACTION', description: 'Use currently held item (e.g. eat food)', params: [] },

  // INVENTORY
  { name: 'getInventory', category: 'INVENTORY', description: 'Read full inventory contents and armor', params: [] },
  { name: 'equipItem', category: 'INVENTORY', description: 'Equip item by name to hand or armor slot', params: [{ name: 'itemName', type: 'string', required: true }, { name: 'destination', type: 'string', required: false, defaultValue: 'hand' }] },
  { name: 'unequipItem', category: 'INVENTORY', description: 'Unequip destination slot', params: [{ name: 'destination', type: 'string', required: false, defaultValue: 'hand' }] },
  { name: 'dropItem', category: 'INVENTORY', description: 'Drop items from inventory', params: [{ name: 'itemName', type: 'string', required: true }, { name: 'count', type: 'number', required: false, defaultValue: 1 }] },
  { name: 'collectItems', category: 'INVENTORY', description: 'Walk to and pick up nearby dropped item entities', params: [{ name: 'maxDistance', type: 'number', required: false, defaultValue: 16 }] },
  { name: 'depositItems', category: 'INVENTORY', description: 'Deposit matching items into nearest/specified chest', params: [{ name: 'itemName', type: 'string', required: true }, { name: 'count', type: 'number', required: false, defaultValue: 64 }] },
  { name: 'withdrawItems', category: 'INVENTORY', description: 'Withdraw items from nearest chest', params: [{ name: 'itemName', type: 'string', required: true }, { name: 'count', type: 'number', required: false, defaultValue: 16 }] },
  { name: 'craftItem', category: 'INVENTORY', description: 'Craft item using inventory or nearby crafting table', params: [{ name: 'itemName', type: 'string', required: true }, { name: 'count', type: 'number', required: false, defaultValue: 1 }] },

  // ENTITY
  { name: 'getNearbyEntities', category: 'ENTITY', description: 'List all observed entities within radius', params: [{ name: 'maxDistance', type: 'number', required: false, defaultValue: 48 }] },
  { name: 'findEntity', category: 'ENTITY', description: 'Find nearest entity matching name/type', params: [{ name: 'name', type: 'string', required: true }] },
  { name: 'followEntity', category: 'ENTITY', description: 'Follow entity by numeric ID', params: [{ name: 'entityId', type: 'number', required: true }, { name: 'distance', type: 'number', required: false, defaultValue: 3 }] },
  { name: 'attackEntity', category: 'ENTITY', description: 'Engage and attack entity by ID', params: [{ name: 'entityId', type: 'number', required: true }] },
  { name: 'defend', category: 'ENTITY', description: 'Toggle active defense of a player or self', params: [{ name: 'username', type: 'string', required: false, defaultValue: '' }, { name: 'enabled', type: 'boolean', required: false, defaultValue: true }] },
  { name: 'inspectEntity', category: 'ENTITY', description: 'Get detailed snapshot for entity ID', params: [{ name: 'entityId', type: 'number', required: true }] },

  // PLAYER
  { name: 'getHealth', category: 'PLAYER', description: 'Get current health and max health', params: [] },
  { name: 'getFood', category: 'PLAYER', description: 'Get current food and saturation', params: [] },
  { name: 'getPosition', category: 'PLAYER', description: 'Get bot X Y Z coordinates', params: [] },
  { name: 'getRotation', category: 'PLAYER', description: 'Get bot yaw and pitch', params: [] },
  { name: 'getGameMode', category: 'PLAYER', description: 'Get current game mode', params: [] },
  { name: 'getExperience', category: 'PLAYER', description: 'Get XP level and points', params: [] },
  { name: 'getEquipment', category: 'PLAYER', description: 'Get held item, offhand, and armor', params: [] },

  // WORLD
  { name: 'getBlock', category: 'WORLD', description: 'Get block data at X Y Z', params: [{ name: 'x', type: 'number', required: true }, { name: 'y', type: 'number', required: true }, { name: 'z', type: 'number', required: true }] },
  { name: 'getBiome', category: 'WORLD', description: 'Get biome at current or given position', params: [] },
  { name: 'getLightLevel', category: 'WORLD', description: 'Get sky/block light level at bot position', params: [] },
  { name: 'getTime', category: 'WORLD', description: 'Get world time of day and age', params: [] },
  { name: 'getWeather', category: 'WORLD', description: 'Get rain/thunder state', params: [] },
  { name: 'getNearbyBlocks', category: 'WORLD', description: 'Summarize nearby non-air block counts', params: [{ name: 'radius', type: 'number', required: false, defaultValue: 8 }] },
  { name: 'getChunkInfo', category: 'WORLD', description: 'Get loaded chunk count and current chunk coords', params: [] },
  { name: 'saveLocation', category: 'WORLD', description: 'Save named base/location coordinates persistently (defaults to bot current position)', params: [{ name: 'name', type: 'string', required: true }, { name: 'category', type: 'string', required: false, defaultValue: 'base' }, { name: 'x', type: 'number', required: false }, { name: 'y', type: 'number', required: false }, { name: 'z', type: 'number', required: false }, { name: 'notes', type: 'string', required: false }] },
  { name: 'listSavedLocations', category: 'WORLD', description: 'List all saved base and landmark coordinates', params: [] },
  { name: 'gotoSavedLocation', category: 'MOVEMENT', description: 'Navigate to a saved base/location by name or ID', params: [{ name: 'name', type: 'string', required: true }, { name: 'range', type: 'number', required: false, defaultValue: 2 }] },
  { name: 'deleteSavedLocation', category: 'WORLD', description: 'Delete a saved base/location by name or ID', params: [{ name: 'name', type: 'string', required: true }] },

  // CHAT
  { name: 'sendChat', category: 'CHAT', description: 'Send chat message to server', params: [{ name: 'message', type: 'string', required: true }] },
  { name: 'listenChat', category: 'CHAT', description: 'Read recent server chat messages', params: [{ name: 'limit', type: 'number', required: false, defaultValue: 20 }] },
  { name: 'sendCommand', category: 'CHAT', description: 'Send Minecraft slash command to server', params: [{ name: 'command', type: 'string', required: true }] },
  { name: 'getTabList', category: 'CHAT', description: 'Get online players from tab list', params: [] },

  // AUTOMATION
  { name: 'mineResource', category: 'AUTOMATION', description: 'Locate and mine target ore/block safely', params: [{ name: 'resource', type: 'string', required: true }, { name: 'count', type: 'number', required: false, defaultValue: 8 }, { name: 'mode', type: 'string', required: false, defaultValue: 'resource' }] },
  { name: 'chopTrees', category: 'AUTOMATION', description: 'Locate and harvest nearby tree logs', params: [{ name: 'count', type: 'number', required: false, defaultValue: 8 }] },
  { name: 'farmCrops', category: 'AUTOMATION', description: 'Harvest mature crops nearby and replant if seeds available', params: [{ name: 'radius', type: 'number', required: false, defaultValue: 16 }] },
  { name: 'buildStructure', category: 'AUTOMATION', description: 'Build blueprint at current or target origin', params: [{ name: 'blueprintId', type: 'string', required: true }, { name: 'x', type: 'number', required: false }, { name: 'y', type: 'number', required: false }, { name: 'z', type: 'number', required: false }] },
  { name: 'gatherBuildMaterials', category: 'AUTOMATION', description: 'Gather schematic materials and stash any surplus in a remembered chest', params: [{ name: 'blueprintId', type: 'string', required: true }, { name: 'x', type: 'number', required: false }, { name: 'y', type: 'number', required: false }, { name: 'z', type: 'number', required: false }] },
  { name: 'smeltItems', category: 'AUTOMATION', description: 'Smelt items in nearest furnace', params: [{ name: 'itemName', type: 'string', required: true }, { name: 'fuelName', type: 'string', required: false, defaultValue: 'coal' }, { name: 'count', type: 'number', required: false, defaultValue: 4 }] },
  { name: 'huntAnimals', category: 'AUTOMATION', description: 'Hunt passive food animals nearby', params: [{ name: 'count', type: 'number', required: false, defaultValue: 2 }] },
  { name: 'collectFood', category: 'AUTOMATION', description: 'Gather food or eat if hungry', params: [{ name: 'minFood', type: 'number', required: false, defaultValue: 16 }] },
  { name: 'findVillage', category: 'AUTOMATION', description: 'Search observed world for village blocks/villagers', params: [] },
  { name: 'exploreCave', category: 'AUTOMATION', description: 'Explore lower light subterranean blocks safely', params: [{ name: 'maxDistance', type: 'number', required: false, defaultValue: 32 }] },
  { name: 'createShelter', category: 'AUTOMATION', description: 'Build survival shelter blueprint at current spot', params: [] },
  { name: 'survive', category: 'AUTOMATION', description: 'Run survival check: equip armor/weapon, eat food, defend', params: [] },
  { name: 'fish', category: 'AUTOMATION', description: 'Cast fishing rod and catch N fish', params: [{ name: 'count', type: 'number', required: false, defaultValue: 1 }] },
  { name: 'startFishing', category: 'AUTOMATION', description: 'Start automatic fishing loop (0 = continuous)', params: [{ name: 'maxCatches', type: 'number', required: false, defaultValue: 0 }, { name: 'delayMs', type: 'number', required: false, defaultValue: 800 }, { name: 'autoEat', type: 'boolean', required: false, defaultValue: true }, { name: 'walkToWater', type: 'boolean', required: false, defaultValue: true }] },
  { name: 'stopFishing', category: 'AUTOMATION', description: 'Stop automatic fishing loop', params: [] },
  { name: 'wander', category: 'AUTOMATION', description: 'Continuously wander around the server and auto-respawn if killed', params: [{ name: 'radius', type: 'number', required: false, defaultValue: 32 }, { name: 'delayMs', type: 'number', required: false, defaultValue: 1500 }, { name: 'autoRespawn', type: 'boolean', required: false, defaultValue: true }] },
  { name: 'stopWandering', category: 'AUTOMATION', description: 'Stop continuous wandering loop', params: [] },
];
