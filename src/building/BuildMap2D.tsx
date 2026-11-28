import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, ShieldAlert, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import type { BuildBlueprint, ChunkDataPayload, RestrictedZone } from '../../shared/types/index.ts';
import { useMineAIStore } from '../stores/mineaiStore.ts';

type MapToolMode = 'build_area' | 'restricted_zone';

interface SurfaceCell {
  y: number;
  name: string;
}

function getTerrainColor(name: string, y: number): string {
  const clean = name.replace(/^minecraft:/, '');
  const shade = Math.max(-22, Math.min(22, (y - 64) * 1.1));
  const tint = (r: number, g: number, b: number) =>
    `rgb(${Math.max(0, Math.min(255, Math.round(r + shade)))}, ${Math.max(0, Math.min(255, Math.round(g + shade)))}, ${Math.max(0, Math.min(255, Math.round(b + shade)))})`;

  if (clean.includes('water')) return '#2b6cb0';
  if (clean.includes('lava')) return '#ea580c';
  if (clean.includes('sand') || clean.includes('sandstone')) return tint(218, 206, 152);
  if (clean.includes('grass_block')) return tint(103, 154, 65);
  if (clean.includes('leaves') || clean.includes('azalea')) return tint(58, 108, 43);
  if (clean.includes('log') || clean.includes('wood') || clean.includes('planks')) return tint(146, 107, 64);
  if (clean.includes('snow') || clean.includes('ice')) return tint(228, 238, 245);
  if (clean.includes('dirt') || clean.includes('podzol') || clean.includes('mud')) return tint(128, 92, 62);
  if (clean.includes('stone') || clean.includes('cobble') || clean.includes('andesite') || clean.includes('diorite') || clean.includes('granite') || clean.includes('deepslate')) {
    return tint(126, 130, 136);
  }
  if (clean.includes('chest') || clean.includes('barrel')) return '#f59e0b';
  if (clean.includes('bed')) return '#ef4444';
  return tint(148, 163, 184);
}

