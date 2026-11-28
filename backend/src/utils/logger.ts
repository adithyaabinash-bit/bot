import { EventEmitter } from 'events';
import type { ConsoleLogEntry, LogLevel } from '../../../shared/types/index.ts';

const MAX_LOGS = 400;

export class MineAILogger extends EventEmitter {
  private logs: ConsoleLogEntry[] = [];
  private seq = 0;

  log(level: LogLevel, source: string, message: string, details?: string): ConsoleLogEntry {
    const entry: ConsoleLogEntry = {
      id: `log-${Date.now()}-${++this.seq}`,
      timestamp: Date.now(),
      level,
      source,
      message,
      details,
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_LOGS);
    }
    this.emit('log', entry);
    return entry;
  }

  info(source: string, message: string, details?: string) {
    return this.log('info', source, message, details);
  }

  warn(source: string, message: string, details?: string) {
    return this.log('warn', source, message, details);
  }

  error(source: string, message: string, details?: string) {
    return this.log('error', source, message, details);
  }

  debug(source: string, message: string, details?: string) {
    return this.log('debug', source, message, details);
  }

  packet(source: string, message: string, details?: string) {
    return this.log('packet', source, message, details);
  }

  chat(source: string, message: string, details?: string) {
    return this.log('chat', source, message, details);
  }

  getRecent(limit = 150): ConsoleLogEntry[] {
    return this.logs.slice(-limit);
  }

  clear(): void {
    this.logs = [];
  }
}

export const logger = new MineAILogger();
