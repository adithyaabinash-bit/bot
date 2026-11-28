import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pickaxe,
  Hammer,
  Shield,
  Cpu,
  Eye,
  Play,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Fish,
  Square,
  Upload,
  RotateCw,
  MapPin,
  RefreshCw,
  Package,
  Compass,
  ListChecks,
} from 'lucide-react';
import type {
  BiomeMemorySnapshot,
  BuildBlueprint,
  ChestMemoryEntry,
  GatherQueueState,
  MiningMode,
  RestrictedZone,
} from '../../shared/types/index.ts';
import { PRELOADED_FUNCTIONS } from '../../shared/constants/minecraft.ts';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';
import { BuildMap2D } from '../building/BuildMap2D.tsx';

type AutoTab = 'mining' | 'fishing' | 'wander' | 'building' | 'combat' | 'functions';

export const AutomationPanel: React.FC = () => {
  const combatPolicy = useMineAIStore((s) => s.combatPolicy);
  const setCombatPolicyLocal = useMineAIStore((s) => s.setCombatPolicyLocal);
  const telemetry = useMineAIStore((s) => s.telemetry);
  const fishing = useMineAIStore((s) => s.fishing);
  const selectedBlock = useMineAIStore((s) => s.selectedBlock);
  const chestMemory = useMineAIStore((s) => s.chestMemory);
  const gatherQueue = useMineAIStore((s) => s.gatherQueue);
  const biomeMemory = useMineAIStore((s) => s.biomeMemory);
  const setRestrictedZonesLocal = useMineAIStore((s) => s.setRestrictedZonesLocal);
  const setChestMemoryLocal = useMineAIStore((s) => s.setChestMemoryLocal);
  const setGatherQueueLocal = useMineAIStore((s) => s.setGatherQueueLocal);
  const setBiomeMemoryLocal = useMineAIStore((s) => s.setBiomeMemoryLocal);
  const setActiveNav = useMineAIStore((s) => s.setActiveNav);

  const [tab, setTab] = useState<AutoTab>('mining');
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Fishing state
  const [fishMaxCatches, setFishMaxCatches] = useState('0');
  const [fishDelayMs, setFishDelayMs] = useState('800');
  const [fishAutoEat, setFishAutoEat] = useState(true);
  const [fishWalkToWater, setFishWalkToWater] = useState(true);

  // Wander state
  const [wanderRadius, setWanderRadius] = useState('32');
  const [wanderDelayMs, setWanderDelayMs] = useState('1500');
  const [wanderAutoRespawn, setWanderAutoRespawn] = useState(true);
  const [wanderStatus, setWanderStatus] = useState<{
    active: boolean;
    radius: number;
    delayMs: number;
    autoRespawn: boolean;
    stepsCompleted: number;
    respawns: number;
    lastDestination: { x: number; y: number; z: number } | null;
    lastError: string | null;
  } | null>(null);

  // Mining state
  const [targetOre, setTargetOre] = useState('iron');
  const [mineCount, setMineCount] = useState('4');
  const [mineMode, setMineMode] = useState<MiningMode>('resource');
  const [avoidLava, setAvoidLava] = useState(true);
  const [returnToChest, setReturnToChest] = useState(false);

  // Building state
  const [blueprints, setBlueprints] = useState<BuildBlueprint[]>([]);
  const [selectedBpId, setSelectedBpId] = useState('wall_5x3');
  const [originX, setOriginX] = useState('');
  const [originY, setOriginY] = useState('');
  const [originZ, setOriginZ] = useState('');
  const [buildRotation, setBuildRotation] = useState<0 | 90 | 180 | 270>(0);
  const [skipBlocks, setSkipBlocks] = useState<string[]>([]);
  const [reserveExtra, setReserveExtra] = useState('0');
  const [uploadingSchematic, setUploadingSchematic] = useState(false);
  const schematicInputRef = useRef<HTMLInputElement | null>(null);
  const [materialCheck, setMaterialCheck] = useState<{
    sufficient: boolean;
    required: Record<string, number>;
    available: Record<string, number>;
    missing: Record<string, number>;
    skipped?: Record<string, number>;
    totalRequiredBlocks?: number;
    totalSkippedBlocks?: number;
  } | null>(null);

  // Function Library state
  const [fnCategory, setFnCategory] = useState<string>('MOVEMENT');
  const [selectedFnName, setSelectedFnName] = useState<string>('goTo');
  const [fnArgs, setFnArgs] = useState<Record<string, string>>({});
  const [fnOutput, setFnOutput] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ blueprints: BuildBlueprint[] }>('/api/building/blueprints')
      .then((res) => setBlueprints(res.blueprints || []))
      .catch(() => undefined);
  }, []);

  const refreshMaterials = useCallback(
    async (bpId = selectedBpId, skips = skipBlocks) => {
      if (!bpId) return;
      try {
        const res = await apiFetch<{
          success: boolean;
          materials: typeof materialCheck;
          gatherQueue?: GatherQueueState;
        }>('/api/building/materials', {
          method: 'POST',
          body: JSON.stringify({
            blueprintId: bpId,
            skipBlocks: skips,
            reserveExtra: Number(reserveExtra) || 0,
          }),
        });
        if (res.success && res.materials) {
          setMaterialCheck(res.materials);
        }
        if (res.gatherQueue) {
          setGatherQueueLocal(res.gatherQueue);
        }
      } catch {
        // ignore
      }
    },
    [selectedBpId, skipBlocks, reserveExtra, setGatherQueueLocal]
  );

  useEffect(() => {
    if (tab === 'building' && selectedBpId) {
      void refreshMaterials(selectedBpId, skipBlocks);
    }
  }, [tab, selectedBpId, skipBlocks, refreshMaterials]);

  const refreshWanderStatus = useCallback(async () => {
    try {
      const res = await apiFetch<{ success: boolean; wander?: typeof wanderStatus }>('/api/automation/wander/status');
      if (res.success && res.wander) {
        setWanderStatus(res.wander);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (tab !== 'wander') return;
    void refreshWanderStatus();
    const timer = setInterval(() => {
      void refreshWanderStatus();
    }, 1500);
    return () => clearInterval(timer);
  }, [tab, refreshWanderStatus]);

  const selectedBlueprint = useMemo(
    () => blueprints.find((b) => b.id === selectedBpId) ?? null,
    [blueprints, selectedBpId]
  );

  // Full unfiltered block counts for the selected blueprint so skipped blocks stay visible to un-skip
  const blueprintBlockTotals = useMemo(() => {
    const counts: Record<string, number> = {};
    if (!selectedBlueprint) return counts;
    for (const b of selectedBlueprint.blocks) {
      const clean = b.blockName.replace(/^minecraft:/, '').toLowerCase();
      counts[clean] = (counts[clean] || 0) + 1;
    }
    return counts;
  }, [selectedBlueprint]);

  const ores = [
    { id: 'coal', label: 'Coal Ore' },
    { id: 'iron', label: 'Iron Ore' },
    { id: 'copper', label: 'Copper Ore' },
    { id: 'gold', label: 'Gold Ore' },
    { id: 'redstone', label: 'Redstone Ore' },
    { id: 'lapis', label: 'Lapis Ore' },
    { id: 'diamond', label: 'Diamond Ore' },
    { id: 'emerald', label: 'Emerald Ore' },
    { id: 'ancient_debris', label: 'Ancient Debris' },
  ];

  const handleStartMining = async () => {
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await apiFetch('/api/mining/start', {
        method: 'POST',
        body: JSON.stringify({
          targetOre,
          count: Number(mineCount),
          mode: mineMode,
          avoidLava,
          returnToChest,
        }),
      });
      setStatusBanner({
        ok: res.success,
        text: res.success
          ? `Mining task completed: ${res.task?.steps?.[0]?.resultSummary || 'Done'}`
          : res.error || 'Mining failed',
      });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const getOriginOverride = () => {
    if (originX !== '' && originY !== '' && originZ !== '') {
      return { x: Number(originX), y: Number(originY), z: Number(originZ) };
    }
    return undefined;
  };

  const handleSchematicUpload = async (file: File) => {
    setUploadingSchematic(true);
    setStatusBanner(null);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);

      const res = await apiFetch<{
        success: boolean;
        blueprint: BuildBlueprint;
        blueprints: BuildBlueprint[];
        materials: typeof materialCheck;
        gatherQueue?: GatherQueueState;
      }>('/api/building/upload-schematic', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, base64 }),
      });

      if (res.blueprints) setBlueprints(res.blueprints);
      if (res.blueprint) {
        setSelectedBpId(res.blueprint.id);
        setSkipBlocks([]);
        setBuildRotation(0);
      }
      if (res.materials) setMaterialCheck(res.materials);
      if (res.gatherQueue) setGatherQueueLocal(res.gatherQueue);

      setStatusBanner({
        ok: true,
        text: `Loaded schematic "${res.blueprint.name}" (${res.blueprint.dimensions.x}x${res.blueprint.dimensions.y}x${res.blueprint.dimensions.z}, ${res.blueprint.blocks.length} blocks).`,
      });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setUploadingSchematic(false);
    }
  };

  const handleDeleteBlueprint = async (id: string) => {
    try {
      const res = await apiFetch<{ blueprints: BuildBlueprint[] }>(`/api/building/blueprints/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res.blueprints) {
        setBlueprints(res.blueprints);
        if (selectedBpId === id) {
          setSelectedBpId(res.blueprints[0]?.id || 'wall_5x3');
          setSkipBlocks([]);
        }
      }
    } catch {
      // ignore
    }
  };

  const handlePreviewBuild = async () => {
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await apiFetch('/api/building/preview', {
        method: 'POST',
        body: JSON.stringify({
          blueprintId: selectedBpId,
          origin: getOriginOverride(),
          skipBlocks,
          rotation: buildRotation,
        }),
      });
      setMaterialCheck(res.materials || null);
      setStatusBanner({
        ok: true,
        text: `3D ghost preview projected (${res.blocks?.length ?? 0} blocks). Switch to Dashboard or World Viewer to inspect.`,
      });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteBuild = async () => {
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await apiFetch('/api/building/build', {
        method: 'POST',
        body: JSON.stringify({
          blueprintId: selectedBpId,
          origin: getOriginOverride(),
          skipBlocks,
          rotation: buildRotation,
        }),
      });
      setStatusBanner({
        ok: res.success,
        text: res.success
          ? `Build report: ${res.task?.steps?.[0]?.resultSummary || 'Finished'}`
          : res.error || 'Build failed',
      });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handlePlanQueue = async (isNewSchematic = true) => {
    try {
      const res = await apiFetch<{ success: boolean; gatherQueue?: GatherQueueState }>('/api/building/gather/plan', {
        method: 'POST',
        body: JSON.stringify({
          blueprintId: selectedBpId,
          origin: getOriginOverride(),
          skipBlocks,
          reserveExtra: Number(reserveExtra) || 0,
          isNewSchematic,
        }),
      });
      if (res.gatherQueue) setGatherQueueLocal(res.gatherQueue);
    } catch {
      // ignore
    }
  };

  const handleGatherMaterials = async (resume = false) => {
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await apiFetch<{
        success: boolean;
        task?: any;
        error?: string;
        chests?: ChestMemoryEntry[];
        gatherQueue?: GatherQueueState;
        biomeMemory?: BiomeMemorySnapshot;
      }>('/api/building/gather', {
        method: 'POST',
        body: JSON.stringify({
          blueprintId: selectedBpId,
          origin: getOriginOverride(),
          skipBlocks,
          reserveExtra: Number(reserveExtra) || 0,
          resume,
        }),
      });
      if (res.chests) setChestMemoryLocal(res.chests);
      if (res.gatherQueue) setGatherQueueLocal(res.gatherQueue);
      if (res.biomeMemory) setBiomeMemoryLocal(res.biomeMemory);
      await refreshMaterials();
      setStatusBanner({
        ok: res.success,
        text: res.success
          ? `Material gather finished: ${res.task?.steps?.[0]?.resultSummary || 'Inventory updated'}`
          : res.error || 'Material gather failed',
      });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleStopGather = async () => {
    try {
      const res = await apiFetch<{ success: boolean; gatherQueue?: GatherQueueState }>('/api/building/gather/stop', {
        method: 'POST',
      });
      if (res.gatherQueue) setGatherQueueLocal(res.gatherQueue);
      setStatusBanner({ ok: true, text: 'Schematic gathering queue paused' });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleScanBiomes = async () => {
    try {
      const res = await apiFetch<{ success: boolean; discovered: number; biomeMemory?: BiomeMemorySnapshot }>(
        '/api/building/biomes/scan',
        { method: 'POST' }
      );
      if (res.biomeMemory) setBiomeMemoryLocal(res.biomeMemory);
      setStatusBanner({ ok: true, text: `Scanned surroundings: ${res.discovered} new biome resource cluster(s) recorded` });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleAddRestrictedZone = async (zone: { name?: string; minX: number; maxX: number; minZ: number; maxZ: number }) => {
    try {
      const res = await apiFetch<{ success: boolean; zones?: RestrictedZone[] }>('/api/zones', {
        method: 'POST',
        body: JSON.stringify(zone),
      });
      if (res.zones) setRestrictedZonesLocal(res.zones);
      setStatusBanner({ ok: true, text: `Added No-Break Zone X[${zone.minX}..${zone.maxX}] Z[${zone.minZ}..${zone.maxZ}]` });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRemoveRestrictedZone = async (id: string) => {
    try {
      const res = await apiFetch<{ success: boolean; zones?: RestrictedZone[] }>(`/api/zones/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res.zones) setRestrictedZonesLocal(res.zones);
    } catch {
      // ignore
    }
  };

  const updateCombat = async (patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch<{ policy: typeof combatPolicy }>('/api/combat/policy', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      if (res.policy) setCombatPolicyLocal(res.policy);
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleStartFishing = async () => {
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await apiFetch('/api/automation/fishing/start', {
        method: 'POST',
        body: JSON.stringify({
          maxCatches: Number(fishMaxCatches) || 0,
          delayMs: Number(fishDelayMs) || 800,
          autoEat: fishAutoEat,
          walkToWater: fishWalkToWater,
        }),
      });
      setStatusBanner({
        ok: Boolean(res.success),
        text: res.success ? 'Auto-fishing loop started' : res.error || 'Failed to start fishing',
      });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleStopFishing = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/automation/fishing/stop', { method: 'POST' });
      setStatusBanner({ ok: true, text: 'Auto-fishing loop stopped' });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleStartWander = async () => {
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await apiFetch<{ success: boolean; wander?: typeof wanderStatus; error?: string }>(
        '/api/automation/wander/start',
        {
          method: 'POST',
          body: JSON.stringify({
            radius: Number(wanderRadius) || 32,
            delayMs: Number(wanderDelayMs) || 1500,
            autoRespawn: wanderAutoRespawn,
          }),
        }
      );
      if (res.wander) setWanderStatus(res.wander);
      setStatusBanner({
        ok: Boolean(res.success),
        text: res.success ? 'Continuous wandering started (auto-respawn enabled)' : res.error || 'Failed to start wandering',
      });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleStopWander = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ success: boolean; wander?: typeof wanderStatus }>('/api/automation/wander/stop', {
        method: 'POST',
      });
      if (res.wander) setWanderStatus(res.wander);
      setStatusBanner({ ok: true, text: 'Wandering stopped' });
    } catch (err) {
      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const selectedFn = PRELOADED_FUNCTIONS.find((f) => f.name === selectedFnName) ?? PRELOADED_FUNCTIONS[0];

  const handleRunFunction = async () => {
    setBusy(true);
    setFnOutput(null);
    const parsedArgs: Record<string, unknown> = {};
    for (const p of selectedFn.params) {
      const raw = fnArgs[p.name] ?? (p.defaultValue !== undefined ? String(p.defaultValue) : '');
      if (raw === '' && !p.required) continue;
      if (p.type === 'number') parsedArgs[p.name] = Number(raw);
      else if (p.type === 'boolean') parsedArgs[p.name] = raw === 'true';
      else parsedArgs[p.name] = raw;
    }

    try {
      const res = await apiFetch('/api/functions/execute', {
        method: 'POST',
        body: JSON.stringify({ functionName: selectedFn.name, args: parsedArgs }),
      });
      setFnOutput(JSON.stringify(res, null, 2));
    } catch (err) {
      setFnOutput(JSON.stringify({ success: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
    } finally {
      setBusy(false);
    }
  };

  const categories = Array.from(new Set(PRELOADED_FUNCTIONS.map((f) => f.category)));

  return (
    <div className="h-full overflow-y-auto p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#E6E8EB]">
            Autonomous Operations
          </h2>
          <p className="text-xs text-[#9CA3AF] mt-0.5">
            Mining, schematic building, modular combat, and all {PRELOADED_FUNCTIONS.length} preloaded bot functions
          </p>
        </div>

        <div className="flex items-center bg-[#14171B] border border-[var(--border-subtle)] rounded p-0.5">
          {(
            [
              ['mining', 'Mining', Pickaxe],
              ['fishing', 'Auto Fishing', Fish],
              ['wander', 'Wander', Compass],
              ['building', 'Building', Hammer],
              ['combat', 'Combat & Survival', Shield],
              ['functions', 'Function Library', Cpu],
            ] as Array<[AutoTab, string, React.FC<{ className?: string }>]>
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === id ? 'bg-[var(--accent)] text-[var(--accent-contrast)]' : 'text-[#9CA3AF] hover:text-[#E6E8EB]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {statusBanner && (
        <div
          className={`px-3 py-2 rounded text-xs font-mono border flex items-center justify-between gap-2 ${
            statusBanner.ok
              ? 'bg-[var(--accent)]/10 border-[var(--accent)]/40 text-[#4ADE80]'
              : 'bg-[#EF4444]/10 border-[#EF4444]/40 text-[#F87171]'
          }`}
        >
          <span>{statusBanner.text}</span>
          {tab === 'building' && statusBanner.ok && (
            <button
              onClick={() => setActiveNav('viewer')}
              className="underline text-[#E6E8EB] shrink-0 cursor-pointer"
            >
              Open 3D Viewer
            </button>
          )}
        </div>
      )}

      {/* MINING TAB */}
      {tab === 'mining' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB]">Target Ore Selection</h3>
            <div className="grid grid-cols-3 gap-2">
              {ores.map((o) => (
                <button
                  key={o.id}
                  onClick={() => setTargetOre(o.id)}
                  className={`px-2.5 py-2 rounded text-xs font-medium border text-left transition-colors cursor-pointer ${
                    targetOre === o.id
                      ? 'bg-[#F97316]/15 border-[#F97316] text-[#E6E8EB]'
                      : 'bg-[var(--bg-inset)] border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB]'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div>
                <label className="block text-[11px] text-[#9CA3AF] mb-1">Mining Mode</label>
                <select
                  value={mineMode}
                  onChange={(e) => setMineMode(e.target.value as MiningMode)}
                  className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs text-[#E6E8EB]"
                >
                  <option value="single">Single Target</option>
                  <option value="resource">Resource Collection</option>
                  <option value="branch">Branch Mining</option>
                  <option value="surface">Surface Mining</option>
                  <option value="cave">Cave Exploration</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#9CA3AF] mb-1">Target Block Count</label>
                <input
                  type="number"
                  min={1}
                  max={128}
                  value={mineCount}
                  onChange={(e) => setMineCount(e.target.value)}
                  className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 pt-1 text-xs text-[#D1D5DB]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={avoidLava}
                  onChange={(e) => setAvoidLava(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Avoid adjacent lava & cliff drops
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={returnToChest}
                  onChange={(e) => setReturnToChest(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Deposit to nearest chest when full
              </label>
            </div>

            <button
              disabled={busy}
              onClick={handleStartMining}
              className="w-full py-2 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              Start Autonomous Mining ({mineCount}x {targetOre})
            </button>
          </div>

          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB]">Quick World Automation</h3>
            <p className="text-xs text-[#9CA3AF]">
              Execute verified real-world gathering routines using observed chunks only.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { label: 'Chop Nearby Trees (6)', fn: 'chopTrees', args: { count: 6 } },
                { label: 'Harvest Mature Crops', fn: 'farmCrops', args: { radius: 16 } },
                { label: 'Explore Underground Cave', fn: 'exploreCave', args: { maxDistance: 32 } },
                { label: 'Hunt Passive Food Mobs', fn: 'huntAnimals', args: { count: 2 } },
                { label: 'Find Observed Village', fn: 'findVillage', args: {} },
                { label: 'Explore Unknown Area', fn: 'explore', args: { radius: 24 } },
              ].map((act) => (
                <button
                  key={act.fn}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await apiFetch('/api/functions/execute', {
                        method: 'POST',
                        body: JSON.stringify({ functionName: act.fn, args: act.args }),
                      });
                      setStatusBanner({
                        ok: res.success,
                        text: res.success ? `${act.label}: ${JSON.stringify(res.data)}` : res.error || 'Failed',
                      });
                    } catch (err) {
                      setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-3 py-2.5 rounded text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[#E6E8EB] text-left cursor-pointer"
                >
                  {act.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* FISHING TAB */}
      {tab === 'fishing' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
                <Fish className="w-4 h-4 text-[var(--accent)]" />
                Automatic Fishing Loop
              </h3>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                  fishing.active
                    ? 'bg-[var(--accent)]/15 border-[var(--accent)]/40 text-[var(--accent)]'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[#9CA3AF]'
                }`}
              >
                {fishing.active ? 'Loop active' : 'Idle'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-mono text-[#9CA3AF] mb-1">
                  Target Catches (0 = infinite loop)
                </label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={fishMaxCatches}
                  onChange={(e) => setFishMaxCatches(e.target.value)}
                  className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 font-mono text-[#E6E8EB]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono text-[#9CA3AF] mb-1">
                  Cast Delay (ms)
                </label>
                <input
                  type="number"
                  min={200}
                  max={10000}
                  step={100}
                  value={fishDelayMs}
                  onChange={(e) => setFishDelayMs(e.target.value)}
                  className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 font-mono text-[#E6E8EB]"
                />
              </div>
            </div>

            <div className="space-y-2 text-xs text-[#D1D5DB]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fishWalkToWater}
                  onChange={(e) => setFishWalkToWater(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Walk to nearest water block automatically (within 32m)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fishAutoEat}
                  onChange={(e) => setFishAutoEat(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Auto-eat food between casts when hungry
              </label>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy || fishing.active || telemetry.status !== 'connected'}
                onClick={handleStartFishing}
                className="flex-1 py-2 rounded text-xs font-semibold bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                {fishing.active ? 'Fishing Loop Running...' : 'Start Fishing Loop'}
              </button>

              <button
                type="button"
                disabled={busy || !fishing.active}
                onClick={handleStopFishing}
                className="px-4 py-2 rounded text-xs font-medium bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#EF4444] hover:bg-[#EF4444]/25 disabled:opacity-40 flex items-center justify-center gap-1.5 transition-colors duration-150 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            </div>
          </div>

          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB]">Live Fishing Telemetry</h3>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3">
                <div className="text-[11px] font-mono text-[#9CA3AF]">Catches</div>
                <div className="text-lg font-mono font-semibold text-[var(--accent)] tabular-nums">{fishing.catches}</div>
              </div>
              <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3">
                <div className="text-[11px] font-mono text-[#9CA3AF]">Casts</div>
                <div className="text-lg font-mono font-semibold text-[#E6E8EB] tabular-nums">{fishing.casts}</div>
              </div>
              <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3">
                <div className="text-[11px] font-mono text-[#9CA3AF]">Errors</div>
                <div className="text-lg font-mono font-semibold text-[#F97316] tabular-nums">{fishing.errors}</div>
              </div>
            </div>
            <div className="text-xs font-mono text-[#9CA3AF] space-y-1">
              <div>
                Mode: <span className="text-[#E6E8EB]">{fishing.maxCatches > 0 ? `Target ${fishing.maxCatches} catches` : 'Continuous loop'}</span>
              </div>
              <div>
                Last Catch:{' '}
                <span className="text-[#E6E8EB]">
                  {fishing.lastCatchAt ? new Date(fishing.lastCatchAt).toLocaleTimeString() : 'None yet'}
                </span>
              </div>
              {fishing.lastError && (
                <div className="text-[#EF4444]">Last Error: {fishing.lastError}</div>
              )}
            </div>
            <p className="text-[11px] text-[#7D8590]">
              Requires a <code className="text-[#D1D5DB]">fishing_rod</code> in the bot&apos;s inventory and nearby water. You can also trigger this from Function Library (<code className="text-[#D1D5DB]">startFishing</code> / <code className="text-[#D1D5DB]">stopFishing</code>).
            </p>
          </div>
        </div>
      )}

      {/* WANDER TAB */}
      {tab === 'wander' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
                <Compass className="w-4 h-4 text-[var(--accent)]" />
                Autonomous World Wander
              </h3>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[11px] border ${
                  wanderStatus?.active
                    ? 'bg-[var(--accent)]/15 border-[var(--accent)]/40 text-[var(--accent)]'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[#9CA3AF]'
                }`}
              >
                {wanderStatus?.active ? 'Wandering' : 'Idle'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-mono text-[#9CA3AF] mb-1">
                  Wander Radius (8–96m)
                </label>
                <input
                  type="number"
                  min={8}
                  max={96}
                  value={wanderRadius}
                  onChange={(e) => setWanderRadius(e.target.value)}
                  className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 font-mono text-[#E6E8EB]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono text-[#9CA3AF] mb-1">
                  Step Delay (ms)
                </label>
                <input
                  type="number"
                  min={300}
                  max={15000}
                  value={wanderDelayMs}
                  onChange={(e) => setWanderDelayMs(e.target.value)}
                  className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 font-mono text-[#E6E8EB]"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
              <input
                type="checkbox"
                checked={wanderAutoRespawn}
                onChange={(e) => setWanderAutoRespawn(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Auto-respawn if killed &amp; resume wandering
            </label>

            <div className="flex items-center gap-2">
              <button
                onClick={handleStartWander}
                disabled={busy || telemetry.status !== 'connected' || Boolean(wanderStatus?.active)}
                className="flex-1 py-2 rounded bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-contrast)] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Start Wander
              </button>
              <button
                onClick={handleStopWander}
                disabled={busy || !wanderStatus?.active}
                className="px-4 py-2 rounded bg-[#EF4444]/15 border border-[#EF4444]/40 text-[#EF4444] hover:bg-[#EF4444]/25 disabled:opacity-40 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            </div>
          </div>

          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB]">Wander Telemetry</h3>
            <div className="grid grid-cols-2 gap-3 text-xs font-mono">
              <div className="bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded p-3">
                <div className="text-[10px] text-[#7D8590]">STEPS COMPLETED</div>
                <div className="text-xl text-[var(--accent)] mt-0.5">{wanderStatus?.stepsCompleted ?? 0}</div>
              </div>
              <div className="bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded p-3">
                <div className="text-[10px] text-[#7D8590]">AUTO RESPAWNS</div>
                <div className="text-xl text-[#E6E8EB] mt-0.5">{wanderStatus?.respawns ?? 0}</div>
              </div>
            </div>
            <div className="text-xs font-mono text-[#9CA3AF] space-y-1">
              <div>
                Last Destination:{' '}
                <span className="text-[#E6E8EB]">
                  {wanderStatus?.lastDestination
                    ? `${Math.round(wanderStatus.lastDestination.x)}, ${Math.round(wanderStatus.lastDestination.y)}, ${Math.round(wanderStatus.lastDestination.z)}`
                    : 'None yet'}
                </span>
              </div>
              {wanderStatus?.lastError && (
                <div className="text-[#EF4444]">Last Note: {wanderStatus.lastError}</div>
              )}
            </div>
            <p className="text-[11px] text-[#7D8590]">
              Respects restricted zones, avoids caves and hazards, and automatically sends respawn packets (or reconnects if the server drops on death) so the bot keeps wandering. Also available via <code className="text-[#D1D5DB]">/wander</code>, chat, or <code className="text-[#D1D5DB]">wander</code> function.
            </p>
          </div>
        </div>
      )}

      {/* BUILDING TAB */}
      {tab === 'building' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Left: Upload Schematic + Blueprint Selector */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-[#E6E8EB]">Schematics & Blueprints</h3>
              <button
                type="button"
                disabled={uploadingSchematic}
                onClick={() => schematicInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                {uploadingSchematic ? 'Parsing...' : 'Upload Schematic'}
              </button>
              <input
                ref={schematicInputRef}
                type="file"
                accept=".schem,.schematic,.litematic,.nbt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleSchematicUpload(file);
                  e.target.value = '';
                }}
              />
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) void handleSchematicUpload(file);
              }}
              className="border border-dashed border-[#2E3640] rounded px-3 py-2.5 text-center text-[11px] text-[#9CA3AF] bg-[var(--bg-inset)]/70"
            >
              Drop a <code className="text-[#E6E8EB]">.schem</code>, <code className="text-[#E6E8EB]">.litematic</code>,{' '}
              <code className="text-[#E6E8EB]">.schematic</code>, or <code className="text-[#E6E8EB]">.nbt</code> file here to extract item requirements & build it.
            </div>

            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {blueprints.map((bp) => {
                const isCustom = bp.id.startsWith('schem-');
                return (
                  <div
                    key={bp.id}
                    onClick={() => {
                      setSelectedBpId(bp.id);
                      setSkipBlocks([]);
                    }}
                    className={`w-full p-3 rounded border text-left transition-colors cursor-pointer ${
                      selectedBpId === bp.id
                        ? 'bg-[var(--accent)]/10 border-[var(--accent)]'
                        : 'bg-[var(--bg-inset)] border-[var(--border-subtle)] hover:border-[#3A434E]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#E6E8EB] truncate">
                        {bp.name}
                        {isCustom && (
                          <span className="ml-2 px-1.5 py-0.5 text-[9px] font-mono rounded bg-[#3B82F6]/20 text-[#60A5FA]">
                            SCHEMATIC
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[11px] text-[#9CA3AF]">
                          {bp.dimensions.x}x{bp.dimensions.y}x{bp.dimensions.z} · {bp.blocks.length} blk
                        </span>
                        {isCustom && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteBlueprint(bp.id);
                            }}
                            title="Remove uploaded schematic"
                            className="text-[#9CA3AF] hover:text-[#EF4444] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-[11px] text-[#9CA3AF] mt-1">{bp.description}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Choose Build Area, Preview, and Item Requirements + Skip List */}
          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#E6E8EB]">Choose Build Area & Origin</h3>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const dirX = Math.round(-Math.sin(telemetry.yaw) * 3);
                    const dirZ = Math.round(-Math.cos(telemetry.yaw) * 3);
                    setOriginX(String(Math.floor(telemetry.position.x) + dirX));
                    setOriginY(String(Math.floor(telemetry.position.y)));
                    setOriginZ(String(Math.floor(telemetry.position.z) + dirZ));
                  }}
                  className="text-[11px] px-2 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--accent)] hover:border-[var(--accent)] cursor-pointer"
                >
                  In Front of Bot
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOriginX(String(Math.floor(telemetry.position.x) + 2));
                    setOriginY(String(Math.floor(telemetry.position.y)));
                    setOriginZ(String(Math.floor(telemetry.position.z) + 2));
                  }}
                  className="text-[11px] px-2 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#E6E8EB] hover:border-[var(--accent)] cursor-pointer"
                >
                  Near Bot
                </button>
                {selectedBlock && (
                  <button
                    type="button"
                    onClick={() => {
                      setOriginX(String(selectedBlock.x));
                      setOriginY(String(selectedBlock.y + 1));
                      setOriginZ(String(selectedBlock.z));
                    }}
                    className="text-[11px] px-2 py-1 rounded bg-[#F97316]/15 border border-[#F97316]/40 text-[#F97316] hover:bg-[#F97316]/25 flex items-center gap-1 cursor-pointer"
                  >
                    <MapPin className="w-3 h-3" />
                    Selected ({selectedBlock.x},{selectedBlock.y + 1},{selectedBlock.z})
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                placeholder="Origin X (auto)"
                value={originX}
                onChange={(e) => setOriginX(e.target.value)}
                className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
              />
              <input
                type="number"
                placeholder="Origin Y (auto)"
                value={originY}
                onChange={(e) => setOriginY(e.target.value)}
                className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
              />
              <input
                type="number"
                placeholder="Origin Z (auto)"
                value={originZ}
                onChange={(e) => setOriginZ(e.target.value)}
                className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
              />
            </div>

            {/* Rotation & Area Bounds */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                <RotateCw className="w-3.5 h-3.5 text-[#9CA3AF]" />
                <span className="text-[#9CA3AF]">Rotation:</span>
                {([0, 90, 180, 270] as const).map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => setBuildRotation(deg)}
                    className={`px-2 py-0.5 rounded font-mono text-[11px] cursor-pointer ${
                      buildRotation === deg
                        ? 'bg-[var(--accent)] text-[var(--accent-contrast)] font-semibold'
                        : 'bg-[var(--bg-inset)] border border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB]'
                    }`}
                  >
                    {deg}°
                  </button>
                ))}
              </div>
              {selectedBlueprint && (
                <span className="font-mono text-[11px] text-[#9CA3AF]">
                  Area:{' '}
                  {buildRotation === 90 || buildRotation === 270
                    ? `${selectedBlueprint.dimensions.z}x${selectedBlueprint.dimensions.y}x${selectedBlueprint.dimensions.x}`
                    : `${selectedBlueprint.dimensions.x}x${selectedBlueprint.dimensions.y}x${selectedBlueprint.dimensions.z}`}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={busy || gatherQueue.active}
                onClick={() => void handleGatherMaterials(gatherQueue.paused && gatherQueue.blueprintId === selectedBpId)}
                className="px-3 py-2 rounded text-xs font-medium bg-[#3B82F6] text-white hover:bg-[#2563EB] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Package className="w-3.5 h-3.5" />
                {gatherQueue.active
                  ? 'Gathering Queue Active...'
                  : gatherQueue.paused && gatherQueue.blueprintId === selectedBpId
                  ? 'Resume Gather Queue'
                  : 'Gather Queue (Auto)'}
              </button>
              {gatherQueue.active && (
                <button
                  type="button"
                  onClick={() => void handleStopGather()}
                  className="px-2.5 py-2 rounded text-xs font-medium bg-[#EF4444]/15 border border-[#EF4444]/40 text-[#EF4444] hover:bg-[#EF4444]/25 flex items-center gap-1 cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  Pause Queue
                </button>
              )}
              <button
                disabled={busy}
                onClick={handlePreviewBuild}
                className="px-3 py-2 rounded text-xs font-medium bg-[#F97316] text-[var(--accent-contrast)] hover:bg-[#EA580C] flex items-center gap-1.5 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                Preview Area in 3D
              </button>
              <button
                disabled={busy}
                onClick={handleExecuteBuild}
                className="px-3 py-2 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Construct Build
              </button>
              <button
                onClick={() => apiFetch('/api/building/clear-preview', { method: 'POST' })}
                className="px-3 py-2 rounded text-xs font-medium bg-[#22272E] text-[#D1D5DB] hover:bg-[#2F3640] flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Preview
              </button>
            </div>

            {/* Interactive 2D World Map: Choose Build Area & No-Break Zones */}
            <BuildMap2D
              blueprint={selectedBlueprint}
              originX={originX !== '' ? Number(originX) : Math.floor(telemetry.position?.x || 0) + 2}
              originY={originY !== '' ? Number(originY) : Math.floor(telemetry.position?.y || 64)}
              originZ={originZ !== '' ? Number(originZ) : Math.floor(telemetry.position?.z || 0) + 2}
              rotation={buildRotation}
              onSelectOrigin={(x, y, z) => {
                setOriginX(String(x));
                setOriginY(String(y));
                setOriginZ(String(z));
              }}
              onAddRestrictedZone={handleAddRestrictedZone}
              onRemoveRestrictedZone={handleRemoveRestrictedZone}
            />

            {/* Required Items List with Skip Block/Item Checkboxes */}
            <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3 text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-medium">
                  {materialCheck?.sufficient ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-[var(--accent)]" />
                      <span className="text-[var(--accent)]">
                        Ready ({materialCheck.totalRequiredBlocks ?? 0} blocks to build
                        {skipBlocks.length > 0 ? `, ${materialCheck.totalSkippedBlocks ?? 0} skipped` : ''})
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-4 h-4 text-[#F97316]" />
                      <span className="text-[#F97316]">
                        Item Requirements ({Object.keys(blueprintBlockTotals).length} types)
                      </span>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!materialCheck) return;
                      const missingNames = Object.keys(materialCheck.missing || {});
                      setSkipBlocks(Array.from(new Set([...skipBlocks, ...missingNames])));
                    }}
                    className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-mono text-[#F97316] hover:border-[#F97316] cursor-pointer"
                  >
                    Skip Missing
                  </button>
                  {skipBlocks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSkipBlocks([])}
                      className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-mono text-[#9CA3AF] hover:text-[#E6E8EB] cursor-pointer"
                    >
                      Include All
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void refreshMaterials()}
                    title="Refresh inventory check"
                    className="p-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB] cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="font-mono text-[11px] space-y-1 max-h-[220px] overflow-y-auto pr-1">
                {Object.entries(blueprintBlockTotals)
                  .sort((a, b) => b[1] - a[1])
                  .map(([mat, totalCount]) => {
                    const isSkipped = skipBlocks.includes(mat);
                    const avail = materialCheck?.available?.[mat] ?? 0;
                    const enough = avail >= totalCount;
                    return (
                      <label
                        key={mat}
                        className={`flex items-center justify-between gap-2 px-2 py-1 rounded border cursor-pointer ${
                          isSkipped
                            ? 'bg-[#16191E]/60 border-[var(--border-subtle)] text-[#6B7280] line-through'
                            : 'bg-[var(--bg-card)] border-[var(--border-subtle)] text-[#D1D5DB] hover:border-[#3A434E]'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <input
                            type="checkbox"
                            checked={!isSkipped}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSkipBlocks((prev) => prev.filter((s) => s !== mat));
                              } else {
                                setSkipBlocks((prev) => (prev.includes(mat) ? prev : [...prev, mat]));
                              }
                            }}
                            className="accent-[var(--accent)]"
                            title={isSkipped ? 'Click to include in build' : 'Uncheck to skip this block/item'}
                          />
                          <span className="truncate">{mat}</span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0">
                          <span className={isSkipped ? 'text-[#6B7280]' : enough ? 'text-[var(--accent)]' : 'text-[#EF4444]'}>
                            {avail} / {totalCount}
                          </span>
                          <span className="text-[9px] uppercase px-1 py-0.5 rounded bg-[var(--bg-inset)] text-[#9CA3AF] no-underline">
                            {isSkipped ? 'SKIPPED' : enough ? 'OK' : 'NEED'}
                          </span>
                        </span>
                      </label>
                    );
                  })}
              </div>
              <p className="text-[10px] text-[#7D8590]">
                Uncheck any block or item above to skip placing it during preview and construction.
              </p>
            </div>

            {/* Live Ordered Schematic Resource Gathering Queue */}
            <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[#60A5FA] flex items-center gap-1.5">
                  <ListChecks className="w-3.5 h-3.5" />
                  Schematic Resource Queue ({gatherQueue.items.length})
                </span>
                <div className="flex items-center gap-2">
                  <label className="text-[10px] font-mono text-[#9CA3AF] flex items-center gap-1">
                    Reserve:
                    <input
                      type="number"
                      min={0}
                      max={64}
                      value={reserveExtra}
                      onChange={(e) => setReserveExtra(e.target.value)}
                      className="w-11 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-1 py-0.5 text-[10px] font-mono text-[#E6E8EB]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => void handlePlanQueue(true)}
                    className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-mono text-[#60A5FA] hover:border-[#60A5FA] cursor-pointer"
                  >
                    Re-Plan Order
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded p-2 text-[10px] font-mono">
                <div className="text-[#9CA3AF]">
                  Biome: <span className="text-[var(--accent)]">{gatherQueue.currentBiome || 'unknown'}</span>
                </div>
                <div className="text-[#9CA3AF]">
                  Next Dest: <span className="text-[#FACC15]">{gatherQueue.nextDestination || 'Local / Done'}</span>
                </div>
                <div className="text-[#9CA3AF]">
                  Collected: <span className="text-[#E6E8EB]">{gatherQueue.totalCollected}</span>
                </div>
                <div className="text-[#9CA3AF]">
                  Remaining: <span className="text-[#F97316]">{gatherQueue.remainingTotal}</span>
                </div>
                {gatherQueue.currentTaskDescription && (
                  <div className="col-span-2 text-[#D1D5DB] truncate">
                    Task: {gatherQueue.currentTaskDescription}
                  </div>
                )}
              </div>

              {gatherQueue.items.length === 0 ? (
                <p className="text-[11px] font-mono text-[#6B7280]">
                  Select or upload a schematic to generate an ordered biome-aware queue.
                </p>
              ) : (
                <div className="space-y-1 max-h-48 overflow-y-auto font-mono text-[10px] pr-1">
                  {gatherQueue.items.map((q) => {
                    const target = q.needToCollect > 0 ? q.needToCollect : q.required;
                    const done = q.needToCollect > 0 ? q.collected : q.required;
                    const badgeClass =
                      q.status === 'completed'
                        ? 'bg-[var(--accent)]/20 text-[var(--accent)]'
                        : q.status === 'failed'
                        ? 'bg-[#EF4444]/20 text-[#EF4444]'
                        : q.status === 'pending'
                        ? 'bg-[#1F2937] text-[#9CA3AF]'
                        : 'bg-[#3B82F6]/20 text-[#60A5FA]';
                    return (
                      <div
                        key={q.id}
                        className="flex items-center justify-between gap-2 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-2 py-1"
                      >
                        <div className="truncate">
                          <span className="text-[#9CA3AF] mr-1">{q.order}.</span>
                          <span className="text-[#E6E8EB]">{q.resource}</span>
                          {q.targetBiome && q.status !== 'completed' && (
                            <span className="text-[#7D8590] ml-1.5">({q.targetBiome})</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[#D1D5DB]">
                            {done} / {target}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded uppercase text-[9px] ${badgeClass}`}>
                            {q.status}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Persistent Biome Resource Memory */}
            <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#34D399] flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5" />
                  Biome Resource Memory ({Object.values(biomeMemory.resource_locations || {}).reduce((s, a) => s + a.length, 0)})
                </span>
                <button
                  type="button"
                  onClick={() => void handleScanBiomes()}
                  className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-mono text-[#34D399] hover:border-[#34D399] cursor-pointer"
                >
                  Scan Nearby
                </button>
              </div>
              {Object.keys(biomeMemory.resource_locations || {}).length === 0 ? (
                <p className="text-[11px] text-[#6B7280] font-mono">
                  No discovered resource biomes saved yet. Connect & explore or click Scan Nearby.
                </p>
              ) : (
                <div className="space-y-1 max-h-28 overflow-y-auto font-mono text-[10px]">
                  {Object.entries(biomeMemory.resource_locations).flatMap(([resName, locs]) =>
                    locs.map((loc) => (
                      <div
                        key={loc.id}
                        className="flex items-center justify-between bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-2 py-1"
                      >
                        <span className="text-[#E6E8EB] truncate">
                          {resName} · <span className="text-[#34D399]">{loc.biome}</span> @ ({loc.coordinates.x}, {loc.coordinates.y}, {loc.coordinates.z})
                        </span>
                        <span className={`text-[9px] uppercase ${loc.status === 'known' ? 'text-[var(--accent)]' : 'text-[#EF4444]'}`}>
                          {loc.status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Remembered Stash Chests */}
            <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#FACC15] flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5" />
                  Remembered Stash Chests ({chestMemory.length})
                </span>
                <span className="text-[10px] font-mono text-[#7D8590]">Extra build items auto-stored here</span>
              </div>
              {chestMemory.length === 0 ? (
                <p className="text-[11px] text-[#6B7280] font-mono">
                  No chests recorded yet. Surplus build items or opened chests will appear here.
                </p>
              ) : (
                <div className="space-y-1 max-h-28 overflow-y-auto font-mono text-[10px]">
                  {chestMemory.map((c) => (
                    <div key={c.key} className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded px-2 py-1">
                      <div className="text-[#FDE047]">
                        {c.label} ({c.x}, {c.y}, {c.z})
                      </div>
                      <div className="text-[#9CA3AF] truncate">
                        {Object.entries(c.items)
                          .map(([k, v]) => `${k} x${v}`)
                          .join(', ') || 'Empty chest'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* COMBAT TAB */}
      {tab === 'combat' && (
        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-5 max-w-2xl space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#E6E8EB]">Modular Combat Policy</h3>
              <p className="text-xs text-[#9CA3AF]">
                Respects Minecraft server attack cooldowns & visibility rules. No anti-cheat bypasses.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={combatPolicy.enabled}
                onChange={(e) => updateCombat({ enabled: e.target.checked })}
                className="accent-[var(--accent)] w-4 h-4"
              />
              <span className={combatPolicy.enabled ? 'text-[var(--accent)]' : 'text-[#9CA3AF]'}>
                {combatPolicy.enabled ? 'ACTIVE' : 'STANDBY'}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="flex items-center justify-between bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-3 py-2 cursor-pointer">
              <span>Engage Nearby Hostile Mobs</span>
              <input
                type="checkbox"
                checked={combatPolicy.attackHostiles}
                onChange={(e) => updateCombat({ attackHostiles: e.target.checked })}
                className="accent-[var(--accent)]"
              />
            </label>
            <label className="flex items-center justify-between bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-3 py-2 cursor-pointer">
              <span>Escort / Defend Player</span>
              <input
                type="checkbox"
                checked={combatPolicy.autoDefendPlayer}
                onChange={(e) => updateCombat({ autoDefendPlayer: e.target.checked })}
                className="accent-[var(--accent)]"
              />
            </label>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Protected Player Username</label>
              <input
                type="text"
                value={combatPolicy.protectUsername || ''}
                onChange={(e) => updateCombat({ protectUsername: e.target.value || null })}
                placeholder="e.g. Steve"
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs text-[#E6E8EB]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Preferred Weapon</label>
              <select
                value={combatPolicy.preferredWeapon}
                onChange={(e) => updateCombat({ preferredWeapon: e.target.value })}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs text-[#E6E8EB]"
              >
                <option value="sword">Sword</option>
                <option value="axe">Axe</option>
                <option value="any">Highest Tier Any</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">
                Engage Distance: <span className="font-mono text-[#E6E8EB]">{combatPolicy.maxEngageDistance}m</span>
              </label>
              <input
                type="range"
                min={4}
                max={24}
                value={combatPolicy.maxEngageDistance}
                onChange={(e) => updateCombat({ maxEngageDistance: Number(e.target.value) })}
                className="w-full accent-[#F97316]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">
                Retreat Health Threshold: <span className="font-mono text-[#E6E8EB]">{combatPolicy.retreatHealthThreshold} HP</span>
              </label>
              <input
                type="range"
                min={2}
                max={16}
                value={combatPolicy.retreatHealthThreshold}
                onChange={(e) => updateCombat({ retreatHealthThreshold: Number(e.target.value) })}
                className="w-full accent-[#EF4444]"
              />
            </div>
          </div>

          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await apiFetch('/api/functions/execute', {
                  method: 'POST',
                  body: JSON.stringify({ functionName: 'survive', args: {} }),
                });
                setStatusBanner({
                  ok: res.success,
                  text: res.success ? `Survival Prep: ${JSON.stringify(res.data)}` : res.error || 'Failed',
                });
              } catch (err) {
                setStatusBanner({ ok: false, text: err instanceof Error ? err.message : String(err) });
              } finally {
                setBusy(false);
              }
            }}
            className="px-4 py-2 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] cursor-pointer"
          >
            Run Survival Routine (Equip Armor + Weapon + Eat + Defend)
          </button>
        </div>
      )}

      {/* PRELOADED FUNCTION LIBRARY TAB */}
      {tab === 'functions' && (
        <div className="grid grid-cols-1 xl:grid-cols-[280px_1fr] gap-5">
          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-3 space-y-3">
            <div className="flex flex-wrap gap-1">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => {
                    setFnCategory(cat);
                    const first = PRELOADED_FUNCTIONS.find((f) => f.category === cat);
                    if (first) {
                      setSelectedFnName(first.name);
                      setFnArgs({});
                    }
                  }}
                  className={`px-2 py-1 rounded text-[10px] font-mono cursor-pointer ${
                    fnCategory === cat ? 'bg-[var(--accent)] text-[var(--accent-contrast)]' : 'bg-[var(--bg-inset)] text-[#9CA3AF]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="space-y-1 max-h-[380px] overflow-y-auto">
              {PRELOADED_FUNCTIONS.filter((f) => f.category === fnCategory).map((fn) => (
                <button
                  key={fn.name}
                  onClick={() => {
                    setSelectedFnName(fn.name);
                    setFnArgs({});
                    setFnOutput(null);
                  }}
                  className={`w-full px-2.5 py-2 rounded text-left text-xs font-mono cursor-pointer ${
                    selectedFnName === fn.name
                      ? 'bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/40'
                      : 'text-[#D1D5DB] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  {fn.name}()
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
            <div>
              <div className="text-xs font-mono text-[#F97316]">{selectedFn.category}</div>
              <h3 className="font-mono text-base font-semibold text-[#E6E8EB]">{selectedFn.name}()</h3>
              <p className="text-xs text-[#9CA3AF] mt-1">{selectedFn.description}</p>
            </div>

            {selectedFn.params.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {selectedFn.params.map((p) => (
                  <div key={p.name}>
                    <label className="block text-[11px] font-mono text-[#9CA3AF] mb-1">
                      {p.name} ({p.type}){p.required ? ' *' : ''}
                    </label>
                    <input
                      type="text"
                      value={fnArgs[p.name] ?? (p.defaultValue !== undefined ? String(p.defaultValue) : '')}
                      onChange={(e) => setFnArgs((prev) => ({ ...prev, [p.name]: e.target.value }))}
                      className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
                    />
                  </div>
                ))}
              </div>
            )}

            <button
              disabled={busy}
              onClick={handleRunFunction}
              className="px-4 py-2 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              Execute {selectedFn.name}()
            </button>

            {fnOutput && (
              <pre className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-3 text-[11px] font-mono text-[#D1D5DB] overflow-x-auto max-h-60">
                {fnOutput}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
