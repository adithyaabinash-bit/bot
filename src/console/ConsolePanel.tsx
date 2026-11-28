import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Search, Trash2, Send, ChevronDown, ChevronUp } from 'lucide-react';
import type { LogLevel } from '../../shared/types/index.ts';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';

const LEVEL_COLOR: Record<LogLevel, string> = {
  info: 'text-[var(--accent)]',
  warn: 'text-[#F97316]',
  error: 'text-[#EF4444]',
  debug: 'text-[#7D8590]',
  packet: 'text-[#9CA3AF]',
  chat: 'text-[#E6E8EB]',
};

export const ConsolePanel: React.FC<{ fullHeight?: boolean }> = ({ fullHeight = false }) => {
  const logs = useMineAIStore((s) => s.logs);
  const telemetry = useMineAIStore((s) => s.telemetry);
  const wsConnected = useMineAIStore((s) => s.wsConnected);
  const bottomPanelOpen = useMineAIStore((s) => s.bottomPanelOpen);
  const setBottomPanelOpen = useMineAIStore((s) => s.setBottomPanelOpen);
  const clearLogsLocal = useMineAIStore((s) => s.clearLogsLocal);

  const [input, setInput] = useState('');
  const [channel, setChannel] = useState<'app' | 'server'>('app');
  const [levelFilter, setLevelFilter] = useState<LogLevel | 'all'>('all');
  const [search, setSearch] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [lastOutput, setLastOutput] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const filteredLogs = logs.filter((entry) => {
    if (levelFilter !== 'all' && entry.level !== levelFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q)
      );
    }
    return true;
  });

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [filteredLogs.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = input.trim();
    if (!cmd) return;
    setHistory((h) => [cmd, ...h].slice(0, 50));
    setHistoryIdx(-1);
    setInput('');
    try {
      const res = await apiFetch('/api/console/execute', {
        method: 'POST',
        body: JSON.stringify({ input: cmd, mode: channel }),
      });
      setLastOutput(res.message || (res.success ? 'Executed' : 'Failed'));
    } catch (err) {
      setLastOutput(err instanceof Error ? err.message : String(err));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' && history.length > 0) {
      e.preventDefault();
      const nextIdx = Math.min(historyIdx + 1, history.length - 1);
      setHistoryIdx(nextIdx);
      setInput(history[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInput('');
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInput(history[nextIdx]);
      }
    }
  };

  const handleClear = async () => {
    await apiFetch('/api/console/clear', { method: 'POST' });
    clearLogsLocal();
    setLastOutput(null);
  };

  const levels: Array<{ id: LogLevel | 'all'; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'info', label: 'Info' },
    { id: 'warn', label: 'Warn' },
    { id: 'error', label: 'Errors' },
    { id: 'chat', label: 'Chat' },
    { id: 'packet', label: 'Packets' },
  ];

  return (
    <div
      className={`bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex flex-col ${
        fullHeight ? 'h-full border-t-0' : bottomPanelOpen ? 'h-[216px]' : 'h-[36px]'
      } transition-none`}
    >
      {/* Console Toolbar */}
      <div className="h-[36px] shrink-0 px-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 bg-[var(--bg-surface)]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-display font-semibold text-[#E6E8EB] whitespace-nowrap shrink-0">
            <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
            Console
          </div>

          <div className="hidden sm:flex items-center gap-0.5 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-0.5">
            {levels.map((lv) => (
              <button
                key={lv.id}
                onClick={() => setLevelFilter(lv.id)}
                className={`px-2 py-0.5 rounded text-[11px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  levelFilter === lv.id
                    ? 'bg-[#252C34] text-[#E6E8EB]'
                    : 'text-[#7D8590] hover:text-[#D1D5DB]'
                }`}
              >
                {lv.label}
              </button>
            ))}
          </div>

          <div className="hidden md:flex items-center bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded-md px-2 py-0.5 w-44">
            <Search className="w-3 h-3 text-[#8B949E] mr-1.5 shrink-0" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs"
              aria-label="Filter console logs"
              className="bg-transparent text-[11px] text-[#E6E8EB] placeholder:text-[#6B7280] focus:outline-none w-full"
            />
          </div>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[#9CA3AF] shrink-0">
          <span className="hidden lg:inline">
            WS: <span className={wsConnected ? 'text-[var(--accent)]' : 'text-[#EF4444]'}>{wsConnected ? 'Synced' : 'Offline'}</span>
            {' · '}
            MC: <span className="text-[#E6E8EB]">{telemetry.status === 'connected' ? `${telemetry.serverHost}:${telemetry.serverPort} (${telemetry.serverVersion})` : 'Disconnected'}</span>
          </span>
          <button
            type="button"
            onClick={handleClear}
            className="p-1 rounded text-[#8B949E] hover:text-[#E6E8EB] hover:bg-[var(--bg-elevated)] transition-colors duration-150 cursor-pointer"
            title="Clear Console"
            aria-label="Clear Console"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          {!fullHeight && (
            <button
              type="button"
              onClick={() => setBottomPanelOpen(!bottomPanelOpen)}
              className="p-1 rounded text-[#9CA3AF] hover:text-[#E6E8EB] hover:bg-[var(--bg-elevated)] transition-colors duration-150 cursor-pointer"
              title={bottomPanelOpen ? 'Collapse Console' : 'Expand Console'}
              aria-label={bottomPanelOpen ? 'Collapse Console' : 'Expand Console'}
              aria-expanded={bottomPanelOpen}
            >
              {bottomPanelOpen ? <ChevronDown className="w-4 h-4" aria-hidden="true" /> : <ChevronUp className="w-4 h-4" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>

      {(fullHeight || bottomPanelOpen) && (
        <>
          {/* Log Stream */}
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed space-y-0.5"
          >
            {filteredLogs.length === 0 ? (
              <div className="text-[#6B7280]">No log events yet. Type /help for bot commands.</div>
            ) : (
              filteredLogs.map((log) => (
                <div key={log.id} className="flex items-start gap-2 hover:bg-[#191D23] px-1 rounded">
                  <span className="text-[#555E6B] shrink-0 tabular-nums">
                    {new Date(log.timestamp).toLocaleTimeString([], { hour12: false })}
                  </span>
                  <span className={`w-12 shrink-0 capitalize ${LEVEL_COLOR[log.level]}`}>
                    {log.level}
                  </span>
                  <span className="text-[#7D8590] shrink-0">[{log.source}]</span>
                  <span className="text-[#D1D5DB] break-all">{log.message}</span>
                </div>
              ))
            )}
            {lastOutput && (
              <div className="text-[#F97316] pt-1 border-t border-[#20252C]">
                → {lastOutput}
              </div>
            )}
          </div>

          {/* Command Input Bar */}
          <form onSubmit={handleSubmit} className="shrink-0 px-3 py-1.5 border-t border-[#22272F] flex items-center gap-2 bg-[#16191E]">
            <div className="flex items-center bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setChannel('app')}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  channel === 'app' ? 'bg-[var(--accent)] text-[var(--accent-contrast)]' : 'text-[#9CA3AF]'
                }`}
              >
                Bot Cmd
              </button>
              <button
                type="button"
                onClick={() => setChannel('server')}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  channel === 'server' ? 'bg-[#F97316] text-[var(--accent-contrast)]' : 'text-[#9CA3AF]'
                }`}
              >
                MC Server
              </button>
            </div>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                channel === 'app'
                  ? 'App command: /goto 10 64 10, /mine iron 4, /follow Steve, /inventory, /status, /stop'
                  : 'Minecraft server chat or slash command (e.g. /time set day, Hello team)'
              }
              className="flex-1 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-3 py-1.5 text-xs font-mono text-[#E6E8EB] focus:border-[var(--accent)] focus:outline-none"
            />

            <button
              type="submit"
              className="px-3 py-1.5 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Run
            </button>
          </form>
        </>
      )}
    </div>
  );
};
