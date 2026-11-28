import { parseConsoleInput } from '../../../shared/schemas/commands.ts';
import type { BotRuntimeContext } from '../bot/functionRegistry.ts';
import { functionRegistry } from '../bot/functionRegistry.ts';
import { aiCommandEngine } from '../ai/aiCommandEngine.ts';
import { logger } from '../utils/logger.ts';

export interface ConsoleCommandOutput {
  success: boolean;
  channel: 'app' | 'minecraft_server';
  command: string;
  message: string;
  data?: unknown;
}

export async function executeConsoleCommand(
  rawInput: string,
  ctx: BotRuntimeContext,
  mode: 'auto' | 'app' | 'server' = 'auto'
): Promise<ConsoleCommandOutput> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { success: false, channel: 'app', command: '', message: 'Empty command' };
  }

  // Explicit Minecraft server chat/command channel
  if (mode === 'server') {
    const res = await functionRegistry.execute(
      trimmed.startsWith('/') ? 'sendCommand' : 'sendChat',
      trimmed.startsWith('/') ? { command: trimmed } : { message: trimmed },
      ctx
    );
    return {
      success: res.success,
      channel: 'minecraft_server',
      command: trimmed,
      message: res.success ? `Sent to Minecraft server: ${trimmed}` : res.error || 'Failed to send server command',
      data: res.data,
    };
  }

  const parsed = parseConsoleInput(trimmed);

  // Plain text without leading slash sends chat to server
  if (!parsed.isAppCommand) {
    const res = await functionRegistry.execute('sendChat', { message: trimmed }, ctx);
    return {
      success: res.success,
      channel: 'minecraft_server',
      command: trimmed,
      message: res.success ? `Sent chat: ${trimmed}` : res.error || 'Failed to send chat',
      data: res.data,
    };
  }

  const { command, args } = parsed;
  logger.info('Console', `> ${trimmed}`);

  switch (command) {
    case 'help':
      return {
        success: true,
        channel: 'app',
        command,
        message:
          'App commands: /goto <x> <y> <z> | /follow <player> | /mine <ore> [count] | /inventory | /nearby | /stop | /status | /build <blueprintId> | /equip <item> | /eat | /explore [radius] | /chop [count] | /defend [player] | /setrespawn [radius] | /say <msg> | /servercmd <mc_cmd>',
      };

    case 'goto': {
      if (args.length < 3) {
        return { success: false, channel: 'app', command, message: 'Usage: /goto <x> <y> <z>' };
      }
      const task = await aiCommandEngine.runSingleFunctionTask(
        'console',
        `Go to ${args[0]} ${args[1]} ${args[2]}`,
        'goTo',
        { x: Number(args[0]), y: Number(args[1]), z: Number(args[2]), range: 1 },
        ctx
      );
      return {
        success: task.status === 'completed',
        channel: 'app',
        command,
        message: task.status === 'completed' ? `Reached (${args[0]}, ${args[1]}, ${args[2]})` : task.error || 'Navigation failed',
        data: task,
      };
    }

    case 'follow': {
      if (!args[0]) {
        return { success: false, channel: 'app', command, message: 'Usage: /follow <player>' };
      }
      const res = await functionRegistry.execute('followPlayer', { username: args[0], distance: 3 }, ctx);
      return {
        success: res.success,
        channel: 'app',
        command,
        message: res.success ? `Following ${args[0]}` : res.error || 'Follow failed',
        data: res.data,
      };
    }

    case 'mine': {
      if (!args[0]) {
        return { success: false, channel: 'app', command, message: 'Usage: /mine <ore_or_block> [count]' };
      }
      const count = args[1] ? Number(args[1]) : 4;
      const task = await aiCommandEngine.runSingleFunctionTask(
        'console',
        `Mine ${count}x ${args[0]}`,
        'mineResource',
        { resource: args[0], count },
        ctx
      );
      return {
        success: task.status === 'completed',
        channel: 'app',
        command,
        message:
          task.status === 'completed'
            ? task.steps[0]?.resultSummary || `Mining ${args[0]} finished`
            : task.error || 'Mining failed',
        data: task,
      };
    }

    case 'inventory': {
      const res = await functionRegistry.execute('getInventory', {}, ctx);
      const snap = res.data as { totalItems?: number; emptySlots?: number } | undefined;
      return {
        success: res.success,
        channel: 'app',
        command,
        message: res.success
          ? `Inventory: ${snap?.totalItems ?? 0} total items, ${snap?.emptySlots ?? 0} empty slots`
          : res.error || 'Inventory unavailable',
        data: res.data,
      };
    }

    case 'nearby': {
      const res = await functionRegistry.execute('getNearbyEntities', { maxDistance: 48 }, ctx);
      const list = Array.isArray(res.data) ? res.data : [];
      return {
        success: res.success,
        channel: 'app',
        command,
        message: res.success
          ? `Nearby entities (${list.length}): ${list.slice(0, 8).map((e: any) => `${e.name}(${e.distance}m)`).join(', ') || 'none'}`
          : res.error || 'Entity scan failed',
        data: res.data,
      };
    }

    case 'stop': {
      ctx.automation.stopWandering(ctx.pathfinder);
      ctx.gatherManager?.stop();
      ctx.fishing.stop();
      const res = await functionRegistry.execute('stopMovement', {}, ctx);
      const active = aiCommandEngine.getActiveTask();
      if (active) aiCommandEngine.cancelTask(active.id, ctx);
      return {
        success: res.success,
        channel: 'app',
        command,
        message: 'Stopped movement, wandering, and cancelled active task.',
      };
    }

    case 'wander': {
      const radius = args[0] ? Number(args[0]) : 32;
      const res = await functionRegistry.execute('wander', { radius, autoRespawn: true }, ctx);
      return {
        success: res.success,
        channel: 'app',
        command,
        message: res.success ? `Started wandering (radius ${radius}m, auto-respawn ON)` : res.error || 'Wander failed',
        data: res.data,
      };
    }

    case 'stopwander': {
      const res = await functionRegistry.execute('stopWandering', {}, ctx);
      return {
        success: res.success,
        channel: 'app',
        command,
        message: 'Stopped wandering.',
        data: res.data,
      };
    }

    case 'status': {
      const bot = ctx.getBot();
      if (!bot?.entity) {
        return { success: true, channel: 'app', command, message: 'Status: DISCONNECTED' };
      }
      const p = bot.entity.position;
      return {
        success: true,
        channel: 'app',
        command,
        message: `Connected as ${bot.username} (MC ${bot.version}) | Pos (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) | HP ${bot.health?.toFixed(1)}/20 | Food ${bot.food}/20 | Chunks ${ctx.world.getLoadedChunkCount()}`,
      };
    }

    case 'build': {
      const blueprintId = args[0] || 'wall_5x3';
      const task = await aiCommandEngine.runSingleFunctionTask(
        'console',
        `Build ${blueprintId}`,
        'buildStructure',
        { blueprintId },
        ctx
      );
      return {
        success: task.status === 'completed',
        channel: 'app',
        command,
        message: task.status === 'completed' ? task.steps[0]?.resultSummary || 'Build finished' : task.error || 'Build failed',
        data: task,
      };
    }

    case 'gather': {
      const blueprintId = args[0] || 'wall_5x3';
      const task = await aiCommandEngine.runSingleFunctionTask(
        'console',
        `Gather resources for ${blueprintId}`,
        'gatherBuildMaterials',
        { blueprintId },
        ctx
      );
      return {
        success: task.status === 'completed',
        channel: 'app',
        command,
        message: task.status === 'completed' ? task.steps[0]?.resultSummary || 'Gather finished' : task.error || 'Gather failed',
        data: task,
      };
    }

    case 'equip': {
      if (!args[0]) return { success: false, channel: 'app', command, message: 'Usage: /equip <item_name>' };
      const res = await functionRegistry.execute('equipItem', { itemName: args[0], destination: args[1] || 'hand' }, ctx);
      return {
        success: res.success,
        channel: 'app',
        command,
        message: res.success ? `Equipped ${args[0]}` : res.error || 'Equip failed',
        data: res.data,
      };
    }

    case 'eat': {
      const res = await functionRegistry.execute('collectFood', {}, ctx);
      return {
        success: res.success,
        channel: 'app',
        command,
        message: res.success ? `Food action result: ${JSON.stringify(res.data)}` : res.error || 'Eat failed',
        data: res.data,
      };
    }

    case 'explore': {
      const radius = args[0] ? Number(args[0]) : 20;
      const task = await aiCommandEngine.runSingleFunctionTask('console', `Explore radius ${radius}`, 'explore', { radius }, ctx);
      return {
        success: task.status === 'completed',
        channel: 'app',
        command,
        message: task.status === 'completed' ? task.steps[0]?.resultSummary || 'Explored area' : task.error || 'Explore failed',
      };
    }

    case 'chop': {
      const count = args[0] ? Number(args[0]) : 6;
      const task = await aiCommandEngine.runSingleFunctionTask('console', `Chop ${count} logs`, 'chopTrees', { count }, ctx);
      return {
        success: task.status === 'completed',
        channel: 'app',
        command,
        message: task.status === 'completed' ? task.steps[0]?.resultSummary || 'Chopped trees' : task.error || 'Chop failed',
      };
    }

    case 'defend': {
      const res = await functionRegistry.execute('defend', { username: args[0] || '', enabled: true }, ctx);
      return {
        success: res.success,
        channel: 'app',
        command,
        message: res.success ? `Defense enabled${args[0] ? ` for ${args[0]}` : ''}` : res.error || 'Defend failed',
      };
    }

    case 'setrespawn':
    case 'respawn':
    case 'bed': {
      const maxDistance = args[0] ? Number(args[0]) : 48;
      const task = await aiCommandEngine.runSingleFunctionTask(
        'console',
        `Set respawn point in nearest bed (${maxDistance}m)`,
        'setRespawnPoint',
        { maxDistance },
        ctx
      );
      return {
        success: task.status === 'completed',
        channel: 'app',
        command,
        message:
          task.status === 'completed'
            ? task.steps[0]?.resultSummary || 'Respawn point set at nearest bed'
            : task.error || 'Failed to set respawn point',
        data: task,
      };
    }

    case 'savebase':
    case 'savepos': {
      const name = args.join(' ').trim() || `Base #${(ctx.savedLocations?.listLocations().length ?? 0) + 1}`;
      const res = await functionRegistry.execute('saveLocation', { name, category: 'base' }, ctx);
      const loc = res.data as { name?: string; x?: number; y?: number; z?: number } | undefined;
      return {
        success: res.success,
        channel: 'app',
        command,
        message: res.success
          ? `Saved "${loc?.name}" at (${loc?.x}, ${loc?.y}, ${loc?.z})`
          : res.error || 'Failed to save coordinates',
        data: res.data,
      };
    }

    case 'bases': {
      const list = ctx.savedLocations?.listLocations() ?? [];
      return {
        success: true,
        channel: 'app',
        command,
        message:
          list.length === 0
            ? 'No saved base coordinates yet. Use /savebase <name> or the Pathfinding panel.'
            : list.map((b) => `${b.name} [${b.category}] (${b.x}, ${b.y}, ${b.z})`).join(' | '),
        data: list,
      };
    }

    case 'base': {
      const query = args.join(' ').trim();
      if (!query) return { success: false, channel: 'app', command, message: 'Usage: /base <name>' };
      const task = await aiCommandEngine.runSingleFunctionTask(
        'console',
        `Go to saved location ${query}`,
        'gotoSavedLocation',
        { name: query },
        ctx
      );
      return {
        success: task.status === 'completed',
        channel: 'app',
        command,
        message:
          task.status === 'completed'
            ? task.steps[0]?.resultSummary || `Arrived at "${query}"`
            : task.error || `Failed to reach "${query}"`,
        data: task,
      };
    }

    case 'say': {
      const msg = args.join(' ');
      const res = await functionRegistry.execute('sendChat', { message: msg }, ctx);
      return {
        success: res.success,
        channel: 'minecraft_server',
        command,
        message: res.success ? `Chat sent: ${msg}` : res.error || 'Chat failed',
      };
    }

    case 'servercmd': {
      const serverCmd = args.join(' ');
      if (!serverCmd) return { success: false, channel: 'app', command, message: 'Usage: /servercmd <command>' };
      const res = await functionRegistry.execute('sendCommand', { command: serverCmd }, ctx);
      return {
        success: res.success,
        channel: 'minecraft_server',
        command: serverCmd,
        message: res.success ? `Sent Minecraft server command: /${serverCmd.replace(/^\//, '')}` : res.error || 'Failed',
      };
    }

    default:
      return {
        success: false,
        channel: 'app',
        command,
        message: `Unknown app command "/${command}". Use /help for app commands or /servercmd <cmd> to run a Minecraft server command.`,
      };
  }
}
