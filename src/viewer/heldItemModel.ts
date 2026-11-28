import * as THREE from 'three';
import { getBlockVisual } from '../../shared/constants/minecraft.ts';
import type { BlockModelMap, CompactElementData } from './voxelMesher.ts';

export interface HeldItemVisual {
  kind: 'block' | 'item';
  geometry: THREE.BufferGeometry;
  usesAtlas: boolean;
}

const heldCache = new Map<string, HeldItemVisual>();
const pendingLoads = new Set<string>();

const NON_CUBE_AS_FLAT_ITEM = [
  'door',
  'torch',
  'sapling',
  'flower',
  'tulip',
  'dandelion',
  'poppy',
  'daisy',
  'cornflower',
  'bluet',
  'lily',
  'wheat',
  'seeds',
  'rail',
  'ladder',
  'vine',
  'sign',
  'banner',
  'bed',
  'campfire',
  'lantern',
  'chain',
  'pane',
  'bars',
  'sugar_cane',
];

function shouldRenderAs3DBlock(clean: string, models: BlockModelMap | null): boolean {
  if (!models || !models[clean] || models[clean].els.length === 0) return false;
  return !NON_CUBE_AS_FLAT_ITEM.some((p) => clean.includes(p));
}

const ELEM_FACES: Record<
  'up' | 'down' | 'east' | 'west' | 'north' | 'south',
  {
    dir: [number, number, number];
    shade: number;
    corners: [
      [number, number, number, number, number],
      [number, number, number, number, number],
      [number, number, number, number, number],
      [number, number, number, number, number],
    ];
  }
> = {
  up: {
    dir: [0, 1, 0],
    shade: 1.0,
    corners: [
      [0, 1, 1, 0, 1],
      [1, 1, 1, 1, 1],
      [0, 1, 0, 0, 0],
      [1, 1, 0, 1, 0],
    ],
  },
  down: {
    dir: [0, -1, 0],
    shade: 0.6,
    corners: [
      [1, 0, 1, 0, 1],
      [0, 0, 1, 1, 1],
      [1, 0, 0, 0, 0],
      [0, 0, 0, 1, 0],
    ],
  },
  east: {
    dir: [1, 0, 0],
    shade: 0.78,
    corners: [
      [1, 1, 1, 0, 0],
      [1, 0, 1, 0, 1],
      [1, 1, 0, 1, 0],
      [1, 0, 0, 1, 1],
    ],
  },
  west: {
    dir: [-1, 0, 0],
    shade: 0.78,
    corners: [
      [0, 1, 0, 0, 0],
      [0, 0, 0, 0, 1],
      [0, 1, 1, 1, 0],
      [0, 0, 1, 1, 1],
    ],
  },
  north: {
    dir: [0, 0, -1],
    shade: 0.88,
    corners: [
      [1, 0, 0, 0, 1],
      [0, 0, 0, 1, 1],
      [1, 1, 0, 0, 0],
      [0, 1, 0, 1, 0],
    ],
  },
  south: {
    dir: [0, 0, 1],
    shade: 0.88,
    corners: [
      [0, 0, 1, 0, 1],
      [1, 0, 1, 1, 1],
      [0, 1, 1, 0, 0],
      [1, 1, 1, 1, 0],
    ],
  },
};

function getBlockTint(clean: string, tintIndex: number): [number, number, number] {
  if (tintIndex !== 0) return [1, 1, 1];
  if (clean === 'spruce_leaves') return [0.38, 0.6, 0.38];
  if (clean === 'birch_leaves') return [0.5, 0.65, 0.33];
  if (clean.includes('leaves')) return [0.35, 0.68, 0.19];
  return [0.49, 0.74, 0.34];
}

