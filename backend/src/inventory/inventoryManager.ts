import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import type { InventoryItem, InventorySnapshot } from '../../../shared/types/index.ts';
import { ItemMapping } from '../version/itemMapping.ts';
import { ProtocolAdapter } from '../version/protocolAdapter.ts';
import { PathfindingEngine } from '../pathfinding/pathfindingEngine.ts';
import { logger } from '../utils/logger.ts';

function toInventoryItem(item: any): InventoryItem | null {
  if (!item) return null;
  return {
    slot: item.slot ?? -1,
    type: item.type,
    name: item.name,
    displayName: item.displayName || item.name,
    count: item.count,
    stackSize: item.stackSize ?? 64,
    durabilityUsed: item.durabilityUsed,
    maxDurability: item.maxDurability,
    enchants: Array.isArray(item.enchants) ? item.enchants : undefined,
  };
}

export class InventoryManager {
  getSnapshot(bot: Bot | null): InventorySnapshot {
    if (!bot || !bot.inventory) {
      return {
        slots: Array(46).fill(null),
        quickBarSlot: 0,
        helmet: null,
        chestplate: null,
        leggings: null,
        boots: null,
        offhand: null,
        emptySlots: 36,
        totalItems: 0,
      };
    }

    const adapter = new ProtocolAdapter(bot.version || '1.20.1');
    const rawSlots = bot.inventory.slots || [];
    const slots = rawSlots.map((s) => toInventoryItem(s));

    let totalItems = 0;
    let emptySlots = 0;
    for (let i = adapter.slotLayout.inventoryStart; i <= adapter.slotLayout.inventoryEnd; i++) {
      const it = slots[i];
      if (it) totalItems += it.count;
      else emptySlots++;
    }

    return {
      slots,
      quickBarSlot: bot.quickBarSlot ?? 0,
      helmet: slots[adapter.slotLayout.helmet] ?? null,
      chestplate: slots[adapter.slotLayout.chestplate] ?? null,
      leggings: slots[adapter.slotLayout.leggings] ?? null,
      boots: slots[adapter.slotLayout.boots] ?? null,
      offhand: adapter.slotLayout.offhand !== null ? (slots[adapter.slotLayout.offhand] ?? null) : null,
      emptySlots,
      totalItems,
    };
  }

  countItem(bot: Bot, itemName: string): number {
    const clean = itemName.replace(/^minecraft:/, '').toLowerCase();
    return bot.inventory
      .items()
      .filter((i) => i.name.toLowerCase() === clean || i.name.toLowerCase().includes(clean))
      .reduce((acc, i) => acc + i.count, 0);
  }

  async equipItem(
    bot: Bot,
    itemName: string,
    destination: 'hand' | 'head' | 'torso' | 'legs' | 'feet' | 'off-hand' = 'hand'
  ): Promise<InventoryItem> {
    const clean = itemName.replace(/^minecraft:/, '').toLowerCase();
    const item = bot.inventory
      .items()
      .find((i) => i.name.toLowerCase() === clean || i.name.toLowerCase().includes(clean));
    if (!item) {
      throw new Error(`Item "${itemName}" not found in bot inventory`);
    }

    const adapter = new ProtocolAdapter(bot.version || '1.20.1');
    if (destination === 'off-hand' && !adapter.hasOffhand) {
      throw new Error(`Off-hand slot is not supported in Minecraft ${bot.version}`);
    }

    await bot.equip(item, destination);
    return toInventoryItem(item)!;
  }

  async unequipItem(bot: Bot, destination: 'hand' | 'head' | 'torso' | 'legs' | 'feet' | 'off-hand' = 'hand'): Promise<void> {
    await bot.unequip(destination);
  }

