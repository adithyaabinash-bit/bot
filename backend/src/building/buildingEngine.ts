import fs from 'node:fs';
import path from 'node:path';
import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import type {
  BuildBlueprint,
  BuildPreviewBlock,
  ChestMemoryEntry,
  Vec3 as Vec3Dto,
} from '../../../shared/types/index.ts';
import { PREDEFINED_BLUEPRINTS } from '../../../shared/constants/minecraft.ts';
import { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import type { InventoryManager } from '../inventory/inventoryManager.ts';
import type { AutomationEngine } from '../automation/automationEngine.ts';
import type { RestrictedZoneManager } from '../world/restrictedZones.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';
import { resolveSchematicItemName } from './gatherPlanner.ts';

export interface BuildOptions {
  skipBlocks?: string[];
  rotation?: 0 | 90 | 180 | 270;
}

export interface BuildReport {
  blueprintId: string;
  blueprintName: string;
  origin: Vec3Dto;
  totalBlocks: number;
  placedCount: number;
  skippedAlreadyPresent: number;
  skippedByFilter: number;
  failedCount: number;
  missingMaterials: Record<string, number>;
  failures: Array<{ x: number; y: number; z: number; reason: string }>;
}

export interface MaterialCheckResult {
  sufficient: boolean;
  required: Record<string, number>;
  available: Record<string, number>;
  missing: Record<string, number>;
  skipped: Record<string, number>;
  totalRequiredBlocks: number;
  totalSkippedBlocks: number;
}

const resolveInventoryItemName = resolveSchematicItemName;

function normalizeRotation(rot: unknown): 0 | 90 | 180 | 270 {
  const n = Number(rot) || 0;
  const mod = ((n % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

export class BuildingEngine {
  private blueprints = new Map<string, BuildBlueprint>();
  private previewState: {
    origin: Vec3Dto | null;
    blocks: BuildPreviewBlock[];
    blueprintName: string | null;
  } = {
    origin: null,
    blocks: [],
    blueprintName: null,
  };
  private cancelled = false;
  private chestMemory: Map<string, ChestMemoryEntry> = new Map();
  private chestPersistPath: string | null;

  constructor(chestPersistPath?: string) {
    this.chestPersistPath = chestPersistPath ?? null;
    for (const bp of PREDEFINED_BLUEPRINTS) {
      this.blueprints.set(bp.id, bp);
    }
    this.loadChestMemory();
  }

  private loadChestMemory(): void {
    if (!this.chestPersistPath) return;
    try {
      if (!fs.existsSync(this.chestPersistPath)) return;
      const raw = fs.readFileSync(this.chestPersistPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const c of parsed) {
          if (c && typeof c.key === 'string') {
            this.chestMemory.set(c.key, c as ChestMemoryEntry);
          }
        }
      }
    } catch (err) {
      logger.warn('Builder', `Failed to load chest memory: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private saveChestMemory(): void {
    if (!this.chestPersistPath) return;
    try {
      fs.mkdirSync(path.dirname(this.chestPersistPath), { recursive: true });
      fs.writeFileSync(this.chestPersistPath, JSON.stringify(this.listChestMemory(), null, 2), 'utf8');
    } catch (err) {
      logger.warn('Builder', `Failed to save chest memory: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private chestKey(pos: Vec3Dto): string {
    return `${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`;
  }

  listChestMemory(): ChestMemoryEntry[] {
    return Array.from(this.chestMemory.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  recordChestContents(pos: Vec3Dto, items: Record<string, number>, label = 'Stash Chest'): ChestMemoryEntry {
    const rx = Math.floor(pos.x);
    const ry = Math.floor(pos.y);
    const rz = Math.floor(pos.z);
    const key = this.chestKey({ x: rx, y: ry, z: rz });
    const cleaned: Record<string, number> = {};
    for (const [k, v] of Object.entries(items)) {
      if (v > 0) cleaned[k] = v;
    }
    const existing = this.chestMemory.get(key);
    const entry: ChestMemoryEntry = {
      key,
      x: rx,
      y: ry,
      z: rz,
      label: label || existing?.label || 'Stash Chest',
      items: cleaned,
      updatedAt: Date.now(),
    };
    this.chestMemory.set(key, entry);
    this.saveChestMemory();
    eventBus.emitWs({ type: 'chest_memory', payload: this.listChestMemory() });
    return entry;
  }

  updateChestFromWindow(pos: Vec3Dto, win: any, label = 'Stash Chest'): ChestMemoryEntry {
    const items: Record<string, number> = {};
    const invStart = typeof win?.inventoryStart === 'number' ? win.inventoryStart : 27;
    const slots = Array.isArray(win?.slots) ? win.slots : [];
    for (let i = 0; i < Math.min(invStart, slots.length); i++) {
      const it = slots[i];
      if (!it || !it.name) continue;
      items[it.name] = (items[it.name] || 0) + (it.count || 0);
    }
    return this.recordChestContents(pos, items, label);
  }

  computeSurplusMaterials(
    inventoryItems: Array<{ name: string; count: number }>,
    blueprintId: string,
    skipBlocks: string[] = []
  ): Array<{ item: string; surplus: number; required: number; available: number }> {
    const bp = this.blueprints.get(blueprintId);
    if (!bp) return [];
    const skipSet = new Set(skipBlocks.map((s) => s.replace(/^minecraft:/, '').toLowerCase()));
    const required: Record<string, number> = {};
    for (const b of bp.blocks) {
      const cleanName = b.blockName.replace(/^minecraft:/, '').toLowerCase();
      if (skipSet.has(cleanName) || skipSet.has(resolveInventoryItemName(cleanName))) continue;
      const itemName = resolveInventoryItemName(cleanName);
      required[itemName] = (required[itemName] || 0) + 1;
    }

    const available: Record<string, number> = {};
    for (const it of inventoryItems) {
      available[it.name] = (available[it.name] || 0) + it.count;
    }

    const surplusList: Array<{ item: string; surplus: number; required: number; available: number }> = [];
    for (const [item, reqCount] of Object.entries(required)) {
      const avail = available[item] || 0;
      if (avail > reqCount) {
        surplusList.push({ item, surplus: avail - reqCount, required: reqCount, available: avail });
      }
    }
    return surplusList;
  }

  listBlueprints(): BuildBlueprint[] {
    return Array.from(this.blueprints.values());
  }

  getBlueprint(id: string): BuildBlueprint | undefined {
    return this.blueprints.get(id);
  }

  registerBlueprint(bp: BuildBlueprint): BuildBlueprint {
    this.blueprints.set(bp.id, bp);
    return bp;
  }

  deleteBlueprint(id: string): boolean {
    if (PREDEFINED_BLUEPRINTS.some((p) => p.id === id)) return false;
    return this.blueprints.delete(id);
  }

  getPreviewState() {
    return this.previewState;
  }

  clearPreview(): void {
    this.previewState = { origin: null, blocks: [], blueprintName: null };
    eventBus.emitWs({ type: 'build_preview', payload: this.previewState });
  }

  cancel(): void {
    this.cancelled = true;
  }

  private getTransformedBlocks(
    bp: BuildBlueprint,
    options: BuildOptions = {}
  ): { blocks: BuildBlueprint['blocks']; skippedCount: number } {
    const skipSet = new Set((options.skipBlocks || []).map((s) => s.replace(/^minecraft:/, '').toLowerCase()));
    const rot = normalizeRotation(options.rotation);
    const w = Math.max(1, bp.dimensions.x);
    const l = Math.max(1, bp.dimensions.z);

    const out: BuildBlueprint['blocks'] = [];
    let skippedCount = 0;

    for (const b of bp.blocks) {
      const cleanName = b.blockName.replace(/^minecraft:/, '').toLowerCase();
      if (skipSet.has(cleanName) || skipSet.has(resolveInventoryItemName(cleanName))) {
        skippedCount++;
        continue;
      }

      let rx = b.dx;
      let rz = b.dz;
      if (rot === 90) {
        rx = l - 1 - b.dz;
        rz = b.dx;
      } else if (rot === 180) {
        rx = w - 1 - b.dx;
        rz = l - 1 - b.dz;
      } else if (rot === 270) {
        rx = b.dz;
        rz = w - 1 - b.dx;
      }

      out.push({ dx: rx, dy: b.dy, dz: rz, blockName: cleanName });
    }

    out.sort((a, b) => a.dy - b.dy || a.dx - b.dx || a.dz - b.dz);
    return { blocks: out, skippedCount };
  }

  setPreview(blueprintId: string, origin: Vec3Dto, options: BuildOptions = {}): BuildPreviewBlock[] {
    const bp = this.blueprints.get(blueprintId);
    if (!bp) throw new Error(`Unknown blueprint "${blueprintId}"`);

    const ox = Math.floor(origin.x);
    const oy = Math.floor(origin.y);
    const oz = Math.floor(origin.z);

    const { blocks: ordered } = this.getTransformedBlocks(bp, options);
    const previewBlocks: BuildPreviewBlock[] = ordered.map((b) => ({
      x: ox + b.dx,
      y: oy + b.dy,
      z: oz + b.dz,
      blockName: b.blockName,
      status: 'pending',
    }));

    this.previewState = {
      origin: { x: ox, y: oy, z: oz },
      blocks: previewBlocks,
      blueprintName: bp.name,
    };
    eventBus.emitWs({ type: 'build_preview', payload: this.previewState });
    return previewBlocks;
  }

  checkAvailableMaterials(
    bot: Bot | null,
    blueprintId: string,
    skipBlocks: string[] = []
  ): MaterialCheckResult {
    const bp = this.blueprints.get(blueprintId);
    if (!bp) throw new Error(`Unknown blueprint "${blueprintId}"`);

    const skipSet = new Set(skipBlocks.map((s) => s.replace(/^minecraft:/, '').toLowerCase()));
    const required: Record<string, number> = {};
    const skipped: Record<string, number> = {};
    let totalRequiredBlocks = 0;
    let totalSkippedBlocks = 0;

    for (const b of bp.blocks) {
      const cleanName = b.blockName.replace(/^minecraft:/, '').toLowerCase();
      if (skipSet.has(cleanName) || skipSet.has(resolveInventoryItemName(cleanName))) {
        skipped[cleanName] = (skipped[cleanName] || 0) + 1;
        totalSkippedBlocks++;
      } else {
        required[cleanName] = (required[cleanName] || 0) + 1;
        totalRequiredBlocks++;
      }
    }

    const available: Record<string, number> = {};
    const missing: Record<string, number> = {};
    const invItems = bot?.inventory?.items?.() ?? [];

    for (const [blockName, reqCount] of Object.entries(required)) {
      const itemName = resolveInventoryItemName(blockName);
      const count = invItems
        .filter((i) => i.name === blockName || i.name === itemName || (blockName === 'oak_planks' && i.name === 'planks'))
        .reduce((sum, i) => sum + i.count, 0);
      available[blockName] = count;
      if (count < reqCount) {
        missing[blockName] = reqCount - count;
      }
    }

    return {
      sufficient: Object.keys(missing).length === 0,
      required,
      available,
      missing,
      skipped,
      totalRequiredBlocks,
      totalSkippedBlocks,
    };
  }

  async placeSingleBlock(
    bot: Bot,
    pathfinder: PathfindingEngine,
    x: number,
    y: number,
    z: number,
    blockName: string
  ): Promise<boolean> {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    const tz = Math.floor(z);
    const targetPos = new Vec3(tx, ty, tz);

    const existing = bot.blockAt(targetPos);
    if (existing && existing.name !== 'air' && existing.name !== 'water' && existing.name !== 'lava') {
      if (existing.name === blockName) return true;
      throw new Error(`Position (${tx},${ty},${tz}) is already occupied by ${existing.name}`);
    }

    const itemName = resolveInventoryItemName(blockName);
    const item = bot.inventory
      .items()
      .find((i) => i.name === blockName || i.name === itemName || (blockName === 'oak_planks' && i.name === 'planks'));
    if (!item) {
      throw new Error(`Insufficient material: missing "${blockName}" in inventory`);
    }

    const dist = bot.entity.position.distanceTo(targetPos);
    if (dist > 4.2 || dist < 1.3) {
      await pathfinder.gotoCoordinates(tx + 2, ty, tz + 2, 2);
    }

    const faceOffsets: Array<[number, number, number]> = [
      [0, -1, 0],
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
      [0, 1, 0],
    ];

    let refBlock: any = null;
    let faceVec: Vec3 | null = null;
    for (const [dx, dy, dz] of faceOffsets) {
      const candidate = bot.blockAt(targetPos.offset(dx, dy, dz));
      if (candidate && candidate.boundingBox === 'block') {
        refBlock = candidate;
        faceVec = new Vec3(-dx, -dy, -dz);
        break;
      }
    }

    if (!refBlock || !faceVec) {
      throw new Error(`No adjacent solid support block to place ${blockName} at (${tx},${ty},${tz})`);
    }

    await bot.equip(item, 'hand');
    await bot.placeBlock(refBlock, faceVec);

    const verified = bot.blockAt(targetPos);
    return Boolean(verified && verified.name !== 'air');
  }

  async buildBlueprint(
    bot: Bot,
    pathfinder: PathfindingEngine,
    blueprintId: string,
    origin?: Vec3Dto,
    onProgress?: (placed: number, total: number, detail: string) => void,
    options: BuildOptions = {}
  ): Promise<BuildReport> {
    this.cancelled = false;
    const bp = this.blueprints.get(blueprintId);
    if (!bp) throw new Error(`Unknown blueprint "${blueprintId}"`);

    const buildOrigin: Vec3Dto = origin
      ? { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) }
      : {
          x: Math.floor(bot.entity.position.x) + 2,
          y: Math.floor(bot.entity.position.y),
          z: Math.floor(bot.entity.position.z) + 2,
        };

    const skipBlocks = options.skipBlocks || [];
    const { skippedCount: skippedByFilter } = this.getTransformedBlocks(bp, options);
    let materialCheck = this.checkAvailableMaterials(bot, blueprintId, skipBlocks);

    // Auto-withdraw missing build materials from remembered stash chests if stored there!
    if (!materialCheck.sufficient && this.listChestMemory().length > 0) {
      for (const chestEntry of this.listChestMemory()) {
        if (this.cancelled) break;
        const neededMap = this.checkAvailableMaterials(bot, blueprintId, skipBlocks).missing;
        const wanted = Object.entries(neededMap).filter(
          ([item, qty]) => qty > 0 && (chestEntry.items[item] || 0) > 0
        );
        if (wanted.length === 0) continue;
        const chestBlk = bot.blockAt(new Vec3(chestEntry.x, chestEntry.y, chestEntry.z));
        if (!chestBlk) continue;
        try {
          await pathfinder.gotoCoordinates(chestEntry.x, chestEntry.y, chestEntry.z, 2);
          const win = await bot.openContainer(chestBlk);
          try {
            for (const [item, qty] of wanted) {
              const match = win.containerItems().find((ci) => ci.name === item);
              if (!match) continue;
              const take = Math.min(qty, match.count);
              if (take > 0) await win.withdraw(match.type, null, take);
            }
            this.updateChestFromWindow(chestBlk.position, win, chestEntry.label);
          } finally {
            win.close();
          }
        } catch {
          // skip unreachable chest
        }
      }
      materialCheck = this.checkAvailableMaterials(bot, blueprintId, skipBlocks);
    }

    const previewBlocks = this.setPreview(blueprintId, buildOrigin, options);

    let placedCount = 0;
    let skippedAlreadyPresent = 0;
    const failures: Array<{ x: number; y: number; z: number; reason: string }> = [];

    let lastPreviewEmit = 0;

    for (let i = 0; i < previewBlocks.length; i++) {
      if (this.cancelled) break;
      const step = previewBlocks[i];
      const existing = bot.blockAt(new Vec3(step.x, step.y, step.z));

      if (existing && existing.name === step.blockName) {
        step.status = 'placed';
        skippedAlreadyPresent++;
        continue;
      }

      try {
        onProgress?.(i, previewBlocks.length, `Placing ${step.blockName} at (${step.x}, ${step.y}, ${step.z})`);
        await this.placeSingleBlock(bot, pathfinder, step.x, step.y, step.z, step.blockName);
        step.status = 'placed';
        placedCount++;
        await new Promise((resolve) => setTimeout(resolve, 90));
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        step.status = reason.includes('Insufficient material') ? 'missing_material' : 'failed';
        failures.push({ x: step.x, y: step.y, z: step.z, reason });
        logger.warn('Builder', `Block placement failed at (${step.x},${step.y},${step.z}): ${reason}`);
      }

      const now = Date.now();
      if (now - lastPreviewEmit >= 200 || i === previewBlocks.length - 1) {
        lastPreviewEmit = now;
        eventBus.emitWs({ type: 'build_preview', payload: this.previewState });
      }
    }

    eventBus.emitWs({ type: 'build_preview', payload: this.previewState });

    return {
      blueprintId: bp.id,
      blueprintName: bp.name,
      origin: buildOrigin,
      totalBlocks: previewBlocks.length,
      placedCount,
      skippedAlreadyPresent,
      skippedByFilter,
      failedCount: failures.length,
      missingMaterials: materialCheck.missing,
      failures: failures.slice(0, 20),
    };
  }

  async findOrCreateStashChest(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    automation: AutomationEngine,
    restrictedZones?: RestrictedZoneManager,
    anchorPos?: Vec3Dto
  ): Promise<any> {
    const mcData = minecraftData(bot.version || '1.20.1');
    const chestIds = ['chest', 'trapped_chest', 'barrel']
      .map((n) => mcData?.blocksByName[n]?.id)
      .filter((id): id is number => typeof id === 'number');

    // 1. Prefer remembered chest if still present
    for (const entry of this.listChestMemory()) {
      const blk = bot.blockAt(new Vec3(entry.x, entry.y, entry.z));
      if (blk && (blk.name === 'chest' || blk.name === 'trapped_chest' || blk.name === 'barrel')) {
        return blk;
      }
    }

    // 2. Otherwise use any observed nearby chest within 24 blocks
    if (chestIds.length > 0) {
      const nearby = bot.findBlock({ matching: chestIds, maxDistance: 24 });
      if (nearby) return nearby;
    }

    // 3. No chest found -> craft one (chop tree + make planks if needed) and place it
    let chestItem = bot.inventory.items().find((i) => i.name === 'chest');
    if (!chestItem) {
      await this.ensureCraftingTable(bot, pathfinder, inventory, automation, restrictedZones, anchorPos).catch(() => false);
      try {
        await inventory.craftItem(bot, pathfinder, 'chest', 1);
      } catch {
        // Ensure at least 8 planks for chest
        const plankCount = bot.inventory.items().filter((i) => i.name.endsWith('_planks')).reduce((s, i) => s + i.count, 0);
        if (plankCount < 8) {
          const logCount = bot.inventory.items().filter((i) => i.name.endsWith('_log') || i.name.endsWith('_stem')).reduce((s, i) => s + i.count, 0);
          if (logCount < 2) {
            await automation.chopTrees(bot, pathfinder, inventory, 3, (p) => restrictedZones?.isRestricted(p) ?? false);
          }
          const anyLog = bot.inventory.items().find((i) => i.name.endsWith('_log') || i.name.endsWith('_stem'));
          if (anyLog) {
            const plankName = anyLog.name.replace(/_(log|stem)$/, '_planks');
            await inventory.craftItem(bot, pathfinder, plankName, 8 - plankCount).catch(() => undefined);
          }
        }
        await inventory.craftItem(bot, pathfinder, 'chest', 1);
      }
      chestItem = bot.inventory.items().find((i) => i.name === 'chest');
    }

    if (!chestItem) {
      throw new Error('Could not find or craft a chest for surplus materials');
    }

    const base = anchorPos
      ? new Vec3(Math.floor(anchorPos.x), Math.floor(anchorPos.y), Math.floor(anchorPos.z))
      : bot.entity.position.floored();

    const offsets: Array<[number, number, number]> = [
      [2, 0, 0],
      [-2, 0, 0],
      [0, 0, 2],
      [0, 0, -2],
      [2, 0, 2],
      [-2, 0, -2],
      [1, 0, 1],
    ];

    for (const [dx, dy, dz] of offsets) {
      const pos = base.offset(dx, dy, dz);
      if (restrictedZones?.isRestricted(pos)) continue;
      const target = bot.blockAt(pos);
      const below = bot.blockAt(pos.offset(0, -1, 0));
      if (target && target.name === 'air' && below && below.boundingBox === 'block') {
        const placed = await this.placeSingleBlock(bot, pathfinder, pos.x, pos.y, pos.z, 'chest');
        if (placed) {
          const placedBlk = bot.blockAt(pos);
          if (placedBlk) return placedBlk;
        }
      }
    }

    throw new Error('Found no free solid spot near bot to place surplus chest');
  }

  async ensureCraftingTable(
    bot: Bot,
    pathfinder: PathfindingEngine,
    inventory: InventoryManager,
    automation: AutomationEngine,
    restrictedZones?: RestrictedZoneManager,
    anchorPos?: Vec3Dto
  ): Promise<boolean> {
    const mcData = minecraftData(bot.version || '1.20.1');
    const tableId = mcData?.blocksByName['crafting_table']?.id;
    if (tableId !== undefined) {
      const existing = bot.findBlock({ matching: tableId, maxDistance: 32 });
      if (existing) return true;
    }

    // Craft crafting_table if we don't have one in inventory
    let tableItem = bot.inventory.items().find((i) => i.name === 'crafting_table');
    if (!tableItem) {
      const totalPlanks = bot.inventory.items().filter((i) => i.name.endsWith('_planks')).reduce((s, i) => s + i.count, 0);
      if (totalPlanks < 4) {
        let logItem = bot.inventory.items().find((i) => i.name.endsWith('_log') || i.name.endsWith('_stem'));
        if (!logItem) {
          await automation
            .chopTrees(bot, pathfinder, inventory, 2, (p) => restrictedZones?.isRestricted(p) ?? false)
            .catch(() => undefined);
          logItem = bot.inventory.items().find((i) => i.name.endsWith('_log') || i.name.endsWith('_stem'));
        }
        if (logItem) {
          const plankName = logItem.name.replace(/_(log|stem)$/, '_planks');
          await inventory.craftItem(bot, pathfinder, plankName, 4).catch(() => undefined);
        }
      }
      await inventory.craftItem(bot, pathfinder, 'crafting_table', 1).catch(() => undefined);
      tableItem = bot.inventory.items().find((i) => i.name === 'crafting_table');
    }

    if (!tableItem) return false;

    const base = anchorPos
      ? new Vec3(Math.floor(anchorPos.x), Math.floor(anchorPos.y), Math.floor(anchorPos.z))
      : bot.entity.position.floored();
    const offsets: Array<[number, number, number]> = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
      [2, 0, 0],
      [0, 0, 2],
      [1, 0, 1],
    ];
    for (const [dx, dy, dz] of offsets) {
      const pos = base.offset(dx, dy, dz);
      if (restrictedZones?.isRestricted(pos)) continue;
      const target = bot.blockAt(pos);
      const below = bot.blockAt(pos.offset(0, -1, 0));
      if (target && target.name === 'air' && below && below.boundingBox === 'block') {
        const placed = await this.placeSingleBlock(bot, pathfinder, pos.x, pos.y, pos.z, 'crafting_table').catch(() => false);
        if (placed) return true;
      }
    }
    return false;
  }
}
