import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { DATA_CHANGED, emitOpenPerson } from '../appEvents';
import { api, type PeopleOverview } from '../api';

type Row = PeopleOverview['people'][number];

const TRAIT_TONE: Record<string, 'bad' | 'good' | 'neutral'> = {
  stressful: 'bad',
  demanding: 'bad',
  draining: 'bad',
  distant: 'neutral',
  warm: 'good',
  energizing: 'good',
  calming: 'good',
};
const CHIP = {
  bad: 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300',
  good: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  neutral: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300',
};

const FILTERS: { id: string; label: string; icon: string; test: (r: Row) => boolean }[] = [
  { id: 'all', label: 'All', icon: 'group', test: () => true },
  { id: 'charge', label: 'Recharge you', icon: 'battery_charging_full', test: (r) => r.vsAverage <= -3 || r.traits.some((t) => TRAIT_TONE[t] === 'good') },
  { id: 'drain', label: 'Drain you', icon: 'battery_alert', test: (r) => r.vsAverage >= 3 || r.traits.some((t) => TRAIT_TONE[t] === 'bad') },
  { id: 'buffer', label: 'Get recharge time', icon: 'spa', test: (r) => r.needsBuffer },
  { id: 'chats', label: 'From chats', icon: 'chat', test: (r) => r.chatMessages > 0 },
];

function PersonRow({ r }: { r: Row }) {
  const lighter = r.vsAverage < 0;
  return (
    <button
      onClick={() => emitOpenPerson(r.id)}
      className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
    >
      <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-neutral-100 text-sm font-semibold text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
        {r.display_name.charAt(0).toUpperCase()}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-medium">{r.display_name}</span>
          {r.needsBuffer && <Icon name="spa" size={14} className="flex-shrink-0 text-emerald-500" />}
        </div>
        <div className="mt-0.5 flex flex-wrap gap-1">
          {r.traits.length === 0 ? (
            <span className="text-xs text-neutral-400">
              {r.chatMessages > 0 ? 'Not enough chat yet' : r.ratedPlans > 0 ? `${r.ratedPlans} rated plan${r.ratedPlans === 1 ? '' : 's'}` : 'No signals yet'}
            </span>
          ) : (
            r.traits.slice(0, 3).map((t) => (
              <span key={t} className={`rounded-full px-1.5 py-px text-[11px] capitalize ${CHIP[TRAIT_TONE[t] ?? 'neutral']}`}>
                {t}
              </span>
            ))
          )}
        </div>
      </div>
      <div className="flex-shrink-0 text-right">
        <div className={`text-sm font-semibold tabular-nums ${r.meetupCost < 0 ? 'text-emerald-600' : ''}`}>
          {r.meetupCost < 0 ? `+${-r.meetupCost}` : `−${r.meetupCost}`}%
        </div>
        <div className={`text-[11px] tabular-nums ${r.vsAverage === 0 ? 'text-neutral-400' : lighter ? 'text-emerald-600' : 'text-red-500'}`}>
          {r.vsAverage === 0 ? 'average' : `${Math.abs(r.vsAverage)}% ${lighter ? 'lighter' : 'heavier'}`}
        </div>
      </div>
    </button>
  );
}

export function People() {
  const [data, setData] = useState<PeopleOverview | null>(null);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const load = () => api.peopleOverview().then(setData).catch(() => undefined);
    load();
    window.addEventListener(DATA_CHANGED, load);
    return () => window.removeEventListener(DATA_CHANGED, load);
  }, []);

  const rows = useMemo(() => {
    if (!data) return [];
    const f = FILTERS.find((x) => x.id === filter) ?? FILTERS[0];
    const q = query.trim().toLowerCase();
    const list = data.people.filter((r) => f.test(r) && (!q || r.display_name.toLowerCase().includes(q)));
    // Drainers first when filtering for them; otherwise lightest first.
    return filter === 'drain' || filter === 'buffer' ? [...list].sort((a, b) => b.vsAverage - a.vsAverage) : list;
  }, [data, filter, query]);

  if (!data) return <div className="p-8 text-neutral-500 dark:text-neutral-400">Loading…</div>;

  return (
    <div className="mx-auto max-w-2xl px-4 pt-4 lg:px-8">
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">People</h1>
          <div className="mt-0.5 text-xs text-neutral-400">
            A 2h meetup costs about {data.averageMeetup}% on average. Tap someone for their profile.
          </div>
        </div>
      </div>

      <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {FILTERS.map((f) => {
          const count = data.people.filter(f.test).length;
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`flex flex-shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs transition ${
                active
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                  : 'bg-white text-neutral-600 ring-1 ring-black/5 hover:text-neutral-900 dark:bg-neutral-900 dark:text-neutral-300 dark:ring-white/10'
              }`}
            >
              <Icon name={f.icon} size={14} />
              {f.label}
              <span className={active ? 'opacity-70' : 'text-neutral-400'}>{count}</span>
            </button>
          );
        })}
      </div>

      {data.people.length > 8 && (
        <div className="relative mb-3">
          <Icon name="search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className="w-full rounded-xl bg-white py-2 pl-9 pr-3 text-sm ring-1 ring-black/5 focus:outline-none focus:ring-neutral-400 dark:bg-neutral-900 dark:ring-white/10"
          />
        </div>
      )}

      <div className="card divide-y divide-black/5 overflow-hidden p-0 dark:divide-white/5">
        {rows.length === 0 ? (
          <div className="p-6 text-center text-sm text-neutral-400">
            {filter === 'chats' ? 'Open a 1:1 chat on WhatsApp Web with the extension on.' : 'Nobody here yet.'}
          </div>
        ) : (
          rows.map((r) => <PersonRow key={r.id} r={r} />)
        )}
      </div>

      <div className="mt-3 flex items-center gap-1.5 px-1 text-[11px] text-neutral-400">
        <Icon name="spa" size={13} className="text-emerald-500" /> gets recharge time after plans together
      </div>
    </div>
  );
}
