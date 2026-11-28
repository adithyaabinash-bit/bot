import React, { useMemo, useState } from 'react';
import {
  Box,
  Crosshair,
  Navigation,
  Pickaxe,
  Play,
  Pause,
  Square,
  Swords,
  Users,
  X,
} from 'lucide-react';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';

export const RightInspectorPanel: React.FC = () => {
  const entities = useMineAIStore((s) => s.entities);
  const chunks = useMineAIStore((s) => s.chunks);
  const selectedBlock = useMineAIStore((s) => s.selectedBlock);
  const selectedEntityId = useMineAIStore((s) => s.selectedEntityId);
  const tasks = useMineAIStore((s) => s.tasks);
  const setSelectedBlock = useMineAIStore((s) => s.setSelectedBlock);
  const setSelectedEntityId = useMineAIStore((s) => s.setSelectedEntityId);

  const [actionNote, setActionNote] = useState<string | null>(null);
  const selectedEntity = entities.find((e) => e.id === selectedEntityId) ?? null;
  const activeTask = tasks.find((t) => t.status === 'running' || t.status === 'paused') ?? tasks[0] ?? null;

  // Summarize top observed block types across streamed chunks
  const nearbyBlockSummary = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const chunk of Object.values(chunks)) {
      for (const blk of chunk.blocks) {
        counts[blk.name] = (counts[blk.name] || 0) + 1;
      }
    }
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [chunks]);

  const execFunc = async (functionName: string, args: Record<string, unknown>, label: string) => {
    setActionNote(`Running ${label}`);
    try {
      const res = await apiFetch('/api/functions/execute', {
        method: 'POST',
        body: JSON.stringify({ functionName, args }),
      });
      setActionNote(res.success ? `${label}: OK` : `${label} failed: ${res.error}`);
    } catch (err) {
      setActionNote(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <aside className="hidden lg:flex w-[300px] shrink-0 bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] flex-col h-full overflow-hidden">
      {/* Task Controls */}
      <div className="p-3 border-b border-[var(--border-subtle)] space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-display text-xs font-semibold text-[#E6E8EB]">Task Controls</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => apiFetch('/api/tasks/resume', { method: 'POST' })}
              className="p-1.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:bg-[#232932] hover:border-[var(--accent)]/40 text-[var(--accent)] transition-colors duration-150 cursor-pointer"
              title="Resume Task Engine"
              aria-label="Resume Task Engine"
            >
              <Play className="w-3 h-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => apiFetch('/api/tasks/pause', { method: 'POST' })}
              className="p-1.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:bg-[#232932] hover:border-[#F97316]/40 text-[#F97316] transition-colors duration-150 cursor-pointer"
              title="Pause Task Engine"
              aria-label="Pause Task Engine"
            >
              <Pause className="w-3 h-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => apiFetch('/api/pathfinding/stop', { method: 'POST' })}
              className="p-1.5 rounded-md bg-[#EF4444]/15 border border-[#EF4444]/30 hover:bg-[#EF4444]/25 text-[#EF4444] transition-colors duration-150 cursor-pointer"
              title="Emergency Stop Movement"
              aria-label="Emergency Stop Movement"
            >
              <Square className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        </div>

        {activeTask ? (
          <div className="bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded-md p-2.5 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#E6E8EB] font-medium truncate">{activeTask.title}</span>
              <span
                className={`font-mono text-[11px] shrink-0 ${
                  activeTask.status === 'completed'
                    ? 'text-[var(--accent)]'
                    : activeTask.status === 'failed'
                    ? 'text-[#EF4444]'
                    : 'text-[#F97316]'
                }`}
              >
                {activeTask.status.charAt(0).toUpperCase() + activeTask.status.slice(1)}
              </span>
            </div>
            <div className="w-full h-1.5 bg-[#1F242B] rounded-full overflow-hidden">
              <div
                className={`h-full transition-[width] duration-150 ${
                  activeTask.status === 'failed' ? 'bg-[#EF4444]' : 'bg-[var(--accent)]'
                }`}
                style={{ width: `${activeTask.progress}%` }}
              />
            </div>
            {activeTask.error && (
              <div className="text-[11px] font-mono text-[#EF4444] line-clamp-2">{activeTask.error}</div>
            )}
          </div>
        ) : (
          <div className="text-[11px] text-[#8B949E]">Idle · Ready for instructions</div>
        )}

        {actionNote && (
          <div
            role="status"
            aria-live="polite"
            className={`text-[11px] font-mono truncate ${
              actionNote.includes('failed') || actionNote.includes('Error')
                ? 'text-[#EF4444]'
                : actionNote.endsWith(': OK')
                ? 'text-[var(--accent)]'
                : 'text-[#F97316]'
            }`}
          >
            {actionNote}
          </div>
        )}
      </div>

      {/* Selected Object Inspector */}
      <div className="p-3 border-b border-[var(--border-subtle)] space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-display text-xs font-semibold text-[#E6E8EB] flex items-center gap-1.5">
            <Crosshair className="w-3.5 h-3.5 text-[#F97316]" aria-hidden="true" />
            Object Inspector
          </span>
          {(selectedBlock || selectedEntity) && (
            <button
              type="button"
              onClick={() => {
                setSelectedBlock(null);
                setSelectedEntityId(null);
              }}
              aria-label="Clear selection"
              title="Clear selection"
              className="p-1 rounded text-[#8B949E] hover:text-[#E6E8EB] hover:bg-[var(--bg-elevated)] transition-colors duration-150 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {selectedEntity ? (
          <div className="bg-[var(--bg-inset)] border border-[#242A32] rounded p-2.5 space-y-2 text-xs">
            <div className="font-medium text-[#E6E8EB]">
              {selectedEntity.displayName}{' '}
              <span className="font-mono text-[11px] text-[#7D8590]">#{selectedEntity.id}</span>
            </div>
            <div className="font-mono text-[11px] text-[#9CA3AF] tabular-nums space-y-0.5">
              <div>Type: {selectedEntity.category} ({selectedEntity.type})</div>
              <div>Pos: {selectedEntity.position.x}, {selectedEntity.position.y}, {selectedEntity.position.z}</div>
              <div>Dist: {selectedEntity.distance}m {selectedEntity.health !== null ? `· HP ${selectedEntity.health}` : ''}</div>
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              <button
                onClick={() => execFunc('followEntity', { entityId: selectedEntity.id, distance: 3 }, 'Follow')}
                className="flex-1 py-1.5 rounded text-[11px] font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] flex items-center justify-center gap-1 cursor-pointer"
              >
                <Navigation className="w-3 h-3" /> Follow
              </button>
              <button
                onClick={() => execFunc('attackEntity', { entityId: selectedEntity.id }, 'Attack')}
                className="flex-1 py-1.5 rounded text-[11px] font-medium bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/35 hover:bg-[#EF4444]/25 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Swords className="w-3 h-3" /> Attack
              </button>
            </div>
          </div>
        ) : selectedBlock ? (
          <div className="bg-[var(--bg-inset)] border border-[#242A32] rounded p-2.5 space-y-2 text-xs">
            <div className="font-medium text-[#E6E8EB]">{selectedBlock.displayName}</div>
            <div className="font-mono text-[11px] text-[#9CA3AF] tabular-nums space-y-0.5">
              <div>ID: {selectedBlock.name}</div>
              <div>Coords: {selectedBlock.x}, {selectedBlock.y}, {selectedBlock.z}</div>
              <div>Hardness: {selectedBlock.hardness} · Light: {selectedBlock.light}</div>
              <div>Tool: {selectedBlock.recommendedTool || 'Any'}</div>
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              <button
                onClick={() =>
                  execFunc('goTo', { x: selectedBlock.x, y: selectedBlock.y + 1, z: selectedBlock.z, range: 2 }, 'Go To Block')
                }
                className="flex-1 py-1.5 rounded text-[11px] font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] flex items-center justify-center gap-1 cursor-pointer"
              >
                <Navigation className="w-3 h-3" /> Go Here
              </button>
              <button
                onClick={() =>
                  execFunc('digBlock', { x: selectedBlock.x, y: selectedBlock.y, z: selectedBlock.z }, 'Dig Block')
                }
                className="flex-1 py-1.5 rounded text-[11px] font-medium bg-[#F97316]/15 text-[#F97316] border border-[#F97316]/40 hover:bg-[#F97316]/25 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Pickaxe className="w-3 h-3" /> Dig
              </button>
              <button
                onClick={() =>
                  execFunc('activateBlock', { x: selectedBlock.x, y: selectedBlock.y, z: selectedBlock.z }, 'Right-Click')
                }
                className="flex-1 py-1.5 rounded text-[11px] font-medium bg-[#3B82F6]/15 text-[#60A5FA] border border-[#3B82F6]/40 hover:bg-[#3B82F6]/25 flex items-center justify-center gap-1 cursor-pointer"
                title="Right-click / open chest / use block"
              >
                Use
              </button>
            </div>
          </div>
        ) : (
          <div className="text-[11px] text-[#7D8590]">
            Click any block or entity in the 3D World Viewer to inspect properties or set targets.
          </div>
        )}
      </div>

      {/* Live Entity List */}
      <div className="flex-1 min-h-0 flex flex-col border-b border-[var(--border-subtle)]">
        <div className="px-3 py-2 flex items-center justify-between border-b border-[#20252C]">
          <span className="font-display text-xs font-semibold text-[#E6E8EB] flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
            Nearby Entities
          </span>
          <span className="font-mono text-[11px] text-[#7D8590] tabular-nums">{entities.length}</span>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-[#1E2228]">
          {entities.length === 0 ? (
            <div className="p-3 text-[11px] text-[#7D8590]">No entities detected in range.</div>
          ) : (
            entities.slice(0, 20).map((ent) => (
              <button
                key={ent.id}
                onClick={() => {
                  setSelectedBlock(null);
                  setSelectedEntityId(ent.id);
                }}
                className={`w-full px-3 py-2 text-left flex items-center justify-between text-xs transition-colors cursor-pointer ${
                  selectedEntityId === ent.id ? 'bg-[var(--accent)]/12' : 'hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[#E6E8EB] truncate">{ent.displayName}</div>
                  <div className="text-[10px] font-mono text-[#7D8590]">{ent.category}</div>
                </div>
                <span className="font-mono text-[11px] text-[#9CA3AF] tabular-nums shrink-0 ml-2">
                  {ent.distance.toFixed(1)}m
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Nearby Observed Blocks */}
      <div className="h-[180px] shrink-0 flex flex-col">
        <div className="px-3 py-2 flex items-center justify-between border-b border-[#20252C]">
          <span className="font-display text-xs font-semibold text-[#E6E8EB] flex items-center gap-1.5">
            <Box className="w-3.5 h-3.5 text-[#F97316]" />
            Observed Surface Blocks
          </span>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1 font-mono text-[11px] tabular-nums">
          {nearbyBlockSummary.length === 0 ? (
            <div className="text-[#7D8590] font-sans">No chunks loaded.</div>
          ) : (
            nearbyBlockSummary.map(([name, count]) => (
              <div key={name} className="flex items-center justify-between text-[#9CA3AF]">
                <span className="truncate text-[#D1D5DB]">{name}</span>
                <span>{count.toLocaleString()}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
};
