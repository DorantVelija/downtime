import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { api, type AutoFixed, type DayExplanation, type FixPlan, type FixProposal } from '../api';
import { emitDataChanged, openSheet } from '../bus';
import { C } from '../theme';
import { Button, Icon, Sheet, T, costText, fmtTime, s } from '../ui';

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayName = (date: string) => WEEKDAY[new Date(`${date}T12:00:00`).getDay()];
const color = (v: number) => (v >= 60 ? '#4ade80' : v >= 35 ? C.amber : C.red);

/** Tap a day: where it starts and ends, what plans take and free time gives back, one line on
 * whether it's fine, and the plans themselves. */
export function DaySheet({ date, onClose }: { date: string; onClose: () => void }) {
  const [d, setD] = useState<DayExplanation | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.explainDay(date).then(setD).catch((e) => setError(String(e)));
  }, [date]);

  const rows = d
    ? [
        ...d.items.map((it) => ({ key: `e${it.id}`, start: it.start, title: it.title, cost: it.cost as number | null, lock: it.mandatory })),
        ...d.blocks.map((b, i) => ({ key: `b${i}`, start: b.start, title: 'Recharge time', cost: null, lock: false })),
      ].sort((a, b) => a.start.localeCompare(b.start))
    : [];

  return (
    <Sheet title={d ? `${d.label.charAt(0).toUpperCase()}${d.label.slice(1)}` : dayName(date)} onClose={onClose}>
      {error && <T small style={{ color: C.red }}>{error}</T>}
      {!d && !error && <T muted>Loading…</T>}
      {d && (
        <>
          <View style={[s.row, { gap: 8 }]}>
            <Text style={{ color: C.faint, fontSize: 30, fontWeight: '700' }}>{d.startBattery}%</Text>
            <Icon name="arrow-forward" size={22} color={C.faint} />
            <Text style={{ color: color(d.endBattery), fontSize: 30, fontWeight: '700' }}>{d.endBattery}%</Text>
          </View>

          <View style={[s.row, { gap: 8 }]}>
            {[
              ['Plans', d.planEffect > 0 ? `+${d.planEffect}%` : `${d.planEffect === 0 ? '' : '−'}${Math.abs(d.planEffect)}%`],
              ['Free time', `+${d.restEffect}%`],
              ['Mandatory', `${d.mandatoryHours}h`],
            ].map(([k, v]) => (
              <View key={k} style={[s.sunk, { flex: 1, alignItems: 'center' }]}>
                <T small faint>
                  {k}
                </T>
                <T bold>{v}</T>
              </View>
            ))}
          </View>

          <View style={{ gap: 2 }}>
            <T bold style={{ color: d.overbooked ? C.red : C.text }}>{d.verdict}</T>
            {d.note && (
              <T small faint>
                {d.note}
              </T>
            )}
          </View>

          <View>
            {rows.length === 0 && <T small muted>Nothing planned.</T>}
            {rows.map((r, i) => (
              <View
                key={r.key}
                style={[s.row, { gap: 10, paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }]}
              >
                <Text style={{ color: C.faint, fontSize: 12, width: 62 }}>{fmtTime(r.start)}</Text>
                <T numberOfLines={1} style={{ flex: 1, color: r.cost === null ? C.emerald : C.text }}>
                  {r.title}
                </T>
                {r.lock && <Icon name="lock" size={13} color={C.faint} />}
                {r.cost !== null && <Text style={{ color: r.cost < 0 ? C.emerald : C.muted, fontWeight: '600' }}>{costText(r.cost)}</Text>}
              </View>
            ))}
          </View>

          {d.overbooked && d.items.some((x) => x.canChange) && (
            <Button
              primary
              icon="auto-fix-high"
              label="Fix my week"
              onPress={() => {
                onClose();
                setTimeout(() => openSheet({ kind: 'fix' }), 350);
              }}
            />
          )}
        </>
      )}
    </Sheet>
  );
}

const ACTION_LABEL: Record<FixProposal['action'], string> = { shorten: 'Shorten', move: 'Move', cancel: 'Cancel' };
const ACTION_TONE: Record<FixProposal['action'], { fg: string; bg: string }> = {
  cancel: { fg: C.red, bg: C.redBg },
  move: { fg: C.blue, bg: C.blueBg },
  shorten: { fg: C.amber, bg: C.amberBg },
};

