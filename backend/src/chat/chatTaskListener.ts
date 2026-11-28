import type { Bot } from 'mineflayer';
import type { ChatTaskConfig, ChatTaskRecord } from '../../../shared/types/index.ts';
import type { BotRuntimeContext } from '../bot/functionRegistry.ts';
import { functionRegistry } from '../bot/functionRegistry.ts';
import { aiCommandEngine } from '../ai/aiCommandEngine.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';

export const DEFAULT_CHAT_TASK_CONFIG: ChatTaskConfig = {
  enabled: true,
  prefix: '!bot',
  allowBotNameMention: true,
  accessMode: 'anyone',
  allowlist: [],
  replyInChat: true,
  cooldownMs: 2500,
  useAiFallback: true,
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts a task instruction addressed to the bot via configured prefix (e.g. "!bot mine iron")
 * or direct bot username mention (e.g. "MineAI_Unit01 come here", "@MineAI_Unit01: follow me").
 */
export function parseAddressedChatTask(
  rawMessage: string,
  botUsername: string,
  config: Pick<ChatTaskConfig, 'prefix' | 'allowBotNameMention'>
): { matched: boolean; taskText: string } {
  const trimmed = rawMessage.trim();
  if (!trimmed) return { matched: false, taskText: '' };

  const prefix = config.prefix.trim();
  if (prefix) {
    const lowerMsg = trimmed.toLowerCase();
    const lowerPrefix = prefix.toLowerCase();
    if (lowerMsg === lowerPrefix) {
      return { matched: true, taskText: 'help' };
    }
    if (lowerMsg.startsWith(lowerPrefix)) {
      const nextChar = trimmed.charAt(prefix.length);
      if (nextChar === ' ' || nextChar === ':' || nextChar === ',') {
        const rest = trimmed.slice(prefix.length).replace(/^[\s:,]+/, '').trim();
        return { matched: true, taskText: rest || 'help' };
      }
    }
  }

  if (config.allowBotNameMention && botUsername.trim()) {
    const escaped = escapeRegExp(botUsername.trim());
    const mentionRegex = new RegExp(`^@?${escaped}(?:[:,]?\\s+|\\s*$)`, 'i');
    const match = trimmed.match(mentionRegex);
    if (match) {
      const rest = trimmed.slice(match[0].length).trim();
      return { matched: true, taskText: rest || 'help' };
    }
  }

  return { matched: false, taskText: '' };
}

/**
 * Parses common plugin-formatted server chat lines (Paper/Spigot/Essentials/Anvil-MC)
 * such as "[Member] Steve: !bot come" or "Steve » !bot follow me" when vanilla chat events don't fire.
 */
export function parsePluginFormattedChatLine(line: string): { sender: string; message: string } | null {
  const clean = line.replace(/§[0-9a-fk-or]/gi, '').trim();
  if (!clean) return null;

  // <Player> message
  const angleMatch = clean.match(/^<([A-Za-z0-9_]{2,16})>\s+(.+)$/);
  if (angleMatch) {
    return { sender: angleMatch[1], message: angleMatch[2].trim() };
  }

  // [Rank] Player: message  OR  Player » message  OR  Player > message
  const pluginMatch = clean.match(/^(?:\[[^\]]+\]\s*)*([A-Za-z0-9_]{2,16})\s*(?::|»|›|>)\s+(.+)$/);
  if (pluginMatch) {
    const candidate = pluginMatch[1];
    if (/^(server|system|console|mineai|info|warn|error)$/i.test(candidate)) {
      return null;
    }
    return { sender: candidate, message: pluginMatch[2].trim() };
  }

  return null;
}

/**
 * Listens to live in-game Minecraft chat, filters self-messages and spam, and routes
 * player tasks through a hybrid router (fast instant commands + Gemini AI natural language).
 */
export class InGameChatTaskListener {
  private bot: Bot | null = null;
  private ctx: BotRuntimeContext | null = null;
  private config: ChatTaskConfig = { ...DEFAULT_CHAT_TASK_CONFIG };
  private history: ChatTaskRecord[] = [];
  private lastSenderAt = new Map<string, number>();
  private recentHandledLines = new Map<string, number>();
  private lastChatReplyAt = 0;
  private seq = 0;

  getConfig(): ChatTaskConfig {
    return { ...this.config, allowlist: [...this.config.allowlist] };
  }

