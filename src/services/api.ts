import type { WsServerEvent } from '../../shared/types/index.ts';

let cachedToken: string | null = null;
let tokenPromise: Promise<string> | null = null;

export async function ensureSessionToken(): Promise<string> {
  if (cachedToken) return cachedToken;
  if (!tokenPromise) {
    tokenPromise = fetch('/api/auth/session')
      .then(async (res) => {
        if (!res.ok) throw new Error(`Session auth failed (${res.status})`);
        const data = (await res.json()) as { token: string };
        cachedToken = data.token;
        return data.token;
      })
      .finally(() => {
        tokenPromise = null;
      });
  }
  return tokenPromise;
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const doFetch = async () => {
    const token = await ensureSessionToken();
    const headers = new Headers(options.headers || {});
    headers.set('Authorization', `Bearer ${token}`);
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(path, { ...options, headers });
  };

  let res = await doFetch();
  if (res.status === 401) {
    cachedToken = null;
    res = await doFetch();
  }
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { error: text };
  }

  if (!res.ok) {
    throw new Error(json?.error || `Request failed (${res.status})`);
  }
  return json as T;
}

let activeWsClient: MineAIWebSocketClient | null = null;

export function sendWsControl(payload: Record<string, unknown>): void {
  activeWsClient?.send('bot_control', payload);
}

export class MineAIWebSocketClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private closedManually = false;
  private onEvent: (event: WsServerEvent) => void;
  private onConnectionChange: (connected: boolean) => void;

  constructor(onEvent: (event: WsServerEvent) => void, onConnectionChange: (connected: boolean) => void) {
    this.onEvent = onEvent;
    this.onConnectionChange = onConnectionChange;
    activeWsClient = this;
  }

  async connect(): Promise<void> {
    this.closedManually = false;
    try {
      const token = await ensureSessionToken();
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;

      let opened = false;
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        opened = true;
        this.onConnectionChange(true);
      };

      this.ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data) as WsServerEvent;
          this.onEvent(parsed);
        } catch {
          // ignore non-JSON frames
        }
      };

      this.ws.onclose = () => {
        this.onConnectionChange(false);
        this.ws = null;
        if (!opened) {
          cachedToken = null;
        }
        if (!this.closedManually) {
          this.reconnectTimer = window.setTimeout(() => {
            this.connect();
          }, 2000);
        }
      };

      this.ws.onerror = () => {
        // handled in onclose
      };
    } catch {
      this.onConnectionChange(false);
      if (!this.closedManually) {
        this.reconnectTimer = window.setTimeout(() => this.connect(), 2500);
      }
    }
  }

  send(type: string, payload?: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, payload }));
    }
  }

  disconnect(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}
