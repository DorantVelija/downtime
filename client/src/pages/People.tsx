import { useEffect, useState } from 'react';
import { api, type Person, type Rankings, type RankedPerson } from '../api';

const LABEL_COLOR: Record<string, string> = {
  wanted: 'text-green-600 dark:text-green-400',
  obligation: 'text-amber-600 dark:text-amber-400',
  avoidance: 'text-red-600 dark:text-red-400',
};

function PersonRow({ person }: { person: RankedPerson }) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shadow-sm">
      <div>
        <div className="font-medium text-gray-900 dark:text-gray-100">{person.display_name}</div>
        <div className="text-xs text-gray-500 dark:text-gray-400">
          {person.relationship} &middot; {person.n_events} logged
        </div>
      </div>
      <div className={`text-sm font-semibold ${person.w_cost > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-green-600 dark:text-green-400'}`}>
        {person.w_cost > 0 ? `+${person.w_cost.toFixed(0)}% cost` : `${Math.abs(person.w_cost).toFixed(0)}% charge`}
      </div>
    </div>
  );
}

function VibeRow({ person, onChanged }: { person: Person; onChanged: () => void }) {
  async function setVibe(vibe: 'energizes' | 'dislike') {
    await api.setVibe(person.id, person.vibe === vibe ? null : vibe);
    onChanged();
  }

  return (
    <div className="flex items-center justify-between rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shadow-sm">
      <div>
        <div className="font-medium text-gray-900 dark:text-gray-100">{person.display_name}</div>
        <div className="text-xs text-gray-500 dark:text-gray-400 capitalize">{person.relationship}</div>
      </div>
      <div className="flex gap-1.5">
        <button
          onClick={() => setVibe('energizes')}
          className={`rounded-full border px-2.5 py-1 text-xs ${
            person.vibe === 'energizes' ? 'border-green-400 dark:border-green-500 bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' : 'border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400'
          }`}
        >
          ❤️ Energizes me
        </button>
        <button
          onClick={() => setVibe('dislike')}
          className={`rounded-full border px-2.5 py-1 text-xs ${
            person.vibe === 'dislike' ? 'border-red-400 dark:border-red-500 bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300' : 'border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400'
          }`}
        >
          🚫 Don't like
        </button>
      </div>
    </div>
  );
}

