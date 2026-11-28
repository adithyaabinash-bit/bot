import * as THREE from 'three';
import type { ChunkBlockRecord, ChunkDataPayload } from '../../shared/types/index.ts';
import { getBlockVisual } from '../../shared/constants/minecraft.ts';
import { ATLAS_GRID, getBlockFaceMapping, type FaceDir } from './blockTextures.ts';

export interface CompactFaceData {
  u: number;
  v: number;
  su: number;
  sv: number;
  r: number;
  t: number;
  c: number;
}

export interface CompactElementData {
  from: [number, number, number];
  to: [number, number, number];
  rot: { origin: [number, number, number]; axis: 'x' | 'y' | 'z'; angle: number; rescale?: boolean } | null;
  shade: boolean;
  faces: Record<string, CompactFaceData>;
}

export interface CompactBlockModel {
  ao: boolean;
  els: CompactElementData[];
  p: [number, number, number, number] | null;
}

export type BlockModelMap = Record<string, CompactBlockModel>;

export interface BuiltChunkGeometry {
  opaqueGeometry: THREE.BufferGeometry | null;
  cutoutGeometry: THREE.BufferGeometry | null;
  translucentGeometry: THREE.BufferGeometry | null;
}

export type BlockLookupFn = (wx: number, wy: number, wz: number) => ChunkBlockRecord | undefined;

interface ElemFaceDef {
  dir: [number, number, number];
  faceKind: FaceDir;
  shade: number;
  mask1: [number, number, number];
  mask2: [number, number, number];
  // [x, y, z, u, v] matching prismarine-viewer's flipY=false UV layout
  corners: [
    [number, number, number, number, number],
    [number, number, number, number, number],
    [number, number, number, number, number],
    [number, number, number, number, number],
  ];
}

const ELEM_FACES: Record<'up' | 'down' | 'east' | 'west' | 'north' | 'south', ElemFaceDef> = {
  up: {
    dir: [0, 1, 0],
    faceKind: 'top',
    shade: 1.0,
    mask1: [1, 1, 0],
    mask2: [0, 1, 1],
    corners: [
      [0, 1, 1, 0, 1],
      [1, 1, 1, 1, 1],
      [0, 1, 0, 0, 0],
      [1, 1, 0, 1, 0],
    ],
  },
  down: {
    dir: [0, -1, 0],
    faceKind: 'bottom',
    shade: 0.56,
    mask1: [1, 1, 0],
    mask2: [0, 1, 1],
    corners: [
      [1, 0, 1, 0, 1],
      [0, 0, 1, 1, 1],
      [1, 0, 0, 0, 0],
      [0, 0, 0, 1, 0],
    ],
  },
  east: {
    dir: [1, 0, 0],
    faceKind: 'side',
    shade: 0.74,
    mask1: [1, 1, 0],
    mask2: [1, 0, 1],
    corners: [
      [1, 1, 1, 0, 0],
      [1, 0, 1, 0, 1],
      [1, 1, 0, 1, 0],
      [1, 0, 0, 1, 1],
    ],
  },
  west: {
    dir: [-1, 0, 0],
    faceKind: 'side',
    shade: 0.74,
    mask1: [1, 1, 0],
    mask2: [1, 0, 1],
    corners: [
      [0, 1, 0, 0, 0],
      [0, 0, 0, 0, 1],
      [0, 1, 1, 1, 0],
      [0, 0, 1, 1, 1],
    ],
  },
  north: {
    dir: [0, 0, -1],
    faceKind: 'side',
    shade: 0.86,
    mask1: [1, 0, 1],
    mask2: [0, 1, 1],
    corners: [
      [1, 0, 0, 0, 1],
      [0, 0, 0, 1, 1],
      [1, 1, 0, 0, 0],
      [0, 1, 0, 1, 0],
    ],
  },
  south: {
    dir: [0, 0, 1],
    faceKind: 'front',
    shade: 0.86,
    mask1: [1, 0, 1],
    mask2: [0, 1, 1],
    corners: [
      [0, 0, 1, 0, 1],
      [1, 0, 1, 1, 1],
      [0, 1, 1, 0, 0],
      [1, 1, 1, 1, 0],
    ],
  },
};

