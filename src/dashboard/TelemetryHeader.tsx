import React from 'react';
import { Heart, Drumstick, Activity, Wifi, WifiOff, Plug, Menu, PanelRight, AlertCircle, Loader2 } from 'lucide-react';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';

interface TelemetryHeaderProps {
  onOpenMobileNav?: () => void;
  showInspectorToggle?: boolean;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
}

export const TelemetryHeader: React.FC<TelemetryHeaderProps> = ({
  onOpenMobileNav,
  showInspectorToggle = false,
  inspectorOpen = true,
  onToggleInspector,
}) => {
  const telemetry = useMineAIStore((s) => s.telemetry);
  const pathfinding = useMineAIStore((s) => s.pathfinding);
  const setActiveNav = useMineAIStore((s) => s.setActiveNav);

  const connected = telemetry.status === 'connected';
  const connecting = telemetry.status === 'connecting' || telemetry.status === 'reconnecting' || telemetry.status === 'authenticating';
  const isError = telemetry.status === 'error';
  const healthPct = Math.max(0, Math.min(100, (telemetry.health / Math.max(1, telemetry.maxHealth)) * 100));
  const foodPct = Math.max(0, Math.min(100, (telemetry.food / 20) * 100));

  return (
    <header className="h-[48px] shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-3 sm:px-4 flex items-center justify-between gap-3">
      {/* Left: Mobile Menu + Connection & Bot Identity */}
      <div className="flex items-center gap-3 min-w-0">
        {onOpenMobileNav && (
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
            className="md:hidden p-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB] hover:border-[var(--border-strong)] transition-colors duration-150 cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}

        <div
          className={`flex items-center gap-2 px-2.5 py-1 rounded-md border text-[11px] font-mono whitespace-nowrap shrink-0 ${
            connected
              ? 'bg-[var(--accent)]/10 border-[var(--accent)]/30 text-[var(--accent)]'
              : connecting
              ? 'bg-[#F97316]/10 border-[#F97316]/30 text-[#F97316]'
              : isError
              ? 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#EF4444]'
              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[#9CA3AF]'
          }`}
          title={telemetry.lastError || `${telemetry.serverHost}:${telemetry.serverPort}`}
        >
          {connected ? (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] status-dot-live" aria-hidden="true" />
              <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
            </>
          ) : connecting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : isError ? (
            <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <WifiOff className="w-3.5 h-3.5 text-[#7D8590]" aria-hidden="true" />
          )}
          <span className="font-medium">
            {telemetry.status.charAt(0).toUpperCase() + telemetry.status.slice(1)}
          </span>
        </div>

        <span className="hidden sm:inline text-[#2A303A]" aria-hidden="true">|</span>

        <div className="hidden sm:flex items-center gap-2.5 text-xs font-mono tabular-nums text-[#9CA3AF] truncate">
          <span className="text-[#E6E8EB] font-medium">{telemetry.username}</span>
          {connected && (
            <>
              <span className="text-[#4B5563]">·</span>
              <span className="text-[#D1D5DB]">MC {telemetry.serverVersion}</span>
              <span className="text-[#4B5563]">·</span>
              <span className={telemetry.ping > 200 ? 'text-[#F97316]' : 'text-[#9CA3AF]'}>
                {telemetry.ping}ms
              </span>
              <span className="hidden xl:inline text-[#4B5563]">·</span>
              <span className="hidden xl:inline text-[#D1D5DB]">
                {telemetry.position.x.toFixed(1)}, {telemetry.position.y.toFixed(1)}, {telemetry.position.z.toFixed(1)}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Center/Right: Health, Food, Path Status, Primary Connection Action */}
      <div className="flex items-center gap-3 shrink-0">
        {connected && (
          <div className="hidden lg:flex items-center gap-4 text-xs font-mono tabular-nums mr-1">
            <div className="flex items-center gap-2" title={`Health: ${telemetry.health.toFixed(0)}/${telemetry.maxHealth}`}>
              <Heart className="w-3.5 h-3.5 text-[#EF4444]" aria-hidden="true" />
              <div className="w-16 h-1.5 bg-[#232830] rounded-full overflow-hidden">
                <div className="h-full bg-[#EF4444] transition-[width] duration-150" style={{ width: `${healthPct}%` }} />
              </div>
              <span className="text-[#E6E8EB] w-8">{telemetry.health.toFixed(0)}/20</span>
            </div>

            <div className="flex items-center gap-2" title={`Food: ${telemetry.food.toFixed(0)}/20`}>
              <Drumstick className="w-3.5 h-3.5 text-[#F97316]" aria-hidden="true" />
              <div className="w-16 h-1.5 bg-[#232830] rounded-full overflow-hidden">
                <div className="h-full bg-[#F97316] transition-[width] duration-150" style={{ width: `${foodPct}%` }} />
              </div>
              <span className="text-[#E6E8EB] w-8">{telemetry.food.toFixed(0)}/20</span>
            </div>

            <div className="hidden xl:flex items-center gap-1.5 text-[#9CA3AF] px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
              <Activity className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>Path: <span className="text-[#E6E8EB]">{pathfinding.status}</span></span>
            </div>
          </div>
        )}

        {connected ? (
          <button
            type="button"
            onClick={() => apiFetch('/api/connection/disconnect', { method: 'POST' })}
            className="px-3 py-1.5 rounded-md text-xs font-medium bg-[var(--bg-elevated)] border border-[#2F3641] text-[#E6E8EB] hover:border-[#EF4444] hover:text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setActiveNav('settings')}
            className="px-3 py-1.5 rounded-md text-xs font-semibold bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] transition-colors duration-150 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plug className="w-3.5 h-3.5" aria-hidden="true" />
            Connect Server
          </button>
        )}

        {showInspectorToggle && onToggleInspector && (
          <button
            type="button"
            onClick={onToggleInspector}
            aria-label={inspectorOpen ? 'Hide inspector panel' : 'Show inspector panel'}
            aria-pressed={inspectorOpen}
            title={inspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
            className={`p-1.5 rounded-md border transition-colors duration-150 cursor-pointer shrink-0 ${
              inspectorOpen
                ? 'bg-[var(--accent)]/12 border-[var(--accent)]/35 text-[var(--accent)]'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[#9CA3AF] hover:text-[#E6E8EB] hover:border-[var(--border-strong)]'
            }`}
          >
            <PanelRight className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  );
};