  async equipBestArmor(bot: Bot): Promise<{ equipped: string[] }> {
    const mapper = new ItemMapping(bot.version || '1.20.1');
    const bestBySlot: Record<'head' | 'torso' | 'legs' | 'feet', { item: any; score: number } | null> = {
      head: null,
      torso: null,
      legs: null,
      feet: null,
    };

    for (const item of bot.inventory.items()) {
      const { slot, score } = mapper.getArmorScore(item.name);
      if (slot && score > (bestBySlot[slot]?.score ?? 0)) {
        bestBySlot[slot] = { item, score };
      }
    }

    const equipped: string[] = [];
    for (const [slot, candidate] of Object.entries(bestBySlot) as Array<
      ['head' | 'torso' | 'legs' | 'feet', { item: any; score: number } | null]
    >) {
      if (!candidate) continue;
      try {
        await bot.equip(candidate.item, slot);
        equipped.push(`${slot}:${candidate.item.name}`);
      } catch (err) {
        logger.debug('Inventory', `Could not equip ${candidate.item.name} to ${slot}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { equipped };
  }

  async equipBestWeapon(bot: Bot, preference: 'sword' | 'axe' | 'any' = 'sword'): Promise<string | null> {
    const mapper = new ItemMapping(bot.version || '1.20.1');
    let best: { item: any; score: number } | null = null;
    for (const item of bot.inventory.items()) {
      const score = mapper.getWeaponScore(item.name, preference);
      if (score > (best?.score ?? 0)) {
        best = { item, score };
      }
    }
    if (!best) return null;
    await bot.equip(best.item, 'hand');
    return best.item.name;
  }

  async eatBestFood(bot: Bot): Promise<{ ate: boolean; itemName: string | null }> {
    const mapper = new ItemMapping(bot.version || '1.20.1');
    const foodItem = bot.inventory.items().find((i) => mapper.isFood(i.name));
    if (!foodItem) {
      return { ate: false, itemName: null };
    }
    await bot.equip(foodItem, 'hand');
    await bot.consume();
    return { ate: true, itemName: foodItem.name };
  }

  async dropItem(bot: Bot, itemName: string, count?: number): Promise<{ dropped: number; itemName: string }> {
    const clean = itemName.replace(/^minecraft:/, '').toLowerCase();
    const item = bot.inventory
      .items()
      .find((i) => i.name.toLowerCase() === clean || i.name.toLowerCase().includes(clean));
    if (!item) {
      throw new Error(`Item "${itemName}" not found in inventory`);
    }
    const qty = count ? Math.min(count, item.count) : item.count;
    await bot.toss(item.type, null, qty);
    return { dropped: qty, itemName: item.name };
  }

  async moveSlot(bot: Bot, fromSlot: number, toSlot: number): Promise<void> {
    await bot.moveSlotItem(fromSlot, toSlot);
  }

  async collectNearbyItems(bot: Bot, pathfinder: PathfindingEngine, maxDistance = 16): Promise<{ collectedTargets: number }> {
    const dropped = Object.values(bot.entities)
      .filter((e) => e && (e.name === 'item' || (e.type === 'object' && e.displayName?.toLowerCase().includes('item'))))
      .filter((e) => e.position.distanceTo(bot.entity.position) <= maxDistance && !pathfinder.isPoseRestricted(e.position))
      .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));

    let visited = 0;
    for (const itemEnt of dropped.slice(0, 8)) {
      try {
        await pathfinder.gotoCoordinates(itemEnt.position.x, itemEnt.position.y, itemEnt.position.z, 1);
        visited++;
      } catch {
        // Skip unreachable drops
      }
    }
    return { collectedTargets: visited };
  }

  async depositToNearestChest(
    bot: Bot,
    pathfinder: PathfindingEngine,
    itemName: string,
    count = 64
  ): Promise<{ deposited: number; itemName: string }> {
    const mcData = minecraftData(bot.version);
    const chestIds = ['chest', 'trapped_chest', 'barrel']
      .map((n) => mcData?.blocksByName[n]?.id)
      .filter((id): id is number => typeof id === 'number');

    const chestBlock = bot.findBlock({
      matching: chestIds,
      maxDistance: 32,
      useExtraInfo: (b) => !pathfinder.isRestricted(b.position),
    });
    if (!chestBlock) {
      throw new Error('No unrestricted chest observed within 32 blocks');
    }

    await pathfinder.gotoCoordinates(chestBlock.position.x, chestBlock.position.y, chestBlock.position.z, 2);
    const container = await bot.openContainer(chestBlock);
    try {
      const clean = itemName.replace(/^minecraft:/, '').toLowerCase();
      const target = bot.inventory
        .items()
        .find((i) => i.name.toLowerCase() === clean || i.name.toLowerCase().includes(clean));
      if (!target) {
        throw new Error(`No "${itemName}" found in inventory to deposit`);
      }
      const qty = Math.min(count, target.count);
      await container.deposit(target.type, null, qty);
      return { deposited: qty, itemName: target.name };
    } finally {
      container.close();
    }
  }

  async withdrawFromNearestChest(
    bot: Bot,
    pathfinder: PathfindingEngine,
    itemName: string,
    count = 16
  ): Promise<{ withdrawn: number; itemName: string }> {
    const mcData = minecraftData(bot.version);
    const chestIds = ['chest', 'trapped_chest', 'barrel']
      .map((n) => mcData?.blocksByName[n]?.id)
      .filter((id): id is number => typeof id === 'number');

    const chestBlock = bot.findBlock({
      matching: chestIds,
      maxDistance: 32,
      useExtraInfo: (b) => !pathfinder.isRestricted(b.position),
    });
    if (!chestBlock) {
      throw new Error('No unrestricted chest observed within 32 blocks');
    }

    await pathfinder.gotoCoordinates(chestBlock.position.x, chestBlock.position.y, chestBlock.position.z, 2);
    const container = await bot.openContainer(chestBlock);
    try {
      const clean = itemName.replace(/^minecraft:/, '').toLowerCase();
      const target = container
        .containerItems()
        .find((i) => i.name.toLowerCase() === clean || i.name.toLowerCase().includes(clean));
      if (!target) {
        throw new Error(`Item "${itemName}" not found in chest`);
      }
      const qty = Math.min(count, target.count);
      await container.withdraw(target.type, null, qty);
      return { withdrawn: qty, itemName: target.name };
    } finally {
      container.close();
    }
  }

  async craftItem(bot: Bot, pathfinder: PathfindingEngine, itemName: string, count = 1): Promise<{ crafted: number; itemName: string }> {
    const mcData = minecraftData(bot.version);
    const mapper = new ItemMapping(bot.version);
    const itemId = mapper.resolveItemId(itemName);
    if (itemId === null) {
      throw new Error(`Unknown item "${itemName}" for Minecraft ${bot.version}`);
    }

    let recipes = bot.recipesFor(itemId, null, 1, null);
    let craftingTableBlock: any = null;

    if (!recipes || recipes.length === 0) {
      const tableId = mcData?.blocksByName['crafting_table']?.id;
      if (tableId !== undefined) {
        craftingTableBlock = bot.findBlock({
          matching: tableId,
          maxDistance: 32,
          useExtraInfo: (b) => !pathfinder.isRestricted(b.position),
        });
        if (craftingTableBlock) {
          await pathfinder.gotoCoordinates(
            craftingTableBlock.position.x,
            craftingTableBlock.position.y,
            craftingTableBlock.position.z,
            2
          );
          recipes = bot.recipesFor(itemId, null, 1, craftingTableBlock);
        }
      }
    }

    if (!recipes || recipes.length === 0) {
      throw new Error(`No craftable recipe available for "${itemName}" (missing ingredients or crafting table)`);
    }

    const recipe = recipes[0];
    const perCraftYield = Math.max(1, Number(recipe?.result?.count ?? 1));
    const craftTimes = Math.max(1, Math.ceil(count / perCraftYield));

    await bot.craft(recipe, craftTimes, craftingTableBlock);
    return { crafted: craftTimes * perCraftYield, itemName };
  }
}
