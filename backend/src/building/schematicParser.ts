import nbt from 'prismarine-nbt';
import minecraftData from 'minecraft-data';
import type { BuildBlueprint } from '../../../shared/types/index.ts';

const AIR_BLOCKS = new Set(['air', 'cave_air', 'void_air', 'structure_void']);

function stripBlockName(raw: string): string {
  const noNs = raw.replace(/^minecraft:/, '');
  const bracketIdx = noNs.indexOf('[');
  return (bracketIdx >= 0 ? noNs.slice(0, bracketIdx) : noNs).trim().toLowerCase();
}

function decodeVarIntArray(bytes: number[]): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < bytes.length) {
    let value = 0;
    let varintLength = 0;
    while (i < bytes.length) {
      const b = bytes[i++] & 0xff;
      value |= (b & 0x7f) << (varintLength * 7);
      varintLength++;
      if (varintLength > 5) {
        throw new Error('VarInt too big in schematic BlockData');
      }
      if ((b & 0x80) === 0) break;
    }
    out.push(value);
  }
  return out;
}

function parseSpongeV1V2(root: Record<string, any>, name: string): BuildBlueprint {
  const width = Number(root.Width);
  const height = Number(root.Height);
  const length = Number(root.Length);
  const paletteObj: Record<string, number> = root.Palette || {};
  const blockDataRaw: number[] = Array.isArray(root.BlockData)
    ? root.BlockData
    : Array.from(root.BlockData || []);

  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(length)) {
    throw new Error('Invalid Sponge schematic dimensions');
  }

  const idToName = new Map<number, string>();
  for (const [blockState, id] of Object.entries(paletteObj)) {
    idToName.set(Number(id), stripBlockName(blockState));
  }

  const indices = decodeVarIntArray(blockDataRaw);
  const blocks: BuildBlueprint['blocks'] = [];

  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * length + z) * width + x;
        if (idx >= indices.length) continue;
        const blockName = idToName.get(indices[idx]);
        if (!blockName || AIR_BLOCKS.has(blockName)) continue;
        blocks.push({ dx: x, dy: y, dz: z, blockName });
      }
    }
  }

  return buildNormalizedBlueprint(name, 'Sponge .schem schematic', width, height, length, blocks);
}

function parseSpongeV3(schematicRoot: Record<string, any>, name: string): BuildBlueprint {
  const width = Number(schematicRoot.Width);
  const height = Number(schematicRoot.Height);
  const length = Number(schematicRoot.Length);
  const blocksContainer = schematicRoot.Blocks || {};
  const paletteObj: Record<string, number> = blocksContainer.Palette || {};
  const blockDataRaw: number[] = Array.isArray(blocksContainer.Data)
    ? blocksContainer.Data
    : Array.from(blocksContainer.Data || []);

  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(length)) {
    throw new Error('Invalid Sponge v3 schematic dimensions');
  }

  const idToName = new Map<number, string>();
  for (const [blockState, id] of Object.entries(paletteObj)) {
    idToName.set(Number(id), stripBlockName(blockState));
  }

  const indices = decodeVarIntArray(blockDataRaw);
  const blocks: BuildBlueprint['blocks'] = [];

  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * length + z) * width + x;
        if (idx >= indices.length) continue;
        const blockName = idToName.get(indices[idx]);
        if (!blockName || AIR_BLOCKS.has(blockName)) continue;
        blocks.push({ dx: x, dy: y, dz: z, blockName });
      }
    }
  }

  return buildNormalizedBlueprint(name, 'Sponge v3 .schem schematic', width, height, length, blocks);
}

