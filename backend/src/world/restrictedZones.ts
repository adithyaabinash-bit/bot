import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RestrictedZone, Vec3 } from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';

export class RestrictedZoneManager {
  private zones: Map<string, RestrictedZone> = new Map();
  private persistPath: string | null;

  constructor(persistPath?: string) {
    this.persistPath = persistPath ?? null;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.persistPath) return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = fs.readFileSync(this.persistPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const z of parsed) {
          if (z && typeof z.id === 'string' && Number.isFinite(z.minX) && Number.isFinite(z.maxX)) {
            this.zones.set(z.id, z as RestrictedZone);
          }
        }
        if (this.zones.size > 0) {
          logger.info('Zones', `Loaded ${this.zones.size} persisted restricted zone(s)`);
        }
      }
    } catch (err) {
      logger.warn('Zones', `Failed to load restricted zones: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      fs.writeFileSync(this.persistPath, JSON.stringify(this.listZones(), null, 2), 'utf8');
    } catch (err) {
      logger.warn('Zones', `Failed to save restricted zones: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  listZones(): RestrictedZone[] {
    return Array.from(this.zones.values());
  }

  addZone(input: {
    id?: string;
    name?: string;
    minX: number;
    maxX: number;
    minY?: number;
    maxY?: number;
    minZ: number;
    maxZ: number;
  }): RestrictedZone {
    const x1 = Math.floor(Math.min(input.minX, input.maxX));
    const x2 = Math.floor(Math.max(input.minX, input.maxX));
    const y1 = Math.floor(Math.min(input.minY ?? -64, input.maxY ?? 320));
    const y2 = Math.floor(Math.max(input.minY ?? -64, input.maxY ?? 320));
    const z1 = Math.floor(Math.min(input.minZ, input.maxZ));
    const z2 = Math.floor(Math.max(input.minZ, input.maxZ));

    const id = input.id?.trim() || randomUUID();
    const zone: RestrictedZone = {
      id,
      name: input.name?.trim() || `No-Break Zone #${this.zones.size + 1}`,
      minX: x1,
      maxX: x2,
      minY: y1,
      maxY: y2,
      minZ: z1,
      maxZ: z2,
      createdAt: Date.now(),
    };
    this.zones.set(id, zone);
    logger.info('Zones', `Added restricted zone "${zone.name}" (${x1},${y1},${z1})..(${x2},${y2},${z2})`);
    this.emit();
    return zone;
  }

  removeZone(id: string): boolean {
    const existed = this.zones.delete(id);
    if (existed) {
      logger.info('Zones', `Removed restricted zone ${id}`);
      this.emit();
    }
    return existed;
  }

  clearZones(): void {
    if (this.zones.size === 0) return;
    this.zones.clear();
    this.emit();
  }

  getZoneAt(pos: Vec3 | null | undefined): RestrictedZone | null {
    if (!pos) return null;
    const bx = Math.floor(pos.x);
    const by = Math.floor(pos.y);
    const bz = Math.floor(pos.z);
    for (const z of this.zones.values()) {
      if (bx >= z.minX && bx <= z.maxX && by >= z.minY && by <= z.maxY && bz >= z.minZ && bz <= z.maxZ) {
        return z;
      }
    }
    return null;
  }

  isRestricted(pos: Vec3 | null | undefined): boolean {
    return this.getZoneAt(pos) !== null;
  }

  private emit(): void {
    this.saveToDisk();
    eventBus.emit('ws_event', {
      type: 'restricted_zones',
      payload: this.listZones(),
    });
  }
}