  getHistory(limit = 40): ChatTaskRecord[] {
    return this.history.slice(-limit).reverse();
  }

  updateConfig(partial: Partial<ChatTaskConfig>): ChatTaskConfig {
    const nextAllowlist = Array.isArray(partial.allowlist)
      ? partial.allowlist.map((u) => String(u).trim()).filter(Boolean)
      : this.config.allowlist;

    this.config = {
      ...this.config,
      ...partial,
      prefix: typeof partial.prefix === 'string' ? partial.prefix.trim() || '!bot' : this.config.prefix,
      cooldownMs:
        partial.cooldownMs !== undefined
          ? Math.max(500, Math.min(30000, Number(partial.cooldownMs) || 2500))
          : this.config.cooldownMs,
      allowlist: nextAllowlist,
    };

    eventBus.emitWs({ type: 'chat_task_config', payload: this.getConfig() });
    logger.info(
      'ChatTasks',
      `In-game chat listener ${this.config.enabled ? 'enabled' : 'disabled'} (prefix="${this.config.prefix}", access=${this.config.accessMode}, replies=${this.config.replyInChat ? 'on' : 'off'})`
    );
    return this.getConfig();
  }

  attach(bot: Bot, ctx: BotRuntimeContext): void {
    this.detach();
    this.bot = bot;
    this.ctx = ctx;
    this.lastSenderAt.clear();
    this.recentHandledLines.clear();

    bot.on('chat', this.onChatEvent);
    bot.on('messagestr', this.onMessageStr);
  }

  detach(): void {
    if (this.bot) {
      this.bot.removeListener('chat', this.onChatEvent);
      this.bot.removeListener('messagestr', this.onMessageStr);
      this.bot = null;
    }
    this.ctx = null;
  }

  private onChatEvent = (username: string, message: string): void => {
    void this.handleIncomingMessage(username, message);
  };

  private onMessageStr = (message: string): void => {
    const parsed = parsePluginFormattedChatLine(message);
    if (!parsed) return;
    void this.handleIncomingMessage(parsed.sender, parsed.message);
  };

