import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { api, deleteTellsText, type EventWithPrediction, type RatingEstimate } from '../api';
import { emitOpenRating } from '../appEvents';

export function Log() {
  const [past, setPast] = useState<EventWithPrediction[]>([]);
  const [pending, setPending] = useState<{ id: number; title: string; start?: string; estimate?: RatingEstimate | null }[]>([]);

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

  /** "We think about 30%. Right?" -> Yes: saved as the rating in one tap. */
  async function confirmEstimate(id: number, est: RatingEstimate) {
    await api.rateEvent(id, { stars: est.stars, batteryDelta: est.batteryDelta, inferred: true });
    refresh();
  }

  async function skip(id: number) {
    await api.dismissPrompt(id);
    refresh();
  }

  async function skipAll() {
    if (!window.confirm(`Stop asking about all ${pending.length} unrated events? They stay in your history.`)) return;
    await api.dismissAllPrompts();
    refresh();
  }

  async function handleDelete(e: EventWithPrediction) {
    const tells = deleteTellsText(e);
    if (!window.confirm(`Delete "${e.title}"? This also removes it from Google Calendar if it's synced there.${tells ? `\n\n${tells}` : ''}`)) return;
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
    <div className="mx-auto max-w-2xl space-y-6 px-4 pt-4 lg:max-w-3xl lg:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Log</h1>
      {pending.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <div className="label flex items-center gap-1.5"><Icon name="rate_review" size={16} /> To rate · {pending.length}</div>
            <button onClick={skipAll} className="btn-ghost px-2.5 py-1 text-xs">
              Skip all
            </button>
          </div>
          <div className="space-y-1">
            {pending.map((p) => (
              <div
                key={p.id}
                className="card flex items-center justify-between gap-2 px-4 py-2.5 text-sm"
              >
                <span className="min-w-0">
                  {p.title}
                  {p.start && (
                    <span className="ml-1 text-xs text-neutral-500 dark:text-neutral-400">
                      {new Date(p.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}
                    </span>
                  )}
                  {p.estimate && (
                    <span className="block text-xs text-neutral-500 dark:text-neutral-400" title={p.estimate.reasons.join(', ')}>
                      {p.estimate.question}
                    </span>
                  )}
                </span>
                <span className="flex flex-shrink-0 gap-1.5">
                  {p.estimate && (
                    <button onClick={() => confirmEstimate(p.id, p.estimate!)} className="btn-primary px-3 py-1 text-xs">
                      Yes
                    </button>
                  )}
                  <button onClick={() => emitOpenRating(p.id)} className={p.estimate ? 'btn-ghost px-3 py-1 text-xs' : 'btn-primary px-3 py-1 text-xs'}>
                    {p.estimate ? 'Not quite' : 'Rate'}
                  </button>
                  <button
                    onClick={() => skip(p.id)}
                    className="btn-ghost px-3 py-1 text-xs"
                  >
                    Skip
                  </button>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {statsByType.length > 0 && (
        <section className="card">
          <div className="label mb-3 flex items-center gap-1.5"><Icon name="bar_chart" size={16} /> By activity</div>
          <div className="space-y-1.5">
            {statsByType
              .sort((a, b) => b.avgCost - a.avgCost)
              .map((s) => (
                <div key={s.type} className="flex items-center gap-2 text-sm">
                  <div className="w-20 capitalize text-neutral-500 dark:text-neutral-400">{s.type}</div>
                  <div className="h-2 flex-1 rounded-full bg-neutral-100 dark:bg-neutral-700">
                    <div
                      className={`h-2 rounded-full ${s.avgCost > 0 ? 'bg-amber-400' : 'bg-green-400'}`}
                      style={{ width: `${Math.min(100, Math.abs(s.avgCost) * 2)}%` }}
                    />
                  </div>
                  <div className="w-16 text-right text-xs text-neutral-500 dark:text-neutral-400">
                    {s.avgCost > 0 ? `−${s.avgCost.toFixed(0)}%` : `+${Math.abs(s.avgCost).toFixed(0)}%`}
                  </div>
                </div>
              ))}
          </div>
        </section>
      )}

      <section>
        <div className="label mb-2 flex items-center gap-1.5"><Icon name="history" size={16} /> Last 30 days</div>
        <div className="space-y-2">
          {rated.length === 0 && <div className="text-sm text-neutral-500 dark:text-neutral-400">Nothing rated yet.</div>}
          {rated.map((e) => (
            <div key={e.id} className="group relative card p-3">
              <button
                onClick={() => handleDelete(e)}
                title="Delete event"
                className="absolute right-2 top-2 rounded p-1 text-neutral-300 dark:text-neutral-600 opacity-0 hover:bg-red-50 dark:hover:bg-red-900/30 hover:text-red-500 dark:text-red-400 group-hover:opacity-100"
              >
                <Icon name="close" size={16} />
              </button>
              <div className="flex items-center justify-between pr-4">
                <div className="font-medium text-neutral-900 dark:text-neutral-100">{e.title}</div>
                <div className="flex text-amber-400">{[1, 2, 3, 4, 5].map((n) => <Icon key={n} name="star" size={14} fill={n <= e.rating!.stars} className={n <= e.rating!.stars ? '' : 'text-neutral-300 dark:text-neutral-600'} />)}</div>
              </div>
              <div className="mt-1 flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
                <span>{new Date(e.start).toLocaleDateString()}</span>
                <span className={e.rating!.batteryDelta < 0 ? 'text-amber-600 dark:text-amber-400' : 'text-green-600 dark:text-green-400'}>
                  {e.rating!.batteryDelta > 0 ? '+' : ''}
                  {e.rating!.batteryDelta}%
                </span>
              </div>
              {e.rating!.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {e.rating!.tags.map((t) => (
                    <span key={t} className="rounded-full bg-neutral-100 dark:bg-neutral-700 px-2 py-0.5 text-[10px] text-neutral-600 dark:text-neutral-400">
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