function parseVanillaStructureNbt(root: Record<string, any>, name: string): BuildBlueprint {
  const size = Array.isArray(root.size) ? root.size.map(Number) : [0, 0, 0];
  const palette: Array<{ Name?: string }> = Array.isArray(root.palette) ? root.palette : [];
  const rawBlocks: Array<{ pos?: number[]; state?: number }> = Array.isArray(root.blocks) ? root.blocks : [];

  const blocks: BuildBlueprint['blocks'] = [];
  for (const entry of rawBlocks) {
    if (!Array.isArray(entry.pos) || entry.pos.length < 3 || typeof entry.state !== 'number') continue;
    const palEntry = palette[entry.state];
    if (!palEntry?.Name) continue;
    const blockName = stripBlockName(palEntry.Name);
    if (AIR_BLOCKS.has(blockName)) continue;
    blocks.push({
      dx: Number(entry.pos[0]),
      dy: Number(entry.pos[1]),
      dz: Number(entry.pos[2]),
      blockName,
    });
  }

  return buildNormalizedBlueprint(
    name,
    'Vanilla Minecraft .nbt structure',
    size[0] || 1,
    size[1] || 1,
    size[2] || 1,
    blocks
  );
}

function parseLegacySchematic(root: Record<string, any>, name: string): BuildBlueprint {
  const width = Number(root.Width);
  const height = Number(root.Height);
  const length = Number(root.Length);
  const blockBytes: number[] = Array.isArray(root.Blocks) ? root.Blocks : Array.from(root.Blocks || []);
  const addBytes: number[] = Array.isArray(root.AddBlocks) ? root.AddBlocks : [];
  const mc112 = minecraftData('1.12.2');
  const blocks: BuildBlueprint['blocks'] = [];

  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * length + z) * width + x;
        if (idx >= blockBytes.length) continue;
        let id = blockBytes[idx] & 0xff;
        if (addBytes.length > 0) {
          const addByte = addBytes[idx >> 1] ?? 0;
          const nibble = idx % 2 === 0 ? addByte & 0x0f : (addByte >> 4) & 0x0f;
          id |= nibble << 8;
        }
        if (id === 0) continue;
        const blkInfo = mc112?.blocks?.[id];
        const blockName = blkInfo?.name ? stripBlockName(blkInfo.name) : `block_${id}`;
        if (AIR_BLOCKS.has(blockName)) continue;
        blocks.push({ dx: x, dy: y, dz: z, blockName });
      }
    }
  }

  return buildNormalizedBlueprint(name, 'Legacy MCEdit .schematic', width, height, length, blocks);
}

function readPackedBits(longArray: Array<[number, number] | bigint>, bitIndex: number, bitWidth: number): number {
  const mask = (1n << BigInt(bitWidth)) - 1n;
  const longIdx = Math.floor(bitIndex / 64);
  const bitOffset = bitIndex % 64;

  const toBigU64 = (entry: [number, number] | bigint | undefined): bigint => {
    if (entry === undefined) return 0n;
    if (typeof entry === 'bigint') return BigInt.asUintN(64, entry);
    const hi = BigInt(entry[0] >>> 0);
    const lo = BigInt(entry[1] >>> 0);
    return (hi << 32n) | lo;
  };

  let val = toBigU64(longArray[longIdx]) >> BigInt(bitOffset);
  if (bitOffset + bitWidth > 64) {
    const spill = 64 - bitOffset;
    val |= toBigU64(longArray[longIdx + 1]) << BigInt(spill);
  }
  return Number(val & mask);
}

