import { useEffect, useState } from 'react';
import { api, type ParkedPlan } from '../api';
import { DATA_CHANGED, emitDataChanged } from '../appEvents';
import { Icon } from './Icon';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Plans cancelled through "Fix my week": kept so they can come back when you have energy. */
export function ParkedPlans() {
  const [items, setItems] = useState<ParkedPlan[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  /** The plan whose "bring back" is waiting for: just put it back, or also tell them. */
  const [asking, setAsking] = useState<number | null>(null);
  async function restore(p: ParkedPlan, tell: boolean) {
    setAsking(null);
    setMsg((await api.restoreParked(p.id, p.suggestion!.date, tell)).message);
    emitDataChanged();
  }
  const load = () => api.parked().then(setItems).catch(() => undefined);
  useEffect(() => {
    load();
    window.addEventListener(DATA_CHANGED, load);
    return () => window.removeEventListener(DATA_CHANGED, load);
  }, []);
  if (items.length === 0 && !msg) return null;

  return (
    <div className="card">
      <div className="label mb-2">Parked</div>
      {msg && <div className="mb-2 text-xs text-emerald-600 dark:text-emerald-400">{msg}</div>}
      <div className="space-y-1">
        {items.map((p) => (
          <div key={p.id}>
          <div className="flex items-center gap-2 text-sm">
            <Icon name="local_parking" size={18} className="text-neutral-400" />
            <span className="min-w-0 flex-1 truncate">{p.title}</span>
            {p.suggestion ? (
              <button
                onClick={() => (p.suggestion?.messages?.length ? setAsking(asking === p.id ? null : p.id) : restore(p, false))}
                className="btn-ghost px-2.5 py-1 text-xs ring-1 ring-black/10 dark:ring-white/10"
                title={p.suggestion.after !== null ? `That day would still end around ${p.suggestion.after}%` : undefined}
              >
                <Icon name="undo" size={14} />
                {WEEKDAY[new Date(`${p.suggestion.date}T12:00:00`).getDay()]}
              </button>
            ) : (
              <span className="text-xs text-neutral-400">No room</span>
            )}
            <button
              onClick={async () => {
                await api.dropParked(p.id);
                load();
              }}
              className="icon-btn h-7 w-7"
              aria-label="Forget it"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
          {asking === p.id && p.suggestion?.messages?.length ? (
            <div className="mb-2 ml-7 mt-1 space-y-1.5">
              <div className="text-xs text-neutral-500 dark:text-neutral-400">
                Back on {new Date(p.suggestion.start).toLocaleDateString(undefined, { weekday: 'long' })} at{' '}
                {new Date(p.suggestion.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}. Tell them?
              </div>
              {p.suggestion.messages.map((m) => (
                <div key={m.name} className="rounded-lg bg-neutral-50 px-2.5 py-2 text-xs italic text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300">
                  <span className="font-medium not-italic">{m.name}: </span>“{m.text}”
                </div>
              ))}
              <div className="flex justify-end gap-1">
                <button onClick={() => restore(p, false)} className="btn-ghost px-2.5 py-1 text-xs">
                  Just put it back
                </button>
                <button onClick={() => restore(p, true)} className="btn-primary px-2.5 py-1 text-xs">
                  Bring back &amp; tell {p.suggestion.messages.map((m) => m.name).join(' & ')}
                </button>
              </div>
            </div>
          ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
