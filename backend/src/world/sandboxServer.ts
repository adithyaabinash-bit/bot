import mc from 'minecraft-protocol';
import ChunkLoader from 'prismarine-chunk';
import minecraftData from 'minecraft-data';
import type { SandboxServerState } from '../../../shared/types/index.ts';
import { logger } from '../utils/logger.ts';
import { eventBus } from '../events/eventBus.ts';

interface ServerEntity {
  id: number;
  uuid: string;
  name: string;
  mobType: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  alive: boolean;
  baseX: number;
  baseZ: number;
}

/**
 * Genuine Minecraft Java Edition TCP protocol test server built with
 * minecraft-protocol + prismarine-chunk. Supports 1.12.2, 1.16.5, 1.20.1, and 26.3.
 * Used for automated integration tests and optional local testing without an external server.
 */
export class LocalMinecraftTestServer {
  private server: ReturnType<typeof mc.createServer> | null = null;
  private version = '1.20.1';
  private host = '127.0.0.1';
  private port = 25565;
  private startedAt = 0;
  private chunks = new Map<string, any>();
  private mcData: ReturnType<typeof minecraftData> | null = null;
  private entities: ServerEntity[] = [];
  private tickTimer: NodeJS.Timeout | null = null;
  private clients = new Set<any>();

  getState(): SandboxServerState {
    return {
      running: this.server !== null,
      host: this.host,
      port: this.port,
      version: this.version,
      connectedClients: this.clients.size,
      uptimeMs: this.startedAt ? Date.now() - this.startedAt : 0,
    };
  }

  async start(options?: { port?: number; version?: string; host?: string }): Promise<SandboxServerState> {
    if (this.server) {
      await this.stop();
    }

    const requestedVersion = options?.version || '1.20.1';
    const supportedTestVersions = ['1.12.2', '1.16.5', '1.20.1', '26.3'];
    this.version = supportedTestVersions.includes(requestedVersion) ? requestedVersion : '1.20.1';
    this.host = options?.host || '127.0.0.1';
    this.port = options?.port ?? 25565;
    this.mcData = minecraftData(this.version);

    this.generateTestWorld();
    this.initTestEntities();

    const serverOptions: any = {
      'online-mode': false,
      host: this.host,
      port: this.port,
      version: this.version,
      motd: `MINEAI Local Java Protocol Test Server (${this.version})`,
      maxPlayers: 10,
    };
    if (this.version === '26.3' && (this.mcData?.loginPacket as any)?.dimensionCodec) {
      serverOptions.registryCodec = (this.mcData?.loginPacket as any).dimensionCodec;
    }

    this.server = mc.createServer(serverOptions);

    await new Promise<void>((resolve, reject) => {
      if (!this.server) return reject(new Error('Server failed to initialize'));
      this.server.once('listening', () => {
        const addr = (this.server as any).socketServer?.address();
        if (addr && typeof addr === 'object' && typeof addr.port === 'number') {
          this.port = addr.port;
        }
        resolve();
      });
      this.server.once('error', (err) => reject(err));
    });

    this.startedAt = Date.now();

    this.server.on('playerJoin', (client) => {
      this.handleClientLogin(client);
    });

    this.server.on('error', (err) => {
      logger.error('TestServer', `Local MC test server error: ${err.message}`);
    });

    this.tickTimer = setInterval(() => this.tickWorld(), 500);

    logger.info('TestServer', `Local Minecraft Java ${this.version} server listening on ${this.host}:${this.port}`);
    eventBus.emitWs({ type: 'sandbox_status', payload: this.getState() });
    return this.getState();
  }

  async stop(): Promise<SandboxServerState> {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const client of this.clients) {
      try {
        client.end('Local test server stopped');
      } catch {
        // ignore
      }
    }
    this.clients.clear();

    if (this.server) {
      await new Promise<void>((resolve) => {
        try {
          this.server?.close();
        } catch {
          // ignore
        }
        resolve();
      });
      this.server = null;
    }

