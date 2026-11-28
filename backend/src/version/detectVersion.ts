import mc from 'minecraft-protocol';
import mineflayer from 'mineflayer';
import minecraftData from 'minecraft-data';

export interface ServerPingResult {
  reachable: boolean;
  host: string;
  port: number;
  detectedVersion: string | null;
  protocolVersion: number | null;
  motd: string;
  playersOnline: number;
  playersMax: number;
  latencyMs: number;
  error?: string;
}

function extractMotd(description: unknown): string {
  if (typeof description === 'string') return description;
  if (description && typeof description === 'object') {
    const obj = description as { text?: string; extra?: Array<{ text?: string }> };
    let out = obj.text ?? '';
    if (Array.isArray(obj.extra)) {
      out += obj.extra.map((e) => e.text ?? '').join('');
    }
    return out.trim();
  }
  return '';
}

function normalizeVersionName(rawName: string, protocolNumber?: number): string | null {
  // First try direct minecraft-data match by protocol number
  if (typeof protocolNumber === 'number') {
    const versions = minecraftData.versions.pc;
    const exactProto = versions.find(
      (v) => v.version === protocolNumber && /^\d+\.\d+(\.\d+)?$/.test(v.minecraftVersion)
    );
    if (exactProto) return exactProto.minecraftVersion;
  }

  // Fallback regex extraction from server version string (e.g. "Paper 1.20.4", "Spigot 1.19.4")
  const match = rawName.match(/(\d+\.\d+(?:\.\d+)?)/);
  if (match) return match[1];
  return null;
}

export function shouldUseSrvLookup(host: string, port: number): boolean {
  if (port !== 25565) return false;
  const trimmed = host.trim().toLowerCase();
  if (!trimmed || trimmed === 'localhost') return false;
  // Skip SRV for IPv4 or IPv6 literals
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(trimmed) || trimmed.includes(':')) return false;
  return trimmed.includes('.');
}

export function formatNetworkError(err: unknown): string {
  if (!err) return 'Unknown network error';
  const e = err as {
    message?: string;
    code?: string;
    errors?: Array<{ message?: string; code?: string }>;
  };
  if (typeof e.message === 'string' && e.message.trim().length > 0) {
    return e.message.trim();
  }
  if (Array.isArray(e.errors) && e.errors.length > 0) {
    const details = e.errors
      .map((sub) => sub?.message || sub?.code)
      .filter((s): s is string => Boolean(s && s.trim()))
      .slice(0, 2);
    if (details.length > 0) {
      return details.join(' | ');
    }
  }
  if (typeof e.code === 'string' && e.code.trim().length > 0) {
    return `Network error (${e.code})`;
  }
  return String(err);
}

export async function detectServerVersion(
  host: string,
  port: number,
  timeoutMs = 5000
): Promise<ServerPingResult> {
  const start = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({
          reachable: false,
          host,
          port,
          detectedVersion: null,
          protocolVersion: null,
          motd: '',
          playersOnline: 0,
          playersMax: 0,
          latencyMs: Date.now() - start,
          error: `Server status ping timed out after ${timeoutMs}ms`,
        });
      }
    }, timeoutMs);

    // Omit default port 25565 on domain hosts so minecraft-protocol resolves _minecraft._tcp SRV records
    const pingOpts = shouldUseSrvLookup(host, port) ? { host } : { host, port };
    mc.ping(pingOpts, (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (err || !result) {
        resolve({
          reachable: false,
          host,
          port,
          detectedVersion: null,
          protocolVersion: null,
          motd: '',
          playersOnline: 0,
          playersMax: 0,
          latencyMs: Date.now() - start,
          error: formatNetworkError(err),
        });
        return;
      }

      const res = result as {
        version?: { name?: string; protocol?: number };
        players?: { online?: number; max?: number };
        description?: unknown;
        latency?: number;
      };

      const rawName = res.version?.name ?? '';
      const proto = res.version?.protocol ?? null;
      const normalized = normalizeVersionName(rawName, proto ?? undefined);

      resolve({
        reachable: true,
        host,
        port,
        detectedVersion: normalized ?? (rawName || null),
        protocolVersion: proto,
        motd: extractMotd(res.description),
        playersOnline: res.players?.online ?? 0,
        playersMax: res.players?.max ?? 0,
        latencyMs: typeof res.latency === 'number' ? res.latency : Date.now() - start,
      });
    });
  });
}

export function getTestedVersions(): string[] {
  return [...(mineflayer.testedVersions ?? [])];
}
