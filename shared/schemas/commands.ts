export interface ParsedSlashCommand {
  isAppCommand: boolean;
  command: string;
  args: string[];
  raw: string;
}

export const APP_COMMANDS = new Set([
  'goto',
  'follow',
  'mine',
  'inventory',
  'nearby',
  'stop',
  'status',
  'build',
  'equip',
  'eat',
  'explore',
  'chop',
  'defend',
  'say',
  'servercmd',
  'help',
]);

export function parseConsoleInput(input: string): ParsedSlashCommand {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) {
    return {
      isAppCommand: false,
      command: 'say',
      args: [trimmed],
      raw: trimmed,
    };
  }
  const body = trimmed.slice(1).trim();
  const parts = body.split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  const args = parts.slice(1);
  if (APP_COMMANDS.has(cmd)) {
    return {
      isAppCommand: true,
      command: cmd,
      args,
      raw: trimmed,
    };
  }
  // Treat unrecognized /command as a Minecraft server command if prefixed with /mc or explicit
  return {
    isAppCommand: true,
    command: cmd,
    args,
    raw: trimmed,
  };
}
