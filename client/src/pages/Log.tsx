import { useEffect, useMemo, useState } from 'react';
import { api, type EventWithPrediction } from '../api';

export function Log() {
  const [past, setPast] = useState<EventWithPrediction[]>([]);
  const [pending, setPending] = useState<{ id: number; title: string }[]>([]);

  async function refresh() {
    const from = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const to = new Date().toISOString();
    const [events, prompts] = await Promise.all([api.events(from, to), api.pendingPrompts()]);
    setPast(events);
    setPending(prompts);
  }

  useEffect(() => {
    refresh();
  }, []);

  async function handleDelete(e: EventWithPrediction) {
    if (!window.confirm(`Delete "${e.title}"? This also removes it from Google Calendar if it's synced there.`)) return;
    await api.deleteEvent(e.id);
    refresh();
  }

  const statsByType = useMemo(() => {
    const byType = new Map<string, { count: number; totalCost: number }>();
    for (const e of past) {
      if (!e.rating) continue;
      const entry = byType.get(e.activity_type) ?? { count: 0, totalCost: 0 };
      entry.count += 1;
      entry.totalCost += -e.rating.batteryDelta;
      byType.set(e.activity_type, entry);
    }
    return [...byType.entries()].map(([type, v]) => ({ type, avgCost: v.totalCost / v.count, count: v.count }));
  }, [past]);

  const rated = past.filter((e) => e.rating).reverse();

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 lg:max-w-5xl lg:px-8 lg:py-0">
      {pending.length > 0 && (
        <section>
          <div className="mb-2 text-sm font-medium text-amber-600 dark:text-amber-400">Unrated queue</div>
          <div className="space-y-1">
            {pending.map((p) => (
              <div key={p.id} className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 p-2.5 text-sm text-gray-900 dark:text-gray-100">
                How was &ldquo;{p.title}&rdquo;?
              </div>
            ))}
          </div>
        </section>
      )}

      {statsByType.length > 0 && (
        <section>
          <div className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">Cost by activity type</div>
          <div className="space-y-1.5">
            {statsByType
              .sort((a, b) => b.avgCost - a.avgCost)
              .map((s) => (
                <div key={s.type} className="flex items-center gap-2 text-sm">
                  <div className="w-20 capitalize text-gray-500 dark:text-gray-400">{s.type}</div>
                  <div className="h-2 flex-1 rounded-full bg-gray-100 dark:bg-gray-700">
                    <div
                      className={`h-2 rounded-full ${s.avgCost > 0 ? 'bg-amber-400' : 'bg-green-400'}`}
                      style={{ width: `${Math.min(100, Math.abs(s.avgCost) * 2)}%` }}
                    />
                  </div>
                  <div className="w-16 text-right text-xs text-gray-500 dark:text-gray-400">
                    {s.avgCost > 0 ? `${s.avgCost.toFixed(0)}% avg` : `+${Math.abs(s.avgCost).toFixed(0)}%`}
                  </div>
                </div>
              ))}
          </div>
        </section>
      )}

      <section>
        <div className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">Recent (30 days)</div>
        <div className="space-y-2">
          {rated.length === 0 && <div className="text-sm text-gray-500 dark:text-gray-400">Nothing rated yet.</div>}
          {rated.map((e) => (
            <div key={e.id} className="group relative rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shadow-sm">
              <button
                onClick={() => handleDelete(e)}
                title="Delete event"
                className="absolute right-2 top-2 rounded p-1 text-gray-300 dark:text-gray-600 opacity-0 hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-500 dark:text-red-400 group-hover:opacity-100"
              >
                ✕
              </button>
              <div className="flex items-center justify-between pr-4">
                <div className="font-medium text-gray-900 dark:text-gray-100">{e.title}</div>
                <div className="text-sm">{'★'.repeat(e.rating!.stars)}<span className="text-gray-300 dark:text-gray-600">{'★'.repeat(5 - e.rating!.stars)}</span></div>
              </div>
              <div className="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                <span>{new Date(e.start).toLocaleDateString()}</span>
                <span className={e.rating!.batteryDelta < 0 ? 'text-amber-600 dark:text-amber-400' : 'text-green-600 dark:text-green-400'}>
                  {e.rating!.batteryDelta > 0 ? '+' : ''}
                  {e.rating!.batteryDelta}% battery
                </span>
              </div>
              {e.rating!.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {e.rating!.tags.map((t) => (
                    <span key={t} className="rounded-full bg-gray-100 dark:bg-gray-700 px-2 py-0.5 text-[10px] text-gray-600 dark:text-gray-400">
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