  async handleIncomingMessage(sender: string, rawMessage: string): Promise<ChatTaskRecord | null> {
    if (!this.config.enabled || !this.bot || !this.ctx) return null;

    const cleanSender = sender.trim();
    const botName = this.bot.username || '';
    if (!cleanSender || cleanSender.toLowerCase() === botName.toLowerCase()) {
      return null;
    }

    // Deduplicate when both `chat` and `messagestr` fire for the same line
    const dedupeKey = `${cleanSender.toLowerCase()}|${rawMessage.trim()}`;
    const now = Date.now();
    const prevSeen = this.recentHandledLines.get(dedupeKey);
    if (prevSeen && now - prevSeen < 1200) {
      return null;
    }
    this.recentHandledLines.set(dedupeKey, now);
    if (this.recentHandledLines.size > 80) {
      for (const [k, ts] of this.recentHandledLines) {
        if (now - ts > 5000) this.recentHandledLines.delete(k);
      }
    }

    const { matched, taskText } = parseAddressedChatTask(rawMessage, botName, this.config);
    if (!matched || !taskText) return null;

    // Permission check (defaults to anyone; supports optional allowlist)
    if (this.config.accessMode === 'allowlist') {
      const allowed = this.config.allowlist.some((u) => u.toLowerCase() === cleanSender.toLowerCase());
      if (!allowed) {
        const ignored = this.recordEvent({
          sender: cleanSender,
          rawMessage,
          parsedCommand: taskText,
          mode: 'instant',
          status: 'ignored',
          reply: null,
        });
        logger.debug('ChatTasks', `Ignored task from non-allowlisted player ${cleanSender}`);
        return ignored;
      }
    }

    const lowerTask = taskText.toLowerCase();
    const isEmergencyStop = lowerTask === 'stop' || lowerTask === 'halt' || lowerTask === 'cancel';

    // Per-player anti-spam cooldown (stop always bypasses cooldown)
    const lastAt = this.lastSenderAt.get(cleanSender.toLowerCase()) ?? 0;
    if (!isEmergencyStop && now - lastAt < this.config.cooldownMs) {
      return null;
    }
    this.lastSenderAt.set(cleanSender.toLowerCase(), now);

    logger.info('ChatTasks', `In-game task from <${cleanSender}>: "${taskText}"`);

    // 1. Try fast deterministic instant command handler first
    const instantResult = await this.tryExecuteInstantCommand(cleanSender, taskText);
    if (instantResult.handled) {
      const reply = instantResult.reply;
      if (reply) this.safeReply(reply);
      return this.recordEvent({
        sender: cleanSender,
        rawMessage,
        parsedCommand: taskText,
        mode: 'instant',
        status: instantResult.success ? 'completed' : 'failed',
        reply,
      });
    }

    // 2. Natural-language AI fallback (when enabled)
    if (!this.config.useAiFallback) {
      const reply = `Unknown command. Try "${this.config.prefix} help".`;
      this.safeReply(reply);
      return this.recordEvent({
        sender: cleanSender,
        rawMessage,
        parsedCommand: taskText,
        mode: 'instant',
        status: 'failed',
        reply,
      });
    }

    const acceptedRec = this.recordEvent({
      sender: cleanSender,
      rawMessage,
      parsedCommand: taskText,
      mode: 'ai',
      status: 'accepted',
      reply: `On it, ${cleanSender}.`,
    });
    this.safeReply(`On it, ${cleanSender}.`);

    try {
      const speakerEntity = this.bot.players?.[cleanSender]?.entity;
      const speakerCoords = speakerEntity
        ? ` currently at (${speakerEntity.position.x.toFixed(1)}, ${speakerEntity.position.y.toFixed(1)}, ${speakerEntity.position.z.toFixed(1)})`
        : '';
      const contextualPrompt = `In-game player "${cleanSender}"${speakerCoords} asked in Minecraft chat: "${taskText}". Treat words like "me", "my", or "here" as referring to player "${cleanSender}".`;

      const aiRes = await aiCommandEngine.planAndExecuteNaturalLanguage(contextualPrompt, this.ctx, 'ingame_chat');
      const ok = aiRes.task.status !== 'failed';
      const shortReply = this.formatBriefReply(aiRes.assistantReply);
      this.safeReply(shortReply);

      acceptedRec.status = ok ? 'completed' : 'failed';
      acceptedRec.reply = shortReply;
      eventBus.emitWs({ type: 'chat_task_event', payload: { ...acceptedRec } });
      return acceptedRec;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const shortErr = this.formatBriefReply(`Task error: ${msg}`);
      this.safeReply(shortErr);
      acceptedRec.status = 'failed';
      acceptedRec.reply = shortErr;
      eventBus.emitWs({ type: 'chat_task_event', payload: { ...acceptedRec } });
      logger.warn('ChatTasks', `AI chat task from ${cleanSender} failed: ${msg}`);
      return acceptedRec;
    }
  }

