import React, { useState } from 'react';
import { X, Sparkles, Flame, Hammer, Grid3X3 } from 'lucide-react';
import type { InventoryItem, OpenContainerState } from '../../shared/types/index.ts';
import { sendWsControl } from '../services/api.ts';

function getItemFallbackColor(name: string): string {
  const clean = name.replace(/^minecraft:/, '');
  if (clean.includes('diamond')) return '#38bdf8';
  if (clean.includes('gold')) return '#facc15';
  if (clean.includes('iron')) return '#cbd5e1';
  if (clean.includes('stone') || clean.includes('cobble')) return '#94a3b8';
  if (clean.includes('wood') || clean.includes('oak') || clean.includes('plank') || clean.includes('stick')) return '#c28b4e';
  if (clean.includes('grass') || clean.includes('leaf') || clean.includes('leaves') || clean.includes('emerald')) return '#4ade80';
  if (clean.includes('apple') || clean.includes('beef') || clean.includes('pork') || clean.includes('red') || clean.includes('torch')) return '#f87171';
  if (clean.includes('bed')) return '#fbbf24';
  return '#e2e8f0';
}

function getItemShort(name: string): string {
  const clean = name.replace(/^minecraft:/, '');
  const parts = clean.split('_');
  if (parts.length >= 2) {
    return `${parts[0].slice(0, 2)}${parts[parts.length - 1].slice(0, 2)}`.toUpperCase();
  }
  return clean.slice(0, 4).toUpperCase();
}

const PixelHeart: React.FC<{ state: 'full' | 'half' | 'empty' }> = ({ state }) => (
  <svg viewBox="0 0 9 9" className="w-[15px] h-[15px] -mr-[1px]" shapeRendering="crispEdges">
    <path
      d="M1 1h2v1h1v1h1V2h1V1h2v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1z"
      fill="#18181b"
    />
    <path
      d="M1 2h2v1h1v1h1V3h1V2h2v3H7v1H6v1H5v1H4V7H3V6H2V5H1z"
      fill="#27272a"
    />
    {state !== 'empty' && (
      <path
        d={
          state === 'full'
            ? 'M1 2h2v1h1v1h1V3h1V2h2v3H7v1H6v1H5v1H4V7H3V6H2V5H1z'
            : 'M1 2h2v1h1v5H4V7H3V6H2V5H1z'
        }
        fill="#dc2626"
      />
    )}
    {state !== 'empty' && <rect x="2" y="3" width="1" height="1" fill="#fca5a5" />}
  </svg>
);

const PixelFood: React.FC<{ state: 'full' | 'half' | 'empty' }> = ({ state }) => (
  <svg viewBox="0 0 9 9" className="w-[15px] h-[15px] -ml-[1px]" shapeRendering="crispEdges">
    <path d="M4 1h3v1h1v3H7v1H5v1H3v1H1V6h1V4h1V2h1z" fill="#18181b" />
    <path d="M4 2h3v3H6v1H4V5H3V3h1z" fill={state === 'empty' ? '#27272a' : '#b45309'} />
    {state === 'full' && (
      <>
        <path d="M4 2h2v2H4z" fill="#d97706" />
        <rect x="4" y="2" width="1" height="1" fill="#fcd34d" />
      </>
    )}
    {state === 'half' && <path d="M5 2h2v3H5z" fill="#d97706" />}
    <rect x="1" y="6" width="2" height="2" fill="#e5e7eb" />
  </svg>
);

const PixelArmor: React.FC<{ state: 'full' | 'half' | 'empty' }> = ({ state }) => (
  <svg viewBox="0 0 9 9" className="w-[15px] h-[15px] -mr-[1px]" shapeRendering="crispEdges">
    <path d="M1 1h2v1h3V1h2v3H7v4H2V4H1z" fill="#18181b" />
    <path d="M2 2h1v1h3V2h1v2H6v3H3V4H2z" fill={state === 'empty' ? '#27272a' : '#94a3b8'} />
    {state === 'full' && <path d="M2 2h1v2H2zm1 1h3v4H3z" fill="#e2e8f0" />}
    {state === 'half' && <path d="M2 2h1v2H2zm1 1h1v4H3z" fill="#e2e8f0" />}
  </svg>
);

