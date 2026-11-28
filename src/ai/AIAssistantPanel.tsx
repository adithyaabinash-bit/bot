import React, { useState } from 'react';
import { Bot, Send, Square, CheckCircle2, XCircle, Clock, Loader2 } from 'lucide-react';
import { useMineAIStore } from '../stores/mineaiStore.ts';
import { apiFetch } from '../services/api.ts';

interface ChatTurn {
  id: string;
  role: 'operator' | 'assistant';
  text: string;
  taskId?: string;
  timestamp: number;
}

const QUICK_PROMPTS = [
  'Mine 4 iron ores',
  'Collect nearby wood',
  'Build a defensive wall nearby',
  'Find a village',
  'Equip best armor and sword, then defend me',
  'Explore the area around me',
  'Go to coordinates 10 64 10',
  'Check inventory and nearby entities',
];

export const AIAssistantPanel: React.FC = () => {
  const tasks = useMineAIStore((s) => s.tasks);
  const telemetry = useMineAIStore((s) => s.telemetry);

  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatTurn[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'MINEAI Natural-Language Task Engine ready. Instructions are translated into validated bot function calls from the preloaded library and executed against the live Minecraft server.',
      timestamp: Date.now(),
    },
  ]);

  const submitPrompt = async (text: string) => {
    const clean = text.trim();
    if (!clean || sending) return;
    setPrompt('');
    setSending(true);
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'operator', text: clean, timestamp: Date.now() },
    ]);

    try {
      const res = await apiFetch<{ success: boolean; task?: any; assistantReply?: string; error?: string }>(
        '/api/ai/command',
        {
          method: 'POST',
          body: JSON.stringify({ prompt: clean }),
        }
      );

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.assistantReply || res.error || 'Task finished.',
          taskId: res.task?.id,
          timestamp: Date.now(),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: `Error: ${err instanceof Error ? err.message : String(err)}`,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="h-full grid grid-cols-1 xl:grid-cols-[1fr_340px] overflow-hidden">
      {/* Left: Command Chat Interface */}
      <div className="flex flex-col h-full min-h-0 border-r border-[var(--border-subtle)]">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-[#E6E8EB] flex items-center gap-2">
              <Bot className="w-4 h-4 text-[var(--accent)]" />
              Natural-Language AI Command Interface
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              Validated tool-registry execution · Status: {telemetry.status === 'connected' ? `Connected (${telemetry.serverVersion})` : 'Disconnected'}
            </p>
          </div>
        </div>

        {/* Message Feed */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`max-w-2xl rounded-md px-4 py-3 text-xs leading-relaxed border ${
                m.role === 'operator'
                  ? 'ml-auto bg-[#1D2420] border-[var(--accent)]/35 text-[#E6E8EB]'
                  : 'bg-[var(--bg-card)] border-[var(--border-subtle)] text-[#D1D5DB]'
              }`}
            >
              <div className="text-[10px] font-mono text-[#7D8590] mb-1">
                {m.role === 'operator' ? 'OPERATOR' : 'MINEAI PLANNER'} ·{' '}
                {new Date(m.timestamp).toLocaleTimeString([], { hour12: false })}
              </div>
              <div className="whitespace-pre-wrap">{m.text}</div>
            </div>
          ))}
          {sending && (
            <div className="max-w-md bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md px-4 py-3 text-xs text-[#F97316] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Planning validated function calls & executing on bot...
            </div>
          )}
        </div>

        {/* Quick Prompts + Input */}
        <div className="p-4 border-t border-[var(--border-subtle)] bg-[#14171B] space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                disabled={sending}
                onClick={() => submitPrompt(q)}
                className="px-2.5 py-1 rounded text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[#D1D5DB] cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitPrompt(prompt);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder='Issue command (e.g. "Mine 4 iron ores", "Build a small house", "Go to 12 64 -4")'
              className="flex-1 bg-[var(--bg-inset)] border border-[var(--border-subtle)] rounded px-3 py-2 text-xs text-[#E6E8EB] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !prompt.trim()}
              className="px-4 py-2 rounded text-xs font-medium bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Execute
            </button>
          </form>
        </div>
      </div>

      {/* Right: Task Plan & Execution History */}
      <div className="bg-[#14171B] flex flex-col h-full min-h-0">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <span className="font-display text-xs font-semibold text-[#E6E8EB]">
            Task Plans & History ({tasks.length})
          </span>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {tasks.length === 0 ? (
            <div className="text-xs text-[#7D8590] p-2">No tasks executed yet.</div>
          ) : (
            tasks.map((task) => (
              <div key={task.id} className="bg-[#171B20] border border-[var(--border-subtle)] rounded p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-medium text-[#E6E8EB] leading-snug">{task.title}</div>
                  {task.status === 'running' || task.status === 'paused' ? (
                    <button
                      onClick={() => apiFetch(`/api/tasks/${task.id}/cancel`, { method: 'POST' })}
                      className="text-[#EF4444] hover:text-[#F87171] shrink-0 cursor-pointer"
                      title="Cancel Task"
                    >
                      <Square className="w-3.5 h-3.5" />
                    </button>
                  ) : task.status === 'completed' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  ) : task.status === 'failed' ? (
                    <XCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
                  ) : (
                    <Clock className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
                  )}
                </div>

                <div className="space-y-1">
                  {task.steps.map((s) => (
                    <div
                      key={s.id}
                      className="text-[11px] font-mono bg-[var(--bg-inset)] border border-[#22272E] rounded px-2 py-1 flex flex-col gap-0.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[#D1D5DB]">{s.functionName}()</span>
                        <span
                          className={
                            s.status === 'completed'
                              ? 'text-[var(--accent)]'
                              : s.status === 'failed'
                              ? 'text-[#EF4444]'
                              : 'text-[#F97316]'
                          }
                        >
                          {s.status}
                        </span>
                      </div>
                      {s.error && <span className="text-[10px] text-[#EF4444]">{s.error}</span>}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
