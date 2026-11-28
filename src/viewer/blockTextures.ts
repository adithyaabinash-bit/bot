import * as THREE from 'three';

export const ATLAS_GRID = 8; // 8x8 tiles = 64 tiles
export const TILE_SIZE = 16; // 16x16 authentic Minecraft pixels per tile

export const TILE = {
  GRASS_TOP: 0,
  GRASS_SIDE: 1,
  DIRT: 2,
  STONE: 3,
  COBBLESTONE: 4,
  DEEPSLATE: 5,
  BEDROCK: 6,
  SAND: 7,
  RED_SAND: 8,
  GRAVEL: 9,
  CLAY: 10,
  OAK_LOG_SIDE: 11,
  SPRUCE_LOG_SIDE: 12,
  BIRCH_LOG_SIDE: 13,
  LOG_TOP: 14,
  PLANKS_OAK: 15,
  PLANKS_SPRUCE: 16,
  PLANKS_BIRCH: 17,
  LEAVES: 18,
  WATER: 19,
  LAVA: 20,
  COAL_ORE: 21,
  IRON_ORE: 22,
  COPPER_ORE: 23,
  GOLD_ORE: 24,
  DIAMOND_ORE: 25,
  EMERALD_ORE: 26,
  REDSTONE_ORE: 27,
  LAPIS_ORE: 28,
  GLASS: 29,
  CRAFTING_TOP: 30,
  CRAFTING_SIDE: 31,
  FURNACE_FRONT: 32,
  FURNACE_SIDE: 33,
  CHEST_FRONT: 34,
  CHEST_SIDE: 35,
  BED_TOP: 36,
  BED_SIDE: 37,
  BRICKS: 38,
  STONE_BRICKS: 39,
  OBSIDIAN: 40,
  NETHERRACK: 41,
  GLOWSTONE: 42,
  SNOW: 43,
  ICE: 44,
  FARMLAND: 45,
  WHEAT: 46,
  WOOL: 47,
  TORCH: 48,
  DOOR: 49,
  SANDSTONE_TOP: 50,
  SANDSTONE_SIDE: 51,
  TERRACOTTA: 52,
  GENERIC: 53,
} as const;

export type TileIndex = (typeof TILE)[keyof typeof TILE];

function hash2d(x: number, y: number, seed = 1337): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgb(r: number, g: number, b: number, a = 1): string {
  return a >= 1 ? `rgb(${clampByte(r)},${clampByte(g)},${clampByte(b)})` : `rgba(${clampByte(r)},${clampByte(g)},${clampByte(b)},${a})`;
}

type PixelPainter = (x: number, y: number) => string | null;

function paintTile(ctx: CanvasRenderingContext2D, tileIndex: number, painter: PixelPainter): void {
  const tx = (tileIndex % ATLAS_GRID) * TILE_SIZE;
  const ty = Math.floor(tileIndex / ATLAS_GRID) * TILE_SIZE;
  ctx.clearRect(tx, ty, TILE_SIZE, TILE_SIZE);
  for (let y = 0; y < TILE_SIZE; y++) {
    for (let x = 0; x < TILE_SIZE; x++) {
      const col = painter(x, y);
      if (col) {
        ctx.fillStyle = col;
        ctx.fillRect(tx + x, ty + y, 1, 1);
      }
    }
  }
}

function paintNoiseBase(
  base: [number, number, number],
  variance: number,
  seed: number,
  alpha = 1
): PixelPainter {
  return (x, y) => {
    const h = (hash2d(x, y, seed) - 0.5) * 2 * variance;
    return rgb(base[0] + h, base[1] + h, base[2] + h, alpha);
  };
}