export function People() {
  const [rankings, setRankings] = useState<Rankings | null>(null);
  const [people, setPeople] = useState<Person[]>([]);

  async function refresh() {
    const [r, p] = await Promise.all([api.rankings(), api.people()]);
    setRankings(r);
    setPeople(p);
  }

  useEffect(() => {
    refresh();
  }, []);

  if (!rankings) return <div className="p-8 text-gray-500 dark:text-gray-400">Loading...</div>;

  // Messaging-only signals: people with no logged events yet, so they're invisible to
  // /rankings (which needs n_events > 0), but WhatsApp passive reading already has a read on them.
  const messagingOnly = people.filter((p) => p.score && p.score.n_events === 0 && p.score.personality_note);
  const energizers = people.filter((p) => p.vibe === 'energizes');
  const disliked = people.filter((p) => p.vibe === 'dislike');

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 lg:max-w-none lg:grid lg:grid-cols-2 lg:gap-6 lg:space-y-0 lg:px-8 lg:py-0 xl:grid-cols-3">
      {energizers.length > 0 && (
        <section>
          <div className="mb-2 text-sm font-medium text-green-600 dark:text-green-400">❤️ Energizes you</div>
          <div className="mb-2 text-xs text-gray-500 dark:text-gray-400">Marked by you, independent of any logged event.</div>
          <div className="space-y-2">
            {energizers.map((p) => (
              <VibeRow key={p.id} person={p} onChanged={refresh} />
            ))}
          </div>
        </section>
      )}

      {disliked.length > 0 && (
        <section>
          <div className="mb-2 text-sm font-medium text-red-600 dark:text-red-400">🚫 People you'd rather avoid</div>
          <div className="mb-2 text-xs text-gray-500 dark:text-gray-400">Marked by you — this stays private to your account.</div>
          <div className="space-y-2">
            {disliked.map((p) => (
              <VibeRow key={p.id} person={p} onChanged={refresh} />
            ))}
          </div>
        </section>
      )}

      {messagingOnly.length > 0 && (
        <section>
          <div className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">From your messages</div>
          <div className="mb-2 text-xs text-gray-500 dark:text-gray-400">No shared events logged yet — this is purely from passive WhatsApp signal.</div>
          <div className="space-y-2">
            {messagingOnly.map((p) => (
              <div key={p.id} className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-gray-900 dark:text-gray-100">{p.display_name}</span>
                  {p.confirmed_label && (
                    <span className={`text-xs font-semibold capitalize ${LABEL_COLOR[p.confirmed_label] ?? 'text-gray-500 dark:text-gray-400'}`}>
                      {p.confirmed_label}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{p.score?.personality_note}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="mb-2 text-sm font-medium text-green-600 dark:text-green-400">Chargers</div>
        <div className="space-y-2">
          {rankings.chargers.length === 0 && <div className="text-sm text-gray-500 dark:text-gray-400">None yet &mdash; log a few more events.</div>}
          {rankings.chargers.map((p) => (
            <PersonRow key={p.id} person={p} />
          ))}
        </div>
      </section>

      <section>
        <div className="mb-2 text-sm font-medium text-amber-600 dark:text-amber-400">Drainers</div>
        <div className="space-y-2">
          {rankings.drainers.map((p) => (
            <PersonRow key={p.id} person={p} />
          ))}
        </div>
      </section>

      {rankings.funButDraining.length > 0 && (
        <section>
          <div className="mb-2 text-sm font-medium text-violet-600 dark:text-violet-400">Fun but draining</div>
          <div className="mb-2 text-xs text-gray-500 dark:text-gray-400">High enjoyment, high cost. Worth seeing, just not twice in one week.</div>
          <div className="space-y-2">
            {rankings.funButDraining.map((p) => (
              <PersonRow key={p.id} person={p} />
            ))}
          </div>
        </section>
      )}

      <section className="lg:col-span-2 xl:col-span-1">
        <div className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">Enjoyment vs. cost</div>
        <div className="relative h-56 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shadow-sm">
          <div className="absolute left-1/2 top-0 h-full w-px bg-gray-200 dark:bg-gray-700" />
          <div className="absolute left-0 top-1/2 h-px w-full bg-gray-200 dark:bg-gray-700" />
          {rankings.quadrant.map((p) => {
            const x = 50 + Math.max(-45, Math.min(45, p.w_cost * 2));
            const y = 50 - Math.max(-45, Math.min(45, p.w_enjoy * 25));
            return (
              <div
                key={p.id}
                className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
                style={{ left: `${x}%`, top: `${y}%` }}
              >
                <div className="h-2.5 w-2.5 rounded-full bg-violet-500" />
                <div className="mt-1 whitespace-nowrap text-xs text-gray-700 dark:text-gray-300">{p.display_name}</div>
              </div>
            );
          })}
          <div className="absolute bottom-1 left-1 text-[10px] text-gray-500 dark:text-gray-400">low cost</div>
          <div className="absolute bottom-1 right-1 text-[10px] text-gray-500 dark:text-gray-400">high cost</div>
          <div className="absolute left-1 top-1 text-[10px] text-gray-500 dark:text-gray-400">high enjoy</div>
          <div className="absolute bottom-1 left-1/2 text-[10px] text-gray-500 dark:text-gray-400">low enjoy</div>
        </div>
      </section>

      <section className="lg:col-span-2 xl:col-span-3">
        <div className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">Everyone</div>
        <div className="mb-2 text-xs text-gray-500 dark:text-gray-400">Tag anyone as energizing or disliked, even with zero history.</div>
        <div className="grid gap-2 lg:grid-cols-2 xl:grid-cols-3">
          {people.map((p) => (
            <VibeRow key={p.id} person={p} onChanged={refresh} />
          ))}
        </div>
      </section>
    </div>
  );
}
