import { useEffect, useState } from 'react';
import { api, type ParkedPlan } from '../api';
import { DATA_CHANGED, emitDataChanged } from '../appEvents';
import { Icon } from './Icon';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Plans cancelled through "Fix my week": kept so they can come back when you have energy. */
export function ParkedPlans() {
  const [items, setItems] = useState<ParkedPlan[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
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
          <div key={p.id} className="flex items-center gap-2 text-sm">
            <Icon name="local_parking" size={18} className="text-neutral-400" />
            <span className="min-w-0 flex-1 truncate">{p.title}</span>
            {p.suggestion ? (
              <button
                onClick={async () => {
                  setMsg((await api.restoreParked(p.id, p.suggestion!.date)).message);
                  emitDataChanged();
                }}
                className="btn-ghost px-2.5 py-1 text-xs ring-1 ring-black/10 dark:ring-white/10"
                title={`That day would still end around ${p.suggestion.after}%`}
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
        ))}
      </div>
    </div>
  );
}
