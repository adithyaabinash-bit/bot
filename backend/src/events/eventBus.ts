import { EventEmitter } from 'events';
import type { WsServerEvent } from '../../../shared/types/index.ts';

class MineAIEventBus extends EventEmitter {
  emitWs(event: WsServerEvent): void {
    this.emit('ws_event', event);
  }
}

export const eventBus = new MineAIEventBus();
eventBus.setMaxListeners(50);
