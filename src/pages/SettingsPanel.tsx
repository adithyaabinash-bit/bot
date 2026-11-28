import React, { useEffect, useState } from 'react';
import {
  Plug,
  Unplug,
  RefreshCw,
  Server,
  ShieldCheck,
  Puzzle,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Play,
  Square,
  Radar,
  MessageSquare,
  Bookmark,
} from 'lucide-react';
import type { AuthMode, ChatTaskConfig, SavedServerProfile, VersionCompatibilityReport } from '../../shared/types/index.ts';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';

export const SettingsPanel: React.FC = () => {
  const telemetry = useMineAIStore((s) => s.telemetry);
  const connectionConfig = useMineAIStore((s) => s.connectionConfig);
  const compatibility = useMineAIStore((s) => s.compatibility);
  const msAuthPrompt = useMineAIStore((s) => s.msAuthPrompt);
  const plugins = useMineAIStore((s) => s.plugins);
  const sandbox = useMineAIStore((s) => s.sandbox);
  const chatTaskConfig = useMineAIStore((s) => s.chatTaskConfig);
  const chatTaskHistory = useMineAIStore((s) => s.chatTaskHistory);
  const savedServers = useMineAIStore((s) => s.savedServers);
  const setActiveNav = useMineAIStore((s) => s.setActiveNav);

  const [host, setHost] = useState(connectionConfig.host);
  const [port, setPort] = useState(String(connectionConfig.port));
  const [username, setUsername] = useState(connectionConfig.username);
  const [auth, setAuth] = useState<AuthMode>(connectionConfig.auth);
  const [version, setVersion] = useState(connectionConfig.version);
  const [timeoutMs, setTimeoutMs] = useState(String(connectionConfig.timeoutMs));
  const [keepAliveTimeoutMs, setKeepAliveTimeoutMs] = useState(String(connectionConfig.keepAliveTimeoutMs || 60000));
  const [autoReconnect, setAutoReconnect] = useState(connectionConfig.autoReconnect);

  const [chatPrefixInput, setChatPrefixInput] = useState(chatTaskConfig.prefix);
  const [allowlistInput, setAllowlistInput] = useState(chatTaskConfig.allowlist.join(', '));

  const [selectableVersions, setSelectableVersions] = useState<string[]>(['auto', '26.3', '26.1', '1.21.4', '1.21.1', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2', '1.8.8']);
  const [matrix, setMatrix] = useState<VersionCompatibilityReport[]>([]);
  const [sandboxVersion, setSandboxVersion] = useState('1.20.1');

  const [pingResult, setPingResult] = useState<string | null>(null);
  const [connFeedback, setConnFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setChatPrefixInput(chatTaskConfig.prefix);
    setAllowlistInput(chatTaskConfig.allowlist.join(', '));
  }, [chatTaskConfig.prefix, chatTaskConfig.allowlist]);

  useEffect(() => {
    apiFetch<{ matrix: VersionCompatibilityReport[]; selectable: string[] }>('/api/version/matrix')
      .then((res) => {
        if (res.matrix) setMatrix(res.matrix);
        if (res.selectable) setSelectableVersions(res.selectable);
      })
      .catch(() => undefined);
  }, []);

  const handleProbeServer = async () => {
    setBusy(true);
    setPingResult(null);
    try {
      const res = await apiFetch('/api/connection/ping', {
        method: 'POST',
        body: JSON.stringify({ host, port: Number(port) }),
      });
      if (res.ping?.reachable) {
        setPingResult(
          `Reachable · MC ${res.ping.detectedVersion} (proto ${res.ping.protocolVersion}) · ${res.ping.latencyMs}ms · Players ${res.ping.playersOnline}/${res.ping.playersMax} · ${res.ping.motd}`
        );
      } else {
        setPingResult(`Unreachable: ${res.ping?.error || 'No response'}`);
      }
    } catch (err) {
      setPingResult(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConnect = async (e?: React.FormEvent, override?: Partial<{ host: string; port: number; version: string; auth: AuthMode }>) => {
    e?.preventDefault();
    setBusy(true);
    setConnFeedback(null);
    const targetHost = (override?.host ?? host).trim();
    const targetPort = Number(override?.port ?? port) || 25565;
    const targetVersion = override?.version ?? version;
    const targetAuth = override?.auth ?? auth;
    try {
      const res = await apiFetch('/api/connection/connect', {
        method: 'POST',
        body: JSON.stringify({
          host: targetHost,
          port: targetPort,
          username: username.trim() || 'MineAI_Unit01',
          auth: targetAuth,
          version: targetVersion,
          timeoutMs: Number(timeoutMs) || 20000,
          keepAliveTimeoutMs: Math.max(30000, Number(keepAliveTimeoutMs) || 60000),
          autoReconnect,
        }),
      });
      setConnFeedback({
        ok: true,
        text: `Connected to ${targetHost}:${targetPort} as ${res.telemetry?.username} (MC ${res.telemetry?.serverVersion})`,
      });
    } catch (err) {
      setConnFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadSavedServer = (srv: SavedServerProfile, autoConnect: boolean) => {
    if (!srv.connectable) return;
    setHost(srv.host);
    setPort(String(srv.port));
    setVersion(srv.version);
    setAuth(srv.auth);
    if (autoConnect) {
      void handleConnect(undefined, { host: srv.host, port: srv.port, version: srv.version, auth: srv.auth });
    } else {
      setConnFeedback({ ok: true, text: `Loaded saved Java server: ${srv.host}:${srv.port}` });
    }
  };

  const updateChatTaskConfig = async (patch: Partial<ChatTaskConfig>) => {
    try {
      await apiFetch('/api/chat-tasks/config', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    } catch (err) {
      setConnFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/connection/disconnect', { method: 'POST' });
      setConnFeedback({ ok: true, text: 'Disconnected cleanly.' });
    } finally {
      setBusy(false);
    }
  };

  const handleStartAndConnectSandbox = async () => {
    setBusy(true);
    setConnFeedback(null);
    try {
      const startRes = await apiFetch<{ sandbox: { host: string; port: number; version: string } }>('/api/sandbox/start', {
        method: 'POST',
        body: JSON.stringify({ port: 25565, version: sandboxVersion }),
      });
      const sb = startRes.sandbox;
      setHost(sb.host);
      setPort(String(sb.port));
      setAuth('offline');
      setVersion('auto');
      const connRes = await apiFetch('/api/connection/connect', {
        method: 'POST',
        body: JSON.stringify({
          host: sb.host,
          port: sb.port,
          username: username.trim() || 'MineAI_Unit01',
          auth: 'offline',
          version: 'auto',
          timeoutMs: 20000,
          keepAliveTimeoutMs: Math.max(30000, Number(keepAliveTimeoutMs) || 60000),
          autoReconnect,
        }),
      });
      setConnFeedback({
        ok: true,
        text: `Local Java ${sb.version} server running on ${sb.host}:${sb.port} — bot "${connRes.telemetry?.username}" spawned!`,
      });
      setActiveNav('dashboard');
    } catch (err) {
      setConnFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePlugin = async (id: string, enabled: boolean) => {
    try {
      await apiFetch(`/api/plugins/${id}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
    } catch (err) {
      setConnFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="h-full overflow-y-auto p-5 space-y-6">
      <div className="border-b border-[var(--border-subtle)] pb-3">
        <h2 className="font-display text-lg font-semibold text-[#E6E8EB]">
          Server Connection, Version Matrix & Plugins
        </h2>
        <p className="text-xs text-[#9CA3AF] mt-0.5">
          Connect via Mineflayer to any Minecraft Java Edition server (1.8.x–1.21.x+) or launch the local protocol test server
        </p>
      </div>

      {connFeedback && (
        <div
          className={`px-3 py-2 rounded text-xs font-mono border ${
            connFeedback.ok
              ? 'bg-[var(--accent)]/10 border-[var(--accent)]/40 text-[#4ADE80]'
              : 'bg-[#EF4444]/10 border-[#EF4444]/40 text-[#F87171]'
          }`}
        >
          {connFeedback.text}
        </div>
      )}

      {/* Microsoft OAuth Device Flow Banner (never stores plaintext secrets) */}
      {msAuthPrompt && (
        <div className="bg-[#F97316]/12 border border-[#F97316]/50 rounded-md p-4 space-y-1.5 text-xs">
          <div className="font-display font-semibold text-[#F97316]">Microsoft Account Authentication Required</div>
          <p className="text-[#E6E8EB]">{msAuthPrompt.message}</p>
          <div className="font-mono text-sm text-[var(--accent)]">
            Verification URL: {msAuthPrompt.verificationUri} · Code: <strong>{msAuthPrompt.userCode}</strong>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Bot Connection Interface */}
        <form onSubmit={handleConnect} className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
              <Plug className="w-4 h-4 text-[var(--accent)]" />
              Minecraft Java Server Connection
            </h3>
            <span className="font-mono text-xs text-[#9CA3AF]">
              State: <span className={telemetry.status === 'connected' ? 'text-[var(--accent)]' : 'text-[#F97316]'}>{telemetry.status.toUpperCase()}</span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Server IP / Hostname</label>
              <input
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="127.0.0.1 or play.example.net"
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Port</label>
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Bot Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Authentication</label>
              <select
                value={auth}
                onChange={(e) => setAuth(e.target.value as AuthMode)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs text-[#E6E8EB]"
              >
                <option value="offline">Offline Mode</option>
                <option value="microsoft">Microsoft OAuth (Device Flow)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Minecraft Version</label>
              <select
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
              >
                {selectableVersions.map((v) => (
                  <option key={v} value={v}>
                    {v === 'auto' ? 'Auto-Detect' : v}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Connect Timeout (ms)</label>
              <input
                type="number"
                min={5000}
                max={60000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#E6E8EB]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Keep-Alive Timeout (ms)</label>
              <input
                type="number"
                min={30000}
                max={180000}
                step={5000}
                value={keepAliveTimeoutMs}
                onChange={(e) => setKeepAliveTimeoutMs(e.target.value)}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#E6E8EB]"
              />
            </div>

            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoReconnect}
                  onChange={(e) => setAutoReconnect(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Auto-Reconnect
              </label>
            </div>
          </div>

          {pingResult && (
            <div className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-3 py-2 text-[11px] font-mono text-[#D1D5DB]">
              {pingResult}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handleProbeServer}
              className="px-3 py-2 rounded text-xs font-medium bg-[var(--bg-elevated)] border border-[#2D3540] text-[#E6E8EB] hover:border-[var(--accent)] flex items-center gap-1.5 cursor-pointer"
            >
              <Radar className="w-3.5 h-3.5 text-[#F97316]" />
              Probe Server
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Plug className="w-3.5 h-3.5" />
              Connect
            </button>
            <button
              type="button"
              disabled={busy || telemetry.status !== 'connected'}
              onClick={handleDisconnect}
              className="px-3 py-2 rounded text-xs font-medium bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/40 hover:bg-[#EF4444]/25 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
            >
              <Unplug className="w-3.5 h-3.5" />
              Disconnect
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => apiFetch('/api/connection/reconnect', { method: 'POST' })}
              className="px-3 py-2 rounded text-xs font-medium bg-[var(--bg-elevated)] text-[#D1D5DB] hover:bg-[#282F38] flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reconnect
            </button>
          </div>
        </form>

        {/* Local Minecraft Java Protocol Test Server */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
              <Server className="w-4 h-4 text-[#F97316]" />
              Local Minecraft Java Protocol Server
            </h3>
            <span className={`font-mono text-xs ${sandbox.running ? 'text-[var(--accent)]' : 'text-[#7D8590]'}`}>
              {sandbox.running ? `LISTENING :${sandbox.port} (${sandbox.version})` : 'STOPPED'}
            </span>
          </div>

          <p className="text-xs text-[#9CA3AF] leading-relaxed">
            Runs a genuine local Minecraft Java Edition TCP server via <span className="font-mono text-[#D1D5DB]">minecraft-protocol</span> &amp; <span className="font-mono text-[#D1D5DB]">prismarine-chunk</span> with real chunks, ores, trees, lava/water hazards, workstations, and entities so you can test Mineflayer pathfinding, mining, building, radar, and 3D viewing immediately.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sandboxVersion}
              onChange={(e) => setSandboxVersion(e.target.value)}
              className="bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-2 text-xs font-mono text-[#E6E8EB]"
            >
              <option value="26.3">Minecraft 26.3 (Wilderness Bound · Proto 777)</option>
              <option value="1.20.1">Minecraft 1.20.1 (Extended Height)</option>
              <option value="1.16.5">Minecraft 1.16.5 (Nether Update)</option>
              <option value="1.12.2">Minecraft 1.12.2 (Pre-Flattening Legacy)</option>
            </select>

            <button
              disabled={busy}
              onClick={handleStartAndConnectSandbox}
              className="px-4 py-2 rounded text-xs font-medium bg-[#F97316] text-[var(--accent-contrast)] hover:bg-[#EA580C] disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Start &amp; Connect Local Server
            </button>

            {sandbox.running && (
              <button
                disabled={busy}
                onClick={() => apiFetch('/api/sandbox/stop', { method: 'POST' })}
                className="px-3 py-2 rounded text-xs font-medium bg-[#22272E] text-[#EF4444] hover:bg-[#2E343D] flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Stop Server
              </button>
            )}
          </div>

          {/* Active Connection Version Report */}
          {compatibility && (
            <div className="bg-[var(--bg-inset)] border border-[#242A32] rounded p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between font-mono">
                <span className="text-[#E6E8EB]">Active Protocol Report: MC {compatibility.version}</span>
                <span className={compatibility.supportLevel === 'full' ? 'text-[var(--accent)]' : 'text-[#F97316]'}>
                  {compatibility.supportLevel.toUpperCase()} (Proto {compatibility.protocolVersion})
                </span>
              </div>
              <div className="text-[11px] text-[#9CA3AF]">
                World Y: {compatibility.minY}..{compatibility.maxY} · Offhand: {compatibility.features.offhandSlot ? 'Yes' : 'No'} · Flattening: {compatibility.features.newBlockStates ? '1.13+' : 'Legacy'}
              </div>
              {compatibility.unsupportedFeatures.length > 0 && (
                <div className="text-[11px] text-[#F97316]">
                  Unsupported on this version: {compatibility.unsupportedFeatures.join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Saved Test Servers & In-Game Chat Tasks */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Saved Test Servers */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
              <Bookmark className="w-4 h-4 text-[#F97316]" />
              Saved Test Servers
            </h3>
            <span className="text-[11px] text-[#7D8590]">Java protocol active · Bedrock reference only</span>
          </div>

          <div className="space-y-2.5">
            {savedServers.map((srv) => (
              <div
                key={srv.id}
                className="bg-[var(--bg-inset)] border border-[#242A32] rounded p-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-[#E6E8EB]">{srv.label}</span>
                    <span className="text-[#4B5563]">·</span>
                    <span className={srv.connectable ? 'font-mono text-[var(--accent)]' : 'font-mono text-[#9CA3AF]'}>
                      {srv.edition === 'java' ? 'Java Edition' : 'Bedrock Reference'}
                    </span>
                  </div>
                  <div className="font-mono text-xs text-[#D1D5DB] tabular-nums">
                    {srv.host}:{srv.port}
                  </div>
                  <div className="text-[11px] text-[#7D8590]">{srv.notes}</div>
                </div>

                {srv.connectable ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleLoadSavedServer(srv, false)}
                      className="px-2.5 py-1.5 rounded text-xs font-medium bg-[var(--bg-elevated)] border border-[#2D3540] text-[#E6E8EB] hover:border-[var(--accent)] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleLoadSavedServer(srv, true)}
                      className="px-3 py-1.5 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Connect
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] font-mono text-[#7D8590] shrink-0">
                    Reference Only
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* In-Game Minecraft Chat Task Listener */}
        <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[var(--accent)]" />
              In-Game Chat Tasks
            </h3>
            <button
              type="button"
              onClick={() => updateChatTaskConfig({ enabled: !chatTaskConfig.enabled })}
              className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                chatTaskConfig.enabled
                  ? 'bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/40'
                  : 'bg-[#1D2228] text-[#9CA3AF] border border-[#2D3540]'
              }`}
            >
              {chatTaskConfig.enabled ? 'Listener Active' : 'Listener Paused'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Trigger Prefix</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={chatPrefixInput}
                  onChange={(e) => setChatPrefixInput(e.target.value)}
                  onBlur={() => updateChatTaskConfig({ prefix: chatPrefixInput })}
                  className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Access Control</label>
              <select
                value={chatTaskConfig.accessMode}
                onChange={(e) => updateChatTaskConfig({ accessMode: e.target.value as ChatTaskConfig['accessMode'] })}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs text-[#E6E8EB]"
              >
                <option value="anyone">Anyone on Server</option>
                <option value="allowlist">Allowlist Only</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Player Cooldown (ms)</label>
              <input
                type="number"
                min={500}
                max={30000}
                step={500}
                value={chatTaskConfig.cooldownMs}
                onChange={(e) => updateChatTaskConfig({ cooldownMs: Number(e.target.value) })}
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#E6E8EB]"
              />
            </div>
          </div>

          {chatTaskConfig.accessMode === 'allowlist' && (
            <div>
              <label className="block text-[11px] text-[#9CA3AF] mb-1">Allowed Player Usernames (comma-separated)</label>
              <input
                type="text"
                value={allowlistInput}
                onChange={(e) => setAllowlistInput(e.target.value)}
                onBlur={() =>
                  updateChatTaskConfig({
                    allowlist: allowlistInput
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Steve, Alex"
                className="w-full bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5 text-xs font-mono text-[#E6E8EB]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="flex items-center justify-between gap-2 bg-[var(--bg-inset)] border border-[#242A32] rounded px-2.5 py-1.5 text-xs text-[#D1D5DB] cursor-pointer">
              <span>Bot Name Mention</span>
              <input
                type="checkbox"
                checked={chatTaskConfig.allowBotNameMention}
                onChange={(e) => updateChatTaskConfig({ allowBotNameMention: e.target.checked })}
                className="accent-[var(--accent)]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 bg-[var(--bg-inset)] border border-[#242A32] rounded px-2.5 py-1.5 text-xs text-[#D1D5DB] cursor-pointer">
              <span>Brief Chat Replies</span>
              <input
                type="checkbox"
                checked={chatTaskConfig.replyInChat}
                onChange={(e) => updateChatTaskConfig({ replyInChat: e.target.checked })}
                className="accent-[var(--accent)]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 bg-[var(--bg-inset)] border border-[#242A32] rounded px-2.5 py-1.5 text-xs text-[#D1D5DB] cursor-pointer">
              <span>AI Natural Fallback</span>
              <input
                type="checkbox"
                checked={chatTaskConfig.useAiFallback}
                onChange={(e) => updateChatTaskConfig({ useAiFallback: e.target.checked })}
                className="accent-[var(--accent)]"
              />
            </label>
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
            <div className="text-[11px] text-[#9CA3AF]">
              Trigger examples: <span className="font-mono text-[#D1D5DB]">{chatTaskConfig.prefix} come</span> ·{' '}
              <span className="font-mono text-[#D1D5DB]">{chatTaskConfig.prefix} mine iron 4</span> ·{' '}
              <span className="font-mono text-[#D1D5DB]">{username || 'MineAI_Unit01'} follow me</span>
            </div>
            {chatTaskHistory.length === 0 ? (
              <div className="text-[11px] text-[#7D8590]">No in-game chat tasks received yet.</div>
            ) : (
              <div className="max-h-28 overflow-y-auto space-y-1 font-mono text-[11px]">
                {chatTaskHistory.slice(0, 6).map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 bg-[var(--bg-inset)] border border-[#242A32] rounded px-2 py-1">
                    <span className="truncate text-[#D1D5DB]">
                      &lt;{item.sender}&gt; {item.parsedCommand}
                    </span>
                    <span
                      className={`shrink-0 uppercase text-[10px] ${
                        item.status === 'completed'
                          ? 'text-[var(--accent)]'
                          : item.status === 'failed'
                          ? 'text-[#EF4444]'
                          : 'text-[#F97316]'
                      }`}
                    >
                      {item.mode} · {item.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Plugin Manager */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md p-4 space-y-3">
        <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
          <Puzzle className="w-4 h-4 text-[var(--accent)]" />
          Plugin Architecture ({plugins.filter((p) => p.enabled).length}/{plugins.length} active)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {plugins.map((pl) => (
            <div
              key={pl.id}
              className="bg-[var(--bg-inset)] border border-[#242A32] rounded p-3 flex items-start justify-between gap-3"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#E6E8EB]">{pl.name}</span>
                  <span className="text-[11px] font-mono text-[#7D8590]">v{pl.version}</span>
                </div>
                <p className="text-[11px] text-[#9CA3AF] leading-relaxed">{pl.description}</p>
                <div className="text-[10px] font-mono text-[#6B7280]">
                  Perms: {pl.permissions.join(', ')}
                  {pl.dependencies.length > 0 ? ` · Deps: ${pl.dependencies.join(', ')}` : ''}
                </div>
                {pl.lastError && <div className="text-[10px] text-[#F97316]">{pl.lastError}</div>}
              </div>

              <button
                onClick={() => handleTogglePlugin(pl.id, !pl.enabled)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium shrink-0 cursor-pointer ${
                  pl.enabled
                    ? 'bg-[var(--accent)]/15 text-[var(--accent)] border border-[var(--accent)]/40'
                    : 'bg-[#1D2228] text-[#9CA3AF] border border-[#2D3540]'
                }`}
              >
                {pl.enabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Minecraft Version Compatibility Matrix */}
      <div className="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-[#E6E8EB] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[var(--accent)]" />
            Minecraft Java Version Compatibility Matrix (1.8.x – 1.21.x+)
          </h3>
          <span className="text-[11px] font-mono text-[#7D8590]">
            Backed by minecraft-data &amp; mineflayer.testedVersions
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-elevated)] text-[#9CA3AF] border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-2 px-3 font-medium">Version</th>
                <th className="py-2 px-3 font-medium">Protocol</th>
                <th className="py-2 px-3 font-medium">Support</th>
                <th className="py-2 px-3 font-medium">Height Range</th>
                <th className="py-2 px-3 font-medium">Offhand</th>
                <th className="py-2 px-3 font-medium">Limitations / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#20252C] font-mono tabular-nums">
              {matrix.map((row) => (
                <tr key={row.version} className="hover:bg-[#1A1F25]">
                  <td className="py-2 px-3 text-[#E6E8EB] font-medium">{row.version}</td>
                  <td className="py-2 px-3 text-[#9CA3AF]">{row.protocolVersion}</td>
                  <td className="py-2 px-3">
                    <span className="inline-flex items-center gap-1">
                      {row.supportLevel === 'full' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                      ) : row.supportLevel === 'partial' ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-[#F97316]" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-[#EF4444]" />
                      )}
                      <span
                        className={
                          row.supportLevel === 'full'
                            ? 'text-[var(--accent)]'
                            : row.supportLevel === 'partial'
                            ? 'text-[#F97316]'
                            : 'text-[#EF4444]'
                        }
                      >
                        {row.supportLevel}
                      </span>
                    </span>
                  </td>
                  <td className="py-2 px-3 text-[#9CA3AF]">
                    {row.minY}..{row.maxY}
                  </td>
                  <td className="py-2 px-3 text-[#9CA3AF]">{row.features.offhandSlot ? 'Yes' : 'No'}</td>
                  <td className="py-2 px-3 font-sans text-[11px] text-[#9CA3AF]">
                    {row.unsupportedFeatures.length > 0 ? row.unsupportedFeatures[0] : 'Full modern feature set'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