function paintOre(oreColor: [number, number, number], seed: number, deepslate = false): PixelPainter {
  const stoneBase = deepslate ? [62, 65, 72] : [126, 130, 135];
  return (x, y) => {
    const h = (hash2d(x, y, seed) - 0.5) * 20;
    const isSpeck =
      ((x >= 3 && x <= 5 && y >= 3 && y <= 4) ||
        (x >= 10 && x <= 12 && y >= 4 && y <= 6) ||
        (x >= 5 && x <= 7 && y >= 9 && y <= 11) ||
        (x >= 10 && x <= 12 && y >= 11 && y <= 13)) &&
      hash2d(x, y, seed + 99) > 0.28;
    if (isSpeck) {
      const glint = (hash2d(x, y, seed + 7) - 0.3) * 35;
      return rgb(oreColor[0] + glint, oreColor[1] + glint, oreColor[2] + glint);
    }
    return rgb(stoneBase[0] + h, stoneBase[1] + h, stoneBase[2] + h);
  };
}

function paintPlanks(base: [number, number, number], seed: number): PixelPainter {
  return (x, y) => {
    const seamY = y % 4 === 0;
    const jointX = (y < 4 && x === 7) || (y >= 4 && y < 8 && x === 13) || (y >= 8 && y < 12 && x === 4) || (y >= 12 && x === 10);
    const grain = (hash2d(Math.floor(x / 2), y, seed) - 0.5) * 18;
    const shade = seamY || jointX ? -28 : (y % 4 === 1 ? 8 : 0);
    return rgb(base[0] + grain + shade, base[1] + grain + shade, base[2] + grain + shade);
  };
}

function paintLogSide(bark: [number, number, number], ridge: [number, number, number], seed: number): PixelPainter {
  return (x, y) => {
    const colNoise = hash2d(x, Math.floor(y / 2), seed);
    const mix = colNoise > 0.55 ? 1 : 0;
    const v = (hash2d(x, y, seed + 17) - 0.5) * 16;
    const c = mix ? ridge : bark;
    return rgb(c[0] + v, c[1] + v, c[2] + v);
  };
}

/**
 * Generates a crisp procedural 128x128 (8x8 grid of 16x16 tiles) Minecraft-style
 * texture atlas with NearestFilter and zero external network dependencies.
 */