/** "Ana", "Ana and Besart", "Ana, Besart and Petar". */
const names = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Fix my week: every option simulated, before → after per day. Each change asks "Sure?"
 * first, with the exact message the people on the plan will get. Safe changes (your own
 * plans, nobody else on them) are already made when it opens, if "Fix overbooked days for
 * me" is on: listed at the top with Undo. */
export function FixWeekSheet({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<FixPlan | null>(null);
  const [auto, setAuto] = useState<(AutoFixed & { undone?: string })[]>([]);
  const [done, setDone] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  /** The change (or 'all') waiting for your yes. */
  const [confirming, setConfirming] = useState<number | 'all' | null>(null);

  const load = () => api.fixWeek().then(setPlan).catch(() => undefined);
  useEffect(() => {
    api
      .fixWeekNow()
      .then(({ done: made, ...rest }) => {
        setPlan(rest);
        setAuto(made);
        if (made.length) emitDataChanged();
      })
      .catch(() => load());
  }, []);

  async function apply(p: FixProposal) {
    setBusy(true);
    const r = await api.applyFix(p).catch(() => ({ ok: false, message: "Couldn't make that change." }));
    setBusy(false);
    setConfirming(null);
    setDone((d) => ({ ...d, [p.eventId]: r.message }));
    Haptics.notificationAsync(r.ok ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error);
    emitDataChanged();
  }

  async function applyAll() {
    if (!plan) return;
    setBusy(true);
    const results: Record<number, string> = {};
    for (const p of plan.proposals.filter((x) => x.canApply && !done[x.eventId])) results[p.eventId] = (await api.applyFix(p)).message;
    setBusy(false);
    setConfirming(null);
    setDone((d) => ({ ...d, ...results }));
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    emitDataChanged();
  }

  async function undo(a: AutoFixed) {
    const r = await api.undoFix({ eventId: a.eventId, start: a.start, end: a.end });
    setAuto((list) => list.map((x) => (x.eventId === a.eventId ? { ...x, undone: r.message } : x)));
    emitDataChanged();
  }

  const doable = plan?.proposals.filter((p) => p.canApply && !done[p.eventId]) ?? [];
  const label = (p: FixProposal) => `${ACTION_LABEL[p.action]}${p.people.length ? ` & tell ${names(p.people)}` : ' it'}…`;
  const question = (p: FixProposal) =>
    p.action === 'cancel' ? `Cancel ${p.title}? It gets parked, not lost.` : `${ACTION_LABEL[p.action]} ${p.title}?`;
  const everyone = [...new Set(doable.flatMap((p) => p.people))];

  return (
    <Sheet title="Fix my week" onClose={onClose}>
      {!plan && <T muted>Simulating every option…</T>}
      {plan && (
        <>
          {auto.length > 0 && (
            <View style={{ backgroundColor: C.emeraldBg, borderRadius: 12, padding: 10, gap: 6 }}>
              <T small style={{ color: C.emerald, fontWeight: '700' }}>
                Done for you (only your own plans)
              </T>
              {auto.map((a) => (
                <View key={a.eventId} style={[s.row, { gap: 8 }]}>
                  <T small style={{ flex: 1 }}>
                    {a.undone ?? a.message}
                  </T>
                  {!a.undone && <Button small label="Undo" icon="undo" onPress={() => undo(a)} />}
                </View>
              ))}
            </View>
          )}

          <T>{auto.length > 0 && plan.proposals.length === 0 ? 'That was all it needed.' : plan.message}</T>

          {plan.proposals.length > 0 && (
            <View style={[s.row, { gap: 4 }]}>
              {plan.before.map((d, i) => (
                <View key={d.date} style={[s.sunk, { flex: 1, alignItems: 'center', padding: 4, borderRadius: 10 }]}>
                  <Text style={{ color: C.faint, fontSize: 10.5 }}>{dayName(d.date).slice(0, 3)}</Text>
                  <Text style={{ color: color(d.endOfDayBattery), fontSize: 11 }}>{d.endOfDayBattery}%</Text>
                  <Text style={{ color: C.faint, fontSize: 10 }}>↓</Text>
                  <Text style={{ color: color(plan.after[i].endOfDayBattery), fontSize: 11, fontWeight: '700' }}>{plan.after[i].endOfDayBattery}%</Text>
                </View>
              ))}
            </View>
          )}

          {plan.proposals.map((p) => (
            <View key={`${p.eventId}-${p.action}`} style={[s.sunk, { padding: 12, gap: 8 }]}>
              <View style={[s.row, { gap: 8, alignItems: 'flex-start' }]}>
                <View style={{ backgroundColor: ACTION_TONE[p.action].bg, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 }}>
                  <Text style={{ color: ACTION_TONE[p.action].fg, fontSize: 11, fontWeight: '700' }}>{ACTION_LABEL[p.action]}</Text>
                </View>
                <T small style={{ flex: 1 }}>
                  {p.summary.replace(/ \((Has other invitees|It has invitees)[^)]*\)/, '')}
                </T>
              </View>
              {done[p.eventId] ? (
                <View style={[s.row, { gap: 4, alignItems: 'flex-start' }]}>
                  <Icon name="check" size={16} color={C.emerald} />
                  <T small style={{ color: C.emerald, flex: 1 }}>
                    {done[p.eventId]}
                  </T>
                </View>
              ) : !p.canApply ? (
                <View style={[s.row, { gap: 4 }]}>
                  <Icon name="group" size={14} color={C.faint} />
                  <T small faint style={{ flex: 1 }}>
                    It has invitees the app can't message: change it with them
                  </T>
                </View>
              ) : confirming === p.eventId ? (
                <View style={{ gap: 8, borderRadius: 10, borderWidth: 1, borderColor: C.line, padding: 10 }}>
                  <T small style={{ fontWeight: '700' }}>
                    {question(p)}
                  </T>
                  {p.messages.map((m) => (
                    <T key={m.name} small muted>
                      {m.name} gets on WhatsApp: <T small style={{ fontStyle: 'italic' }}>“{m.text}”</T>
                    </T>
                  ))}
                  <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
                    <Button
                      small
                      primary
                      busy={busy}
                      label={`Yes, ${ACTION_LABEL[p.action].toLowerCase()} it${p.messages.length ? ' and send' : ''}`}
                      onPress={() => apply(p)}
                    />
                    <Button small label="No" disabled={busy} onPress={() => setConfirming(null)} />
                  </View>
                </View>
              ) : (
                <Button
                  small
                  danger={p.action === 'cancel'}
                  label={label(p)}
                  disabled={busy}
                  onPress={() => setConfirming(p.eventId)}
                  style={{ alignSelf: 'flex-start' }}
                />
              )}
            </View>
          ))}

          {confirming === 'all' && (
            <View style={{ gap: 8, borderRadius: 12, borderWidth: 1, borderColor: C.line, padding: 10 }}>
              <T small style={{ fontWeight: '700' }}>
                Make all {doable.length} changes?{doable.some((p) => p.action === 'cancel') ? ' Cancelled plans get parked, not lost.' : ''}
              </T>
              {everyone.length > 0 && (
                <T small muted>
                  {names(everyone)} will get a WhatsApp message (shown on each change above).
                </T>
              )}
              <View style={[s.row, { gap: 8 }]}>
                <Button small primary busy={busy} label="Yes, make them" onPress={applyAll} />
                <Button small label="No" disabled={busy} onPress={() => setConfirming(null)} />
              </View>
            </View>
          )}

          <View style={[s.row, { gap: 8 }]}>
            {doable.length > 1 && confirming !== 'all' && (
              <Button primary label={`Fix all ${doable.length}…`} disabled={busy} onPress={() => setConfirming('all')} style={{ flex: 1 }} />
            )}
            {Object.keys(done).length > 0 && (
              <Button
                label="Re-check the week"
                icon="refresh"
                onPress={() => {
                  setDone({});
                  load();
                }}
                style={{ flex: 1 }}
              />
            )}
          </View>
          <T small faint>
            Nothing here changes until you say yes. Must-dos are never touched. Cancelled plans are parked, not deleted. When a plan has people on
            it, they get the message shown before you confirm.
          </T>
        </>
      )}
    </Sheet>
  );
}
