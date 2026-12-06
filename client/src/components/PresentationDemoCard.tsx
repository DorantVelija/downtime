import { useEffect, useState } from 'react';
import { api, type DemoStatus } from '../api';
import { emitDataChanged } from '../appEvents';
import { Icon } from './Icon';

/** One tap fills the app with a believable history and this week's plans, so every
 * automation shows up (estimates, recharge learning, rain swap, Fix my week, bring back,
 * a friend to see). "Clear demo data" removes exactly that again. */
export function PresentationDemoCard() {
  const [status, setStatus] = useState<DemoStatus | null>(null);
  const [friend, setFriend] = useState('');
  const [busy, setBusy] = useState<'load' | 'clear' | 'reset' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    api
      .demoStatus()
      .then((st) => {
        setStatus(st);
        if (st.friendReal && st.friend) setFriend(st.friend); // reloads keep the real chat
      })
      .catch(() => undefined);
  }, []);

  async function run(kind: 'load' | 'clear' | 'reset') {
    if (
      kind === 'reset' &&
      !window.confirm(
        'Reset everything to the demo?\n\nThis deletes ALL data in the app (plans, people, ratings, routines) and all your own events on Google Calendar, then loads the demo week. A backup of the database and a list of the Google events are saved in server/backups.'
      )
    )
      return;
    setBusy(kind);
    setMsg(null);
    try {
      const f = friend.trim() || undefined;
      const r = kind === 'load' ? await api.demoLoad(f) : kind === 'reset' ? await api.demoReset(f) : await api.demoClear();
      setMsg(r.message);
      setStatus(await api.demoStatus());
      emitDataChanged();
    } catch (err) {
      const text = String(err instanceof Error ? err.message : err);
      setMsg(text.match(/"error":"([^"]+)"/)?.[1] ?? 'That didn’t work.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card">
      <div className="label mb-2 flex items-center gap-1.5">
        <Icon name="slideshow" size={16} /> Presentation demo
      </div>
      <div className="text-sm text-neutral-600 dark:text-neutral-300">
        Adds demo people (Lena, Marko, Sara), a few weeks of rated plans, body data, recharge history and some plans this week, next to your real calendar. Then
        the automations run on it: estimates for unrated plans, which recharge works best, a rain swap (rain is simulated), Fix my week, a cancelled brunch to
        bring back, and a friend you haven’t seen. Demo people never get real messages.
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-neutral-500 dark:text-neutral-400">Use a teammate’s WhatsApp chat as the friend (optional)</summary>
        <div className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
          Their chat name exactly as in WhatsApp. They then get real messages when you move or bring back plans with them (always after you confirm).
        </div>
        <input
          value={friend}
          onChange={(e) => setFriend(e.target.value)}
          placeholder="Chat name (empty = Sara, demo only)"
          className="mt-2 w-full rounded-md border border-neutral-300 bg-white p-2 text-sm text-neutral-900 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
        />
      </details>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button disabled={busy !== null} onClick={() => run('load')} className="btn-primary px-3 py-1.5 text-xs">
          {busy === 'load' ? 'Loading…' : status?.loaded ? 'Reload demo data' : 'Load demo data'}
        </button>
        {status?.loaded && (
          <button disabled={busy !== null} onClick={() => run('clear')} className="btn-ghost px-3 py-1.5 text-xs">
            {busy === 'clear' ? 'Clearing…' : 'Clear demo data'}
          </button>
        )}
        <button disabled={busy !== null} onClick={() => run('reset')} className="btn-ghost px-3 py-1.5 text-xs text-red-600 dark:text-red-400">
          {busy === 'reset' ? 'Resetting…' : 'Reset everything to demo'}
        </button>
        {status?.loaded && status.loadedAt && (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">Loaded {new Date(status.loadedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        )}
      </div>
      {msg && <div className="mt-2 text-xs text-emerald-600 dark:text-emerald-400">{msg}</div>}
    </section>
  );
}