const ItemIcon: React.FC<{
  item: InventoryItem;
  itemTextures: Record<string, string>;
  sizeClass?: string;
}> = ({ item, itemTextures, sizeClass = 'w-7 h-7' }) => {
  const clean = item.name.replace(/^minecraft:/, '');
  const iconUrl = itemTextures[clean];
  const durabilityPct =
    item.maxDurability && item.durabilityUsed !== undefined && item.durabilityUsed > 0
      ? Math.max(0, Math.min(100, ((item.maxDurability - item.durabilityUsed) / item.maxDurability) * 100))
      : null;

  return (
    <>
      {iconUrl ? (
        <img
          src={iconUrl}
          alt={item.name}
          className={`${sizeClass} object-contain pointer-events-none`}
          style={{ imageRendering: 'pixelated' }}
        />
      ) : (
        <span
          className="w-6 h-6 rounded-xs border border-black/40 flex items-center justify-center text-[8px] font-mono font-bold text-[#0D1114] pointer-events-none"
          style={{ backgroundColor: getItemFallbackColor(item.name) }}
        >
          {getItemShort(item.name)}
        </span>
      )}
      {item.count > 1 && (
        <span className="absolute bottom-0.5 right-1 text-[11px] font-mono font-bold text-white drop-shadow-[1px_1px_0_#000] leading-none pointer-events-none">
          {item.count}
        </span>
      )}
      {durabilityPct !== null && (
        <div className="absolute bottom-0.5 left-1 right-1 h-[2px] bg-black/90 pointer-events-none">
          <div
            className="h-full"
            style={{
              width: `${durabilityPct}%`,
              backgroundColor: durabilityPct > 50 ? '#22c55e' : durabilityPct > 20 ? '#eab308' : '#ef4444',
            }}
          />
        </div>
      )}
    </>
  );
};