  private async tryExecuteInstantCommand(
    sender: string,
    taskText: string
  ): Promise<{ handled: boolean; success: boolean; reply: string }> {
    if (!this.bot || !this.ctx) {
      return { handled: true, success: false, reply: 'Bot is not connected.' };
    }

    const tokens = taskText.trim().split(/\s+/);
    const verb = (tokens[0] || '').toLowerCase();
    const args = tokens.slice(1);

    switch (verb) {
      case 'help':
      case 'commands':
        return {
          handled: true,
          success: true,
          reply: `Commands (${this.config.prefix}): come, follow [player], goto x y z, mine <ore> [n], chop [n], build <id>, defend, status, stop, or natural text.`,
        };

      case 'stop':
      case 'halt':
      case 'cancel': {
        this.ctx.automation.stopWandering(this.ctx.pathfinder);
        this.ctx.fishing.stop();
        this.ctx.mining.cancel();
        this.ctx.building.cancel();
        this.ctx.pathfinder.stop();
        const active = aiCommandEngine.getActiveTask();
        if (active) aiCommandEngine.cancelTask(active.id, this.ctx);
        return { handled: true, success: true, reply: `Stopped current task, ${sender}.` };
      }

      case 'wander': {
        const radius = args[0] && Number.isFinite(Number(args[0])) ? Number(args[0]) : 32;
        const res = await functionRegistry.execute('wander', { radius, autoRespawn: true }, this.ctx);
        return {
          handled: true,
          success: res.success,
          reply: res.success ? `Wandering (${radius}m) with auto-respawn.` : this.formatBriefReply(res.error || 'Wander failed'),
        };
      }

      case 'stopwander': {
        await functionRegistry.execute('stopWandering', {}, this.ctx);
        return { handled: true, success: true, reply: `Stopped wandering, ${sender}.` };
      }

      case 'status':
      case 'pos':
      case 'where': {
        const p = this.bot.entity?.position;
        if (!p) return { handled: true, success: false, reply: 'Position unavailable.' };
        return {
          handled: true,
          success: true,
          reply: `Pos (${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)}) | HP ${Math.round(this.bot.health ?? 0)}/20 | Food ${Math.round(this.bot.food ?? 0)}/20 | Nav: ${this.ctx.pathfinder.getState().status}`,
        };
      }

      case 'come':
      case 'here': {
        const playerEnt = this.bot.players?.[sender]?.entity;
        if (!playerEnt) {
          return { handled: true, success: false, reply: `I can't see you nearby, ${sender}.` };
        }
        const p = playerEnt.position;
        this.safeReply(`Coming to you, ${sender}.`);
        const task = await aiCommandEngine.runSingleFunctionTask(
          'ingame_chat',
          `[Chat:${sender}] Come to ${sender}`,
          'goTo',
          { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z), range: 2 },
          this.ctx
        );
        return {
          handled: true,
          success: task.status === 'completed',
          reply:
            task.status === 'completed'
              ? `Arrived near ${sender}.`
              : this.formatBriefReply(`Could not reach you: ${task.error || 'blocked'}`),
        };
      }

      case 'follow': {
        const rawTarget = args[0];
        const target = !rawTarget || rawTarget.toLowerCase() === 'me' ? sender : rawTarget;
        const dist = args[1] ? Number(args[1]) : 3;
        const res = await functionRegistry.execute('followPlayer', { username: target, distance: Number.isFinite(dist) ? dist : 3 }, this.ctx);
        return {
          handled: true,
          success: res.success,
          reply: res.success ? `Following ${target}.` : this.formatBriefReply(res.error || `Cannot follow ${target}`),
        };
      }

      case 'goto':
      case 'go': {
        if (args.length < 3 || args.slice(0, 3).some((n) => Number.isNaN(Number(n)))) {
          // Let AI fallback handle phrases like "go to nearest tree"
          if (verb === 'go' && this.config.useAiFallback) {
            return { handled: false, success: false, reply: '' };
          }
          return { handled: true, success: false, reply: `Usage: ${this.config.prefix} goto <x> <y> <z>` };
        }
        const gx = Number(args[0]);
        const gy = Number(args[1]);
        const gz = Number(args[2]);
        this.safeReply(`Heading to (${gx}, ${gy}, ${gz}).`);
        const task = await aiCommandEngine.runSingleFunctionTask(
          'ingame_chat',
          `[Chat:${sender}] Go to ${gx} ${gy} ${gz}`,
          'goTo',
          { x: gx, y: gy, z: gz, range: 2 },
          this.ctx
        );
        return {
          handled: true,
          success: task.status === 'completed',
          reply:
            task.status === 'completed'
              ? `Reached (${gx}, ${gy}, ${gz}).`
              : this.formatBriefReply(`Route failed: ${task.error || 'blocked'}`),
        };
      }

      case 'mine': {
        if (!args[0]) {
          return { handled: true, success: false, reply: `Usage: ${this.config.prefix} mine <ore_or_block> [count]` };
        }
        const resource = args[0];
        const count = args[1] && !Number.isNaN(Number(args[1])) ? Math.max(1, Math.min(32, Number(args[1]))) : 4;
        this.safeReply(`Mining ${count}x ${resource}...`);
        const task = await aiCommandEngine.runSingleFunctionTask(
          'ingame_chat',
          `[Chat:${sender}] Mine ${count}x ${resource}`,
          'mineResource',
          { resource, count },
          this.ctx
        );
        return {
          handled: true,
          success: task.status === 'completed',
          reply:
            task.status === 'completed'
              ? `Done mining ${resource}.`
              : this.formatBriefReply(`Mining stopped: ${task.error || 'unavailable'}`),
        };
      }

      case 'chop':
      case 'wood': {
        const count = args[0] && !Number.isNaN(Number(args[0])) ? Math.max(1, Math.min(32, Number(args[0]))) : 6;
        this.safeReply(`Chopping ${count} logs...`);
        const task = await aiCommandEngine.runSingleFunctionTask(
          'ingame_chat',
          `[Chat:${sender}] Chop ${count} logs`,
          'chopTrees',
          { count },
          this.ctx
        );
        return {
          handled: true,
          success: task.status === 'completed',
          reply:
            task.status === 'completed'
              ? `Finished chopping trees.`
              : this.formatBriefReply(`Chop failed: ${task.error || 'no trees nearby'}`),
        };
      }

      case 'build': {
        const blueprintId = args[0] || 'wall_5x3';
        this.safeReply(`Building ${blueprintId}...`);
        const task = await aiCommandEngine.runSingleFunctionTask(
          'ingame_chat',
          `[Chat:${sender}] Build ${blueprintId}`,
          'buildStructure',
          { blueprintId },
          this.ctx
        );
        return {
          handled: true,
          success: task.status === 'completed',
          reply:
            task.status === 'completed'
              ? `Finished building ${blueprintId}.`
              : this.formatBriefReply(`Build failed: ${task.error || 'missing materials'}`),
        };
      }

      case 'defend':
      case 'guard': {
        const rawTarget = args[0];
        const target = !rawTarget || rawTarget.toLowerCase() === 'me' ? sender : rawTarget;
        const res = await functionRegistry.execute('defend', { username: target, enabled: true }, this.ctx);
        return {
          handled: true,
          success: res.success,
          reply: res.success ? `Defending ${target}.` : this.formatBriefReply(res.error || 'Defense toggle failed'),
        };
      }

      case 'eat': {
        const res = await functionRegistry.execute('collectFood', {}, this.ctx);
        return {
          handled: true,
          success: res.success,
          reply: res.success ? `Ate food.` : this.formatBriefReply(res.error || 'No food in inventory'),
        };
      }

      case 'explore': {
        const radius = args[0] && !Number.isNaN(Number(args[0])) ? Math.max(8, Math.min(48, Number(args[0]))) : 20;
        this.safeReply(`Exploring ${radius}m radius...`);
        const task = await aiCommandEngine.runSingleFunctionTask(
          'ingame_chat',
          `[Chat:${sender}] Explore ${radius}m`,
          'explore',
          { radius },
          this.ctx
        );
        return {
          handled: true,
          success: task.status === 'completed',
          reply: task.status === 'completed' ? `Finished exploring.` : this.formatBriefReply(task.error || 'Explore failed'),
        };
      }

      case 'inv':
      case 'inventory': {
        const snap = this.ctx.inventory.getSnapshot(this.bot);
        const top = snap.slots
          .filter((s): s is NonNullable<typeof s> => Boolean(s))
          .slice(0, 5)
          .map((s) => `${s.name}x${s.count}`)
          .join(', ');
        return {
          handled: true,
          success: true,
          reply: `Items (${snap.totalItems}, ${snap.emptySlots} free): ${top || 'empty'}`,
        };
      }

      case 'bed':
      case 'respawn':
      case 'setrespawn': {
        const maxDistance = args[0] && Number.isFinite(Number(args[0])) ? Number(args[0]) : 48;
        const task = await aiCommandEngine.runSingleFunctionTask(
          'ingame_chat',
          `[Chat:${sender}] Set respawn in nearest bed`,
          'setRespawnPoint',
          { maxDistance },
          this.ctx
        );
        return {
          handled: true,
          success: task.status === 'completed',
          reply:
            task.status === 'completed'
              ? `Respawn point set at nearest bed.`
              : this.formatBriefReply(task.error || 'No bed found nearby'),
        };
      }

      default:
        return { handled: false, success: false, reply: '' };
    }
  }

  private formatBriefReply(text: string): string {
    const oneLine = text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    return oneLine.length > 140 ? `${oneLine.slice(0, 137)}...` : oneLine;
  }

  private safeReply(message: string): void {
    if (!this.config.replyInChat || !this.bot) return;
    const now = Date.now();
    // Rate-limit outgoing chat packets (>=650ms gap) to avoid anti-spam kicks
    if (now - this.lastChatReplyAt < 650) return;
    this.lastChatReplyAt = now;
    try {
      this.bot.chat(this.formatBriefReply(message));
    } catch (err) {
      logger.debug('ChatTasks', `Failed to send in-game reply: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private recordEvent(data: Omit<ChatTaskRecord, 'id' | 'timestamp'>): ChatTaskRecord {
    const rec: ChatTaskRecord = {
      id: `chat-task-${Date.now()}-${++this.seq}`,
      timestamp: Date.now(),
      ...data,
    };
    this.history.push(rec);
    if (this.history.length > 80) this.history.shift();
    eventBus.emitWs({ type: 'chat_task_event', payload: rec });
    return rec;
  }
}
