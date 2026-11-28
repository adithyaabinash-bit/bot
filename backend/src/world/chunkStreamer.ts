import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import type {
  BlockUpdatePayload,
  ChunkBlockRecord,
  ChunkDataPayload,
  InspectedBlockInfo,
} from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';

const AIR_NAMES = new Set(['air', 'cave_air', 'void_air']);

const NEIGHBOR_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 0],
  [0, -1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/**
 * Streams ONLY real observed chunks from bot.world to connected WebSocket clients.
 * Extracts surface/exposed blocks (adjacent to at least one air or transparent block)
 * and coalesces/batches blockUpdate bursts to keep WebSocket traffic and 3D rebuilds smooth.
 */
export class WorldChunkStreamer {
  private bot: Bot | null = null;
  private minY = 0;
  private maxY = 255;
  private loadedChunks = new Map<string, ChunkDataPayload>();
  private maxStreamRadiusChunks = 4; // 9x9 chunk window around bot for continuous 3D visibility
  private chunkQueue: Array<{ cx: number; cz: number }> = [];
  private activeChunkScan: {
    cx: number;
    cz: number;
    minY: number;
    maxY: number;
    nextLx: number;
    blocks: ChunkBlockRecord[];
  } | null = null;
  private drainTimer: NodeJS.Timeout | null = null;
  private pendingBlockUpdates = new Map<string, BlockUpdatePayload>();
  private blockFlushTimer: NodeJS.Timeout | null = null;
  private readonly blockFlushIntervalMs = 200;
  private readonly maxUpdatesPerFlush = 250;
  private readonly maxPendingUpdates = 2000;
  private readonly chunkScanBudgetMs = 14;
  private readonly scanCursor = new Vec3(0, 0, 0);
  private readonly neighborCursor = new Vec3(0, 0, 0);
  private lastBotChunkKey = '';
  private lastChunkTimestamp = 0;
  private chunkSyncTimer: NodeJS.Timeout | null = null;
  private followUpTimers: NodeJS.Timeout[] = [];

  attach(bot: Bot, minY: number, maxY: number): void {
    this.detach();
    this.bot = bot;
    this.minY = minY;
    this.maxY = maxY;
    this.loadedChunks.clear();
    this.pendingBlockUpdates.clear();
    this.activeChunkScan = null;
    this.lastBotChunkKey = '';

    bot.on('chunkColumnLoad', this.onChunkLoad);
    bot.on('chunkColumnUnload', this.onChunkUnload);
    bot.on('blockUpdate', this.onBlockUpdate);

    this.drainTimer = setInterval(() => this.drainChunkQueue(), 45);
    this.blockFlushTimer = setInterval(() => this.flushBlockUpdates(), this.blockFlushIntervalMs);
    this.chunkSyncTimer = setInterval(() => this.syncAroundBotPosition(), 600);

    // Follow-up scans catch chunks that arrive from the server shortly after spawn
    for (const delay of [500, 1500, 3500]) {
      const t = setTimeout(() => {
        if (this.bot === bot) {
          this.syncAroundBotPosition(true);
        }
      }, delay);
      this.followUpTimers.push(t);
    }
  }

  detach(): void {
    if (this.bot) {
      this.bot.removeListener('chunkColumnLoad', this.onChunkLoad);
      this.bot.removeListener('chunkColumnUnload', this.onChunkUnload);
      this.bot.removeListener('blockUpdate', this.onBlockUpdate);
      this.bot = null;
    }
    if (this.drainTimer) {
      clearInterval(this.drainTimer);
      this.drainTimer = null;
    }
    if (this.blockFlushTimer) {
      clearInterval(this.blockFlushTimer);
      this.blockFlushTimer = null;
    }
    if (this.chunkSyncTimer) {
      clearInterval(this.chunkSyncTimer);
      this.chunkSyncTimer = null;
    }
    for (const t of this.followUpTimers) {
      clearTimeout(t);
    }
    this.followUpTimers = [];
    this.chunkQueue = [];
    this.activeChunkScan = null;
    this.pendingBlockUpdates.clear();
    this.loadedChunks.clear();
    this.lastBotChunkKey = '';
  }

  resyncAroundBot(resetCached = false, newMinY?: number, newMaxY?: number): void {
    if (typeof newMinY === 'number') this.minY = newMinY;
    if (typeof newMaxY === 'number') this.maxY = newMaxY;
    if (resetCached) {
      for (const [cKey, chunk] of this.loadedChunks.entries()) {
        this.loadedChunks.delete(cKey);
        eventBus.emitWs({
          type: 'chunk_unload',
          payload: { key: cKey, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ },
        });
      }
      this.chunkQueue = [];
      this.activeChunkScan = null;
      this.pendingBlockUpdates.clear();
      this.lastBotChunkKey = '';
    }
    this.syncAroundBotPosition(true);
  }

  private getColumnCompat(cx: number, cz: number): unknown {
    const world = this.bot?.world as any;
    if (!world) return null;
    return world.getColumn?.(cx, cz) ?? world.getLoadedColumn?.(cx, cz) ?? null;
  }

  private nextChunkTimestamp(): number {
    const now = Date.now();
    this.lastChunkTimestamp = Math.max(now, this.lastChunkTimestamp + 1);
    return this.lastChunkTimestamp;
  }

  private syncAroundBotPosition(force = false): void {
    if (!this.bot || !this.bot.entity) return;
    const botCx = Math.floor(this.bot.entity.position.x / 16);
    const botCz = Math.floor(this.bot.entity.position.z / 16);
    const botY = Math.floor(this.bot.entity.position.y);
    const key = `${botCx},${botCz}`;
    const movedChunk = key !== this.lastBotChunkKey;
    if (movedChunk) {
      this.lastBotChunkKey = key;
    }

    // Unload stale chunks far from current bot position
    if (movedChunk || force) {
      for (const [cKey, chunk] of this.loadedChunks.entries()) {
        if (Math.abs(chunk.chunkX - botCx) > 7 || Math.abs(chunk.chunkZ - botCz) > 7) {
          this.loadedChunks.delete(cKey);
          eventBus.emitWs({
            type: 'chunk_unload',
            payload: { key: cKey, chunkX: chunk.chunkX, chunkZ: chunk.chunkZ },
          });
        }
      }
    }

    // Stream any missing chunks or chunks whose cached Y band no longer covers the bot's height
    for (let dx = -this.maxStreamRadiusChunks; dx <= this.maxStreamRadiusChunks; dx++) {
      for (let dz = -this.maxStreamRadiusChunks; dz <= this.maxStreamRadiusChunks; dz++) {
        const cx = botCx + dx;
        const cz = botCz + dz;
        const cKey = `${cx},${cz}`;
        const existing = this.loadedChunks.get(cKey);
        if (existing) {
          const desiredMinY = Math.max(this.minY, botY - 28);
          const desiredMaxY = Math.min(this.maxY, botY + 32);
          const yOutOfBand =
            (desiredMinY < existing.minY && botY - existing.minY < 10) ||
            (desiredMaxY > existing.maxY && existing.maxY - botY < 10);
          if (!yOutOfBand) continue;
        }
        if (this.activeChunkScan && this.activeChunkScan.cx === cx && this.activeChunkScan.cz === cz) {
          continue;
        }
        if (this.getColumnCompat(cx, cz)) {
          this.enqueueChunk(cx, cz);
        }
      }
    }
  }

  getCachedChunks(): ChunkDataPayload[] {
    return Array.from(this.loadedChunks.values());
  }

  getLoadedChunkCount(): number {
    return this.loadedChunks.size;
  }

  scanInitialChunks(): void {
    this.syncAroundBotPosition(true);
  }

  inspectBlock(x: number, y: number, z: number): InspectedBlockInfo | null {
    if (!this.bot) return null;
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    const block = this.bot.blockAt(new Vec3(bx, by, bz));
    if (!block) return null;

    const props: Record<string, string | number | boolean> = {};
    try {
      const rawProps = block.getProperties?.() ?? {};
      for (const [k, v] of Object.entries(rawProps)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          props[k] = v;
        }
      }
    } catch {
      // Some older versions lack properties
    }

    const bestTool = this.bot.pathfinder?.bestHarvestTool?.(block) ?? null;

    return {
      x: bx,
      y: by,
      z: bz,
      name: block.name,
      stateId: block.stateId ?? block.type,
      displayName: block.displayName || block.name,
      hardness: typeof block.hardness === 'number' ? block.hardness : 0,
      diggable: Boolean(block.diggable),
      boundingBox: block.boundingBox || 'empty',
      light: Math.max(block.light ?? 0, block.skyLight ?? 0),
      biome: block.biome?.name || 'unknown',
      metadata: block.metadata ?? 0,
      properties: props,
      canHarvest: block.canHarvest ? block.canHarvest(this.bot.heldItem?.type ?? null) : Boolean(block.diggable),
      recommendedTool: bestTool?.name ?? null,
    };
  }

  /**
   * Flushes coalesced pending block updates to cached chunks and emits a single
   * batched WebSocket message instead of per-block packet flooding.
   */
  flushBlockUpdates(): number {
    if (this.pendingBlockUpdates.size === 0) return 0;

    const batch: BlockUpdatePayload[] = [];
    for (const [coordKey, payload] of this.pendingBlockUpdates) {
      batch.push(payload);
      this.pendingBlockUpdates.delete(coordKey);
      if (batch.length >= this.maxUpdatesPerFlush) break;
    }

    if (batch.length === 0) return 0;

    // Group updates per chunk so each chunk array is filtered once instead of once per block
    const updatesByChunk = new Map<string, Map<string, BlockUpdatePayload>>();
    for (const upd of batch) {
      const cx = Math.floor(upd.x / 16);
      const cz = Math.floor(upd.z / 16);
      const chunkKey = `${cx},${cz}`;
      if (!this.loadedChunks.has(chunkKey)) continue;

      let chunkMap = updatesByChunk.get(chunkKey);
      if (!chunkMap) {
        chunkMap = new Map();
        updatesByChunk.set(chunkKey, chunkMap);
      }
      const lx = ((upd.x % 16) + 16) % 16;
      const lz = ((upd.z % 16) + 16) % 16;
      chunkMap.set(`${lx},${upd.y},${lz}`, upd);
    }

    const now = this.nextChunkTimestamp();
    for (const [chunkKey, byLocal] of updatesByChunk) {
      const existing = this.loadedChunks.get(chunkKey);
      if (!existing) continue;

      const nextBlocks = existing.blocks.filter((b) => !byLocal.has(`${b.x},${b.y},${b.z}`));
      for (const upd of byLocal.values()) {
        if (!AIR_NAMES.has(upd.name)) {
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
      existing.blocks = nextBlocks;
      existing.timestamp = now;
    }

    eventBus.emitWs({ type: 'block_updates_batch', payload: batch });
    return batch.length;
  }

  private onChunkLoad = (point: { x: number; y: number; z: number }): void => {
    const cx = Math.floor(point.x / 16);
    const cz = Math.floor(point.z / 16);
    this.enqueueChunk(cx, cz);
  };

  private onChunkUnload = (point: { x: number; y: number; z: number }): void => {
    const cx = Math.floor(point.x / 16);
    const cz = Math.floor(point.z / 16);
    const key = `${cx},${cz}`;
    if (this.loadedChunks.delete(key)) {
      eventBus.emitWs({ type: 'chunk_unload', payload: { key, chunkX: cx, chunkZ: cz } });
    }
  };

  private onBlockUpdate = (oldBlock: any, newBlock: any): void => {
    if (!newBlock || !newBlock.position) return;

    const newStateId = newBlock.stateId ?? newBlock.type ?? 0;
    const oldStateId = oldBlock ? (oldBlock.stateId ?? oldBlock.type ?? 0) : null;

    // Ignore redundant packets where block identity and state did not change
    if (oldBlock && oldStateId === newStateId && oldBlock.name === newBlock.name) {
      return;
    }

    const pos = newBlock.position;
    const cx = Math.floor(pos.x / 16);
    const cz = Math.floor(pos.z / 16);
    const chunkKey = `${cx},${cz}`;
    const existing = this.loadedChunks.get(chunkKey);

    // Ignore block changes outside currently streamed chunks or outside the vertical view band
    if (!existing || pos.y < existing.minY || pos.y > existing.maxY) {
      return;
    }

    // Ignore buried solid-to-solid updates that are not visible to the 3D surface viewer
    if (!AIR_NAMES.has(newBlock.name) && oldBlock && !AIR_NAMES.has(oldBlock.name)) {
      if (!this.isBlockExposed(pos.x, pos.y, pos.z)) {
        return;
      }
    }

    const coordKey = `${pos.x},${pos.y},${pos.z}`;
    if (this.pendingBlockUpdates.size >= this.maxPendingUpdates && !this.pendingBlockUpdates.has(coordKey)) {
      return;
    }

    this.pendingBlockUpdates.set(coordKey, {
      x: pos.x,
      y: pos.y,
      z: pos.z,
      name: newBlock.name,
      stateId: newStateId,
      displayName: newBlock.displayName || newBlock.name,
      hardness: typeof newBlock.hardness === 'number' ? newBlock.hardness : 0,
      diggable: Boolean(newBlock.diggable),
      boundingBox: newBlock.boundingBox || 'empty',
      light: Math.max(newBlock.light ?? 0, newBlock.skyLight ?? 0),
      biome: newBlock.biome?.name || 'unknown',
    });
  };

  private enqueueChunk(cx: number, cz: number): void {
    if (this.bot?.entity) {
      const botCx = Math.floor(this.bot.entity.position.x / 16);
      const botCz = Math.floor(this.bot.entity.position.z / 16);
      if (Math.abs(cx - botCx) > this.maxStreamRadiusChunks || Math.abs(cz - botCz) > this.maxStreamRadiusChunks) {
        return;
      }
    }
    if (!this.chunkQueue.some((c) => c.cx === cx && c.cz === cz)) {
      this.chunkQueue.push({ cx, cz });
    }
  }

  private drainChunkQueue(): void {
    if (!this.bot) return;
    const deadline = performance.now() + this.chunkScanBudgetMs;

    while (performance.now() < deadline) {
      if (!this.activeChunkScan) {
        if (this.chunkQueue.length === 0) return;

        // Prune far-away queued chunks and prioritize chunks closest to the bot
        if (this.bot.entity) {
          const botCx = Math.floor(this.bot.entity.position.x / 16);
          const botCz = Math.floor(this.bot.entity.position.z / 16);
          this.chunkQueue = this.chunkQueue.filter(
            (c) => Math.abs(c.cx - botCx) <= this.maxStreamRadiusChunks + 1 && Math.abs(c.cz - botCz) <= this.maxStreamRadiusChunks + 1
          );
          if (this.chunkQueue.length === 0) return;
          this.chunkQueue.sort((a, b) => {
            const da = (a.cx - botCx) ** 2 + (a.cz - botCz) ** 2;
            const db = (b.cx - botCx) ** 2 + (b.cz - botCz) ** 2;
            return da - db;
          });
        }

        const next = this.chunkQueue.shift();
        if (!next) return;
        const botY = this.bot.entity ? Math.floor(this.bot.entity.position.y) : 64;
        this.activeChunkScan = {
          cx: next.cx,
          cz: next.cz,
          minY: Math.max(this.minY, botY - 28),
          maxY: Math.min(this.maxY, botY + 32),
          nextLx: 0,
          blocks: [],
        };
      }

      const scan = this.activeChunkScan;
      const baseX = scan.cx * 16;
      const baseZ = scan.cz * 16;

      try {
        while (scan.nextLx < 16) {
          const lx = scan.nextLx;
          const wx = baseX + lx;
          for (let lz = 0; lz < 16; lz++) {
            const wz = baseZ + lz;
            for (let y = scan.minY; y <= scan.maxY; y++) {
              this.scanCursor.set(wx, y, wz);
              const blk = this.bot.blockAt(this.scanCursor);
              if (!blk || AIR_NAMES.has(blk.name)) continue;

              if (this.isBlockExposed(wx, y, wz)) {
                scan.blocks.push({
                  x: lx,
                  y,
                  z: lz,
                  name: blk.name,
                  stateId: blk.stateId ?? blk.type ?? 0,
                  light: Math.max(blk.light ?? 0, blk.skyLight ?? 0),
                });
              }
            }
          }
          scan.nextLx++;
          // Yield before exceeding per-tick CPU budget so keep_alive packets stay instantaneous
          if (performance.now() >= deadline) {
            return;
          }
        }
      } catch (err) {
        logger.debug(
          'ChunkStreamer',
          `Chunk (${scan.cx},${scan.cz}) extraction partial: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      const payload: ChunkDataPayload = {
        chunkX: scan.cx,
        chunkZ: scan.cz,
        key: `${scan.cx},${scan.cz}`,
        minY: scan.minY,
        maxY: scan.maxY,
        timestamp: this.nextChunkTimestamp(),
        blocks: scan.blocks,
      };
      this.activeChunkScan = null;
      this.loadedChunks.set(payload.key, payload);
      eventBus.emitWs({ type: 'chunk_load', payload });
    }
  }

  private isBlockExposed(x: number, y: number, z: number): boolean {
    if (!this.bot) return false;
    for (let i = 0; i < NEIGHBOR_OFFSETS.length; i++) {
      const [dx, dy, dz] = NEIGHBOR_OFFSETS[i];
      this.neighborCursor.set(x + dx, y + dy, z + dz);
      const nb = this.bot.blockAt(this.neighborCursor);
      if (!nb || AIR_NAMES.has(nb.name) || nb.transparent || nb.name === 'water' || nb.name === 'lava') {
        return true;
      }
    }
    return false;
  }
}