export function createMinecraftAtlasTexture(): THREE.CanvasTexture {
  const size = ATLAS_GRID * TILE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // 0: Grass Top
  paintTile(ctx, TILE.GRASS_TOP, (x, y) => {
    const h = (hash2d(x, y, 1) - 0.5) * 32;
    return rgb(92 + h * 0.7, 158 + h, 64 + h * 0.6);
  });

  // 1: Grass Side (dirt + overhanging grass top)
  paintTile(ctx, TILE.GRASS_SIDE, (x, y) => {
    const overhang = 2 + Math.floor(hash2d(x, 0, 2) * 3);
    if (y <= overhang) {
      const h = (hash2d(x, y, 3) - 0.5) * 24;
      return rgb(92 + h * 0.7, 156 + h, 64 + h * 0.6);
    }
    const h = (hash2d(x, y, 4) - 0.5) * 24;
    const pebble = hash2d(x, y, 5) > 0.88 ? -20 : 0;
    return rgb(134 + h + pebble, 96 + h + pebble, 67 + h + pebble);
  });

  // 2: Dirt
  paintTile(ctx, TILE.DIRT, (x, y) => {
    const h = (hash2d(x, y, 6) - 0.5) * 24;
    const pebble = hash2d(x, y, 7) > 0.87 ? -22 : hash2d(x, y, 8) > 0.9 ? 14 : 0;
    return rgb(134 + h + pebble, 96 + h + pebble, 67 + h + pebble);
  });

  // 3: Stone
  paintTile(ctx, TILE.STONE, (x, y) => {
    const streak = (hash2d(Math.floor(x / 2), y, 11) - 0.5) * 20;
    const fine = (hash2d(x, y, 12) - 0.5) * 10;
    const v = 126 + streak + fine;
    return rgb(v, v + 1, v + 3);
  });

  // 4: Cobblestone
  paintTile(ctx, TILE.COBBLESTONE, (x, y) => {
    const isMortar =
      y === 0 || y === 5 || y === 10 || y === 15 ||
      (y < 5 && (x === 0 || x === 8)) ||
      (y >= 5 && y < 10 && (x === 4 || x === 12)) ||
      (y >= 10 && (x === 2 || x === 9 || x === 15));
    const h = (hash2d(x, y, 14) - 0.5) * 20;
    const base = isMortar ? 78 : 122 + (hash2d(Math.floor(x / 4), Math.floor(y / 4), 15) - 0.5) * 26;
    return rgb(base + h, base + h, base + h + 2);
  });

  // 5: Deepslate
  paintTile(ctx, TILE.DEEPSLATE, (x, y) => {
    const layer = (y % 4 === 0 ? -10 : 0) + (hash2d(Math.floor(x / 2), y, 16) - 0.5) * 18;
    const v = 72 + layer;
    return rgb(v, v + 2, v + 7);
  });

  // 6: Bedrock
  paintTile(ctx, TILE.BEDROCK, (x, y) => {
    const h = hash2d(x, y, 19);
    const v = h > 0.72 ? 105 : h < 0.25 ? 28 : 56;
    return rgb(v, v, v + 2);
  });

  // 7: Sand & 8: Red Sand
  paintTile(ctx, TILE.SAND, paintNoiseBase([219, 207, 163], 14, 21));
  paintTile(ctx, TILE.RED_SAND, paintNoiseBase([190, 102, 46], 16, 22));

  // 9: Gravel & 10: Clay
  paintTile(ctx, TILE.GRAVEL, (x, y) => {
    const h = hash2d(x, y, 23);
    const v = h > 0.7 ? 156 : h < 0.3 ? 96 : 128;
    return rgb(v + (h > 0.5 ? 5 : 0), v, v - (h > 0.5 ? 4 : 0));
  });
  paintTile(ctx, TILE.CLAY, paintNoiseBase([160, 166, 179], 10, 24));

  // 11-13: Logs
  paintTile(ctx, TILE.OAK_LOG_SIDE, paintLogSide([106, 82, 50], [74, 55, 32], 30));
  paintTile(ctx, TILE.SPRUCE_LOG_SIDE, paintLogSide([62, 42, 24], [42, 28, 15], 31));
  paintTile(ctx, TILE.BIRCH_LOG_SIDE, (x, y) => {
    const isKnot = (y === 3 && x >= 2 && x <= 5) || (y === 8 && x >= 9 && x <= 13) || (y === 13 && x >= 4 && x <= 7);
    if (isKnot) return rgb(52, 52, 50);
    const v = 224 + (hash2d(x, y, 32) - 0.5) * 18;
    return rgb(v, v - 2, v - 8);
  });

  // 14: Log Top (rings)
  paintTile(ctx, TILE.LOG_TOP, (x, y) => {
    const edge = x === 0 || y === 0 || x === 15 || y === 15;
    if (edge) return rgb(96, 74, 44);
    const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
    const ring = Math.floor(d) % 2 === 0 ? 12 : -10;
    const h = (hash2d(x, y, 34) - 0.5) * 10;
    return rgb(176 + ring + h, 142 + ring + h, 96 + ring + h);
  });

  // 15-17: Planks
  paintTile(ctx, TILE.PLANKS_OAK, paintPlanks([168, 132, 82], 40));
  paintTile(ctx, TILE.PLANKS_SPRUCE, paintPlanks([112, 80, 48], 41));
  paintTile(ctx, TILE.PLANKS_BIRCH, paintPlanks([204, 188, 130], 42));

  // 18: Leaves (semi-cutout leafy cluster)
  paintTile(ctx, TILE.LEAVES, (x, y) => {
    const hole = hash2d(x, y, 45) < 0.2;
    if (hole) return null;
    const h = (hash2d(x, y, 46) - 0.5) * 34;
    return rgb(76 + h * 0.6, 138 + h, 52 + h * 0.5);
  });

  // 19: Water
  paintTile(ctx, TILE.WATER, (x, y) => {
    const wave = Math.sin((x + y * 0.7) * 0.8) * 12 + (hash2d(x, y, 50) - 0.5) * 12;
    return rgb(42 + wave * 0.5, 108 + wave, 204 + wave, 0.76);
  });

  // 20: Lava
  paintTile(ctx, TILE.LAVA, (x, y) => {
    const h = hash2d(x, y, 52);
    if (h > 0.72) return rgb(252, 212, 68);
    if (h < 0.22) return rgb(184, 48, 16);
    return rgb(235, 108, 22);
  });

  // 21-28: Ores
  paintTile(ctx, TILE.COAL_ORE, paintOre([36, 36, 40], 60));
  paintTile(ctx, TILE.IRON_ORE, paintOre([210, 174, 145], 61));
  paintTile(ctx, TILE.COPPER_ORE, paintOre([208, 118, 72], 62));
  paintTile(ctx, TILE.GOLD_ORE, paintOre([246, 210, 62], 63));
  paintTile(ctx, TILE.DIAMOND_ORE, paintOre([72, 232, 222], 64));
  paintTile(ctx, TILE.EMERALD_ORE, paintOre([44, 218, 96], 65));
  paintTile(ctx, TILE.REDSTONE_ORE, paintOre([224, 38, 38], 66));
  paintTile(ctx, TILE.LAPIS_ORE, paintOre([36, 86, 204], 67));

  // 29: Glass
  paintTile(ctx, TILE.GLASS, (x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15;
    if (border) return rgb(206, 235, 245, 0.92);
    const glint = (x === 3 && y === 3) || (x === 4 && y === 2) || (x === 11 && y === 11) || (x === 12 && y === 10);
    if (glint) return rgb(245, 252, 255, 0.85);
    return rgb(175, 220, 236, 0.16);
  });

  // 30: Crafting Table Top (3x3 grid)
  paintTile(ctx, TILE.CRAFTING_TOP, (x, y) => {
    const border = x <= 1 || y <= 1 || x >= 14 || y >= 14;
    if (border) return rgb(138, 92, 52);
    const gridLine = x === 5 || x === 10 || y === 5 || y === 10;
    if (gridLine) return rgb(76, 48, 26);
    const h = (hash2d(x, y, 70) - 0.5) * 14;
    return rgb(174 + h, 126 + h, 78 + h);
  });

  // 31: Crafting Table Side
  paintTile(ctx, TILE.CRAFTING_SIDE, (x, y) => {
    if (y <= 2) return rgb(138, 92, 52);
    if (x >= 3 && x <= 6 && y >= 5 && y <= 11) return rgb(158, 164, 172); // saw blade
    if (x >= 10 && x <= 12 && y >= 5 && y <= 12) return rgb(96, 62, 34); // hammer handle
    return paintPlanks([164, 124, 76], 71)(x, y);
  });

  // 32: Furnace Front
  paintTile(ctx, TILE.FURNACE_FRONT, (x, y) => {
    if (x >= 4 && x <= 11 && y >= 3 && y <= 6) return rgb(34, 34, 38);
    if (x >= 4 && x <= 11 && y >= 10 && y <= 14) return rgb(28, 28, 32);
    const h = (hash2d(x, y, 74) - 0.5) * 16;
    return rgb(120 + h, 122 + h, 126 + h);
  });

  // 33: Furnace Side
  paintTile(ctx, TILE.FURNACE_SIDE, (x, y) => {
    const seam = y === 0 || y === 8 || y === 15 || x === 0 || x === 15;
    const h = (hash2d(x, y, 75) - 0.5) * 16;
    const v = (seam ? 92 : 122) + h;
    return rgb(v, v, v + 3);
  });

  // 34: Chest Front & 35: Chest Side
  paintTile(ctx, TILE.CHEST_FRONT, (x, y) => {
    if (x >= 6 && x <= 9 && y >= 5 && y <= 8) return rgb(212, 216, 222); // silver latch
    if (x <= 1 || y <= 1 || x >= 14 || y >= 14 || y === 6) return rgb(92, 62, 26);
    const h = (hash2d(x, y, 78) - 0.5) * 14;
    return rgb(172 + h, 120 + h, 48 + h);
  });
  paintTile(ctx, TILE.CHEST_SIDE, (x, y) => {
    if (x <= 1 || y <= 1 || x >= 14 || y >= 14 || y === 6) return rgb(92, 62, 26);
    const h = (hash2d(x, y, 79) - 0.5) * 14;
    return rgb(172 + h, 120 + h, 48 + h);
  });

  // 36: Bed Top & 37: Bed Side (neutral light blanket so per-vertex tint colors it!)
  paintTile(ctx, TILE.BED_TOP, (x, y) => {
    if (y <= 4) {
      const h = (hash2d(x, y, 80) - 0.5) * 10;
      return rgb(240 + h, 240 + h, 240 + h);
    }
    const h = (hash2d(x, y, 81) - 0.5) * 14;
    return rgb(228 + h, 228 + h, 228 + h);
  });
  paintTile(ctx, TILE.BED_SIDE, (x, y) => {
    if (y >= 11) return rgb(146, 102, 58); // wood frame
    if (y >= 8) return rgb(232, 232, 232); // white sheet edge
    return rgb(216, 216, 216);
  });

  // 38: Bricks
  paintTile(ctx, TILE.BRICKS, (x, y) => {
    const mortar = y % 4 === 0 || (Math.floor(y / 4) % 2 === 0 ? x % 8 === 0 : (x + 4) % 8 === 0);
    if (mortar) return rgb(192, 188, 178);
    const h = (hash2d(x, y, 84) - 0.5) * 20;
    return rgb(158 + h, 78 + h * 0.6, 60 + h * 0.5);
  });

  // 39: Stone Bricks
  paintTile(ctx, TILE.STONE_BRICKS, (x, y) => {
    const mortar = y === 0 || y === 8 || (y < 8 ? x === 0 || x === 8 : x === 4 || x === 12);
    if (mortar) return rgb(82, 85, 90);
    const h = (hash2d(x, y, 86) - 0.5) * 16;
    return rgb(126 + h, 128 + h, 132 + h);
  });

  // 40: Obsidian
  paintTile(ctx, TILE.OBSIDIAN, (x, y) => {
    const h = hash2d(x, y, 88);
    if (h > 0.8) return rgb(64, 42, 92);
    if (h < 0.25) return rgb(16, 12, 24);
    return rgb(30, 22, 44);
  });

  // 41: Netherrack
  paintTile(ctx, TILE.NETHERRACK, (x, y) => {
    const h = (hash2d(x, y, 90) - 0.5) * 30;
    return rgb(116 + h, 46 + h * 0.5, 46 + h * 0.5);
  });

  // 42: Glowstone
  paintTile(ctx, TILE.GLOWSTONE, (x, y) => {
    const h = hash2d(x, y, 92);
    if (h > 0.6) return rgb(252, 232, 148);
    if (h < 0.22) return rgb(168, 114, 48);
    return rgb(232, 184, 86);
  });

  // 43: Snow
  paintTile(ctx, TILE.SNOW, paintNoiseBase([240, 246, 250], 8, 94));

  // 44: Ice
  paintTile(ctx, TILE.ICE, (x, y) => {
    const streak = (x + y) % 7 === 0 ? 18 : 0;
    const h = (hash2d(x, y, 96) - 0.5) * 14;
    return rgb(146 + streak + h, 194 + streak + h, 244 + h, 0.8);
  });

  // 45: Farmland
  paintTile(ctx, TILE.FARMLAND, (x, y) => {
    const furrow = y % 4 === 0 ? -18 : 0;
    const h = (hash2d(x, y, 98) - 0.5) * 14;
    return rgb(92 + furrow + h, 58 + furrow + h, 34 + furrow + h);
  });

  // 46: Wheat
  paintTile(ctx, TILE.WHEAT, (x, y) => {
    if (x % 3 === 0 || y < 3) return null;
    const tip = y <= 7;
    const h = (hash2d(x, y, 100) - 0.5) * 20;
    return tip ? rgb(216 + h, 186 + h, 64 + h) : rgb(124 + h, 162 + h, 56 + h);
  });

  // 47: Wool (neutral weave for tinting)
  paintTile(ctx, TILE.WOOL, paintNoiseBase([236, 236, 236], 14, 102));

  // 48: Torch
  paintTile(ctx, TILE.TORCH, (x, y) => {
    if (x >= 7 && x <= 8 && y >= 2 && y <= 5) {
      return y <= 3 ? rgb(255, 245, 130) : rgb(255, 160, 42);
    }
    if (x >= 7 && x <= 8 && y >= 6) {
      return rgb(138, 96, 52);
    }
    return null;
  });

  // 49: Door
  paintTile(ctx, TILE.DOOR, (x, y) => {
    if (x >= 3 && x <= 12 && y >= 2 && y <= 6 && x !== 7 && x !== 8 && y !== 4) {
      return rgb(175, 218, 232, 0.35);
    }
    if (x === 12 && y === 9) return rgb(44, 44, 48);
    return paintPlanks([146, 104, 58], 106)(x, y);
  });

  // 50: Sandstone Top & 51: Sandstone Side
  paintTile(ctx, TILE.SANDSTONE_TOP, paintNoiseBase([222, 209, 164], 12, 108));
  paintTile(ctx, TILE.SANDSTONE_SIDE, (x, y) => {
    const band = y <= 2 || y === 8 || y === 13 ? -12 : 0;
    const h = (hash2d(x, y, 110) - 0.5) * 12;
    return rgb(216 + band + h, 201 + band + h, 152 + band + h);
  });

  // 52: Terracotta & 53: Generic
  paintTile(ctx, TILE.TERRACOTTA, paintNoiseBase([226, 224, 222], 12, 112));
  paintTile(ctx, TILE.GENERIC, (x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15 ? -14 : 0;
    const h = (hash2d(x, y, 114) - 0.5) * 16;
    const v = clampByte(234 + border + h);
    return rgb(v, v, v);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export type FaceDir = 'top' | 'bottom' | 'side' | 'front';

export interface BlockAtlasMapping {
  tile: TileIndex;
  tint?: string;
}

/**
 * Resolves the Minecraft atlas tile + optional multiplicative tint for a given block name and face.
 */
export function getBlockFaceMapping(rawName: string, face: FaceDir, fallbackColor: string): BlockAtlasMapping {
  const name = rawName.replace(/^minecraft:/, '');

  if (name === 'grass_block' || name === 'grass') {
    if (face === 'top') return { tile: TILE.GRASS_TOP };
    if (face === 'bottom') return { tile: TILE.DIRT };
    return { tile: TILE.GRASS_SIDE };
  }
  if (name === 'dirt' || name === 'coarse_dirt' || name === 'rooted_dirt' || name === 'podzol' || name === 'mycelium') {
    return { tile: TILE.DIRT, tint: name === 'coarse_dirt' ? '#d8c8b8' : undefined };
  }
  if (name === 'stone' || name === 'andesite' || name === 'diorite' || name === 'granite') {
    return {
      tile: TILE.STONE,
      tint: name === 'granite' ? '#d49d88' : name === 'diorite' ? '#e8e8ea' : name === 'andesite' ? '#b8bcbf' : undefined,
    };
  }
  if (name === 'cobblestone' || name === 'mossy_cobblestone') {
    return { tile: TILE.COBBLESTONE, tint: name === 'mossy_cobblestone' ? '#a6c496' : undefined };
  }
  if (name === 'deepslate' || name === 'cobbled_deepslate') return { tile: TILE.DEEPSLATE };
  if (name === 'bedrock') return { tile: TILE.BEDROCK };
  if (name === 'sand') return { tile: TILE.SAND };
  if (name === 'red_sand') return { tile: TILE.RED_SAND };
  if (name === 'gravel') return { tile: TILE.GRAVEL };
  if (name === 'clay') return { tile: TILE.CLAY };
  if (name === 'snow' || name === 'snow_block' || name === 'powder_snow') return { tile: TILE.SNOW };
  if (name === 'ice' || name === 'packed_ice' || name === 'blue_ice') return { tile: TILE.ICE };
  if (name === 'water' || name === 'flowing_water') return { tile: TILE.WATER };
  if (name === 'lava' || name === 'flowing_lava') return { tile: TILE.LAVA };
  if (name === 'glass' || name.endsWith('_stained_glass') || name === 'glass_pane') {
    return { tile: TILE.GLASS, tint: name.endsWith('_stained_glass') ? fallbackColor : undefined };
  }

  // Logs & wood
  if (name.includes('log') || name.includes('wood')) {
    if (face === 'top' || face === 'bottom') return { tile: TILE.LOG_TOP };
    if (name.includes('birch')) return { tile: TILE.BIRCH_LOG_SIDE };
    if (name.includes('spruce') || name.includes('dark_oak')) return { tile: TILE.SPRUCE_LOG_SIDE };
    return { tile: TILE.OAK_LOG_SIDE };
  }
  if (name.includes('planks')) {
    if (name.includes('spruce') || name.includes('dark_oak')) return { tile: TILE.PLANKS_SPRUCE };
    if (name.includes('birch')) return { tile: TILE.PLANKS_BIRCH };
    return { tile: TILE.PLANKS_OAK };
  }
  if (name.includes('leaves')) {
    return {
      tile: TILE.LEAVES,
      tint: name.includes('spruce') ? '#8fb596' : name.includes('birch') ? '#c4df9b' : undefined,
    };
  }

  // Ores
  if (name.includes('coal_ore')) return { tile: TILE.COAL_ORE };
  if (name.includes('iron_ore')) return { tile: TILE.IRON_ORE };
  if (name.includes('copper_ore')) return { tile: TILE.COPPER_ORE };
  if (name.includes('gold_ore')) return { tile: TILE.GOLD_ORE };
  if (name.includes('diamond_ore')) return { tile: TILE.DIAMOND_ORE };
  if (name.includes('emerald_ore')) return { tile: TILE.EMERALD_ORE };
  if (name.includes('redstone_ore')) return { tile: TILE.REDSTONE_ORE };
  if (name.includes('lapis_ore')) return { tile: TILE.LAPIS_ORE };

  // Functional blocks
  if (name === 'crafting_table') {
    return { tile: face === 'top' ? TILE.CRAFTING_TOP : face === 'bottom' ? TILE.PLANKS_OAK : TILE.CRAFTING_SIDE };
  }
  if (name === 'furnace' || name === 'blast_furnace' || name === 'smoker') {
    return { tile: face === 'front' ? TILE.FURNACE_FRONT : TILE.FURNACE_SIDE };
  }
  if (name === 'chest' || name === 'trapped_chest' || name === 'barrel') {
    return { tile: face === 'front' ? TILE.CHEST_FRONT : TILE.CHEST_SIDE };
  }
  if (name.endsWith('_bed') || name === 'bed') {
    const bedColor = name.startsWith('yellow')
      ? '#f5d23b'
      : name.startsWith('blue')
      ? '#4b74d8'
      : name.startsWith('green')
      ? '#55a630'
      : name.startsWith('white')
      ? '#eef2f5'
      : '#d94545';
    return {
      tile: face === 'top' ? TILE.BED_TOP : face === 'bottom' ? TILE.PLANKS_OAK : TILE.BED_SIDE,
      tint: face === 'bottom' ? undefined : bedColor,
    };
  }
  if (name === 'bricks') return { tile: TILE.BRICKS };
  if (name === 'stone_bricks' || name === 'mossy_stone_bricks' || name === 'cracked_stone_bricks') {
    return { tile: TILE.STONE_BRICKS };
  }
  if (name === 'obsidian' || name === 'crying_obsidian') return { tile: TILE.OBSIDIAN };
  if (name === 'netherrack') return { tile: TILE.NETHERRACK };
  if (name === 'glowstone' || name === 'shroomlight' || name === 'sea_lantern') return { tile: TILE.GLOWSTONE };
  if (name === 'farmland') return { tile: face === 'top' ? TILE.FARMLAND : TILE.DIRT };
  if (name === 'wheat') return { tile: TILE.WHEAT };
  if (name.endsWith('_wool')) return { tile: TILE.WOOL, tint: fallbackColor };
  if (name.includes('torch')) return { tile: TILE.TORCH };
  if (name.includes('door')) return { tile: TILE.DOOR };
  if (name.includes('sandstone')) return { tile: face === 'top' || face === 'bottom' ? TILE.SANDSTONE_TOP : TILE.SANDSTONE_SIDE };
  if (name.includes('terracotta')) return { tile: TILE.TERRACOTTA, tint: fallbackColor };

  return { tile: TILE.GENERIC, tint: fallbackColor };
}
