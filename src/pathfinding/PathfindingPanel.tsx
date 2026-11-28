import React, { useState } from 'react';
import { Compass, Navigation, Square, TreePine, Pickaxe, Hammer, Home, UserCheck, ShieldAlert, Bookmark, MapPin, Trash2, Plus } from 'lucide-react';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';
import type { PathfindingPolicy, SavedLocation, SavedLocationCategory } from '../../shared/types/index.ts';

export const PathfindingPanel: React.FC = () => {
  const telemetry = useMineAIStore((s) => s.telemetry);
  const pathfinding = useMineAIStore((s) => s.pathfinding);
  const savedLocations = useMineAIStore((s) => s.savedLocations);
  const setSavedLocationsLocal = useMineAIStore((s) => s.setSavedLocationsLocal);

  const [x, setX] = useState('0');
  const [y, setY] = useState('64');
  const [z, setZ] = useState('0');
  const [range, setRange] = useState('1');
  const [playerName, setPlayerName] = useState('');
  const [locName, setLocName] = useState('');
  const [locCategory, setLocCategory] = useState<SavedLocationCategory>('base');
  const [locX, setLocX] = useState('0');
  const [locY, setLocY] = useState('64');
  const [locZ, setLocZ] = useState('0');
  const [locNotes, setLocNotes] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const runGoTo = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/pathfinding/goto', {
        method: 'POST',
        body: JSON.stringify({ x: Number(x), y: Number(y), z: Number(z), range: Number(range) }),
      });
      setFeedback({ ok: res.success, text: res.success ? `Arrived at (${x}, ${y}, ${z})` : res.error || 'Path failed' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const runNearest = async (targetType: string, label: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/pathfinding/nearest', {
        method: 'POST',
        body: JSON.stringify({ targetType }),
      });
      setFeedback({ ok: res.success, text: res.success ? `Navigated to ${label}` : res.error || `Could not reach ${label}` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const runFollowPlayer = async () => {
    if (!playerName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/pathfinding/follow', {
        method: 'POST',
        body: JSON.stringify({ username: playerName.trim(), distance: 3 }),
      });
      setFeedback({ ok: res.success, text: res.success ? `Following ${playerName}` : res.error || 'Follow failed' });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const stopNav = async () => {
    await apiFetch('/api/pathfinding/stop', { method: 'POST' });
    setFeedback({ ok: true, text: 'Pathfinder stopped.' });
  };

  const togglePolicy = async (key: keyof PathfindingPolicy, value: boolean | number) => {
    try {
      await apiFetch('/api/pathfinding/policy', {
        method: 'PATCH',
        body: JSON.stringify({ [key]: value }),
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const fillBotCoords = () => {
    setX(String(Math.floor(telemetry.position.x)));
    setY(String(Math.floor(telemetry.position.y)));
    setZ(String(Math.floor(telemetry.position.z)));
  };

  const handleSaveLocation = async (useBotCurrent: boolean) => {
    const cleanName = locName.trim() || (useBotCurrent ? `Base #${savedLocations.length + 1}` : '');
    if (!cleanName) {
      setFeedback({ ok: false, text: 'Enter a base or location name first.' });
      return;
    }
    const sx = useBotCurrent ? Math.floor(telemetry.position.x) : Number(locX);
    const sy = useBotCurrent ? Math.floor(telemetry.position.y) : Number(locY);
    const sz = useBotCurrent ? Math.floor(telemetry.position.z) : Number(locZ);
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) {
      setFeedback({ ok: false, text: 'Invalid X, Y, Z coordinates.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ success: boolean; location?: SavedLocation; locations?: SavedLocation[]; error?: string }>(
        '/api/locations',
        {
          method: 'POST',
          body: JSON.stringify({
            name: cleanName,
            category: locCategory,
            x: sx,
            y: sy,
            z: sz,
            dimension: telemetry.dimension || 'overworld',
            notes: locNotes.trim() || undefined,
          }),
        }
      );
      if (res.locations) setSavedLocationsLocal(res.locations);
      if (res.success && res.location) {
        setLocName('');
        setLocNotes('');
        setFeedback({
          ok: true,
          text: `Saved ${res.location.category} "${res.location.name}" at (${res.location.x}, ${res.location.y}, ${res.location.z})`,
        });
      } else {
        setFeedback({ ok: false, text: res.error || 'Failed to save coordinates' });
      }
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleGoSavedLocation = async (loc: SavedLocation) => {
    setBusy(true);
    setFeedback(null);
    setX(String(loc.x));
    setY(String(loc.y));
    setZ(String(loc.z));
    try {
      const res = await apiFetch<{ success: boolean; error?: string }>(`/api/locations/${encodeURIComponent(loc.id)}/goto`, {
        method: 'POST',
        body: JSON.stringify({ range: 2 }),
      });
      setFeedback({
        ok: res.success,
        text: res.success ? `Arrived at "${loc.name}" (${loc.x}, ${loc.y}, ${loc.z})` : res.error || `Failed to reach "${loc.name}"`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteLocation = async (loc: SavedLocation) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ success: boolean; locations?: SavedLocation[] }>(
        `/api/locations/${encodeURIComponent(loc.id)}`,
        { method: 'DELETE' }
      );
      if (res.locations) setSavedLocationsLocal(res.locations);
      setFeedback({ ok: true, text: `Deleted saved location "${loc.name}".` });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#E6E8EB] flex items-center gap-2">
            <Navigation className="w-4 h-4 text-[#F97316]" />
            Advanced Pathfinding Engine
          </h2>
          <p className="text-xs text-[#9CA3AF] mt-0.5">
            mineflayer-pathfinder A* terrain navigation · Status: <span className="font-mono text-[#E6E8EB] capitalize">{pathfinding.status}</span>
          </p>
        </div>

        <button
          onClick={stopNav}
          className="px-3 py-1.5 rounded text-xs font-medium bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/40 hover:bg-[#EF4444]/25 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Square className="w-3.5 h-3.5" />
          Halt Movement
        </button>
      </div>

      {feedback && (
        <div
          className={`px-3 py-2 rounded text-xs font-mono border ${
            feedback.ok
              ? 'bg-[var(--accent)]/10 border-[var(--accent)]/40 text-[#4ADE80]'
              : 'bg-[#EF4444]/10 border-[#EF4444]/40 text-[#F87171]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Coordinate Navigation */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB]">Coordinate Navigation</h3>
            <button
              onClick={fillBotCoords}
              className="text-xs text-[var(--accent)] hover:underline cursor-pointer"
            >
              Use Bot Position
            </button>
          </div>

          <form onSubmit={runGoTo} className="grid grid-cols-4 gap-2">
            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">X</label>
              <input
                type="number"
                value={x}
                onChange={(e) => setX(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Y</label>
              <input
                type="number"
                value={y}
                onChange={(e) => setY(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Z</label>
              <input
                type="number"
                value={z}
                onChange={(e) => setZ(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Range</label>
              <input
                type="number"
                min={0}
                max={10}
                value={range}
                onChange={(e) => setRange(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="col-span-4 mt-1 py-2 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              Calculate Route & Navigate
            </button>
          </form>

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
            <div className="text-xs font-medium text-[#9CA3AF]">Quick Observed Targets</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => runNearest('tree', 'Nearest Tree')}
                disabled={busy}
                className="px-3 py-2 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[#E6E8EB] flex items-center gap-2 cursor-pointer"
              >
                <TreePine className="w-3.5 h-3.5 text-[var(--accent)]" />
                Nearest Tree
              </button>
              <button
                onClick={() => runNearest('iron_ore', 'Nearest Iron Ore')}
                disabled={busy}
                className="px-3 py-2 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[#F97316] text-[#E6E8EB] flex items-center gap-2 cursor-pointer"
              >
                <Pickaxe className="w-3.5 h-3.5 text-[#F97316]" />
                Nearest Iron Ore
              </button>
              <button
                onClick={() => runNearest('crafting_table', 'Crafting Table')}
                disabled={busy}
                className="px-3 py-2 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[#E6E8EB] flex items-center gap-2 cursor-pointer"
              >
                <Hammer className="w-3.5 h-3.5 text-[#E6E8EB]" />
                Crafting Table
              </button>
              <button
                onClick={() => runNearest('village', 'Nearest Village')}
                disabled={busy}
                className="px-3 py-2 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[#E6E8EB] flex items-center gap-2 cursor-pointer"
              >
                <Home className="w-3.5 h-3.5 text-[var(--accent)]" />
                Nearest Village
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center gap-2">
            <input
              type="text"
              placeholder="Player username to follow..."
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              className="flex-1 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs text-[#E6E8EB] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              onClick={runFollowPlayer}
              disabled={busy || !playerName.trim()}
              className="px-3 py-1.5 rounded text-xs font-medium bg-[#F97316] text-[var(--accent-contrast)] hover:bg-[#EA580C] disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5" />
              Follow Player
            </button>
          </div>
        </div>

        {/* Movement Policy Configuration */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[var(--accent)]" />
            Movement Cost & Hazard Policy
          </h3>

          <div className="grid grid-cols-2 gap-2.5">
            {(
              [
                ['allowSprinting', 'Allow Sprinting'],
                ['allowParkour', 'Allow Parkour Jumps'],
                ['canDig', 'Allow Digging Obstacles'],
                ['canOpenDoors', 'Open Doors Automatically'],
                ['allow1by1towers', '1x1 Scaffolding Towers'],
                ['avoidLava', 'Avoid Lava & Hazards'],
                ['avoidWater', 'Penalize Water Routing'],
                ['autoRecoverStuck', 'Auto Stuck Recovery'],
              ] as Array<[keyof PathfindingPolicy, string]>
            ).map(([key, label]) => {
              const checked = Boolean(pathfinding.policy[key]);
              return (
                <label
                  key={key}
                  className="flex items-center justify-between gap-2 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-3 py-2 text-xs text-[#D1D5DB] cursor-pointer"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => togglePolicy(key, e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
            <div>
              <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
                <span>Max Fall (m)</span>
                <span className="font-mono tabular-nums text-[#E6E8EB]">{pathfinding.policy.maxDropDown}</span>
              </div>
              <input
                type="range"
                min={1}
                max={6}
                value={pathfinding.policy.maxDropDown}
                onChange={(e) => togglePolicy('maxDropDown', Number(e.target.value))}
                className="w-full mt-1 accent-[#F97316]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
                <span>Stuck Trigger</span>
                <span className="font-mono tabular-nums text-[#E6E8EB]">
                  {(pathfinding.policy.stuckTimeoutMs / 1000).toFixed(1)}s
                </span>
              </div>
              <input
                type="range"
                min={1500}
                max={6000}
                step={500}
                value={pathfinding.policy.stuckTimeoutMs}
                onChange={(e) => togglePolicy('stuckTimeoutMs', Number(e.target.value))}
                className="w-full mt-1 accent-[var(--accent)]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
                <span>Tick Budget</span>
                <span className="font-mono tabular-nums text-[#E6E8EB]">{pathfinding.policy.tickTimeoutMs}ms</span>
              </div>
              <input
                type="range"
                min={15}
                max={55}
                step={5}
                value={pathfinding.policy.tickTimeoutMs}
                onChange={(e) => togglePolicy('tickTimeoutMs', Number(e.target.value))}
                className="w-full mt-1 accent-[var(--accent)]"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] text-xs font-mono tabular-nums space-y-1 text-[#9CA3AF]">
            <div>Active Goal: <span className="text-[#E6E8EB]">{pathfinding.goalDescription || 'None'}</span></div>
            <div>
              Waypoints: <span className="text-[#E6E8EB]">{pathfinding.waypoints.length}</span> · Distance Left:{' '}
              <span className="text-[#E6E8EB]">{pathfinding.distanceRemaining}m</span> · Recoveries:{' '}
              <span className={pathfinding.status === 'recovering' ? 'text-[#F97316]' : 'text-[var(--accent)]'}>
                {pathfinding.totalRecoveries}
              </span>
            </div>
            {pathfinding.lastRecoveryAction && (
              <div className="text-[#F97316]">Last Recovery: {pathfinding.lastRecoveryAction}</div>
            )}
            {pathfinding.lastFailureReason && (
              <div className="text-[#EF4444]">Last Error: {pathfinding.lastFailureReason}</div>
            )}
          </div>
        </div>
      </div>

      {/* Saved Base & Coordinate Locations */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
              <Bookmark className="w-4 h-4 text-[#38BDF8]" />
              Saved Bases & Coordinates ({savedLocations.length})
            </h3>
            <p className="text-[11px] text-[#9CA3AF] mt-0.5">
              Save bases, storage hubs, farms, or mines persistently and send the bot there in one click (or with <span className="font-mono text-[#E6E8EB]">/base &lt;name&gt;</span>).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setLocX(x);
                setLocY(y);
                setLocZ(z);
              }}
              className="px-2.5 py-1 rounded text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#D1D5DB] hover:border-[#38BDF8] cursor-pointer"
            >
              Copy Nav X/Y/Z
            </button>
            <button
              type="button"
              disabled={busy || telemetry.status !== 'connected'}
              onClick={() => handleSaveLocation(true)}
              className="px-2.5 py-1 rounded text-[11px] font-medium bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-[#7DD3FC] hover:bg-[#38BDF8]/25 disabled:opacity-50 flex items-center gap-1 cursor-pointer"
            >
              <MapPin className="w-3 h-3" />
              Save Bot Position
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
          <div className="md:col-span-3">
            <label className="block text-[11px] text-[#9CA3AF] mb-1">Base / Place Name</label>
            <input
              type="text"
              placeholder="e.g. Main Base"
              value={locName}
              onChange={(e) => setLocName(e.target.value)}
              className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs text-[#E6E8EB] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] text-[#9CA3AF] mb-1">Category</label>
            <select
              value={locCategory}
              onChange={(e) => setLocCategory(e.target.value as SavedLocationCategory)}
              className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2 py-1.5 text-xs text-[#E6E8EB] focus:border-[#38BDF8] focus:outline-none"
            >
              <option value="base">Base</option>
              <option value="storage">Storage</option>
              <option value="farm">Farm</option>
              <option value="mine">Mine</option>
              <option value="portal">Portal</option>
              <option value="village">Village</option>
              <option value="landmark">Landmark</option>
            </select>
          </div>
          <div className="md:col-span-1">
            <label className="block text-[11px] text-[#9CA3AF] mb-1">X</label>
            <input
              type="number"
              value={locX}
              onChange={(e) => setLocX(e.target.value)}
              className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2 py-1.5 text-xs font-mono text-[#E6E8EB] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div className="md:col-span-1">
            <label className="block text-[11px] text-[#9CA3AF] mb-1">Y</label>
            <input
              type="number"
              value={locY}
              onChange={(e) => setLocY(e.target.value)}
              className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2 py-1.5 text-xs font-mono text-[#E6E8EB] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div className="md:col-span-1">
            <label className="block text-[11px] text-[#9CA3AF] mb-1">Z</label>
            <input
              type="number"
              value={locZ}
              onChange={(e) => setLocZ(e.target.value)}
              className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2 py-1.5 text-xs font-mono text-[#E6E8EB] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] text-[#9CA3AF] mb-1">Notes (optional)</label>
            <input
              type="text"
              placeholder="Bed, chests..."
              value={locNotes}
              onChange={(e) => setLocNotes(e.target.value)}
              className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs text-[#E6E8EB] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSaveLocation(false)}
              className="w-full py-1.5 px-3 rounded text-xs font-semibold bg-[#38BDF8] text-[var(--accent-contrast)] hover:bg-[#0EA5E9] disabled:opacity-50 flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Location
            </button>
          </div>
        </div>

        {savedLocations.length === 0 ? (
          <div className="text-xs text-[#7D8590] py-3 border-t border-[var(--border-subtle)]">
            No saved locations yet. Enter coordinates above or click "Save Bot Position" to bookmark your base.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
            {savedLocations.map((loc) => {
              const dist =
                telemetry.status === 'connected'
                  ? Math.round(
                      Math.hypot(
                        telemetry.position.x - loc.x,
                        telemetry.position.y - loc.y,
                        telemetry.position.z - loc.z
                      )
                    )
                  : null;
              return (
                <div
                  key={loc.id}
                  className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#E6E8EB] truncate">{loc.name}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-[#38BDF8]/15 text-[#7DD3FC] border border-[#38BDF8]/30">
                        {loc.category}
                      </span>
                      <span className="text-[10px] font-mono text-[#7D8590]">{loc.dimension}</span>
                    </div>
                    <div className="text-[11px] font-mono text-[#9CA3AF] mt-1 tabular-nums">
                      ({loc.x}, {loc.y}, {loc.z}){dist !== null ? ` · ${dist}m away` : ''}
                    </div>
                    {loc.notes && <div className="text-[11px] text-[#7D8590] truncate mt-0.5">{loc.notes}</div>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setX(String(loc.x));
                        setY(String(loc.y));
                        setZ(String(loc.z));
                      }}
                      className="px-2 py-1 rounded text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#D1D5DB] hover:border-[var(--accent)] cursor-pointer"
                      title="Load into Coordinate Navigation"
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      disabled={busy || telemetry.status !== 'connected'}
                      onClick={() => handleGoSavedLocation(loc)}
                      className="px-2.5 py-1 rounded text-[11px] font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
                    >
                      Go
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeleteLocation(loc)}
                      className="p-1.5 rounded text-[#9CA3AF] hover:text-[#EF4444] hover:bg-[#EF4444]/10 cursor-pointer"
                      title="Delete saved location"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Waypoint Inspector */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4">
        <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2 mb-3">
          <Compass className="w-4 h-4 text-[#F97316]" />
          Calculated Route Waypoints ({pathfinding.waypoints.length})
        </h3>
        {pathfinding.waypoints.length === 0 ? (
          <div className="text-xs text-[#7D8590] py-4">
            No active path computed. Set a coordinate target or click any block in the 3D World Viewer to route there.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 font-mono text-[11px] tabular-nums">
            {pathfinding.waypoints.slice(0, 30).map((wp, idx) => (
              <span key={idx} className="px-2 py-1 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded text-[#D1D5DB]">
                #{idx + 1} ({Math.floor(wp.x)}, {Math.floor(wp.y)}, {Math.floor(wp.z)})
              </span>
            ))}
            {pathfinding.waypoints.length > 30 && (
              <span className="px-2 py-1 text-[#9CA3AF]">+{pathfinding.waypoints.length - 30} more nodes</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
