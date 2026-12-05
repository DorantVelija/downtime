// The API has no login (single-user, local). Requests from other devices on the network
// (your phone posting sleep data) are only allowed to the wellness import, and only with
// the secret token shown in Settings. Everything else answers to this computer only.
import type { Request, Response, NextFunction } from 'express';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { db } from './db/client.js';

export function isLocal(req: Request): boolean {
  const ip = req.socket.remoteAddress ?? '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

export function importToken(): string {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'wellness_import_token'").get() as { value: string } | undefined;
  if (row) return row.value;
  const token = randomBytes(12).toString('hex');
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('wellness_import_token', ?)").run(token);
  return token;
}

export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((n): n is NonNullable<typeof n> => !!n && n.family === 'IPv4' && !n.internal)
    .map((n) => n.address);
}

export function lanGuard(req: Request, res: Response, next: NextFunction): void {
  if (isLocal(req)) return next();
  const token = (req.query.token as string | undefined) ?? req.header('x-import-token');
  const allowed = ['/api/wellbeing/import', '/api/voice/siri'];
  if (req.method === 'POST' && allowed.includes(req.path) && token === importToken()) return next();
  res.status(403).json({ error: 'From other devices only the health import and Siri endpoint are reachable, with the token.' });
}
