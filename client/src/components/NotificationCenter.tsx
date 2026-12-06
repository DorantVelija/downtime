import { useEffect, useRef, useState } from 'react';
import { api, type AppNotification, type NotificationAction } from '../api';
import { emitDataChanged, emitOpenFixWeek, emitOpenRating } from '../appEvents';
import { Icon } from './Icon';
import { speak } from '../speech';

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
          // A message you still need to send to someone stays until you deal with it.
          const keep = actionOf(n)?.type === 'tell';
          if ((n.kind === 'autopilot' || n.kind === 'briefing') && !keep) setTimeout(() => dismiss(n.id), undo ? 60_000 : AUTO_DISMISS_MS);
        }
        const morning = toShow.filter((n) => n.kind === 'briefing' && n.title.startsWith('Good morning'));
        if (morning.length && !document.hidden) {
          // Read the morning briefing out loud, like an assistant. Silent if the tab is hidden.
          const b = morning[morning.length - 1];
          speak(`${b.title}. ${b.body ?? ''}`);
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
  // Changes can cancel plans and message people, so you see each one in Fix my week (one tap
  // each there) instead of all of them happening from here.
  function applySuggestion(n: AppNotification) {
    emitOpenFixWeek();
    dismiss(n.id);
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
                {n.body && <div className="mt-0.5 line-clamp-4 text-xs text-neutral-500 dark:text-neutral-400">{n.body}</div>}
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
                <div className="mt-2 flex flex-wrap justify-end gap-1">
                  {a.free && (
                    <button onClick={() => dismiss(n.id)} className={ghost}>
                      Not now
                    </button>
                  )}
                  {!a.added && (
                    <button
                      onClick={async () => (a.start && a.end ? finish(n, (await api.acceptInvite(a.personName, a.start, a.end)).message) : dismiss(n.id))}
                      className={ghost}
                    >
                      {a.free ? 'Just add' : "I'll go anyway"}
                    </button>
                  )}
                  <button
                    onClick={async () => {
                      await navigator.clipboard.writeText(a.draft).catch(() => undefined);
                      finish(n, `Copied. Paste it to ${a.personName} when you're ready.`);
                    }}
                    className={a.chatName ? ghost : primary}
                  >
                    <Icon name="content_copy" size={16} /> Copy
                  </button>
                  {a.chatName && (
                    <button
                      onClick={async () => {
                        const r = await api.sendInviteReply(a.chatName!, a.draft, a.sentAt).catch((e) => ({ ok: false, message: String(e) }));
                        if (!r.ok) return setToasts((t) => t.map((x) => (x.id === n.id ? { ...x, body: r.message } : x)));
                        const added = a.free && !a.added && a.start && a.end ? ` ${(await api.acceptInvite(a.personName, a.start, a.end)).message}` : '';
                        finish(n, r.message + added);
                      }}
                      className={primary}
                    >
                      <Icon name="send" size={16} /> {a.added ? 'Confirm on WhatsApp' : a.free ? 'Say yes on WhatsApp' : 'Send on WhatsApp'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {a?.type === 'tell' && (
              <div className="mt-3">
                <div className="rounded-lg bg-neutral-50 px-2.5 py-2 text-xs italic text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300">“{a.draft}”</div>
                {a.queued ? (
                  <div className="mt-2 flex flex-wrap justify-end gap-1">
                    <button
                      onClick={async () => {
                        const r = await api.cancelOutbox(a.queued!).catch(() => ({ ok: false }));
                        finish(n, r.ok ? `Okay, ${a.personName} won't get it.` : 'Too late: it was already sent.');
                      }}
                      className={ghost}
                    >
                      Don't send
                    </button>
                    <button
                      onClick={async () => {
                        const r = await api.cancelOutbox(a.queued!).catch(() => ({ ok: false }));
                        if (!r.ok) return finish(n, 'It was already sent from WhatsApp Web.');
                        await navigator.clipboard.writeText(a.draft).catch(() => undefined);
                        finish(n, `Copied. Paste it to ${a.personName} on WhatsApp (it won't be sent from your computer).`);
                      }}
                      className={primary}
                    >
                      <Icon name="content_copy" size={16} /> Copy instead
                    </button>
                  </div>
                ) : (
                <div className="mt-2 flex flex-wrap justify-end gap-1">
                  <button
                    onClick={async () => {
                      await navigator.clipboard.writeText(a.draft).catch(() => undefined);
                      finish(n, `Copied. Paste it to ${a.personName} on WhatsApp.`);
                    }}
                    className={ghost}
                  >
                    <Icon name="content_copy" size={16} /> Copy
                  </button>
                  <button
                    onClick={async () => {
                      const r = await api.sendInviteReply(a.chatName, a.draft).catch((e) => ({ ok: false, message: String(e) }));
                      if (!r.ok) return setToasts((t) => t.map((x) => (x.id === n.id ? { ...x, body: r.message } : x)));
                      finish(n, r.message);
                    }}
                    className={primary}
                  >
                    <Icon name="send" size={16} /> Send on WhatsApp
                  </button>
                </div>
                )}
              </div>
            )}

            {a?.type === 'restore' && !!a.messages?.length && (
              <div className="mt-3 space-y-1">
                {a.messages.map((m) => (
                  <div key={m.name} className="rounded-lg bg-neutral-50 px-2.5 py-2 text-xs italic text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300">
                    {a.messages!.length > 1 && <span className="font-medium not-italic">{m.name}: </span>}“{m.text}”
                  </div>
                ))}
              </div>
            )}

            {n.kind === 'suggestion' && a?.type !== 'invite' && a?.type !== 'tell' && (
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
                ) : a?.type === 'restore' && a.messages?.length ? (
                  <>
                    <button onClick={async () => finish(n, (await api.restoreParked(a.parkedId, a.date, false)).message)} className={ghost}>
                      Just put it back
                    </button>
                    <button onClick={async () => finish(n, (await api.restoreParked(a.parkedId, a.date, true)).message)} className={primary}>
                      <Icon name="send" size={16} /> Bring back &amp; tell {a.messages.map((m) => m.name).join(' & ')}
                    </button>
                  </>
                ) : a?.type === 'restore' ? (
                  <button onClick={async () => finish(n, (await api.restoreParked(a.parkedId, a.date)).message)} className={primary}>
                    Bring back
                  </button>
                ) : (
                  <button onClick={() => applySuggestion(n)} className={primary}>
                    Fix it
                  </button>
                )}
              </div>
            )}

            {a?.type === 'estimate' && (
              <div className="mt-3 flex flex-wrap justify-end gap-1">
                <button
                  onClick={() => {
                    emitOpenRating(a.eventId);
                    dismiss(n.id);
                  }}
                  className={ghost}
                >
                  Not quite
                </button>
                <button
                  onClick={async () => {
                    await api.rateEvent(a.eventId, { stars: a.stars, batteryDelta: a.batteryDelta, inferred: true });
                    finish(n, 'Saved. That helps the predictions.');
                  }}
                  className={primary}
                >
                  <Icon name="check" size={16} /> Yes, about right
                </button>
              </div>
            )}

            {n.kind === 'nudge' && n.event_id && a?.type !== 'estimate' && (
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