    this.startedAt = 0;
    this.chunks.clear();
    logger.info('TestServer', 'Local Minecraft Java test server stopped');
    eventBus.emitWs({ type: 'sandbox_status', payload: this.getState() });
    return this.getState();
  }

  private setBlockInChunk(chunk: any, x: number, y: number, z: number, blockName: string): void {
    if (!this.mcData) return;
    const aliases: Record<string, string[]> = {
      grass_block: ['grass_block', 'grass'],
      oak_log: ['oak_log', 'log'],
      oak_leaves: ['oak_leaves', 'leaves'],
      oak_planks: ['oak_planks', 'planks'],
      oak_door: ['oak_door', 'wooden_door'],
    };
    const candidates = aliases[blockName] ?? [blockName];
    let blockDef: any = null;
    for (const c of candidates) {
      if (this.mcData.blocksByName[c]) {
        blockDef = this.mcData.blocksByName[c];
        break;
      }
    }
    if (!blockDef) return;

    if (this.version === '1.12.2') {
      chunk.setBlockType({ x, y, z }, blockDef.id);
      chunk.setBlockData({ x, y, z }, 0);
    } else {
      chunk.setBlockStateId({ x, y, z }, blockDef.defaultState);
    }
  }

  private getBlockStateId(blockName: string): number {
    if (!this.mcData) return 0;
    const blockDef = this.mcData.blocksByName[blockName];
    if (!blockDef) return 0;
    return this.version === '1.12.2' ? blockDef.id << 4 : blockDef.defaultState;
  }

  private generateTestWorld(): void {
    this.chunks.clear();
    const Chunk = ChunkLoader(this.version);
    const isExtendedHeight = this.version === '1.20.1' || this.version === '26.3';

    // Generate a 3x3 chunk area (-1..1, -1..1) = 48x48 blocks of real terrain features
    for (let cx = -1; cx <= 1; cx++) {
      for (let cz = -1; cz <= 1; cz++) {
        const chunk = isExtendedHeight ? new (Chunk as any)({ minY: -64, worldHeight: 384 }) : new (Chunk as any)();

        for (let lx = 0; lx < 16; lx++) {
          for (let lz = 0; lz < 16; lz++) {
            const wx = cx * 16 + lx;
            const wz = cz * 16 + lz;

            // Natural undulating terrain around Y=63
            const hill = Math.round(Math.sin(wx * 0.14) * 1.4 + Math.cos(wz * 0.14) * 1.2);
            const surfaceY = 63 + hill;

            // Bedrock & stone strata with realistic embedded ores
            this.setBlockInChunk(chunk, lx, 54, lz, 'bedrock');
            for (let y = 55; y <= surfaceY - 3; y++) {
              let block = 'stone';
              const hash = Math.abs((wx * 73856093) ^ (y * 19349663) ^ (wz * 83492791)) % 100;
              if (y <= 57 && hash < 6) block = 'diamond_ore';
              else if (y <= 59 && hash < 11) block = 'gold_ore';
              else if (hash < 18) block = 'iron_ore';
              else if (hash < 25) block = 'coal_ore';
              this.setBlockInChunk(chunk, lx, y, lz, block);
            }

            for (let y = surfaceY - 2; y < surfaceY; y++) {
              this.setBlockInChunk(chunk, lx, y, lz, 'dirt');
            }

            // Small pond in (wx: 12..17, wz: 10..15)
            if (wx >= 12 && wx <= 17 && wz >= 10 && wz <= 15) {
              this.setBlockInChunk(chunk, lx, surfaceY - 1, lz, 'sand');
              this.setBlockInChunk(chunk, lx, surfaceY, lz, 'water');
            } else if (wx >= -12 && wx <= -10 && wz >= 10 && wz <= 12) {
              // Small lava hazard pool for pathfinding hazard avoidance tests
              this.setBlockInChunk(chunk, lx, surfaceY - 1, lz, 'stone');
              this.setBlockInChunk(chunk, lx, surfaceY, lz, 'lava');
            } else {
              this.setBlockInChunk(chunk, lx, surfaceY, lz, 'grass_block');
            }

            // Surface iron & coal outcrop near spawn for quick mining tests
            if (wx >= 4 && wx <= 6 && wz >= -6 && wz <= -4) {
              this.setBlockInChunk(chunk, lx, surfaceY + 1, lz, wx === 5 ? 'iron_ore' : 'coal_ore');
            }

            // Sky light
            if (this.version === '1.12.2') {
              for (let y = surfaceY + 1; y <= surfaceY + 12; y++) {
                chunk.setSkyLight({ x: lx, y, z: lz }, 15);
              }
            }
          }
        }

        // Add trees in specific chunks
        if (cx === 0 && cz === 0) {
          this.placeTree(chunk, 3, 64, 12);
          this.placeTree(chunk, 12, 64, 3);
          // Outpost workstation blocks near (8, 64, 8)
          this.setBlockInChunk(chunk, 10, 64, 8, 'crafting_table');
          this.setBlockInChunk(chunk, 11, 64, 8, 'furnace');
          this.setBlockInChunk(chunk, 10, 64, 9, 'chest');
        }
        if (cx === -1 && cz === 0) {
          this.placeTree(chunk, 8, 64, 8);
          // Small wooden outpost structure
          for (let x = 2; x <= 6; x++) {
            for (let z = 2; z <= 6; z++) {
              for (let y = 64; y <= 66; y++) {
                const edge = x === 2 || x === 6 || z === 2 || z === 6;
                const doorway = x === 4 && z === 6 && y <= 65;
                if (edge && !doorway) {
                  this.setBlockInChunk(chunk, x, y, z, y === 64 ? 'cobblestone' : 'oak_planks');
                }
              }
              this.setBlockInChunk(chunk, x, 67, z, 'oak_planks');
            }
          }
        }

        this.chunks.set(`${cx},${cz}`, chunk);
      }
    }
  }

  private placeTree(chunk: any, x: number, baseY: number, z: number): void {
    for (let y = baseY; y < baseY + 4; y++) {
      this.setBlockInChunk(chunk, x, y, z, 'oak_log');
    }
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        for (let dy = 3; dy <= 4; dy++) {
          const lx = x + dx;
          const lz = z + dz;
          if (lx < 0 || lx > 15 || lz < 0 || lz > 15) continue;
          if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
          if (dx === 0 && dz === 0 && dy === 3) continue;
          this.setBlockInChunk(chunk, lx, baseY + dy, lz, 'oak_leaves');
        }
      }
    }
    this.setBlockInChunk(chunk, x, baseY + 5, z, 'oak_leaves');
  }

  private initTestEntities(): void {
    const getMobType = (name: string, fallback: number): number => {
      const ent = this.mcData?.entitiesByName?.[name];
      return ent ? ent.id : fallback;
    };

    this.entities = [
      {
        id: 201,
        uuid: '00000000-0000-4000-8000-000000000201',
        name: 'villager',
        mobType: getMobType('villager', 120),
        x: -6,
        y: 64,
        z: 6,
        yaw: 0,
        pitch: 0,
        health: 20,
        maxHealth: 20,
        alive: true,
        baseX: -6,
        baseZ: 6,
      },
      {
        id: 202,
        uuid: '00000000-0000-4000-8000-000000000202',
        name: 'cow',
        mobType: getMobType('cow', 92),
        x: 11,
        y: 64,
        z: 14,
        yaw: 1.2,
        pitch: 0,
        health: 10,
        maxHealth: 10,
        alive: true,
        baseX: 11,
        baseZ: 14,
      },
      {
        id: 203,
        uuid: '00000000-0000-4000-8000-000000000203',
        name: 'zombie',
        mobType: getMobType('zombie', 54),
        x: -10,
        y: 64,
        z: -8,
        yaw: -0.5,
        pitch: 0,
        health: 20,
        maxHealth: 20,
        alive: true,
        baseX: -10,
        baseZ: -8,
      },
      {
        id: 204,
        uuid: '00000000-0000-4000-8000-000000000204',
        name: 'sheep',
        mobType: getMobType('sheep', 91),
        x: 2,
        y: 64,
        z: -9,
        yaw: 0.4,
        pitch: 0,
        health: 8,
        maxHealth: 8,
        alive: true,
        baseX: 2,
        baseZ: -9,
      },
    ];
  }

  private handleClientLogin(client: any): void {
    this.clients.add(client);
    eventBus.emitWs({ type: 'sandbox_status', payload: this.getState() });

    client.on('end', () => {
      this.clients.delete(client);
      eventBus.emitWs({ type: 'sandbox_status', payload: this.getState() });
    });

    client.on('error', () => {
      this.clients.delete(client);
    });

    // 1. Login packet
    if (this.version === '1.12.2') {
      client.write('login', {
        entityId: client.id,
        levelType: 'default',
        gameMode: 0,
        dimension: 0,
        difficulty: 2,
        maxPlayers: 20,
        reducedDebugInfo: false,
      });
    } else if (this.mcData?.loginPacket) {
      client.write('login', {
        ...this.mcData.loginPacket,
        entityId: client.id,
      });
    }

    // 2. Send all generated chunks
    for (const [key, chunk] of this.chunks.entries()) {
      const [cx, cz] = key.split(',').map(Number);
      if (this.version === '1.12.2') {
        client.write('map_chunk', {
          x: cx,
          z: cz,
          groundUp: true,
          bitMap: chunk.getMask(),
          chunkData: chunk.dump(),
          blockEntities: [],
        });
      } else if (this.version === '1.16.5') {
        client.write('map_chunk', {
          x: cx,
          z: cz,
          groundUp: true,
          ignoreOldData: true,
          bitMap: chunk.getMask(),
          biomes: chunk.dumpBiomes ? chunk.dumpBiomes() : new Array(1024).fill(1),
          heightmaps: { type: 'compound', name: '', value: {} },
          chunkData: chunk.dump(),
          blockEntities: [],
        });
      } else if (this.version === '26.3') {
        client.write('map_chunk', {
          x: cx,
          z: cz,
          heightmaps: [],
          chunkData: chunk.dump(),
          blockEntities: [],
          skyLightMask: [],
          blockLightMask: [],
          emptySkyLightMask: [],
          emptyBlockLightMask: [],
          skyLight: [],
          blockLight: [],
        });
      } else {
        client.write('map_chunk', {
          x: cx,
          z: cz,
          heightmaps: { type: 'compound', name: '', value: {} },
          chunkData: chunk.dump(),
          blockEntities: [],
          skyLightMask: [],
          blockLightMask: [],
          emptySkyLightMask: [],
          emptyBlockLightMask: [],
          skyLight: [],
          blockLight: [],
        });
      }
    }

    // 3. Spawn position & health/food
    if (this.version === '26.3') {
      client.write('position', {
        teleportId: 1,
        x: 8.5,
        y: 65,
        z: 8.5,
        dx: 0,
        dy: 0,
        dz: 0,
        yaw: 0,
        pitch: 0,
        flags: {
          x: false,
          y: false,
          z: false,
          yaw: false,
          pitch: false,
          dx: false,
          dy: false,
          dz: false,
          yawDelta: false,
        },
      });
    } else {
      client.write('position', {
        x: 8.5,
        y: 65,
        z: 8.5,
        yaw: 0,
        pitch: 0,
        flags: 0x00,
        teleportId: 1,
      });
    }

    client.write('update_health', {
      health: 20,
      food: 20,
      foodSaturation: 5,
    });

    if (this.version === '26.3') {
      client.write('update_time', {
        age: [0, 1200],
        clockUpdates: [{ id: 0, totalTicks: 6000, partialTick: 0, rate: 1 }],
      });
    } else {
      client.write('update_time', {
        age: [0, 1200],
        time: [0, 6000],
      });
    }

    // 4. Populate initial starter kit inventory slots via set_slot packets
    this.sendStarterInventory(client);

    // 5. Spawn test entities
    for (const ent of this.entities) {
      if (!ent.alive) continue;
      this.writeSpawnEntity(client, ent);
    }

    // 6. Handle block digging packets
    client.on('block_dig', (packet: { status: number; location: { x: number; y: number; z: number } }) => {
      const finishStatus = this.version === '26.3' ? 3 : 2;
      if (packet.status === finishStatus) {
        const { x, y, z } = packet.location;
        this.mutateBlockAndBroadcast(x, y, z, 'air');
      }
    });

    // 7. Handle block placement packets
    client.on('block_place', (packet: { location: { x: number; y: number; z: number }; direction: number }) => {
      if (!packet.location) return;
      const dirs: Array<[number, number, number]> = [
        [0, -1, 0],
        [0, 1, 0],
        [0, 0, -1],
        [0, 0, 1],
        [-1, 0, 0],
        [1, 0, 0],
      ];
      const [dx, dy, dz] = dirs[packet.direction] ?? [0, 1, 0];
      const tx = packet.location.x + dx;
      const ty = packet.location.y + dy;
      const tz = packet.location.z + dz;
      this.mutateBlockAndBroadcast(tx, ty, tz, 'cobblestone');
    });

    // 8. Handle combat attack packets (`use_entity` or `attack` on 26.1+)
    client.on('use_entity', (packet: { target: number; mouse: number }) => {
      if (packet.mouse === 1) {
        const ent = this.entities.find((e) => e.id === packet.target && e.alive);
        if (ent) {
          ent.health = Math.max(0, ent.health - 6);
          if (ent.health <= 0) {
            ent.alive = false;
            this.broadcast('entity_destroy', { entityIds: [ent.id] });
          }
        }
      }
    });
    client.on('attack', (packet: { entityId: number }) => {
      const ent = this.entities.find((e) => e.id === packet.entityId && e.alive);
      if (ent) {
        ent.health = Math.max(0, ent.health - 6);
        if (ent.health <= 0) {
          ent.alive = false;
          this.broadcast('entity_destroy', { entityIds: [ent.id] });
        }
      }
    });

    // 9. Handle chat
    client.on('chat', (packet: { message: string }) => {
      const msg = packet.message || '';
      this.sendSystemChat(client, `[Server] ${client.username}: ${msg}`);
    });
    client.on('chat_message', (packet: { message: string }) => {
      const msg = packet.message || '';
      this.sendSystemChat(client, `[Server] ${client.username}: ${msg}`);
    });
  }

  private sendStarterInventory(client: any): void {
    if (!this.mcData) return;
    const starter: Array<{ slot: number; name: string; count: number }> = [
      { slot: 36, name: 'iron_pickaxe', count: 1 },
      { slot: 37, name: 'iron_sword', count: 1 },
      { slot: 38, name: 'iron_axe', count: 1 },
      { slot: 39, name: 'cobblestone', count: 64 },
      { slot: 40, name: 'oak_planks', count: 64 },
      { slot: 41, name: 'bread', count: 16 },
      { slot: 42, name: 'torch', count: 32 },
      { slot: 9, name: 'iron_helmet', count: 1 },
      { slot: 10, name: 'iron_chestplate', count: 1 },
      { slot: 11, name: 'iron_leggings', count: 1 },
      { slot: 12, name: 'iron_boots', count: 1 },
      { slot: 13, name: 'coal', count: 16 },
    ];

    for (const item of starter) {
      const def =
        this.mcData.itemsByName[item.name] ||
        (item.name === 'oak_planks' ? this.mcData.itemsByName['planks'] : null);
      if (!def) continue;

      try {
        if (this.version === '1.12.2') {
          client.write('set_slot', {
            windowId: 0,
            slot: item.slot,
            item: { blockId: def.id, itemCount: item.count, itemDamage: 0, nbtData: undefined },
          });
        } else if (this.version === '1.16.5') {
          client.write('set_slot', {
            windowId: 0,
            slot: item.slot,
            item: { present: true, itemId: def.id, itemCount: item.count, nbtData: undefined },
          });
        } else if (this.version === '26.3') {
          client.write('set_slot', {
            windowId: 0,
            stateId: 1,
            slot: item.slot,
            item: {
              itemCount: item.count,
              itemId: def.id,
              addedComponentCount: 0,
              removedComponentCount: 0,
              components: [],
              removeComponents: [],
            },
          });
        } else {
          client.write('set_slot', {
            windowId: 0,
            stateId: 1,
            slot: item.slot,
            item: { present: true, itemId: def.id, itemCount: item.count, nbtData: undefined },
          });
        }
      } catch {
        // Ignore slot packet mismatch on older protocols
      }
    }
  }

  private writeSpawnEntity(client: any, ent: ServerEntity): void {
    try {
      if (this.version === '1.12.2' || this.version === '1.16.5') {
        client.write('spawn_entity_living', {
          entityId: ent.id,
          entityUUID: ent.uuid,
          type: ent.mobType,
          x: ent.x,
          y: ent.y,
          z: ent.z,
          yaw: 0,
          pitch: 0,
          headPitch: 0,
          velocity: { x: 0, y: 0, z: 0 },
          metadata: [],
        });
      } else {
        client.write('spawn_entity', {
          entityId: ent.id,
          objectUUID: ent.uuid,
          type: ent.mobType,
          x: ent.x,
          y: ent.y,
          z: ent.z,
          pitch: 0,
          yaw: 0,
          headPitch: 0,
          objectData: 0,
          velocity: { x: 0, y: 0, z: 0 },
        });
      }
    } catch {
      // Ignore protocol variant differences
    }
  }

  private mutateBlockAndBroadcast(x: number, y: number, z: number, blockName: string): void {
    const cx = Math.floor(x / 16);
    const cz = Math.floor(z / 16);
    const lx = ((x % 16) + 16) % 16;
    const lz = ((z % 16) + 16) % 16;
    const chunk = this.chunks.get(`${cx},${cz}`);
    if (chunk) {
      this.setBlockInChunk(chunk, lx, y, lz, blockName);
    }
    const stateId = this.getBlockStateId(blockName);
    this.broadcast('block_change', {
      location: { x, y, z },
      type: stateId,
    });
  }

  private sendSystemChat(client: any, text: string): void {
    try {
      if (this.version === '26.3') {
        client.write('system_chat', {
          content: { type: 'string', value: text },
          isActionBar: false,
        });
      } else if (this.version === '1.20.1') {
        client.write('system_chat', {
          content: JSON.stringify({ text }),
          isActionBar: false,
        });
      } else {
        client.write('chat', {
          message: JSON.stringify({ text }),
          position: 0,
          sender: '00000000-0000-0000-0000-000000000000',
        });
      }
    } catch {
      // ignore
    }
  }

  private broadcast(packetName: string, data: Record<string, unknown>): void {
    for (const client of this.clients) {
      try {
        client.write(packetName, data);
      } catch {
        // ignore disconnected clients
      }
    }
  }

  private tickWorld(): void {
    if (this.clients.size === 0) return;
    const t = Date.now() * 0.001;
    for (const ent of this.entities) {
      if (!ent.alive) continue;
      const nx = ent.baseX + Math.sin(t * 0.6 + ent.id) * 1.5;
      const nz = ent.baseZ + Math.cos(t * 0.6 + ent.id) * 1.5;
      ent.x = nx;
      ent.z = nz;
      const signedYaw = Math.max(-127, Math.min(127, Math.round(Math.sin(t + ent.id) * 120)));
      if (this.version === '26.3') {
        this.broadcast('sync_entity_position', {
          entityId: ent.id,
          positionType: 'linear',
          x: ent.x,
          y: ent.y,
          z: ent.z,
          yaw: Math.sin(t + ent.id) * 180,
          pitch: 0,
          onGround: true,
        });
      } else {
        this.broadcast('entity_teleport', {
          entityId: ent.id,
          x: ent.x,
          y: ent.y,
          z: ent.z,
          yaw: signedYaw,
          pitch: 0,
          onGround: true,
        });
      }
    }
  }
}

export const localTestServer = new LocalMinecraftTestServer();
