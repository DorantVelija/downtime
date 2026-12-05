// The API has no login (single-user, local). Requests from other devices on the network
// need the secret token shown in Settings: your phone's health import, the Siri Shortcut and
// the Downtime phone app. Without it, everything answers to this computer only.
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

/** This computer's addresses on the network, the real Wi-Fi / Ethernet one first.
 * Virtual adapters (VirtualBox 192.168.56.x, WSL/Hyper-V, Docker, VMware) go last: a phone
 * can't reach those. */
export function lanAddresses(): string[] {
  const VIRTUAL = /virtual|vbox|vmware|vethernet|wsl|hyper-v|docker|loopback|bluetooth|tailscale|zerotier/i;
  const list = Object.entries(networkInterfaces()).flatMap(([name, nets]) =>
    (nets ?? []).filter((n) => n.family === 'IPv4' && !n.internal).map((n) => ({ name, address: n.address }))
  );
  const rank = (x: { name: string; address: string }) =>
    (VIRTUAL.test(x.name) || /^192\.168\.56\./.test(x.address) || /^172\.(1[6-9]|2\d|3[01])\./.test(x.address) ? 10 : 0) +
    (/wi-?fi|wlan|wireless/i.test(x.name) ? -2 : /ethernet|^en|^eth/i.test(x.name) ? -1 : 0);
  return list.sort((a, b) => rank(a) - rank(b)).map((x) => x.address);
}

export function lanGuard(req: Request, res: Response, next: NextFunction): void {
  if (isLocal(req)) return next();
  // A browser's CORS preflight never carries the token; cors() answers it with headers only
  // (no route runs, no data), and the real request after it still needs the token.
  if (req.method === 'OPTIONS' && req.path.startsWith('/api/') && req.header('access-control-request-method')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,PUT,PATCH,POST,DELETE');
    res.setHeader('Access-Control-Allow-Headers', req.header('access-control-request-headers') ?? 'content-type');
    res.status(204).end();
    return;
  }
  const token = (req.query.token as string | undefined) ?? req.header('x-downtime-token') ?? req.header('x-import-token');
  // Google sign-in stays on this computer: the OAuth flow redirects to localhost anyway.
  if (token === importToken() && req.path.startsWith('/api/') && !req.path.startsWith('/api/calendar/google')) return next();
  res.status(403).json({ error: 'From other devices, the Downtime API needs the token from Settings → Phone app.' });
}

/** Written at startup next to the database: lets the phone app (run with Expo Go from this
 * computer) find the server and token without any setup. Local file, never committed. */
export async function writePairingFile(port: number): Promise<void> {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.pairing.json');
  fs.writeFileSync(file, JSON.stringify({ token: importToken(), port, hosts: lanAddresses() }, null, 2));
}