const FACE_KEYS = ['up', 'down', 'east', 'west', 'north', 'south'] as const;
const AO_CURVE = [0.56, 0.72, 0.86, 1.0];
const _tint = new THREE.Color();

function packLocal(lx: number, y: number, lz: number): number {
  return lx + (lz << 4) + ((y + 64) << 8);
}

export function buildSpatialLookup(chunks: Record<string, ChunkDataPayload>): BlockLookupFn {
  const chunkGrid = new Map<string, Map<number, ChunkBlockRecord>>();
  for (const chunk of Object.values(chunks)) {
    const map = new Map<number, ChunkBlockRecord>();
    for (const blk of chunk.blocks) {
      map.set(packLocal(blk.x, blk.y, blk.z), blk);
    }
    chunkGrid.set(chunk.key, map);
  }

  return (wx: number, wy: number, wz: number) => {
    const cx = Math.floor(wx / 16);
    const cz = Math.floor(wz / 16);
    const map = chunkGrid.get(`${cx},${cz}`);
    if (!map) return undefined;
    return map.get(packLocal(wx - cx * 16, wy, wz - cz * 16));
  };
}

function isTranslucentName(clean: string): boolean {
  return (
    clean === 'water' ||
    clean === 'flowing_water' ||
    clean === 'ice' ||
    clean.includes('stained_glass') ||
    clean === 'glass' ||
    clean === 'glass_pane'
  );
}

function isCutoutName(clean: string): boolean {
  return (
    clean.includes('leaves') ||
    clean === 'grass_block' || // grass side overlay uses alphaTest cutout
    clean === 'wheat' ||
    clean === 'carrots' ||
    clean === 'potatoes' ||
    clean === 'beetroots' ||
    clean === 'short_grass' ||
    clean === 'tall_grass' ||
    clean === 'grass' ||
    clean === 'fern' ||
    clean.includes('torch') ||
    clean.includes('flower') ||
    clean === 'dandelion' ||
    clean === 'poppy' ||
    clean === 'azure_bluet' ||
    clean === 'oxeye_daisy' ||
    clean === 'cornflower' ||
    clean === 'lily_of_the_valley' ||
    clean.includes('tulip') ||
    clean.includes('sapling') ||
    clean === 'vine' ||
    clean === 'ladder' ||
    clean === 'rail' ||
    clean === 'sugar_cane'
  );
}

function isNonSolidOccluder(clean: string): boolean {
  return (
    isTranslucentName(clean) ||
    clean.includes('leaves') ||
    clean === 'wheat' ||
    clean === 'carrots' ||
    clean === 'potatoes' ||
    clean === 'beetroots' ||
    clean === 'short_grass' ||
    clean === 'tall_grass' ||
    clean === 'grass' ||
    clean === 'fern' ||
    clean.includes('torch') ||
    clean.includes('flower') ||
    clean === 'dandelion' ||
    clean === 'poppy' ||
    clean.includes('sapling') ||
    clean === 'vine' ||
    clean === 'ladder' ||
    clean === 'rail' ||
    clean.endsWith('_bed') ||
    clean === 'bed' ||
    clean.includes('slab') ||
    clean.includes('stairs') ||
    clean.includes('fence') ||
    clean.includes('door') ||
    clean.includes('trapdoor') ||
    clean.includes('chest')
  );
}

interface MeshAccumulator {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function createAcc(): MeshAccumulator {
  return { positions: [], normals: [], uvs: [], colors: [], indices: [] };
}

function toBufferGeometry(acc: MeshAccumulator): THREE.BufferGeometry | null {
  if (acc.indices.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.colors, 3));
  geo.setIndex(acc.indices);
  geo.computeBoundingSphere();
  return geo;
}

