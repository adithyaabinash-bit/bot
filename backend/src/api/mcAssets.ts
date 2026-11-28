import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../../..');
const PV_PUBLIC = path.join(ROOT, 'node_modules', 'prismarine-viewer', 'public');
const TEX_DIR = path.join(PV_PUBLIC, 'textures', '1.21.4');
const ATLAS_PATH = path.join(PV_PUBLIC, 'textures', '1.21.4.png');
const BLOCKS_STATES_PATH = path.join(PV_PUBLIC, 'blocksStates', '1.21.4.json');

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

let cachedBlockModelsJson: string | null = null;
let cachedItemTexturesJson: string | null = null;

function buildBlockModelsJson(): string {
  if (cachedBlockModelsJson) return cachedBlockModelsJson;
  if (!fs.existsSync(BLOCKS_STATES_PATH)) {
    cachedBlockModelsJson = '{}';
    return cachedBlockModelsJson;
  }

  const raw = JSON.parse(fs.readFileSync(BLOCKS_STATES_PATH, 'utf8')) as Record<string, any>;
  const out: Record<string, CompactBlockModel> = {};

  for (const [name, entry] of Object.entries(raw)) {
    let model: any = null;
    if (entry.variants) {
      const pref =
        entry.variants['snowy=false'] ||
        entry.variants['axis=y'] ||
        entry.variants['facing=north,half=lower,hinge=left,open=false,powered=false'] ||
        entry.variants[''] ||
        Object.values(entry.variants)[0];
      const v0 = Array.isArray(pref) ? pref[0] : pref;
      model = v0?.model;
    } else if (entry.multipart) {
      const firstApply = entry.multipart[0]?.apply;
      model = Array.isArray(firstApply) ? firstApply[0]?.model : firstApply?.model;
    }
    if (!model) continue;

    const els: CompactElementData[] = [];
    for (const el of model.elements || []) {
      const faces: Record<string, CompactFaceData> = {};
      for (const [fn, fd] of Object.entries<any>(el.faces || {})) {
        if (fd?.texture && typeof fd.texture.u === 'number') {
          faces[fn] = {
            u: fd.texture.u,
            v: fd.texture.v,
            su: fd.texture.su,
            sv: fd.texture.sv,
            r: fd.rotation || 0,
            t: fd.tintindex ?? -1,
            c: fd.cullface ? 1 : 0,
          };
        }
      }
      if (Object.keys(faces).length > 0 && Array.isArray(el.from) && Array.isArray(el.to)) {
        els.push({
          from: el.from,
          to: el.to,
          rot: el.rotation || null,
          shade: el.shade !== false,
          faces,
        });
      }
    }

    const p = model.textures?.particle;
    const particle: [number, number, number, number] | null =
      p && typeof p.u === 'number' ? [p.u, p.v, p.su, p.sv] : null;

    if (els.length > 0 || particle) {
      out[name] = {
        ao: model.ao !== false,
        els,
        p: particle,
      };
    }
  }

  cachedBlockModelsJson = JSON.stringify(out);
  return cachedBlockModelsJson;
}

function resolveExistingTextureRelPath(rawTexture: string, itemName: string): string | null {
  const cleanTex = rawTexture.replace(/^minecraft:/, '').replace(/^item\//, 'items/').replace(/^block\//, 'blocks/');
  const candidates = [
    `${cleanTex}.png`,
    `items/${itemName}.png`,
    `blocks/${itemName}.png`,
    `blocks/${itemName}_top.png`,
    `blocks/${itemName}_front.png`,
    `blocks/${itemName}_side.png`,
  ];

  for (const rel of candidates) {
    if (fs.existsSync(path.join(TEX_DIR, rel))) {
      return `/mc-assets/textures/${rel}`;
    }
  }
  return null;
}

function buildItemTexturesJson(): string {
  if (cachedItemTexturesJson) return cachedItemTexturesJson;
  const itemsPath = path.join(TEX_DIR, 'items_textures.json');
  const texContentPath = path.join(TEX_DIR, 'texture_content.json');
  const out: Record<string, string> = {};

  if (fs.existsSync(itemsPath)) {
    const entries = JSON.parse(fs.readFileSync(itemsPath, 'utf8')) as Array<{
      name: string;
      texture?: string;
    }>;
    for (const item of entries) {
      if (!item.name || item.name === 'air') continue;
      const resolved = resolveExistingTextureRelPath(item.texture || '', item.name);
      if (resolved) {
        out[item.name] = resolved;
      }
    }
  }

  // Fill any items/blocks missing as standalone PNGs using texture_content.json data URIs
  if (fs.existsSync(texContentPath)) {
    const entries = JSON.parse(fs.readFileSync(texContentPath, 'utf8')) as Array<{
      name: string;
      texture?: string;
    }>;
    for (const entry of entries) {
      if (!entry.name || entry.name === 'air' || !entry.texture) continue;
      if (!out[entry.name]) {
        out[entry.name] = entry.texture;
      }
    }
  }

  cachedItemTexturesJson = JSON.stringify(out);
  return cachedItemTexturesJson;
}

export function createMcAssetsRouter(): express.Router {
  const router = express.Router();

  router.get('/atlas.png', (_req, res) => {
    if (!fs.existsSync(ATLAS_PATH)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(ATLAS_PATH);
  });

  router.get('/block-models.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(buildBlockModelsJson());
  });

  router.get('/item-textures.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(buildItemTexturesJson());
  });

  if (fs.existsSync(TEX_DIR)) {
    router.use('/textures', express.static(TEX_DIR, { maxAge: '1d' }));
  }

  return router;
}
