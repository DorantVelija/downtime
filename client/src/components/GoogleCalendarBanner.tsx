import { useEffect, useState } from 'react';
import { Icon } from './Icon';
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

  if (!status || !status.configured) return null;

  if (!status.connected) {
    return (
      <a href="/api/calendar/google/connect" className="btn-ghost mb-3 px-3 py-1 text-xs ring-1 ring-black/10 dark:ring-white/10">
        <Icon name="calendar_add_on" size={16} /> Connect Google Calendar
      </a>
    );
  }

  return (
    <div className="mb-3 flex items-center gap-1.5 text-xs text-neutral-400">
      <Icon name="event_available" size={16} />
      <span className="truncate">
        Google Calendar{status.lastSyncedAt && ` · ${new Date(status.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
      </span>
      <button onClick={handleSync} disabled={syncing} className="icon-btn h-6 w-6 disabled:opacity-50" title="Sync now">
        <Icon name="sync" size={16} className={syncing ? 'animate-spin' : ''} />
      </button>
      {syncError && <span className="truncate text-amber-600 dark:text-amber-400">{syncError}</span>}
    </div>
  );
}
