import React, { useState } from 'react';
import { Backpack, Shield, Swords, Utensils, PackagePlus, Archive, Hammer, Trash2 } from 'lucide-react';
import type { InventoryItem } from '../../shared/types/index.ts';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';

export const InventoryPanel: React.FC = () => {
  const inventory = useMineAIStore((s) => s.inventory);
  const telemetry = useMineAIStore((s) => s.telemetry);

  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [craftName, setCraftName] = useState('oak_planks');
  const [craftCount, setCraftCount] = useState('4');
  const [chestItem, setChestItem] = useState('cobblestone');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const runAction = async (payload: Record<string, unknown>, label: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch('/api/inventory/action', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setStatusMsg(`${label}: ${JSON.stringify(res.data)}`);
    } catch (err) {
      setStatusMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  // Slots 9..35 main bag, 36..44 hotbar
  const mainSlots = Array.from({ length: 27 }, (_, i) => ({
    slotIndex: 9 + i,
    item: inventory.slots[9 + i] ?? null,
  }));
  const hotbarSlots = Array.from({ length: 9 }, (_, i) => ({
    slotIndex: 36 + i,
    isActive: inventory.quickBarSlot === i,
    item: inventory.slots[36 + i] ?? null,
  }));

  const armorSlots: Array<{ label: string; item: InventoryItem | null }> = [
    { label: 'Helmet', item: inventory.helmet },
    { label: 'Chest', item: inventory.chestplate },
    { label: 'Legs', item: inventory.leggings },
    { label: 'Boots', item: inventory.boots },
    { label: 'Offhand', item: inventory.offhand },
  ];

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#E6E8EB] flex items-center gap-2">
            <Backpack className="w-4 h-4 text-[var(--accent)]" />
            Inventory Management
          </h2>
          <p className="text-xs text-[#9CA3AF] mt-0.5 font-mono tabular-nums">
            Total Items: {inventory.totalItems} · Free Slots: {inventory.emptySlots}/36 · Held: {telemetry.heldItem?.displayName || 'Empty'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            disabled={busy}
            onClick={() => runAction({ action: 'equip_best_armor' }, 'Equip Best Armor')}
            className="px-3 py-1.5 rounded text-xs font-medium bg-[#1C2128] border border-[#2D3540] hover:border-[var(--accent)] text-[#E6E8EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5 text-[var(--accent)]" />
            Equip Best Armor
          </button>
          <button
            disabled={busy}
            onClick={() => runAction({ action: 'equip_best_weapon' }, 'Equip Sword')}
            className="px-3 py-1.5 rounded text-xs font-medium bg-[#1C2128] border border-[#2D3540] hover:border-[#F97316] text-[#E6E8EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Swords className="w-3.5 h-3.5 text-[#F97316]" />
            Equip Sword
          </button>
          <button
            disabled={busy}
            onClick={() => runAction({ action: 'eat' }, 'Eat Food')}
            className="px-3 py-1.5 rounded text-xs font-medium bg-[#1C2128] border border-[#2D3540] hover:border-[var(--accent)] text-[#E6E8EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Utensils className="w-3.5 h-3.5 text-[var(--accent)]" />
            Eat Food
          </button>
          <button
            disabled={busy}
            onClick={() => runAction({ action: 'collect' }, 'Collect Drops')}
            className="px-3 py-1.5 rounded text-xs font-medium bg-[#1C2128] border border-[#2D3540] hover:border-[var(--accent)] text-[#E6E8EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <PackagePlus className="w-3.5 h-3.5 text-[#F97316]" />
            Collect Nearby Items
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="bg-[#181C21] border border-[var(--border-subtle)] rounded px-3 py-2 text-xs font-mono text-[#E6E8EB]">
          {statusMsg}
        </div>
      )}

      {/* Armor & Offhand Row */}
      <div className="grid grid-cols-5 gap-2.5">
        {armorSlots.map((a) => (
          <div
            key={a.label}
            className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md px-3 py-2.5 flex flex-col justify-between min-h-[68px]"
          >
            <span className="text-[11px] text-[#7D8590]">{a.label}</span>
            <span className="text-xs font-mono text-[#E6E8EB] truncate mt-1">
              {a.item ? a.item.displayName : 'Empty'}
            </span>
          </div>
        ))}
      </div>

      {/* Main Bag + Hotbar */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
        <div>
          <div className="text-xs text-[#9CA3AF] mb-2">Main Storage (Slots 9–35)</div>
          <div className="grid grid-cols-9 gap-1.5">
            {mainSlots.map(({ slotIndex, item }) => (
              <button
                key={slotIndex}
                onClick={() => setSelectedItem(item)}
                className={`h-14 rounded border p-1.5 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  selectedItem?.slot === slotIndex
                    ? 'bg-[var(--accent)]/15 border-[var(--accent)]'
                    : item
                    ? 'bg-[var(--bg-elevated)] border-[#2C333C] hover:border-[#4B5563]'
                    : 'bg-[var(--bg-inset)] border-[#20242A]'
                }`}
              >
                <span className="text-[10px] font-mono text-[#9CA3AF] leading-tight line-clamp-2 break-all">
                  {item ? item.name.replace(/_/g, ' ') : ''}
                </span>
                <div className="flex items-center justify-between w-full">
                  <span className="text-[9px] font-mono text-[#4B5563]">{slotIndex}</span>
                  {item && (
                    <span className="text-[11px] font-mono font-semibold text-[var(--accent)] tabular-nums">
                      {item.count}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="pt-3 border-t border-[var(--border-subtle)]">
          <div className="text-xs text-[#9CA3AF] mb-2">Hotbar (Slots 36–44)</div>
          <div className="grid grid-cols-9 gap-1.5">
            {hotbarSlots.map(({ slotIndex, isActive, item }) => (
              <button
                key={slotIndex}
                onClick={() => setSelectedItem(item)}
                className={`h-14 rounded border p-1.5 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#F97316]/15 border-[#F97316]'
                    : selectedItem?.slot === slotIndex
                    ? 'bg-[var(--accent)]/15 border-[var(--accent)]'
                    : item
                    ? 'bg-[var(--bg-elevated)] border-[#2C333C] hover:border-[#4B5563]'
                    : 'bg-[var(--bg-inset)] border-[#20242A]'
                }`}
              >
                <span className="text-[10px] font-mono text-[#E6E8EB] leading-tight line-clamp-2 break-all">
                  {item ? item.name.replace(/_/g, ' ') : ''}
                </span>
                <div className="flex items-center justify-between w-full">
                  <span className="text-[9px] font-mono text-[#6B7280]">{slotIndex - 35}</span>
                  {item && (
                    <span className="text-[11px] font-mono font-semibold text-[#F97316] tabular-nums">
                      {item.count}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>

        {selectedItem && (
          <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              <span className="font-semibold text-[#E6E8EB]">{selectedItem.displayName}</span>
              <span className="text-[#7D8590] font-mono ml-2">
                ({selectedItem.name}) · Qty {selectedItem.count} · Slot {selectedItem.slot}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                disabled={busy}
                onClick={() => runAction({ action: 'equip', itemName: selectedItem.name, destination: 'hand' }, 'Hold Item')}
                className="px-3 py-1.5 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                Hold in Hand
              </button>
              <button
                disabled={busy}
                onClick={() => runAction({ action: 'drop', itemName: selectedItem.name, count: 1 }, 'Drop 1')}
                className="px-3 py-1.5 rounded text-xs font-medium bg-[#232830] text-[#E6E8EB] hover:bg-[#2E3540] cursor-pointer"
              >
                Drop 1
              </button>
              <button
                disabled={busy}
                onClick={() => runAction({ action: 'drop', itemName: selectedItem.name }, 'Drop Stack')}
                className="px-3 py-1.5 rounded text-xs font-medium bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/40 hover:bg-[#EF4444]/25 flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Drop All
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Crafting & Chest Storage */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
            <Hammer className="w-4 h-4 text-[var(--accent)]" />
            Automated Crafting
          </h3>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={craftName}
              onChange={(e) => setCraftName(e.target.value)}
              placeholder="Item name (e.g. stick, torch, iron_pickaxe)"
              className="flex-1 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
            />
            <input
              type="number"
              min={1}
              max={64}
              value={craftCount}
              onChange={(e) => setCraftCount(e.target.value)}
              className="w-16 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2 py-1.5 text-xs font-mono text-[#E6E8EB]"
            />
            <button
              disabled={busy}
              onClick={() => runAction({ action: 'craft', itemName: craftName, count: Number(craftCount) }, 'Craft')}
              className="px-3 py-1.5 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Craft
            </button>
          </div>
        </div>

        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
            <Archive className="w-4 h-4 text-[#F97316]" />
            Nearest Chest Operations
          </h3>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={chestItem}
              onChange={(e) => setChestItem(e.target.value)}
              placeholder="Item name (e.g. cobblestone, iron_ore)"
              className="flex-1 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
            />
            <button
              disabled={busy}
              onClick={() => runAction({ action: 'deposit', itemName: chestItem, count: 64 }, 'Deposit')}
              className="px-3 py-1.5 rounded text-xs font-medium bg-[#F97316] text-[var(--accent-contrast)] hover:bg-[#EA580C] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Deposit
            </button>
            <button
              disabled={busy}
              onClick={() => runAction({ action: 'withdraw', itemName: chestItem, count: 16 }, 'Withdraw')}
              className="px-3 py-1.5 rounded text-xs font-medium bg-[#232830] text-[#E6E8EB] hover:bg-[#2F3641] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Withdraw
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
