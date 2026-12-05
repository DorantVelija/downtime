import { useEffect, useRef, useState } from 'react';
import { api, type AppNotification, type NotificationAction } from '../api';
import { emitDataChanged, emitOpenFixWeek, emitOpenRating } from '../appEvents';
import { Icon } from './Icon';

function actionOf(n: AppNotification): NotificationAction | null {
  try {
    return n.action ? (JSON.parse(n.action) as NotificationAction) : null;
  } catch {
    return null;
  }
}

const POLL_MS = 15_000;
const LAST_SEEN_KEY = 'sb:lastNotificationId';
const AUTO_DISMISS_MS = 12_000;

/** Polls what the server did on its own (autopilot blocks, post-event nudges) and shows
 * it as toasts, plus a desktop notification when the tab is in the background. A nudge's
 * "Rate now" opens the rating sheet for that event. */
export function NotificationCenter({ voiceConfigured }: { voiceConfigured: boolean }) {
  const [toasts, setToasts] = useState<AppNotification[]>([]);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    'Notification' in window ? Notification.permission : 'unsupported'
  );
  const lastIdRef = useRef<number>(Number(localStorage.getItem(LAST_SEEN_KEY) ?? 0));

  useEffect(() => {
    let cancelled = false;

    async function poll(first: boolean) {
      try {
        const fresh = await api.notifications(lastIdRef.current);
        if (cancelled || fresh.length === 0) return;
        lastIdRef.current = fresh[fresh.length - 1].id;
        localStorage.setItem(LAST_SEEN_KEY, String(lastIdRef.current));

        // On first load only show the latest few, not a backlog.
        // Keep it calm: on first load only the newest one; never two identical toasts.
        const toShow = first ? fresh.slice(-1) : fresh;
        setToasts((t) => {
          const merged = [...t];
          for (const n of toShow) if (!merged.some((x) => x.id === n.id || (x.title === n.title && x.body === n.body))) merged.push(n);
          return merged.slice(-3);
        });
        if (fresh.some((n) => n.kind === 'autopilot')) emitDataChanged();

        if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
          for (const n of toShow) {
            const desktop = new Notification(n.title, { body: n.body ?? undefined, tag: `sb-${n.id}` });
            desktop.onclick = () => {
              window.focus();
              if (n.kind === 'nudge' && n.event_id) emitOpenRating(n.event_id);
              if (actionOf(n)?.type === 'fix_week') emitOpenFixWeek();
              desktop.close();
            };
          }
        }

        for (const n of toShow) {
          // Changes with Undo stay a minute so there's time to take them back.
          const undo = actionOf(n)?.type === 'undo';
          if (n.kind === 'autopilot' || n.kind === 'briefing') setTimeout(() => dismiss(n.id), undo ? 60_000 : AUTO_DISMISS_MS);
        }
        const morning = toShow.filter((n) => n.kind === 'briefing' && n.title.startsWith('Good morning'));
        if (morning.length && 'speechSynthesis' in window && !document.hidden) {
          // Read the morning briefing out loud, like an assistant. Silent if the tab is hidden.
          const b = morning[morning.length - 1];
          window.speechSynthesis.speak(new SpeechSynthesisUtterance(`${b.title}. ${b.body ?? ''}`));
        }
      } catch {
        // server down: try again next tick
      }
    }

    poll(true);
    const timer = setInterval(() => poll(false), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  function dismiss(id: number) {
    setToasts((t) => t.filter((n) => n.id !== id));
  }

  // "Do it" on a rebalance suggestion: same path as saying "fix my week" then "yes".
  async function applySuggestion(n: AppNotification) {
    const first = await api.voiceCommand('fix my week');
    const final = first.awaitingConfirmation ? await api.voiceCommand('yes') : first;
    setToasts((t) => t.map((x) => (x.id === n.id ? { ...x, kind: 'autopilot', title: 'Done', body: final.reply } : x)));
    emitDataChanged();
    setTimeout(() => dismiss(n.id), AUTO_DISMISS_MS);
  }

  function finish(n: AppNotification, body: string) {
    setToasts((t) => t.map((x) => (x.id === n.id ? { ...x, kind: 'autopilot', title: 'Done', body, action: null } : x)));
    emitDataChanged();
    setTimeout(() => dismiss(n.id), AUTO_DISMISS_MS);
  }

  const ICON: Record<AppNotification['kind'], { name: string; cls: string }> = {
    checkin: { name: 'sentiment_satisfied', cls: 'text-indigo-500' },
    nudge: { name: 'rate_review', cls: 'text-indigo-500' },
    autopilot: { name: 'spa', cls: 'text-emerald-500' },
    briefing: { name: 'wb_sunny', cls: 'text-amber-500' },
    suggestion: { name: 'auto_fix_high', cls: 'text-orange-500' },
  };
  const primary = 'btn-primary px-3 py-1 text-xs';
  const ghost = 'btn-ghost px-3 py-1 text-xs';

  return (
    <div className="pointer-events-none fixed left-1/2 top-14 z-50 flex w-[calc(100%-1.5rem)] max-w-sm -translate-x-1/2 flex-col gap-2 lg:left-auto lg:right-6 lg:top-6 lg:translate-x-0">
      {permission === 'default' && (
        <div className="card pointer-events-auto flex items-center gap-3 py-3 text-xs shadow-lg">
          <Icon name="notifications" size={18} className="text-neutral-400" />
          <span className="flex-1">Desktop notifications?</span>
          <button onClick={async () => setPermission(await Notification.requestPermission())} className={primary}>
            Allow
          </button>
          <button onClick={() => setPermission('denied')} className="icon-btn h-7 w-7" aria-label="No">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      {toasts.map((n) => {
        const ic = ICON[n.kind] ?? ICON.autopilot;
        const a = actionOf(n);
        return (
          <div key={n.id} className="card pointer-events-auto p-3.5 text-sm shadow-lg">
            <div className="flex items-start gap-3">
              <Icon name={ic.name} size={20} className={`mt-0.5 ${ic.cls}`} fill />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{n.title}</div>
                {n.body && <div className="mt-0.5 line-clamp-3 text-xs text-neutral-500 dark:text-neutral-400">{n.body}</div>}
              </div>
              <button onClick={() => dismiss(n.id)} className="icon-btn -mr-1 -mt-1 h-7 w-7" aria-label="Dismiss">
                <Icon name="close" size={16} />
              </button>
            </div>

            {a?.type === 'energy' && (
              <div className="mt-3 flex justify-between rounded-xl bg-neutral-50 p-1 dark:bg-neutral-800/60">
                {['sentiment_very_dissatisfied', 'sentiment_dissatisfied', 'sentiment_neutral', 'sentiment_satisfied', 'sentiment_very_satisfied'].map((icon, i) => (
                  <button
                    key={icon}
                    onClick={async () => {
                      const r = await api.logEnergy(i + 1);
                      finish(n, r.followUp ?? 'Updated today’s plan.');
                    }}
                    className="flex flex-1 justify-center rounded-lg py-1 text-neutral-400 hover:bg-white hover:text-neutral-800 dark:hover:bg-neutral-700 dark:hover:text-white"
                  >
                    <Icon name={icon} size={22} />
                  </button>
                ))}
              </div>
            )}

            {a?.type === 'undo' && (
              <div className="mt-3 flex justify-end gap-1">
                <button onClick={() => dismiss(n.id)} className={ghost}>
                  Keep
                </button>
                <button onClick={async () => finish(n, (await api.undoFix(a)).message)} className={ghost}>
                  <Icon name="undo" size={16} /> Undo
                </button>
              </div>
            )}

            {a?.type === 'invite' && (
              <div className="mt-3">
                <div className="rounded-lg bg-neutral-50 px-2.5 py-2 text-xs italic text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300">“{a.draft}”</div>
                <div className="mt-2 flex justify-end gap-1">
                  <button onClick={() => dismiss(n.id)} className={ghost}>
                    I'll go anyway
                  </button>
                  <button
                    onClick={async () => {
                      await navigator.clipboard.writeText(a.draft).catch(() => undefined);
                      finish(n, `Copied. Paste it to ${a.personName} when you're ready.`);
                    }}
                    className={primary}
                  >
                    <Icon name="content_copy" size={16} /> Copy reply
                  </button>
                </div>
              </div>
            )}

            {n.kind === 'suggestion' && a?.type !== 'invite' && (
              <div className="mt-3 flex justify-end gap-1">
                <button onClick={() => dismiss(n.id)} className={ghost}>
                  Not now
                </button>
                {a?.type === 'fix_week' ? (
                  <button
                    onClick={() => {
                      emitOpenFixWeek();
                      dismiss(n.id);
                    }}
                    className={primary}
                  >
                    Review
                  </button>
                ) : a?.type === 'restore' ? (
                  <button onClick={async () => finish(n, (await api.restoreParked(a.parkedId, a.date)).message)} className={primary}>
                    Bring back
                  </button>
                ) : (
                  <button onClick={() => applySuggestion(n)} className={primary}>
                    Do it
                  </button>
                )}
              </div>
            )}

            {n.kind === 'nudge' && n.event_id && (
              <div className="mt-3 flex justify-end gap-1">
                {voiceConfigured && (
                  <button
                    onClick={() => {
                      emitOpenRating(n.event_id!, true);
                      dismiss(n.id);
                    }}
                    className={ghost}
                  >
                    <Icon name="mic" size={16} /> Voice
                  </button>
                )}
                <button
                  onClick={() => {
                    emitOpenRating(n.event_id!);
                    dismiss(n.id);
                  }}
                  className={primary}
                >
                  Rate
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
