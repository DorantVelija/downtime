import { useEffect, useState } from 'react';
import { api, type PersonProfile } from '../api';
import { emitDataChanged } from '../appEvents';
import { Icon } from './Icon';

const TONE_CLS = {
  bad: 'bg-red-50 text-red-700 ring-red-600/15 dark:bg-red-900/30 dark:text-red-300',
  good: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15 dark:bg-emerald-900/30 dark:text-emerald-300',
  neutral: 'bg-neutral-100 text-neutral-700 ring-black/5 dark:bg-neutral-800 dark:text-neutral-200',
};

/** A person's profile: traits (learned or yours), what chats say, and what plans with them cost. */
export function PersonSheet({ personId, onClose }: { personId: number; onClose: () => void }) {
  const [p, setP] = useState<PersonProfile | null>(null);
  const load = () => api.personProfile(personId).then(setP);
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personId]);

  async function toggle(trait: string, on: boolean) {
    await api.setTrait(personId, trait, on);
    await load();
    emitDataChanged();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="max-h-[88vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {!p ? (
          <div className="text-sm text-neutral-400">Loading…</div>
        ) : (
          <div className="space-y-5 text-sm">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-neutral-100 text-base font-semibold dark:bg-neutral-800">
                {p.display_name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-lg font-semibold tracking-tight">{p.display_name}</div>
                <div className="text-xs capitalize text-neutral-400">{p.relationship}</div>
              </div>
              <button onClick={onClose} className="icon-btn h-8 w-8" aria-label="Close">
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-neutral-50 p-3 dark:bg-neutral-800/60">
                <div className="label">2h meetup</div>
                <div className={`mt-0.5 text-lg font-semibold tabular-nums ${p.effect.meetupCost < 0 ? 'text-emerald-600' : ''}`}>
                  {p.effect.meetupCost < 0 ? `+${-p.effect.meetupCost}` : `−${p.effect.meetupCost}`}%
                </div>
                <div className={`text-[11px] ${p.effect.vsAverage === 0 ? 'text-neutral-400' : p.effect.vsAverage < 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                  {p.effect.vsAverage === 0 ? 'same as average' : `${Math.abs(p.effect.vsAverage)}% ${p.effect.vsAverage > 0 ? 'heavier' : 'lighter'} than average`}
                </div>
              </div>
              <div className="rounded-xl bg-neutral-50 p-3 dark:bg-neutral-800/60">
                <div className="label">Rated plans</div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums">{p.history.rated}</div>
                <div className="text-[11px] text-neutral-400">
                  {p.history.avgBatteryDelta === null ? 'none yet' : `${p.history.avgBatteryDelta > 0 ? '+' : ''}${p.history.avgBatteryDelta}% battery on average`}
                </div>
              </div>
            </div>

            <div>
              <div className="label mb-2 flex items-center justify-between">Traits <span className="normal-case tracking-normal text-neutral-400">tap to switch</span></div>
              <div className="flex flex-wrap gap-1.5">
                {p.traits.all.map((t) => {
                  const on = p.traits.effective.includes(t.id);
                  const auto = p.traits.auto.find((a) => a.trait === t.id);
                  return (
                    <button
                      key={t.id}
                      onClick={() => toggle(t.id, !on)}
                      title={auto ? `Learned: ${auto.why}${on ? '' : ' (you turned it off)'}` : on ? 'Added by you' : 'Tap to add'}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ring-1 transition ${
                        on ? TONE_CLS[t.tone] : 'text-neutral-400 ring-black/5 hover:text-neutral-700 dark:ring-white/10 dark:hover:text-neutral-200'
                      }`}
                    >
                      {auto && <Icon name="auto_awesome" size={12} />}
                      {t.label}
                    </button>
                  );
                })}
              </div>
              {p.traits.auto.length > 0 && (
                <div className="mt-2 space-y-0.5 text-xs text-neutral-400">
                  {p.traits.auto.map((a) => (
                    <div key={a.trait}>
                      <span className="text-neutral-600 dark:text-neutral-300">{a.trait}</span>: {a.why}
                    </div>
                  ))}
                </div>
              )}
              {p.traits.effective.some((t) => p.traits.all.find((x) => x.id === t)?.buffer) && (
                <div className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                  <Icon name="spa" size={14} /> Recharge time is added after every plan with them.
                </div>
              )}
            </div>

            {p.chat && (
              <div>
                <div className="label mb-2 flex items-center gap-1.5">
                  <Icon name="chat" size={14} /> From your chats
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-xl bg-neutral-50 p-2 dark:bg-neutral-800/60">
                    <div className="text-neutral-400">Messages</div>
                    <div className="font-medium tabular-nums">{p.chat.messages}</div>
                  </div>
                  <div className="rounded-xl bg-neutral-50 p-2 dark:bg-neutral-800/60">
                    <div className="text-neutral-400">You start</div>
                    <div className="font-medium tabular-nums">{p.chat.youStart}%</div>
                  </div>
                  <div className="rounded-xl bg-neutral-50 p-2 dark:bg-neutral-800/60">
                    <div className="text-neutral-400">They reply</div>
                    <div className="font-medium tabular-nums">
                      {p.chat.theirReplyMin === null ? '—' : p.chat.theirReplyMin < 60 ? `${p.chat.theirReplyMin}m` : `${Math.round(p.chat.theirReplyMin / 60)}h`}
                    </div>
                  </div>
                </div>
                {(p.chat.tone.length > 0 || p.chat.yourReplySpeed) && (
                  <div className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                    {[...p.chat.tone, p.chat.yourReplySpeed && `you reply ${p.chat.yourReplySpeed}`].filter(Boolean).join(' · ')}
                  </div>
                )}
                {p.score?.personality_note && <div className="mt-2 text-xs italic text-neutral-500 dark:text-neutral-400">{p.score.personality_note}</div>}
              </div>
            )}

            {p.upcoming.length > 0 && (
              <div>
                <div className="label mb-2">Coming up</div>
                <div className="space-y-1">
                  {p.upcoming.map((e) => (
                    <div key={e.id} className="flex justify-between text-xs">
                      <span className="truncate">{e.title}</span>
                      <span className="text-neutral-400">{new Date(e.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
