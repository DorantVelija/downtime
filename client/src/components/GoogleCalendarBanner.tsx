import { useEffect, useState } from 'react';
import { api } from '../api';

export function GoogleCalendarBanner({ onSynced }: { onSynced: () => void }) {
  const [status, setStatus] = useState<{
    configured: boolean;
    connected: boolean;
    email: string | null;
    lastSyncedAt: string | null;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  async function refresh() {
    const s = await api.calendarStatus();
    setStatus(s);
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handleSync() {
    setSyncing(true);
    setSyncError(null);
    try {
      const { synced } = await api.syncCalendar();
      await refresh();
      onSynced();
      if (synced === 0) {
        setSyncError('Connected, but found 0 events in the next 14 days / past 30 days on your primary calendar.');
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message.replace(/^\d+\s/, '') : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  }

  if (!status) return null;

  if (!status.configured) {
    return (
      <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 p-3 text-xs text-gray-500 dark:text-gray-400">
        Google Calendar isn't set up yet — add <code>GOOGLE_CLIENT_ID</code>/<code>GOOGLE_CLIENT_SECRET</code> to{' '}
        <code>server/.env</code> to enable it. Events below are seeded/manual until then.
      </div>
    );
  }

  if (!status.connected) {
    return (
      <a
        href="/api/calendar/google/connect"
        className="block rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-900/30 p-3 text-center text-sm font-medium text-violet-700 dark:text-violet-300"
      >
        Connect Google Calendar
      </a>
    );
  }

  return (
    <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 p-3 text-xs text-gray-600 dark:text-gray-400">
      <div className="flex items-center justify-between">
        <span>
          Connected as {status.email ?? 'Google account'}
          {status.lastSyncedAt && <span className="text-gray-400 dark:text-gray-500"> &middot; last synced {new Date(status.lastSyncedAt).toLocaleTimeString()}</span>}
        </span>
        <button onClick={handleSync} disabled={syncing} className="font-medium text-violet-600 dark:text-violet-400 disabled:opacity-50">
          {syncing ? 'Syncing...' : 'Sync now'}
        </button>
      </div>
      {syncError && <div className="mt-2 text-amber-700 dark:text-amber-300">{syncError}</div>}
    </div>
  );
}