export const MinecraftHud: React.FC<{
  hp: number;
  food: number;
  armorPoints: number;
  xpLevel: number;
  xpPct: number;
  hotbarSlots: Array<InventoryItem | null>;
  activeSlot: number;
  itemTextures: Record<string, string>;
  crosshairLabel: string | null;
}> = ({
  hp,
  food,
  armorPoints,
  xpLevel,
  xpPct,
  hotbarSlots,
  activeSlot,
  itemTextures,
  crosshairLabel,
}) => {
  const activeHeldItem = hotbarSlots[activeSlot];

  return (
    <div className="absolute bottom-14 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 pointer-events-auto">
      {crosshairLabel && (
        <div className="px-2 py-0.5 rounded bg-black/70 text-[11px] font-mono text-[#E6E8EB]">
          {crosshairLabel}
        </div>
      )}

      {activeHeldItem && (
        <div className="text-[11px] font-mono text-white drop-shadow-[1px_1px_0_#000] leading-none mb-0.5">
          {activeHeldItem.displayName || activeHeldItem.name}
        </div>
      )}

      {/* Armor Bar (when wearing armor) */}
      {armorPoints > 0 && (
        <div className="w-[364px] flex items-center justify-start px-0.5">
          {Array.from({ length: 10 }).map((_, i) => {
            const val = armorPoints - i * 2;
            const state = val >= 2 ? 'full' : val === 1 ? 'half' : 'empty';
            return <PixelArmor key={i} state={state} />;
          })}
        </div>
      )}

      {/* Hearts & Hunger Row */}
      <div className="w-[364px] flex items-center justify-between px-0.5">
        <div className="flex items-center">
          {Array.from({ length: 10 }).map((_, i) => {
            const val = hp - i * 2;
            const state = val >= 2 ? 'full' : val === 1 ? 'half' : 'empty';
            return <PixelHeart key={i} state={state} />;
          })}
        </div>
        <div className="flex items-center">
          {Array.from({ length: 10 }).map((_, i) => {
            const idxFromRight = 9 - i;
            const val = food - idxFromRight * 2;
            const state = val >= 2 ? 'full' : val === 1 ? 'half' : 'empty';
            return <PixelFood key={i} state={state} />;
          })}
        </div>
      </div>

      {/* Minecraft Experience Bar */}
      <div className="relative w-[364px] h-[6px] bg-[#18181b] border border-[#09090b]">
        {xpLevel > 0 && (
          <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 text-xs font-mono font-bold text-[#80ff20] drop-shadow-[1px_1px_0_#000] leading-none">
            {xpLevel}
          </span>
        )}
        <div
          className="h-full bg-[#80ff20] border-t border-[#bbf7d0]"
          style={{ width: `${xpPct}%` }}
        />
      </div>

      {/* Classic Minecraft 9-Slot Hotbar (matching reference HUD) */}
      <div className="flex items-center bg-[#2b2b2b]/90 p-[2px] border-2 border-[#181818] shadow-[0_2px_8px_rgba(0,0,0,0.65)]">
        {hotbarSlots.map((item, idx) => {
          const isSelected = idx === activeSlot;
          return (
            <button
              key={idx}
              onClick={() => sendWsControl({ action: 'hotbar', slot: idx })}
              title={item ? `${item.displayName || item.name} x${item.count}` : `Empty Slot ${idx + 1}`}
              className={`relative w-[38px] h-[38px] flex items-center justify-center cursor-pointer transition-none ${
                isSelected
                  ? 'bg-[#6b6b6b]/85 border-2 border-white z-10 scale-[1.06] shadow-[0_0_0_1px_#181818]'
                  : 'bg-[#4f4f4f]/75 border border-t-[#262626] border-l-[#262626] border-b-[#8b8b8b] border-r-[#8b8b8b] hover:bg-[#606060]/85'
              }`}
            >
              {item && <ItemIcon item={item} itemTextures={itemTextures} />}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const ChestContainerModal: React.FC<{
  container: OpenContainerState;
  itemTextures: Record<string, string>;
}> = ({ container, itemTextures }) => {
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const [quickCraftName, setQuickCraftName] = useState('oak_planks');

  const typeKey = (container.type || '').toLowerCase();
  const containerSlots = container.slots.slice(0, container.inventoryStart);
  const playerMainSlots = container.slots.slice(container.inventoryStart, container.inventoryStart + 27);
  const playerHotbarSlots = container.slots.slice(container.inventoryStart + 27, container.inventoryStart + 36);

  const renderSlot = (
    item: InventoryItem | null,
    windowSlotIdx: number,
    hintLabel: string,
    extraClass = ''
  ) => (
    <button
      key={windowSlotIdx}
      onClick={(e) => {
        sendWsControl({
          action: 'container_click',
          slot: windowSlotIdx,
          mouseButton: 0,
          shift: e.shiftKey,
        });
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        sendWsControl({
          action: 'container_click',
          slot: windowSlotIdx,
          mouseButton: 1,
          shift: e.shiftKey,
        });
      }}
      title={
        item
          ? `${item.displayName || item.name} x${item.count} — ${hintLabel} (Click: pick/place, Right-Click: half/1, Shift+Click: quick move)`
          : `${hintLabel} (Click to place cursor item)`
      }
      className={`relative w-9 h-9 bg-[#8b8b8b] border border-t-[#373737] border-l-[#373737] border-b-[#ffffff] border-r-[#ffffff] hover:bg-[#a3a3a3] flex items-center justify-center cursor-pointer ${extraClass}`}
    >
      {item && <ItemIcon item={item} itemTextures={itemTextures} sizeClass="w-7 h-7" />}
    </button>
  );

  const renderTopSection = () => {
    if (typeKey.includes('crafting')) {
      const output = containerSlots[0] ?? null;
      const grid = containerSlots.slice(1, 10);
      return (
        <div className="mb-3 space-y-2">
          <div className="flex items-center justify-center gap-4 bg-[#b4b4b4] border border-[#737373] p-2.5">
            <div className="grid grid-cols-3 gap-0.5">
              {Array.from({ length: 9 }).map((_, idx) =>
                renderSlot(grid[idx] ?? null, idx + 1, `Crafting Grid ${idx + 1}`)
              )}
            </div>
            <div className="flex flex-col items-center text-[#3f3f3f] px-1">
              <Grid3X3 className="w-4 h-4 mb-0.5" />
              <span className="text-lg font-bold leading-none">→</span>
            </div>
            <div className="flex flex-col items-center">
              {renderSlot(output, 0, 'Craft Output', 'w-11 h-11 ring-1 ring-[#3f3f3f]/40')}
              <span className="text-[9px] font-mono text-[#3f3f3f] mt-0.5">Output</span>
            </div>
          </div>

          {/* Quick-craft bar */}
          <div className="bg-[#b4b4b4] border border-[#737373] p-1.5 flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-mono font-bold text-[#3f3f3f]">Quick Craft:</span>
            {['oak_planks', 'stick', 'crafting_table', 'chest', 'torch', 'furnace'].map((item) => (
              <button
                key={item}
                onClick={() => sendWsControl({ action: 'craft_recipe', itemName: item, count: 1 })}
                className="px-1.5 py-0.5 text-[10px] font-mono bg-[#8b8b8b] hover:bg-[#3f3f3f] hover:text-white text-[#1f1f1f] border border-[#525252] cursor-pointer"
              >
                {item.replace(/_/g, ' ')}
              </button>
            ))}
            <div className="flex items-center gap-1 ml-auto">
              <input
                type="text"
                value={quickCraftName}
                onChange={(e) => setQuickCraftName(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter' && quickCraftName.trim()) {
                    sendWsControl({ action: 'craft_recipe', itemName: quickCraftName.trim(), count: 1 });
                  }
                }}
                placeholder="item_id"
                className="w-24 px-1.5 py-0.5 text-[10px] font-mono bg-[#e5e5e5] text-[#171717] border border-[#525252]"
              />
              <button
                onClick={() => quickCraftName.trim() && sendWsControl({ action: 'craft_recipe', itemName: quickCraftName.trim(), count: 1 })}
                className="px-2 py-0.5 text-[10px] font-mono bg-[#2563eb] hover:bg-[#1d4ed8] text-white cursor-pointer"
              >
                Craft
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (typeKey.includes('enchant')) {
      const targetSlot = containerSlots[0] ?? null;
      const lapisSlot = containerSlots[1] ?? null;
      const enchants = container.enchantments ?? [
        { index: 0, level: -1, expectedEnchant: -1, expectedLevel: -1 },
        { index: 1, level: -1, expectedEnchant: -1, expectedLevel: -1 },
        { index: 2, level: -1, expectedEnchant: -1, expectedLevel: -1 },
      ];
      return (
        <div className="mb-3 bg-[#b4b4b4] border border-[#737373] p-2.5 flex items-center gap-3">
          <div className="flex flex-col items-center gap-1.5">
            <div className="flex items-center gap-1">
              {renderSlot(targetSlot, 0, 'Item to Enchant')}
              {renderSlot(lapisSlot, 1, 'Lapis Lazuli')}
            </div>
            <span className="text-[9px] font-mono text-[#3f3f3f]">Item + Lapis</span>
          </div>
          <div className="flex-1 space-y-1">
            {enchants.map((opt) => {
              const enabled = opt.level > 0;
              return (
                <button
                  key={opt.index}
                  disabled={!enabled}
                  onClick={() => sendWsControl({ action: 'container_enchant', choice: opt.index })}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 text-left border font-mono text-[11px] transition-colors ${
                    enabled
                      ? 'bg-[#6b4f35] hover:bg-[#825f40] border-[#3d2b1a] text-[#fde68a] cursor-pointer'
                      : 'bg-[#7b7b7b] border-[#525252] text-[#d4d4d4] cursor-not-allowed opacity-75'
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3" />
                    {enabled ? `Tier ${opt.index + 1} Enchant` : `Slot ${opt.index + 1} (Place item & lapis)`}
                  </span>
                  <span className="font-bold text-[#80ff20]">
                    {enabled ? `${opt.level} Lvl` : '—'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (typeKey.includes('furnace') || typeKey.includes('smoker')) {
      return (
        <div className="mb-3 bg-[#b4b4b4] border border-[#737373] p-3 flex items-center justify-center gap-4">
          <div className="flex flex-col items-center gap-1">
            {renderSlot(containerSlots[0] ?? null, 0, 'Smelt Input')}
            <Flame className="w-4 h-4 text-[#ea580c]" />
            {renderSlot(containerSlots[1] ?? null, 1, 'Fuel')}
          </div>
          <span className="text-lg font-bold text-[#3f3f3f]">→</span>
          <div className="flex flex-col items-center">
            {renderSlot(containerSlots[2] ?? null, 2, 'Smelted Output', 'w-11 h-11')}
            <span className="text-[9px] font-mono text-[#3f3f3f] mt-0.5">Output</span>
          </div>
        </div>
      );
    }

    if (typeKey.includes('anvil') || typeKey.includes('smithing') || typeKey.includes('grindstone') || typeKey.includes('cartography')) {
      const inputs = containerSlots.slice(0, Math.max(1, containerSlots.length - 1));
      const outIdx = Math.max(0, containerSlots.length - 1);
      return (
        <div className="mb-3 bg-[#b4b4b4] border border-[#737373] p-3 flex items-center justify-center gap-3">
          <Hammer className="w-4 h-4 text-[#3f3f3f]" />
          <div className="flex items-center gap-1.5">
            {inputs.map((item, idx) => renderSlot(item, idx, `Input ${idx + 1}`))}
          </div>
          <span className="text-lg font-bold text-[#3f3f3f]">→</span>
          {renderSlot(containerSlots[outIdx] ?? null, outIdx, 'Result', 'w-11 h-11')}
        </div>
      );
    }

    if (typeKey.includes('stonecutter') || typeKey.includes('loom')) {
      const outIdx = Math.max(0, containerSlots.length - 1);
      return (
        <div className="mb-3 bg-[#b4b4b4] border border-[#737373] p-3 flex items-center justify-center gap-3">
          <div className="flex items-center gap-1.5">
            {containerSlots.slice(0, outIdx).map((item, idx) => renderSlot(item, idx, `Input ${idx + 1}`))}
          </div>
          <span className="text-lg font-bold text-[#3f3f3f]">→</span>
          {renderSlot(containerSlots[outIdx] ?? null, outIdx, 'Result', 'w-11 h-11')}
        </div>
      );
    }

    if (typeKey.includes('brewing')) {
      return (
        <div className="mb-3 bg-[#b4b4b4] border border-[#737373] p-3 flex flex-col items-center gap-2">
          <div className="flex items-center gap-4">
            {renderSlot(containerSlots[4] ?? null, 4, 'Blaze Powder Fuel')}
            {renderSlot(containerSlots[3] ?? null, 3, 'Brewing Ingredient')}
          </div>
          <div className="flex items-center gap-2">
            {renderSlot(containerSlots[0] ?? null, 0, 'Bottle 1')}
            {renderSlot(containerSlots[1] ?? null, 1, 'Bottle 2')}
            {renderSlot(containerSlots[2] ?? null, 2, 'Bottle 3')}
          </div>
        </div>
      );
    }

    if (typeKey.includes('generic_3x3') || containerSlots.length === 9) {
      return (
        <div className="mb-3 flex justify-center">
          <div className="grid grid-cols-3 gap-0.5">
            {containerSlots.map((item, i) => renderSlot(item, i, 'Slot'))}
          </div>
        </div>
      );
    }

    if (typeKey.includes('hopper') || containerSlots.length === 5) {
      return (
        <div className="mb-3 flex justify-center">
          <div className="grid grid-cols-5 gap-0.5">
            {containerSlots.map((item, i) => renderSlot(item, i, 'Hopper Slot'))}
          </div>
        </div>
      );
    }

    // Default 9-column chest / double chest / barrel / shulker / ender chest
    return (
      <div className="grid grid-cols-9 gap-0.5 mb-3">
        {containerSlots.map((item, i) => renderSlot(item, i, 'Container'))}
      </div>
    );
  };

  return (
    <div
      className="absolute inset-0 z-30 flex items-center justify-center bg-black/55"
      onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })}
    >
      <div className="bg-[#c6c6c6] border-2 border-t-[#ffffff] border-l-[#ffffff] border-b-[#555555] border-r-[#555555] p-3 rounded-xs shadow-2xl select-none min-w-[360px]">
        <div className="flex items-center justify-between mb-2 gap-3">
          <span className="text-xs font-mono font-bold text-[#3f3f3f]">
            {container.title || 'Container'} ({containerSlots.filter(Boolean).length}/{containerSlots.length})
          </span>
          <div className="flex items-center gap-2">
            {container.cursorItem && (
              <span className="px-1.5 py-0.5 bg-[#8b8b8b] border border-[#525252] text-[10px] font-mono text-[#171717]">
                Holding: {container.cursorItem.displayName || container.cursorItem.name} x{container.cursorItem.count}
              </span>
            )}
            <span className="text-[10px] font-mono text-[#525252]">Shift+Click: Move</span>
            <button
              onClick={() => sendWsControl({ action: 'container_close' })}
              className="p-0.5 rounded-xs bg-[#a3a3a3] hover:bg-[#ef4444] hover:text-white text-[#262626] cursor-pointer"
              title="Close Container (Esc)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Container-specific Interactive Layout */}
        {renderTopSection()}

        {/* Player Inventory Label */}
        <div className="text-xs font-mono font-bold text-[#3f3f3f] mb-1">Inventory</div>
        <div className="grid grid-cols-9 gap-0.5 mb-1.5">
          {playerMainSlots.map((item, i) => renderSlot(item, container.inventoryStart + i, 'Inventory'))}
        </div>
        <div className="grid grid-cols-9 gap-0.5">
          {playerHotbarSlots.map((item, i) => renderSlot(item, container.inventoryStart + 27 + i, 'Hotbar'))}
        </div>
      </div>

      {/* Floating Held Cursor Item */}
      {container.cursorItem && mousePos && (
        <div
          className="fixed pointer-events-none z-50"
          style={{ left: mousePos.x + 8, top: mousePos.y + 8 }}
        >
          <div className="w-8 h-8 flex items-center justify-center drop-shadow-lg">
            <ItemIcon item={container.cursorItem} itemTextures={itemTextures} sizeClass="w-7 h-7" />
          </div>
        </div>
      )}
    </div>
  );
};
