import { google } from 'googleapis';
import type { Credentials } from 'google-auth-library';
import { db } from '../db/client.js';

// calendar.events covers both reading and writing events (so sync and "add to calendar"
// share one scope); calendar.readonly alone can't create events, which is why adding an
// event never reached Google before. This scope must ALSO be added on the OAuth consent
// screen in Google Cloud Console (Data access tab) — requesting it in code is not enough;
// if it's missing there, Google drops it from the consent prompt silently.
const SCOPES = ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/userinfo.email'];

function getRedirectUri(): string {
  return process.env.GOOGLE_REDIRECT_URI ?? `http://localhost:${process.env.PORT ?? 4000}/api/calendar/google/callback`;
}

export class CalendarAccessNotGranted extends Error {
  constructor() {
    super('Calendar access was not allowed.');
  }
}

export function isGoogleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function newOAuthClient() {
  return new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, getRedirectUri());
}

export function getAuthUrl(): string {
  const client = newOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    // consent: a refresh_token on every connect. select_account: always ask which Google
    // account (otherwise the browser's current one is used silently when switching accounts).
    prompt: 'consent select_account',
    scope: SCOPES,
  });
}

interface StoredTokenRow {
  access_token: string;
  refresh_token: string | null;
  scope: string | null;
  token_type: string | null;
  expiry_date: number | null;
}

function saveTokens(tokens: Credentials, connectedEmail?: string | null) {
  const existing = db.prepare('SELECT refresh_token FROM google_tokens WHERE id = 1').get() as
    | { refresh_token: string | null }
    | undefined;
  const refreshToken = tokens.refresh_token ?? existing?.refresh_token ?? null;

  db.prepare(
    `INSERT INTO google_tokens (id, access_token, refresh_token, scope, token_type, expiry_date, connected_email)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       access_token = excluded.access_token,
       refresh_token = COALESCE(excluded.refresh_token, google_tokens.refresh_token),
       scope = excluded.scope, token_type = excluded.token_type, expiry_date = excluded.expiry_date,
       connected_email = COALESCE(excluded.connected_email, google_tokens.connected_email)`
  ).run(
    tokens.access_token ?? '',
    refreshToken,
    tokens.scope ?? null,
    tokens.token_type ?? null,
    tokens.expiry_date ?? null,
    connectedEmail ?? null
  );
}

export async function exchangeCodeForTokens(code: string): Promise<string | null> {
  const client = newOAuthClient();
  const { tokens } = await client.getToken(code);
  // Google lets you untick the calendar box on its consent screen: then the sign-in works but
  // every sync fails with "insufficient permission". Refuse it before anything is saved (the
  // old connection and data stay as they were).
  if (tokens.scope && !tokens.scope.includes('auth/calendar')) {
    throw new CalendarAccessNotGranted();
  }
  client.setCredentials(tokens);

  let email: string | null = null;
  try {
    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const info = await oauth2.userinfo.get();
    email = info.data.email ?? null;
  } catch {
    // non-fatal: email is just for display
  }

  saveTokens(tokens, email);
  return email;
}

export function isGoogleConnected(): boolean {
  const row = db.prepare('SELECT access_token FROM google_tokens WHERE id = 1').get();
  return Boolean(row);
}

export function getConnectionInfo(): { connected: boolean; email: string | null; lastSyncedAt: string | null } {
  const row = db.prepare('SELECT connected_email, last_synced_at FROM google_tokens WHERE id = 1').get() as
    | { connected_email: string | null; last_synced_at: string | null }
    | undefined;
  return { connected: Boolean(row), email: row?.connected_email ?? null, lastSyncedAt: row?.last_synced_at ?? null };
}

export function disconnectGoogle(): void {
  db.prepare('DELETE FROM google_tokens WHERE id = 1').run();
}

/** Returns an authenticated client, auto-persisting refreshed access tokens as they happen. */
export function getAuthenticatedClient() {
  const row = db.prepare('SELECT * FROM google_tokens WHERE id = 1').get() as StoredTokenRow | undefined;
  if (!row) return null;

  const client = newOAuthClient();
  client.setCredentials({
    access_token: row.access_token,
    refresh_token: row.refresh_token,
    scope: row.scope ?? undefined,
    token_type: row.token_type ?? undefined,
    expiry_date: row.expiry_date ?? undefined,
  });
  client.on('tokens', (tokens) => saveTokens(tokens));
  return client;
}

export function markSynced(): void {
  db.prepare("UPDATE google_tokens SET last_synced_at = datetime('now') WHERE id = 1").run();
}
