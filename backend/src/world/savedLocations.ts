import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SavedLocation, SavedLocationCategory } from '../../../shared/types/index.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';

const VALID_CATEGORIES = new Set<SavedLocationCategory>([
  'base',
  'farm',
  'mine',
  'portal',
  'village',
  'storage',
  'landmark',
]);

export function normalizeLocationCategory(raw: string | undefined): SavedLocationCategory {
  const clean = String(raw || 'base').trim().toLowerCase() as SavedLocationCategory;
  return VALID_CATEGORIES.has(clean) ? clean : 'base';
}

export class SavedLocationManager {
  private locations = new Map<string, SavedLocation>();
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
        for (const loc of parsed) {
          if (
            loc &&
            typeof loc.id === 'string' &&
            typeof loc.name === 'string' &&
            Number.isFinite(loc.x) &&
            Number.isFinite(loc.y) &&
            Number.isFinite(loc.z)
          ) {
            this.locations.set(loc.id, {
              id: loc.id,
              name: loc.name,
              category: normalizeLocationCategory(loc.category),
              x: Math.floor(loc.x),
              y: Math.floor(loc.y),
              z: Math.floor(loc.z),
              dimension: typeof loc.dimension === 'string' && loc.dimension ? loc.dimension : 'overworld',
              notes: typeof loc.notes === 'string' && loc.notes.trim() ? loc.notes.trim() : undefined,
              createdAt: Number(loc.createdAt) || Date.now(),
              updatedAt: Number(loc.updatedAt) || Date.now(),
            });
          }
        }
        if (this.locations.size > 0) {
          logger.info('Locations', `Loaded ${this.locations.size} saved coordinate(s)`);
        }
      }
    } catch (err) {
      logger.warn('Locations', `Failed to load saved coordinates: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      const tmp = `${this.persistPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.listLocations(), null, 2), 'utf8');
      fs.renameSync(tmp, this.persistPath);
    } catch (err) {
      logger.warn('Locations', `Failed to persist saved coordinates: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  listLocations(): SavedLocation[] {
    return Array.from(this.locations.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  findByNameOrId(query: string): SavedLocation | null {
    const clean = String(query || '').trim();
    if (!clean) return null;
    const byId = this.locations.get(clean);
    if (byId) return byId;

    const lower = clean.toLowerCase();
    for (const loc of this.locations.values()) {
      if (loc.name.toLowerCase() === lower) return loc;
    }
    for (const loc of this.locations.values()) {
      if (loc.name.toLowerCase().includes(lower)) return loc;
    }
    return null;
  }

  saveLocation(input: {
    id?: string;
    name: string;
    category?: SavedLocationCategory | string;
    x: number;
    y: number;
    z: number;
    dimension?: string;
    notes?: string;
  }): SavedLocation {
    const name = String(input.name || '').trim();
    if (!name) {
      throw new Error('Location name is required');
    }
    if (!Number.isFinite(input.x) || !Number.isFinite(input.y) || !Number.isFinite(input.z)) {
      throw new Error('Valid numeric x, y, z coordinates are required');
    }

    const now = Date.now();
    // If editing by id or updating same case-insensitive name, reuse ID cleanly
    let existing: SavedLocation | undefined = input.id ? this.locations.get(input.id) : undefined;
    if (!existing) {
      for (const loc of this.locations.values()) {
        if (loc.name.toLowerCase() === name.toLowerCase()) {
          existing = loc;
          break;
        }
      }
    }

    const id = existing?.id || input.id?.trim() || randomUUID();
    const record: SavedLocation = {
      id,
      name,
      category: normalizeLocationCategory(input.category),
      x: Math.floor(input.x),
      y: Math.floor(input.y),
      z: Math.floor(input.z),
      dimension: String(input.dimension || existing?.dimension || 'overworld').replace(/^minecraft:/, ''),
      notes: input.notes?.trim() ? input.notes.trim() : undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    this.locations.set(id, record);
    logger.info('Locations', `Saved ${record.category} "${record.name}" at (${record.x}, ${record.y}, ${record.z}) [${record.dimension}]`);
    this.emit();
    return record;
  }

  removeLocation(idOrName: string): boolean {
    const target = this.findByNameOrId(idOrName);
    if (!target) return false;
    const removed = this.locations.delete(target.id);
    if (removed) {
      logger.info('Locations', `Removed saved location "${target.name}" (${target.id})`);
      this.emit();
    }
    return removed;
  }

  private emit(): void {
    this.saveToDisk();
    eventBus.emitWs({
      type: 'saved_locations',
      payload: this.listLocations(),
    });
  }
}