function buildSurfaceMap(chunks: Record<string, ChunkDataPayload>): Map<string, SurfaceCell> {
  const map = new Map<string, SurfaceCell>();
  for (const chunk of Object.values(chunks)) {
    const ox = chunk.chunkX * 16;
    const oz = chunk.chunkZ * 16;
    for (const b of chunk.blocks) {
      if (!b || b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air') continue;
      const wx = ox + b.x;
      const wz = oz + b.z;
      const key = `${wx},${wz}`;
      const cur = map.get(key);
      if (!cur || b.y > cur.y) {
        map.set(key, { y: b.y, name: b.name });
      }
    }
  }
  return map;
}

export const BuildMap2D: React.FC<{
  blueprint: BuildBlueprint | null;
  originX: number;
  originY: number;
  originZ: number;
  rotation: 0 | 90 | 180 | 270;
  onSelectOrigin: (x: number, y: number, z: number) => void;
  onAddRestrictedZone: (zone: { name?: string; minX: number; maxX: number; minZ: number; maxZ: number }) => void;
  onRemoveRestrictedZone: (id: string) => void;
}> = ({
  blueprint,
  originX,
  originY,
  originZ,
  rotation,
  onSelectOrigin,
  onAddRestrictedZone,
  onRemoveRestrictedZone,
}) => {
  const chunks = useMineAIStore((s) => s.chunks);
  const chunkVersion = useMineAIStore((s) => s.chunkVersion);
  const telemetry = useMineAIStore((s) => s.telemetry);
  const restrictedZones = useMineAIStore((s) => s.restrictedZones);
  const chestMemory = useMineAIStore((s) => s.chestMemory);
  const savedLocations = useMineAIStore((s) => s.savedLocations);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [toolMode, setToolMode] = useState<MapToolMode>('build_area');
  const [pxPerBlock, setPxPerBlock] = useState<number>(5);
  const [center, setCenter] = useState<{ x: number; z: number }>(() => ({
    x: Math.floor(telemetry.position?.x || 0),
    z: Math.floor(telemetry.position?.z || 0),
  }));
  const [hoverWorld, setHoverWorld] = useState<{ x: number; y: number | null; z: number; name?: string } | null>(null);
  const [dragRect, setDragRect] = useState<{ x1: number; z1: number; x2: number; z2: number } | null>(null);
  const dragStartRef = useRef<{ x: number; z: number } | null>(null);
  const autoCenteredRef = useRef(false);
  const [zMinX, setZMinX] = useState('');
  const [zMaxX, setZMaxX] = useState('');
  const [zMinZ, setZMinZ] = useState('');
  const [zMaxZ, setZMaxZ] = useState('');

  // Auto-center once connected so map isn't stuck at (0,0) when bot is far away
  useEffect(() => {
    if (telemetry.status === 'connected' && !autoCenteredRef.current) {
      autoCenteredRef.current = true;
      setCenter({
        x: Math.floor(telemetry.position?.x || 0),
        z: Math.floor(telemetry.position?.z || 0),
      });
    } else if (telemetry.status === 'disconnected') {
      autoCenteredRef.current = false;
    }
  }, [telemetry.status, telemetry.position?.x, telemetry.position?.z]);

  // Finish drag cleanly even if cursor exits canvas bounds
  useEffect(() => {
    const handleWindowMouseUp = (e: MouseEvent) => {
      if (toolMode !== 'restricted_zone' || !dragStartRef.current) return;
      const start = dragStartRef.current;
      const end = dragRect ? { x: dragRect.x2, z: dragRect.z2 } : clientToWorld(e.clientX, e.clientY);
      dragStartRef.current = null;
      setDragRect(null);
      onAddRestrictedZone({
        minX: Math.min(start.x, end.x),
        maxX: Math.max(start.x, end.x),
        minZ: Math.min(start.z, end.z),
        maxZ: Math.max(start.z, end.z),
      });
    };
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => window.removeEventListener('mouseup', handleWindowMouseUp);
  });

  const surfaceMap = useMemo(() => buildSurfaceMap(chunks), [chunks, chunkVersion]);

  const footprint = useMemo(() => {
    const dimX = Math.max(1, blueprint?.dimensions.x ?? 1);
    const dimZ = Math.max(1, blueprint?.dimensions.z ?? 1);
    return rotation === 90 || rotation === 270
      ? { w: dimZ, l: dimX }
      : { w: dimX, l: dimZ };
  }, [blueprint, rotation]);

  const width = 460;
  const height = 270;

  const clientToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: center.x, z: center.z };
    const rect = canvas.getBoundingClientRect();
    const cx = ((clientX - rect.left) / rect.width) * width;
    const cy = ((clientY - rect.top) / rect.height) * height;
    const wx = Math.floor(center.x + (cx - width / 2) / pxPerBlock);
    const wz = Math.floor(center.z + (cy - height / 2) / pxPerBlock);
    return { x: wx, z: wz };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#0d1014';
    ctx.fillRect(0, 0, width, height);

    const halfW = width / (2 * pxPerBlock);
    const halfH = height / (2 * pxPerBlock);
    const minWX = Math.floor(center.x - halfW) - 1;
    const maxWX = Math.ceil(center.x + halfW) + 1;
    const minWZ = Math.floor(center.z - halfH) - 1;
    const maxWZ = Math.ceil(center.z + halfH) + 1;

    const toScreenX = (wx: number) => width / 2 + (wx - center.x) * pxPerBlock;
    const toScreenY = (wz: number) => height / 2 + (wz - center.z) * pxPerBlock;

    // Terrain blocks from observed chunks
    for (let wz = minWZ; wz <= maxWZ; wz++) {
      for (let wx = minWX; wx <= maxWX; wx++) {
        const cell = surfaceMap.get(`${wx},${wz}`);
        if (!cell) continue;
        ctx.fillStyle = getTerrainColor(cell.name, cell.y);
        ctx.fillRect(toScreenX(wx), toScreenY(wz), Math.ceil(pxPerBlock), Math.ceil(pxPerBlock));
      }
    }

    // Subtle chunk boundary grid lines (every 16 blocks)
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    const firstChunkX = Math.floor(minWX / 16) * 16;
    for (let cx = firstChunkX; cx <= maxWX; cx += 16) {
      const sx = toScreenX(cx);
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, height);
      ctx.stroke();
    }
    const firstChunkZ = Math.floor(minWZ / 16) * 16;
    for (let cz = firstChunkZ; cz <= maxWZ; cz += 16) {
      const sy = toScreenY(cz);
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(width, sy);
      ctx.stroke();
    }

    // Restricted Zones (red overlays)
    for (const z of restrictedZones) {
      const rx = toScreenX(z.minX);
      const ry = toScreenY(z.minZ);
      const rw = Math.max(pxPerBlock, (z.maxX - z.minX + 1) * pxPerBlock);
      const rh = Math.max(pxPerBlock, (z.maxZ - z.minZ + 1) * pxPerBlock);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = '#fecaca';
      ctx.font = '10px monospace';
      ctx.fillText(z.name, rx + 3, ry + 11);
    }

    // Active drag selection for new Restricted Zone
    if (dragRect) {
      const x1 = Math.min(dragRect.x1, dragRect.x2);
      const x2 = Math.max(dragRect.x1, dragRect.x2);
      const z1 = Math.min(dragRect.z1, dragRect.z2);
      const z2 = Math.max(dragRect.z1, dragRect.z2);
      const rx = toScreenX(x1);
      const ry = toScreenY(z1);
      const rw = (x2 - x1 + 1) * pxPerBlock;
      const rh = (z2 - z1 + 1) * pxPerBlock;
      ctx.fillStyle = 'rgba(239, 68, 68, 0.35)';
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = '#f87171';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
    }

    // Remembered Stash Chests
    for (const c of chestMemory) {
      const cx = toScreenX(c.x + 0.5);
      const cy = toScreenY(c.z + 0.5);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - 4, cy - 4, 8, 8);
    }

    // Saved Base & Landmark Locations
    for (const loc of savedLocations) {
      const lx = toScreenX(loc.x + 0.5);
      const ly = toScreenY(loc.z + 0.5);
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(-4.5, -4.5, 9, 9);
      ctx.strokeStyle = '#0c4a6e';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-4.5, -4.5, 9, 9);
      ctx.restore();
      ctx.fillStyle = '#bae6fd';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(loc.name, lx + 7, ly + 3);
    }

    // Selected Schematic Build Footprint
    const bx = toScreenX(originX);
    const bz = toScreenY(originZ);
    const bw = footprint.w * pxPerBlock;
    const bl = footprint.l * pxPerBlock;
    ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
    ctx.fillRect(bx, bz, bw, bl);
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, bz, bw, bl);
    ctx.fillStyle = '#fed7aa';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(`BUILD (${originX},${originY},${originZ})`, bx + 3, Math.max(11, bz - 4));

    // Bot Marker + Yaw Heading
    if (telemetry.status === 'connected') {
      const botX = toScreenX(telemetry.position.x);
      const botZ = toScreenY(telemetry.position.z);
      ctx.beginPath();
      ctx.arc(botX, botZ, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#22c55e';
      ctx.fill();
      ctx.strokeStyle = '#052e16';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Heading vector (MC yaw: -sin(yaw), -cos(yaw))
      const dx = -Math.sin(telemetry.yaw) * 12;
      const dz = -Math.cos(telemetry.yaw) * 12;
      ctx.beginPath();
      ctx.moveTo(botX, botZ);
      ctx.lineTo(botX + dx, botZ + dz);
      ctx.strokeStyle = '#86efac';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }, [surfaceMap, center, pxPerBlock, originX, originY, originZ, footprint, restrictedZones, chestMemory, savedLocations, dragRect, telemetry.position.x, telemetry.position.z, telemetry.yaw, telemetry.status]);

  return (
    <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setToolMode('build_area')}
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
              toolMode === 'build_area'
                ? 'bg-[#F97316] text-[var(--accent-contrast)] font-semibold'
                : 'bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB]'
            }`}
          >
            <Crosshair className="w-3 h-3" />
            Pick Build Area
          </button>
          <button
            type="button"
            onClick={() => setToolMode('restricted_zone')}
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
              toolMode === 'restricted_zone'
                ? 'bg-[#EF4444] text-white font-semibold'
                : 'bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB]'
            }`}
          >
            <ShieldAlert className="w-3 h-3" />
            Draw No-Break Zone
          </button>
        </div>

        <div className="flex items-center gap-1 text-[11px] font-mono">
          <button
            type="button"
            onClick={() =>
              setCenter({
                x: Math.floor(telemetry.position?.x || 0),
                z: Math.floor(telemetry.position?.z || 0),
              })
            }
            className="px-2 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB] cursor-pointer"
          >
            Center Bot
          </button>
          <button
            type="button"
            onClick={() => setPxPerBlock((p) => Math.max(2, p - 1))}
            className="p-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB] cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setPxPerBlock((p) => Math.min(12, p + 1))}
            className="p-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB] cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="relative rounded overflow-hidden border border-[var(--border-subtle)]">
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          onMouseMove={(e) => {
            const w = clientToWorld(e.clientX, e.clientY);
            const cell = surfaceMap.get(`${w.x},${w.z}`);
            setHoverWorld({ x: w.x, y: cell ? cell.y : null, z: w.z, name: cell?.name });
            if (toolMode === 'restricted_zone' && dragStartRef.current) {
              setDragRect({ x1: dragStartRef.current.x, z1: dragStartRef.current.z, x2: w.x, z2: w.z });
            }
          }}
          onMouseLeave={() => {
            setHoverWorld(null);
          }}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            const w = clientToWorld(e.clientX, e.clientY);
            if (toolMode === 'build_area') {
              const cell = surfaceMap.get(`${w.x},${w.z}`);
              const groundY = cell ? cell.y + 1 : Math.floor(telemetry.position?.y || 64);
              onSelectOrigin(w.x, groundY, w.z);
            } else {
              dragStartRef.current = w;
              setDragRect({ x1: w.x, z1: w.z, x2: w.x, z2: w.z });
            }
          }}
          onMouseUp={(e) => {
            if (e.button !== 0 || toolMode !== 'restricted_zone' || !dragStartRef.current) return;
            const end = clientToWorld(e.clientX, e.clientY);
            const start = dragStartRef.current;
            dragStartRef.current = null;
            setDragRect(null);
            onAddRestrictedZone({
              minX: Math.min(start.x, end.x),
              maxX: Math.max(start.x, end.x),
              minZ: Math.min(start.z, end.z),
              maxZ: Math.max(start.z, end.z),
            });
          }}
          className="w-full h-auto block cursor-crosshair"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between text-[10px] font-mono text-[#9CA3AF] gap-2">
        <span>
          {hoverWorld
            ? `X ${hoverWorld.x} Z ${hoverWorld.z}${hoverWorld.y !== null ? ` · Y ${hoverWorld.y} (${hoverWorld.name})` : ''}`
            : toolMode === 'build_area'
            ? 'Click on 2D map to set build area origin'
            : 'Click & drag on 2D map to create a no-break zone'}
        </span>
        <span className="flex items-center gap-2.5">
          <span className="text-[var(--accent)]">● Bot</span>
          <span className="text-[#F97316]">■ Build</span>
          <span className="text-[#EF4444]">■ Restricted ({restrictedZones.length})</span>
          <span className="text-[#FACC15]">■ Stash Chest ({chestMemory.length})</span>
          <span className="text-[#38BDF8]">◆ Saved Base ({savedLocations.length})</span>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)] text-[10px] font-mono">
        <button
          type="button"
          onClick={() => {
            const bx = Math.floor(telemetry.position?.x || center.x);
            const bz = Math.floor(telemetry.position?.z || center.z);
            onAddRestrictedZone({
              name: `Protected Area (${bx},${bz})`,
              minX: bx - 8,
              maxX: bx + 8,
              minZ: bz - 8,
              maxZ: bz + 8,
            });
          }}
          className="px-2 py-1 rounded bg-[#EF4444]/15 border border-[#EF4444]/40 text-[#FCA5A5] hover:bg-[#EF4444]/25 cursor-pointer"
        >
          Protect 16×16 Around Bot
        </button>
        <input
          type="number"
          placeholder="Min X"
          value={zMinX}
          onChange={(e) => setZMinX(e.target.value)}
          className="w-16 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-1.5 py-0.5 text-[#E6E8EB]"
        />
        <input
          type="number"
          placeholder="Max X"
          value={zMaxX}
          onChange={(e) => setZMaxX(e.target.value)}
          className="w-16 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-1.5 py-0.5 text-[#E6E8EB]"
        />
        <input
          type="number"
          placeholder="Min Z"
          value={zMinZ}
          onChange={(e) => setZMinZ(e.target.value)}
          className="w-16 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-1.5 py-0.5 text-[#E6E8EB]"
        />
        <input
          type="number"
          placeholder="Max Z"
          value={zMaxZ}
          onChange={(e) => setZMaxZ(e.target.value)}
          className="w-16 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-1.5 py-0.5 text-[#E6E8EB]"
        />
        <button
          type="button"
          onClick={() => {
            if (zMinX === '' || zMaxX === '' || zMinZ === '' || zMaxZ === '') return;
            onAddRestrictedZone({
              minX: Number(zMinX),
              maxX: Number(zMaxX),
              minZ: Number(zMinZ),
              maxZ: Number(zMaxZ),
            });
            setZMinX('');
            setZMaxX('');
            setZMinZ('');
            setZMaxZ('');
          }}
          className="px-2 py-1 rounded bg-[#EF4444] text-white font-semibold hover:bg-[#DC2626] cursor-pointer"
        >
          Add Zone
        </button>
      </div>

      {restrictedZones.length > 0 && (
        <div className="space-y-1 max-h-24 overflow-y-auto pt-1 border-t border-[var(--border-subtle)]">
          {restrictedZones.map((z: RestrictedZone) => (
            <div
              key={z.id}
              className="flex items-center justify-between text-[10px] font-mono bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-2 py-1 text-[#FCA5A5]"
            >
              <span>
                {z.name}: X[{z.minX}..{z.maxX}] Z[{z.minZ}..{z.maxZ}]
              </span>
              <button
                type="button"
                onClick={() => onRemoveRestrictedZone(z.id)}
                className="text-[#9CA3AF] hover:text-[#EF4444] cursor-pointer"
                title="Remove restricted zone"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