function parseLitematic(root: Record<string, any>, name: string): BuildBlueprint {
  const regions: Record<string, any> = root.Regions || {};
  const blocks: BuildBlueprint['blocks'] = [];

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const region of Object.values(regions)) {
    const pos = region.Position || { x: 0, y: 0, z: 0 };
    const size = region.Size || { x: 0, y: 0, z: 0 };
    const sx = Math.abs(Number(size.x || 0));
    const sy = Math.abs(Number(size.y || 0));
    const sz = Math.abs(Number(size.z || 0));
    const ox = Number(pos.x || 0) + (Number(size.x || 0) < 0 ? Number(size.x) + 1 : 0);
    const oy = Number(pos.y || 0) + (Number(size.y || 0) < 0 ? Number(size.y) + 1 : 0);
    const oz = Number(pos.z || 0) + (Number(size.z || 0) < 0 ? Number(size.z) + 1 : 0);

    const palette: Array<{ Name?: string }> = Array.isArray(region.BlockStatePalette)
      ? region.BlockStatePalette
      : [];
    const states: Array<[number, number] | bigint> = Array.isArray(region.BlockStates)
      ? region.BlockStates
      : [];
    if (sx === 0 || sy === 0 || sz === 0 || palette.length === 0) continue;

    const bitsPerBlock = Math.max(2, Math.ceil(Math.log2(palette.length)));
    const total = sx * sy * sz;

    for (let i = 0; i < total; i++) {
      const palIdx = readPackedBits(states, i * bitsPerBlock, bitsPerBlock);
      const palEntry = palette[palIdx];
      if (!palEntry?.Name) continue;
      const blockName = stripBlockName(palEntry.Name);
      if (AIR_BLOCKS.has(blockName)) continue;

      const lx = i % sx;
      const lz = Math.floor(i / sx) % sz;
      const ly = Math.floor(i / (sx * sz));

      const wx = ox + lx;
      const wy = oy + ly;
      const wz = oz + lz;
      minX = Math.min(minX, wx);
      minY = Math.min(minY, wy);
      minZ = Math.min(minZ, wz);
      maxX = Math.max(maxX, wx);
      maxY = Math.max(maxY, wy);
      maxZ = Math.max(maxZ, wz);

      blocks.push({ dx: wx, dy: wy, dz: wz, blockName });
    }
  }

  if (blocks.length === 0) {
    return buildNormalizedBlueprint(name, 'Litematica .litematic schematic', 1, 1, 1, []);
  }

  const normalized = blocks.map((b) => ({
    dx: b.dx - minX,
    dy: b.dy - minY,
    dz: b.dz - minZ,
    blockName: b.blockName,
  }));

  return buildNormalizedBlueprint(
    name,
    'Litematica .litematic schematic',
    maxX - minX + 1,
    maxY - minY + 1,
    maxZ - minZ + 1,
    normalized
  );
}

function buildNormalizedBlueprint(
  rawName: string,
  description: string,
  width: number,
  height: number,
  length: number,
  blocks: BuildBlueprint['blocks']
): BuildBlueprint {
  const cleanName = rawName.replace(/\.(schem|schematic|litematic|nbt)$/i, '').trim() || 'Uploaded Schematic';
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'schematic';

  return {
    id: `schem-${slug}-${Date.now()}`,
    name: cleanName,
    description: `${description} (${blocks.length} non-air blocks)`,
    author: 'Uploaded Schematic',
    dimensions: {
      x: Math.max(1, Math.round(width)),
      y: Math.max(1, Math.round(height)),
      z: Math.max(1, Math.round(length)),
    },
    blocks,
  };
}

/**
 * Parses an uploaded Minecraft schematic buffer (.schem, .schematic, .litematic, or .nbt)
 * into a normalized BuildBlueprint with non-air block coordinates and names.
 */
export async function parseSchematicBuffer(buffer: Buffer, filename = 'schematic.schem'): Promise<BuildBlueprint> {
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded schematic file is empty');
  }

  const { parsed } = await nbt.parse(buffer);
  const root = nbt.simplify(parsed) as Record<string, any>;

  if (root.Schematic && typeof root.Schematic === 'object' && root.Schematic.Blocks) {
    return parseSpongeV3(root.Schematic, filename);
  }
  if (root.Palette && root.BlockData) {
    return parseSpongeV1V2(root, filename);
  }
  if (root.Regions && typeof root.Regions === 'object') {
    return parseLitematic(root, filename);
  }
  if (Array.isArray(root.palette) && Array.isArray(root.blocks)) {
    return parseVanillaStructureNbt(root, filename);
  }
  if (root.Blocks && Number.isFinite(Number(root.Width))) {
    return parseLegacySchematic(root, filename);
  }

  throw new Error('Unrecognized schematic format. Supported: .schem (Sponge v1-v3), .litematic, .schematic, .nbt');
}
