import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Globe,
  Navigation,
  Radar,
  Backpack,
  Cpu,
  Bot,
  Terminal,
  Settings,
  X,
  Palette,
} from 'lucide-react';
import { MineAIWebSocketClient } from './services/api.ts';
import { useMineAIStore, type NavSection } from './stores/mineaiStore.ts';
import { TelemetryHeader } from './dashboard/TelemetryHeader.tsx';
import { RightInspectorPanel } from './dashboard/RightInspectorPanel.tsx';
import { WorldViewer3D } from './viewer/WorldViewer3D.tsx';
import { PathfindingPanel } from './pathfinding/PathfindingPanel.tsx';
import { EntityRadarPanel } from './radar/EntityRadarPanel.tsx';
import { InventoryPanel } from './inventory/InventoryPanel.tsx';
import { AutomationPanel } from './automation/AutomationPanel.tsx';
import { AIAssistantPanel } from './ai/AIAssistantPanel.tsx';
import { ConsolePanel } from './console/ConsolePanel.tsx';
import { SettingsPanel } from './pages/SettingsPanel.tsx';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'viewer', label: 'World Viewer', icon: Globe },
  { id: 'pathfinding', label: 'Pathfinding', icon: Navigation },
  { id: 'entities', label: 'Entities', icon: Radar },
  { id: 'inventory', label: 'Inventory', icon: Backpack },
  { id: 'automation', label: 'Automation', icon: Cpu },
  { id: 'ai', label: 'AI Assistant', icon: Bot },
  { id: 'console', label: 'Console', icon: Terminal },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const activeNav = useMineAIStore((s) => s.activeNav);
  const setActiveNav = useMineAIStore((s) => s.setActiveNav);
  const telemetry = useMineAIStore((s) => s.telemetry);
  const entities = useMineAIStore((s) => s.entities);
  const plugins = useMineAIStore((s) => s.plugins);
  const applyServerEvent = useMineAIStore((s) => s.applyServerEvent);
  const setWsConnected = useMineAIStore((s) => s.setWsConnected);
  const wsConnected = useMineAIStore((s) => s.wsConnected);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [uiTheme, setUiTheme] = useState<'oceanic' | 'crimson' | 'amber'>(() => {
    try {
      const saved = localStorage.getItem('mineai_ui_theme');
      if (saved === 'oceanic' || saved === 'crimson' || saved === 'amber') return saved;
    } catch {
      // ignore
    }
    return 'oceanic';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', uiTheme);
    try {
      localStorage.setItem('mineai_ui_theme', uiTheme);
    } catch {
      // ignore
    }
  }, [uiTheme]);

  // Establish authenticated bi-directional WebSocket bridge on mount
  useEffect(() => {
    const client = new MineAIWebSocketClient(applyServerEvent, setWsConnected);
    client.connect();
    return () => client.disconnect();
  }, [applyServerEvent, setWsConnected]);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  const supportsRightPanel = activeNav !== 'console' && activeNav !== 'settings';
  const showRightPanel = supportsRightPanel && inspectorOpen;
  const showBottomConsole = activeNav !== 'console';

  const renderSidebarContent = (isMobile = false) => (
    <>
      <div>
        {/* Brand Wordmark */}
        <div className="h-[48px] px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-md bg-[var(--accent)] text-[var(--accent-contrast)] font-display font-bold text-xs flex items-center justify-center shrink-0 shadow-[0_0_12px_rgba(16,185,129,0.35)]">
              M
            </div>
            <span className="font-display text-base font-semibold tracking-tight text-[#E6ECF5] whitespace-nowrap">
              MINEAI
            </span>
          </div>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="p-1 rounded text-[#9CA3AF] hover:text-[#E6E8EB] hover:bg-[var(--bg-elevated)] transition-colors duration-150 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Primary Navigation */}
        <nav aria-label="Primary navigation" className="p-2 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setActiveNav(item.id);
                  if (isMobile) setMobileNavOpen(false);
                }}
                className={`w-full px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between transition-all duration-150 cursor-pointer whitespace-nowrap border ${
                  active
                    ? 'bg-[var(--accent)]/15 text-[var(--accent)] border-[var(--accent)]/40 shadow-[inset_3px_0_0_var(--accent)]'
                    : 'text-[#94A3B8] border-transparent hover:text-[#E6ECF5] hover:bg-[var(--bg-elevated)]/70'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {item.label}
                </span>
                {item.id === 'entities' && entities.length > 0 && (
                  <span className="font-mono text-[11px] text-[#8B949E] tabular-nums">
                    {entities.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Sidebar Footer Summary & Theme Switcher */}
      <div className="p-3 border-t border-[var(--border-subtle)] text-[11px] font-mono tabular-nums text-[#8B9BB4] space-y-2 bg-[var(--bg-inset)]/90">
        <div className="flex items-center justify-between pb-1.5 border-b border-[var(--border-subtle)]">
          <span className="flex items-center gap-1.5 text-[#94A3B8]">
            <Palette className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
            Theme
          </span>
          <div className="flex items-center gap-1">
            {(
              [
                ['oceanic', '#10B981', 'Oceanic Mint'],
                ['crimson', '#F43F5E', 'Crimson Forge'],
                ['amber', '#F59E0B', 'Graphite Gold'],
              ] as const
            ).map(([id, swatch, title]) => (
              <button
                key={id}
                type="button"
                title={title}
                onClick={() => setUiTheme(id)}
                className={`w-4 h-4 rounded-full border transition-transform cursor-pointer ${
                  uiTheme === id ? 'scale-110 border-white ring-1 ring-white/40' : 'border-white/20 opacity-75 hover:opacity-100'
                }`}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between">
          <span>Server</span>
          <span className="text-[#D1D5DB] truncate max-w-[115px] flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                telemetry.status === 'connected' ? 'bg-[var(--accent)]' : 'bg-[#64748B]'
              }`}
              aria-hidden="true"
            />
            {telemetry.status === 'connected' ? `MC ${telemetry.serverVersion}` : 'Offline'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span>Bridge</span>
          <span className={wsConnected ? 'text-[var(--accent)]' : 'text-[#EF4444]'}>
            {wsConnected ? 'WS Live' : 'WS Offline'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span>Plugins</span>
          <span className="text-[var(--accent)]">
            {plugins.filter((p) => p.enabled).length}/{plugins.length}
          </span>
        </div>
      </div>
    </>
  );

  return (
    <div className="h-screen w-screen bg-[var(--bg-canvas)] text-[#E6E8EB] flex overflow-hidden">
      {/* DESKTOP LEFT SIDEBAR */}
      <aside className="hidden md:flex w-[216px] shrink-0 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] flex-col justify-between">
        {renderSidebarContent(false)}
      </aside>

      {/* MOBILE DRAWER SIDEBAR */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[236px] max-w-[80vw] bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] flex flex-col justify-between h-full shadow-2xl">
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* CENTER + RIGHT + BOTTOM WORKSPACE */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        <TelemetryHeader
          onOpenMobileNav={() => setMobileNavOpen(true)}
          showInspectorToggle={supportsRightPanel}
          inspectorOpen={inspectorOpen}
          onToggleInspector={() => setInspectorOpen((v) => !v)}
        />

        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* MAIN PANEL */}
          <main className="flex-1 min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]">
            {(activeNav === 'dashboard' || activeNav === 'viewer') && (
              <WorldViewer3D compact={activeNav === 'dashboard'} />
            )}
            {activeNav === 'pathfinding' && <PathfindingPanel />}
            {activeNav === 'entities' && <EntityRadarPanel />}
            {activeNav === 'inventory' && <InventoryPanel />}
            {activeNav === 'automation' && <AutomationPanel />}
            {activeNav === 'ai' && <AIAssistantPanel />}
            {activeNav === 'console' && <ConsolePanel fullHeight />}
            {activeNav === 'settings' && <SettingsPanel />}
          </main>

          {/* RIGHT PANEL */}
          {showRightPanel && <RightInspectorPanel />}
        </div>

        {/* BOTTOM PANEL */}
        {showBottomConsole && <ConsolePanel />}
      </div>
    </div>
  );
}