function buildBlockItemGeometry(clean: string, elements: CompactElementData[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let elIdx = 0; elIdx < elements.length; elIdx++) {
    const el = elements[elIdx];
    const offset = clean === 'grass_block' && elIdx > 0 ? 0.002 : 0;

    for (const faceKey of ['up', 'down', 'east', 'west', 'north', 'south'] as const) {
      const eFace = el.faces[faceKey];
      if (!eFace) continue;
      const fDef = ELEM_FACES[faceKey];
      const [tr, tg, tb] = getBlockTint(clean, eFace.t);
      const rRad = (eFace.r * Math.PI) / 180;
      const uvcs = Math.cos(rRad);
      const uvsn = -Math.sin(rRad);
      const ndx = positions.length / 3;

      for (const [cx, cy, cz, cu, cv] of fDef.corners) {
        const vx = (cx ? el.to[0] : el.from[0]) / 16 - 0.5 + fDef.dir[0] * offset;
        const vy = (cy ? el.to[1] : el.from[1]) / 16 - 0.5 + fDef.dir[1] * offset;
        const vz = (cz ? el.to[2] : el.from[2]) / 16 - 0.5 + fDef.dir[2] * offset;
        positions.push(vx, vy, vz);
        normals.push(...fDef.dir);

        const baseu = (cu - 0.5) * uvcs - (cv - 0.5) * uvsn + 0.5;
        const basev = (cu - 0.5) * uvsn + (cv - 0.5) * uvcs + 0.5;
        uvs.push(baseu * eFace.su + eFace.u, basev * eFace.sv + eFace.v);
        colors.push(tr * fDef.shade, tg * fDef.shade, tb * fDef.shade);
      }

      indices.push(ndx, ndx + 1, ndx + 2, ndx + 2, ndx + 1, ndx + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Extrudes a 16x16 Minecraft item PNG into a real 3D pixel-voxel mesh
 * (front/back faces + exposed pixel rim edges, zero transparency artifacts).
 */
function buildExtrudedItemGeometry(img: HTMLImageElement): THREE.BufferGeometry {
  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const isOpaque = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= size || y >= size) return false;
    return data[(y * size + x) * 4 + 3] > 64;
  };

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    n: [number, number, number],
    r: number,
    g: number,
    b: number,
    shade: number
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    normals.push(...n, ...n, ...n, ...n);
    const cr = (r / 255) * shade;
    const cg = (g / 255) * shade;
    const cb = (b / 255) * shade;
    colors.push(cr, cg, cb, cr, cg, cb, cr, cg, cb, cr, cg, cb);
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  };

  const px = 1 / size;
  const halfDepth = px * 0.55;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!isOpaque(x, y)) continue;
      const idx = (y * size + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const x0 = x * px - 0.5;
      const x1 = (x + 1) * px - 0.5;
      // Canvas y=0 is top (+0.5)
      const y1 = 0.5 - y * px;
      const y0 = 0.5 - (y + 1) * px;

      // Front (+Z) & Back (-Z)
      pushQuad([x0, y0, halfDepth], [x1, y0, halfDepth], [x0, y1, halfDepth], [x1, y1, halfDepth], [0, 0, 1], r, g, b, 1.0);
      pushQuad([x1, y0, -halfDepth], [x0, y0, -halfDepth], [x1, y1, -halfDepth], [x0, y1, -halfDepth], [0, 0, -1], r, g, b, 0.88);

      // Exposed edges
      if (!isOpaque(x, y - 1)) {
        pushQuad([x0, y1, halfDepth], [x1, y1, halfDepth], [x0, y1, -halfDepth], [x1, y1, -halfDepth], [0, 1, 0], r, g, b, 0.95);
      }
      if (!isOpaque(x, y + 1)) {
        pushQuad([x0, y0, -halfDepth], [x1, y0, -halfDepth], [x0, y0, halfDepth], [x1, y0, halfDepth], [0, -1, 0], r, g, b, 0.65);
      }
      if (!isOpaque(x - 1, y)) {
        pushQuad([x0, y0, -halfDepth], [x0, y0, halfDepth], [x0, y1, -halfDepth], [x0, y1, halfDepth], [-1, 0, 0], r, g, b, 0.8);
      }
      if (!isOpaque(x + 1, y)) {
        pushQuad([x1, y0, halfDepth], [x1, y0, -halfDepth], [x1, y1, halfDepth], [x1, y1, -halfDepth], [1, 0, 0], r, g, b, 0.8);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

function buildFallbackCubeGeometry(clean: string): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(0.65, 0.65, 0.65);
  const count = geo.getAttribute('position').count;
  const c = new THREE.Color(getBlockVisual(clean).color);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

export function getHeldItemVisual(
  rawName: string | null | undefined,
  models: BlockModelMap | null,
  itemTextures: Record<string, string>,
  onLoaded?: () => void
): HeldItemVisual | null {
  if (!rawName) return null;
  const clean = rawName.replace(/^minecraft:/, '');

  const isBlock = shouldRenderAs3DBlock(clean, models);
  const cacheKey = `${isBlock ? 'blk' : 'itm'}:${clean}`;
  const cached = heldCache.get(cacheKey);
  if (cached) return cached;

  if (isBlock && models?.[clean]) {
    const visual: HeldItemVisual = {
      kind: 'block',
      geometry: buildBlockItemGeometry(clean, models[clean].els),
      usesAtlas: true,
    };
    heldCache.set(cacheKey, visual);
    return visual;
  }

  const texUrl = itemTextures[clean];
  if (texUrl && !pendingLoads.has(cacheKey)) {
    pendingLoads.add(cacheKey);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      pendingLoads.delete(cacheKey);
      const visual: HeldItemVisual = {
        kind: 'item',
        geometry: buildExtrudedItemGeometry(img),
        usesAtlas: false,
      };
      heldCache.set(cacheKey, visual);
      onLoaded?.();
    };
    img.onerror = () => {
      pendingLoads.delete(cacheKey);
    };
    img.src = texUrl;
  }

  return {
    kind: 'block',
    geometry: buildFallbackCubeGeometry(clean),
    usesAtlas: false,
  };
}