function rotatePoint(
  vx: number,
  vy: number,
  vz: number,
  rot: CompactElementData['rot']
): [number, number, number] {
  if (!rot || rot.angle === 0) return [vx, vy, vz];
  const rad = (rot.angle * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const [ox, oy, oz] = rot.origin;
  const x = vx - ox;
  const y = vy - oy;
  const z = vz - oz;

  if (rot.axis === 'y') {
    return [ox + x * c + z * s, oy + y, oz - x * s + z * c];
  }
  if (rot.axis === 'x') {
    return [ox + x, oy + y * c - z * s, oz + y * s + z * c];
  }
  return [ox + x * c - y * s, oy + x * s + y * c, oz + z];
}

function getBiomeTint(clean: string, tintIndex: number): [number, number, number] {
  if (tintIndex !== 0) return [1, 1, 1];
  if (clean === 'spruce_leaves') return [0.38, 0.6, 0.38];
  if (clean === 'birch_leaves') return [0.5, 0.65, 0.33];
  if (clean.includes('leaves') || clean === 'vine') return [0.35, 0.68, 0.19];
  // Plains grass green
  return [0.49, 0.74, 0.34];
}

const LIGHT_EMITTER_NAMES = new Set([
  'torch',
  'wall_torch',
  'soul_torch',
  'soul_wall_torch',
  'lantern',
  'soul_lantern',
  'glowstone',
  'sea_lantern',
  'shroomlight',
  'jack_o_lantern',
  'lava',
  'flowing_lava',
  'campfire',
  'soul_campfire',
  'lit_furnace',
  'end_rod',
  'redstone_lamp',
]);

export function isLightEmitterBlock(rawName: string): boolean {
  return LIGHT_EMITTER_NAMES.has(rawName.replace(/^minecraft:/, ''));
}

/**
 * Meshes a single 16x16 chunk into chunk-local opaque, cutout, and translucent
 * BufferGeometries. Uses real Minecraft 1.21.4 block models when available,
 * falling back to the procedural atlas when loading.
 */
export function buildChunkGeometry(
  chunk: ChunkDataPayload,
  getBlockAt: BlockLookupFn,
  realModels: BlockModelMap | null
): BuiltChunkGeometry {
  const isOccluderAt = (wx: number, wy: number, wz: number): boolean => {
    const b = getBlockAt(wx, wy, wz);
    if (!b) return false;
    const clean = b.name.replace(/^minecraft:/, '');
    return !isNonSolidOccluder(clean);
  };

  const opaqueAcc = createAcc();
  const cutoutAcc = createAcc();
  const translucentAcc = createAcc();

  const ox = chunk.chunkX * 16;
  const oz = chunk.chunkZ * 16;
  const tileSpan = 1 / ATLAS_GRID;
  const uvPad = 0.0012;

  for (const blk of chunk.blocks) {
    const lx = blk.x;
    const wy = blk.y;
    const lz = blk.z;
    const wx = ox + lx;
    const wz = oz + lz;
    const clean = blk.name.replace(/^minecraft:/, '');
    const visual = getBlockVisual(clean);
    const isEmitter = isLightEmitterBlock(clean);
    const lightScale = isEmitter ? 1.28 : blk.light !== undefined ? 0.92 + 0.08 * Math.max(0.25, blk.light / 15) : 1.0;

    const isWater = clean === 'water' || clean === 'flowing_water';
    const isTranslucent = isTranslucentName(clean);
    const model = realModels?.[clean] ?? null;

    // ── REAL MINECRAFT 1.21.4 MODEL PATH ─────────────────────────────────
    if (realModels && model && model.els.length > 0) {
      for (let elIdx = 0; elIdx < model.els.length; elIdx++) {
        const el = model.els[elIdx];
        const isFullCube =
          !el.rot &&
          el.from[0] === 0 &&
          el.from[1] === 0 &&
          el.from[2] === 0 &&
          el.to[0] === 16 &&
          el.to[1] === 16 &&
          el.to[2] === 16;

        // grass_block's second element is the cutout grass side overlay
        const isCutoutEl =
          isCutoutName(clean) && (clean !== 'grass_block' || elIdx > 0);
        const acc = isTranslucent ? translucentAcc : isCutoutEl ? cutoutAcc : opaqueAcc;

        for (const faceKey of FACE_KEYS) {
          const eFace = el.faces[faceKey];
          if (!eFace) continue;

          const fDef = ELEM_FACES[faceKey];
          const [dx, dy, dz] = fDef.dir;
          const nx = wx + dx;
          const ny = wy + dy;
          const nz = wz + dz;

          if (eFace.c || isFullCube) {
            const neighbor = getBlockAt(nx, ny, nz);
            if (neighbor) {
              const nClean = neighbor.name.replace(/^minecraft:/, '');
              if (isTranslucent) {
                if (nClean === clean) continue;
              } else if (!isNonSolidOccluder(nClean)) {
                continue;
              }
            }
          }

          const [tr, tg, tb] = getBiomeTint(clean, eFace.t);
          const shade = el.shade ? fDef.shade : 1.0;
          const rRad = (eFace.r * Math.PI) / 180;
          const uvcs = Math.cos(rRad);
          const uvsn = -Math.sin(rRad);

          const ndx = acc.positions.length / 3;
          const aos: [number, number, number, number] = [3, 3, 3, 3];

          for (let ci = 0; ci < 4; ci++) {
            const [cx, cy, cz, cu, cv] = fDef.corners[ci];
            const vx = cx ? el.to[0] : el.from[0];
            const vy = cy ? el.to[1] : el.from[1];
            const vz = cz ? el.to[2] : el.from[2];
            const [rx, ry, rz] = rotatePoint(vx, vy, vz, el.rot);

            acc.positions.push(lx + rx / 16, wy + ry / 16, lz + rz / 16);
            acc.normals.push(dx, dy, dz);

            const baseu = (cu - 0.5) * uvcs - (cv - 0.5) * uvsn + 0.5;
            const basev = (cu - 0.5) * uvsn + (cv - 0.5) * uvcs + 0.5;
            acc.uvs.push(baseu * eFace.su + eFace.u, basev * eFace.sv + eFace.v);

            let aoVal = 3;
            if (model.ao && isFullCube && !isTranslucent && !isCutoutEl) {
              const sdx = cx * 2 - 1;
              const sdy = cy * 2 - 1;
              const sdz = cz * 2 - 1;
              const s1 = isOccluderAt(
                wx + sdx * fDef.mask1[0],
                wy + sdy * fDef.mask1[1],
                wz + sdz * fDef.mask1[2]
              )
                ? 1
                : 0;
              const s2 = isOccluderAt(
                wx + sdx * fDef.mask2[0],
                wy + sdy * fDef.mask2[1],
                wz + sdz * fDef.mask2[2]
              )
                ? 1
                : 0;
              const cn = isOccluderAt(wx + sdx, wy + sdy, wz + sdz) ? 1 : 0;
              aoVal = s1 && s2 ? 0 : 3 - (s1 + s2 + cn);
            }
            aos[ci] = aoVal;

            const lum = shade * AO_CURVE[aoVal] * lightScale;
            acc.colors.push(tr * lum, tg * lum, tb * lum);
          }

          if (model.ao && aos[0] + aos[3] >= aos[1] + aos[2]) {
            acc.indices.push(ndx, ndx + 3, ndx + 2, ndx, ndx + 1, ndx + 3);
          } else {
            acc.indices.push(ndx, ndx + 1, ndx + 2, ndx + 2, ndx + 1, ndx + 3);
          }
        }
      }
      continue;
    }

    // ── LIQUID / BED / CHEST / PROCEDURAL FALLBACK PATH ──────────────────
    const isBed = clean === 'bed' || clean.endsWith('_bed');
    const isTorch = clean.includes('torch');
    const isCutout = !isTranslucent && isCutoutName(clean);
    const acc = isTranslucent ? translucentAcc : isCutout ? cutoutAcc : opaqueAcc;

    let minX = 0;
    let maxX = 1;
    let minY = 0;
    let maxY = 1;
    let minZ = 0;
    let maxZ = 1;

    if (isWater) {
      const above = getBlockAt(wx, wy + 1, wz);
      if (!above || (above.name !== 'water' && above.name !== 'flowing_water')) {
        maxY = 0.88;
      }
    } else if (isBed) {
      maxY = 0.56;
    } else if (isTorch) {
      minX = 0.42;
      maxX = 0.58;
      maxY = 0.68;
      minZ = 0.42;
      maxZ = 0.58;
    }

    const particleUv = model?.p;

    for (const faceKey of FACE_KEYS) {
      const fDef = ELEM_FACES[faceKey];
      const [dx, dy, dz] = fDef.dir;
      const nx = wx + dx;
      const ny = wy + dy;
      const nz = wz + dz;

      const neighbor = getBlockAt(nx, ny, nz);
      if (neighbor) {
        const nClean = neighbor.name.replace(/^minecraft:/, '');
        if (isTranslucent) {
          if (isWater && (nClean === 'water' || nClean === 'flowing_water')) continue;
          if (!isWater && nClean === clean) continue;
        } else if (!isCutout && !isBed && !isTorch) {
          if (!isNonSolidOccluder(nClean)) continue;
        }
      }

      let u = 0;
      let v = 0;
      let su = tileSpan;
      let sv = tileSpan;

      if (realModels && particleUv) {
        u = particleUv[0];
        v = particleUv[1];
        su = particleUv[2];
        sv = particleUv[3];
        if (isWater) {
          _tint.setRGB(0.24, 0.48, 0.92);
        } else if (isBed) {
          _tint.set(visual.color);
        } else {
          _tint.setRGB(1, 1, 1);
        }
      } else {
        const mapping = getBlockFaceMapping(clean, fDef.faceKind, visual.color);
        const tileX = mapping.tile % ATLAS_GRID;
        const tileY = Math.floor(mapping.tile / ATLAS_GRID);
        u = tileX * tileSpan + uvPad;
        v = tileY * tileSpan + uvPad;
        su = tileSpan - uvPad * 2;
        sv = tileSpan - uvPad * 2;
        if (mapping.tint) {
          _tint.set(mapping.tint);
        } else {
          _tint.setRGB(1, 1, 1);
        }
      }

      const ndx = acc.positions.length / 3;
      const aos: [number, number, number, number] = [3, 3, 3, 3];

      for (let ci = 0; ci < 4; ci++) {
        const [cx, cy, cz, cu, cv] = fDef.corners[ci];
        acc.positions.push(
          lx + (cx ? maxX : minX),
          wy + (cy ? maxY : minY),
          lz + (cz ? maxZ : minZ)
        );
        acc.normals.push(dx, dy, dz);
        acc.uvs.push(cu * su + u, cv * sv + v);

        let aoVal = 3;
        if (!isTranslucent && !isCutout && !isTorch) {
          const sdx = cx * 2 - 1;
          const sdy = cy * 2 - 1;
          const sdz = cz * 2 - 1;
          const s1 = isOccluderAt(wx + sdx * fDef.mask1[0], wy + sdy * fDef.mask1[1], wz + sdz * fDef.mask1[2]) ? 1 : 0;
          const s2 = isOccluderAt(wx + sdx * fDef.mask2[0], wy + sdy * fDef.mask2[1], wz + sdz * fDef.mask2[2]) ? 1 : 0;
          const cn = isOccluderAt(wx + sdx, wy + sdy, wz + sdz) ? 1 : 0;
          aoVal = s1 && s2 ? 0 : 3 - (s1 + s2 + cn);
        }
        aos[ci] = aoVal;

        const lum = fDef.shade * AO_CURVE[aoVal] * lightScale;
        acc.colors.push(_tint.r * lum, _tint.g * lum, _tint.b * lum);
      }

      if (aos[0] + aos[3] >= aos[1] + aos[2]) {
        acc.indices.push(ndx, ndx + 3, ndx + 2, ndx, ndx + 1, ndx + 3);
      } else {
        acc.indices.push(ndx, ndx + 1, ndx + 2, ndx + 2, ndx + 1, ndx + 3);
      }
    }
  }

  return {
    opaqueGeometry: toBufferGeometry(opaqueAcc),
    cutoutGeometry: toBufferGeometry(cutoutAcc),
    translucentGeometry: toBufferGeometry(translucentAcc),
  };
}
