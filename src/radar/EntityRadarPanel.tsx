import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, Navigation, Swords, Filter, Radar } from 'lucide-react';
import type { EntityCategory } from '../../shared/types/index.ts';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';

const CATEGORY_HEX: Record<EntityCategory, string> = {
  player: '#F97316',
  hostile: '#EF4444',
  passive: '#4ADE80',
  villager: '#10B981',
  item: '#FACC15',
  projectile: '#E5E7EB',
  vehicle: '#94A3B8',
  other: '#9CA3AF',
};

export const EntityRadarPanel: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const telemetry = useMineAIStore((s) => s.telemetry);
  const entities = useMineAIStore((s) => s.entities);
  const selectedEntityId = useMineAIStore((s) => s.selectedEntityId);
  const setSelectedEntityId = useMineAIStore((s) => s.setSelectedEntityId);

  const [filter, setFilter] = useState<EntityCategory | 'all'>('all');
  const [range, setRange] = useState(40);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const filtered = entities.filter((e) => (filter === 'all' ? true : e.category === filter));
  const selectedEntity = entities.find((e) => e.id === selectedEntityId) ?? null;

  // Draw live 2D polar radar
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = canvas.width;
    const cx = size / 2;
    const cy = size / 2;
    const radius = size / 2 - 16;

    ctx.fillStyle = '#111418';
    ctx.fillRect(0, 0, size, size);

    // Concentric range rings
    ctx.strokeStyle = '#252B33';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (radius * i) / 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Crosshairs
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();

    // Cardinal labels
    ctx.fillStyle = '#6B7280';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N (-Z)', cx, 12);
    ctx.fillText('S (+Z)', cx, size - 4);
    ctx.fillText('W', 10, cy + 3);
    ctx.fillText('E', size - 10, cy + 3);

    // Range label
    ctx.fillStyle = '#4B5563';
    ctx.textAlign = 'right';
    ctx.fillText(`${range}m`, size - 8, 14);

    const botPos = telemetry.position;

    // Bot facing cone
    if (telemetry.status === 'connected') {
      const heading = -telemetry.yaw - Math.PI / 2;
      ctx.fillStyle = 'rgba(34, 197, 94, 0.12)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius * 0.45, heading - 0.4, heading + 0.4);
      ctx.closePath();
      ctx.fill();
    }

    // Plot real observed entities relative to bot
    for (const ent of filtered) {
      const dx = ent.position.x - botPos.x;
      const dz = ent.position.z - botPos.z;
      const px = cx + (dx / range) * radius;
      const py = cy + (dz / range) * radius;

      const distFromCenter = Math.hypot(px - cx, py - cy);
      if (distFromCenter > radius) continue;

      const isSel = ent.id === selectedEntityId;
      ctx.fillStyle = CATEGORY_HEX[ent.category] || '#9CA3AF';
      ctx.beginPath();
      ctx.arc(px, py, isSel ? 5.5 : 3.8, 0, Math.PI * 2);
      ctx.fill();

      if (isSel) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, 8.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Bot center marker
    ctx.fillStyle = '#22C55E';
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }, [filtered, telemetry.position, telemetry.yaw, telemetry.status, range, selectedEntityId]);

  const handleFollow = async (entityId: number) => {
    try {
      const res = await apiFetch('/api/pathfinding/follow', {
        method: 'POST',
        body: JSON.stringify({ entityId, distance: 3 }),
      });
      setActionMessage(`Tracking entity #${entityId}: ${JSON.stringify(res.data ?? 'active')}`);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAttack = async (entityId: number) => {
    try {
      const res = await apiFetch('/api/combat/attack', {
        method: 'POST',
        body: JSON.stringify({ entityId }),
      });
      setActionMessage(`Engaged entity #${entityId}: ${JSON.stringify(res.data ?? 'done')}`);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const categories: Array<{ id: EntityCategory | 'all'; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'player', label: 'Players' },
    { id: 'hostile', label: 'Hostile' },
    { id: 'passive', label: 'Passive' },
    { id: 'villager', label: 'Villagers' },
    { id: 'item', label: 'Items' },
  ];

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#E6E8EB] flex items-center gap-2">
            <Radar className="w-4 h-4 text-[var(--accent)]" />
            Entity Radar & Tracking
          </h2>
          <p className="text-xs text-[#9CA3AF] mt-0.5">
            Real-time entities observed within server visibility range · {entities.length} tracked
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Filter className="w-3.5 h-3.5 text-[#7D8590]" />
          <div className="flex items-center bg-[#14171B] border border-[var(--border-subtle)] rounded p-0.5">
            {categories.map((c) => (
              <button
                key={c.id}
                onClick={() => setFilter(c.id)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === c.id ? 'bg-[var(--accent)] text-[var(--accent-contrast)]' : 'text-[#9CA3AF] hover:text-[#E6E8EB]'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {actionMessage && (
        <div className="bg-[#181C21] border border-[var(--border-subtle)] rounded px-3 py-2 text-xs font-mono text-[#F97316]">
          {actionMessage}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[290px_1fr] gap-5 items-start">
        {/* 2D Polar Radar */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 flex flex-col items-center">
          <canvas
            ref={canvasRef}
            width={256}
            height={256}
            className="rounded border border-[var(--border-subtle)]"
          />
          <div className="w-full mt-3 flex items-center justify-between text-xs text-[#9CA3AF]">
            <span>Radar Radius</span>
            <span className="font-mono tabular-nums text-[#E6E8EB]">{range}m</span>
          </div>
          <input
            type="range"
            min={12}
            max={64}
            value={range}
            onChange={(e) => setRange(Number(e.target.value))}
            className="w-full mt-1 accent-[var(--accent)]"
          />

          <div className="w-full grid grid-cols-2 gap-y-1.5 gap-x-2 mt-3 pt-3 border-t border-[var(--border-subtle)] text-[11px] text-[#9CA3AF]">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#F97316]" /> Player
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#EF4444]" /> Hostile
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#4ADE80]" /> Passive
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#10B981]" /> Villager
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#FACC15]" /> Dropped Item
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[var(--accent)]" /> Bot Origin
            </span>
          </div>
        </div>

        {/* Entity Table + Selected Detail */}
        <div className="space-y-4 min-w-0">
          {selectedEntity && (
            <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs text-[#9CA3AF] font-mono">
                  ENTITY #{selectedEntity.id} · {selectedEntity.category.toUpperCase()}
                </div>
                <div className="font-display text-base font-semibold text-[#E6E8EB]">
                  {selectedEntity.displayName}
                </div>
                <div className="text-xs font-mono tabular-nums text-[#9CA3AF] mt-1">
                  Pos ({selectedEntity.position.x}, {selectedEntity.position.y}, {selectedEntity.position.z}) · Dist {selectedEntity.distance}m
                  {selectedEntity.health !== null ? ` · HP ${selectedEntity.health}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleFollow(selectedEntity.id)}
                  className="px-3 py-1.5 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Follow Entity
                </button>
                <button
                  onClick={() => handleAttack(selectedEntity.id)}
                  className="px-3 py-1.5 rounded text-xs font-medium bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/40 hover:bg-[#EF4444]/25 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Swords className="w-3.5 h-3.5" />
                  Engage
                </button>
              </div>
            </div>
          )}

          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-elevated)] text-[#9CA3AF] border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Entity</th>
                    <th className="py-2.5 px-3 font-medium">Category</th>
                    <th className="py-2.5 px-3 font-medium text-right">Distance</th>
                    <th className="py-2.5 px-3 font-medium">Coordinates</th>
                    <th className="py-2.5 px-3 font-medium text-right">HP</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#20252C] font-mono tabular-nums">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center font-sans text-[#7D8590]">
                        {telemetry.status === 'connected'
                          ? 'No observed entities match the current filter.'
                          : 'Connect to a Minecraft server to stream nearby entity radar.'}
                      </td>
                    </tr>
                  ) : (
                    filtered.map((ent) => {
                      const isSel = ent.id === selectedEntityId;
                      return (
                        <tr
                          key={ent.id}
                          onClick={() => setSelectedEntityId(ent.id)}
                          className={`cursor-pointer transition-colors ${
                            isSel ? 'bg-[var(--accent)]/10' : 'hover:bg-[var(--bg-elevated)]'
                          }`}
                        >
                          <td className="py-2 px-3 font-sans font-medium text-[#E6E8EB]">
                            {ent.displayName}
                          </td>
                          <td className="py-2 px-3" style={{ color: CATEGORY_HEX[ent.category] }}>
                            {ent.category}
                          </td>
                          <td className="py-2 px-3 text-right text-[#E6E8EB]">{ent.distance.toFixed(1)}m</td>
                          <td className="py-2 px-3 text-[#9CA3AF]">
                            {ent.position.x.toFixed(1)}, {ent.position.y.toFixed(1)}, {ent.position.z.toFixed(1)}
                          </td>
                          <td className="py-2 px-3 text-right text-[#9CA3AF]">
                            {ent.health !== null ? ent.health : '—'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleFollow(ent.id);
                                }}
                                className="px-2 py-1 rounded text-[11px] font-sans bg-[#22272E] hover:bg-[#2E353F] text-[#E6E8EB] cursor-pointer"
                              >
                                Follow
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedEntityId(ent.id);
                                }}
                                className="p-1 rounded text-[#9CA3AF] hover:text-[var(--accent)] cursor-pointer"
                                title="Inspect"
                              >
                                <Crosshair className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
