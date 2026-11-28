import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';

// Ephemeral per-process local session token (never hardcoded secret)
export const LOCAL_SESSION_TOKEN = crypto.randomBytes(24).toString('hex');

export function isLocalRequest(req: Request): boolean {
  const host = (req.headers.host || '').toLowerCase();
  const origin = (req.headers.origin || '').toLowerCase();
  // Allow same-origin AI Studio preview proxy & localhost clients
  if (!origin) return true;
  if (origin.includes('localhost') || origin.includes('127.0.0.1') || origin.includes('.run.app')) {
    return true;
  }
  return host.includes('localhost') || host.includes('127.0.0.1') || host.includes('.run.app');
}

export function requireLocalAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isLocalRequest(req)) {
    res.status(403).json({ error: 'API restricted to authorized local/origin clients' });
    return;
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';

  if (token === LOCAL_SESSION_TOKEN || queryToken === LOCAL_SESSION_TOKEN) {
    next();
    return;
  }

  res.status(401).json({ error: 'Missing or invalid session token. Fetch /api/auth/session first.' });
}
