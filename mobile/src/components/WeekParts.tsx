import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { api, deleteTellsText, type DayForecast, type EventWithPrediction, type ParkedPlan, type RecoveryBlock } from '../api';
import { emitDataChanged, onDataChanged, openSheet } from '../bus';
import { C, levelColor } from '../theme';
import { Button, Card, Icon, IconBtn, Label, T, costText, fmtDay, fmtTime, s } from '../ui';

/** Battery as a ring with the percentage in the middle. */
export function BatteryGauge({ level, size = 112 }: { level: number; size?: number }) {
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, level));
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} stroke={C.card2} />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={levelColor(pct)}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={c * (1 - pct / 100)}
        />
      </Svg>
      <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', flexDirection: 'row' }}>
        <Text style={{ color: C.text, fontSize: 30, fontWeight: '700', letterSpacing: -1, fontVariant: ['tabular-nums'] }}>{pct}</Text>
        <Text style={{ color: C.faint, fontSize: 15, marginTop: 6 }}>%</Text>
      </View>
    </View>
  );
}

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** Seven slim bars; tap one to see why it ends where it does. */
export function ForecastStrip({ forecast }: { forecast: DayForecast[] }) {
  const today = new Date().toDateString();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      {forecast.map((day) => {
        const d = new Date(`${day.date}T12:00:00`);
        const isToday = d.toDateString() === today;
        return (
          <Pressable key={day.date} onPress={() => openSheet({ kind: 'day', date: day.date })} hitSlop={4} style={({ pressed }) => [{ flex: 1, alignItems: 'center', gap: 6, paddingVertical: 4, borderRadius: 12 }, pressed && { backgroundColor: C.card2 }]}>
            <Text style={{ color: C.faint, fontSize: 10, fontVariant: ['tabular-nums'] }}>{day.endOfDayBattery}</Text>
            <View style={{ width: 10, height: 64, borderRadius: 5, backgroundColor: C.card2, justifyContent: 'flex-end', overflow: 'hidden' }}>
              <View style={{ height: `${Math.max(4, day.endOfDayBattery)}%`, borderRadius: 5, backgroundColor: levelColor(day.endOfDayBattery) }} />
            </View>
            <Text style={{ fontSize: 11, color: isToday ? C.text : C.faint, fontWeight: isToday ? '700' : '400' }}>{WEEKDAY[d.getDay()]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One row per event; tap to see why it costs what it does and the actions. */
export function EventCard({ event, onChanged, canVoice }: { event: EventWithPrediction; onChanged: () => void; canVoice: boolean }) {
  const [open, setOpen] = useState(false);
  const { prediction } = event;
  const cost = Math.round(prediction.predictedCost);
  const needsLog = new Date(event.end) < new Date() && !event.rated;
  const tone = cost < 0 ? { fg: C.emerald, bg: C.emeraldBg } : cost >= 40 ? { fg: C.red, bg: C.redBg } : { fg: C.muted, bg: C.card2 };

  return (
    <View style={[s.card, { padding: 0 }]}>
      <Pressable onPress={() => setOpen((o) => !o)} style={[s.row, { gap: 12, paddingHorizontal: 14, paddingVertical: 12 }]}>
        <View style={{ width: 58, alignItems: 'center' }}>
          <Text style={{ color: C.faint, fontSize: 11, textTransform: 'uppercase' }}>{fmtDay(event.start)}</Text>
          <Text style={{ color: C.text, fontSize: 12.5, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{fmtTime(event.start)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={[s.row, { gap: 4 }]}>
            <T bold numberOfLines={1} style={{ flexShrink: 1, fontSize: 14.5 }}>
              {event.title}
            </T>
            {!!event.mandatory && <Icon name="lock" size={13} color={C.faint} />}
          </View>
          {event.attendees.length > 0 && (
            <T small faint numberOfLines={1}>
              {event.attendees.map((a) => a.display_name).join(', ')}
            </T>
          )}
        </View>
        {needsLog ? (
          <View style={{ backgroundColor: C.text, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 }}>
            <Text style={{ color: C.bg, fontSize: 11, fontWeight: '700' }}>Log</Text>
          </View>
        ) : (
          <View style={{ backgroundColor: tone.bg, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 }}>
            <Text style={{ color: tone.fg, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{costText(cost)}</Text>
          </View>
        )}
      </Pressable>

      {open && (
        <View style={{ borderTopWidth: 1, borderColor: C.line, paddingHorizontal: 14, paddingVertical: 12, gap: 4 }}>
          <T small muted>
            {prediction.explanation}
          </T>
          <T small faint>
            {event.mandatory ? 'Mandatory' : 'Optional'} · {Math.round(prediction.pDrained * 100)}% chance drained
            {prediction.confidence < 0.4 ? ' · low confidence' : ''}
            {event.rated ? ' · rated' : ''}
          </T>
          <View style={[s.row, { gap: 6, marginTop: 8, flexWrap: 'wrap' }]}>
            {needsLog && <Button small primary icon="edit-note" label="Log it" onPress={() => openSheet({ kind: 'rating', eventId: event.id })} />}
            {needsLog && canVoice && <Button small ghost icon="mic" label="By voice" onPress={() => openSheet({ kind: 'rating', eventId: event.id, voice: true })} />}
            {new Date(event.end) > new Date() ? (
              <Button
                small
                danger
                icon="event-busy"
                label="Cancel plan"
                style={{ marginLeft: 'auto', backgroundColor: 'transparent' }}
                onPress={() =>
                  Alert.alert(
                    `Cancel "${event.title}"?`,
                    `It comes off your calendar (and Google Calendar) and stays under Parked plans, so you can bring it back.${deleteTellsText(event) ? `\n\n${deleteTellsText(event)}` : ''}`,
                    [
                      { text: 'Keep it', style: 'cancel' },
                      {
                        text: 'Cancel plan',
                        style: 'destructive',
                        onPress: async () => {
                          const r = await api.cancelEvent(event.id).catch((e) => ({ ok: false, message: String(e) }));
                          onChanged();
                          if (r.message) Alert.alert(r.ok ? 'Cancelled' : 'Couldn’t cancel', r.message);
                        },
                      },
                    ]
                  )
                }
              />
            ) : (
              <Button
                small
                danger
                icon="delete"
                label="Delete"
                style={{ marginLeft: 'auto', backgroundColor: 'transparent' }}
                onPress={() =>
                  Alert.alert(`Delete "${event.title}"?`, 'Also removes it from Google Calendar if it’s synced there.', [
                    { text: 'Keep', style: 'cancel' },
                    {
                      text: 'Delete',
                      style: 'destructive',
                      onPress: async () => {
                        await api.deleteEvent(event.id).catch(() => undefined);
                        onChanged();
                      },
                    },
                  ])
                }
              />
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const minutesOf = (b: RecoveryBlock) => Math.round((new Date(b.end).getTime() - new Date(b.start).getTime()) / 60_000);
const durationLabel = (min: number) => (min < 60 ? `${min}m` : `${Math.round((min / 60) * 10) / 10}h`);

/** A recharge block on the timeline: length, −/+ 30 min, remove. */
export function RecoveryBlockCard({ block, onRemove, onResize }: { block: RecoveryBlock; onRemove: () => void; onResize: (delta: number) => void }) {
  const minutes = minutesOf(block);
  return (
    <View style={[s.row, { gap: 12, backgroundColor: C.emeraldBg, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: 'rgba(52,211,153,0.15)' }]}>
      <View style={{ width: 58, alignItems: 'center' }}>
        <Text style={{ color: 'rgba(52,211,153,0.6)', fontSize: 11, textTransform: 'uppercase' }}>{fmtDay(block.start)}</Text>
        <Text style={{ color: C.emerald, fontSize: 12.5, fontWeight: '600' }}>{fmtTime(block.start)}</Text>
      </View>
      <View style={[s.row, { flex: 1, gap: 6 }]}>
        <Icon name="spa" size={18} color={C.emerald} />
        <Text style={{ color: C.emerald, fontSize: 14.5 }} numberOfLines={1}>
          {block.kind === 'protect_day' ? 'Quiet evening' : 'Recharge'}
        </Text>
        <Text style={{ color: 'rgba(52,211,153,0.6)', fontSize: 12 }}>{durationLabel(minutes)}</Text>
        {block.google_event_id && <Icon name="event-available" size={14} color="rgba(52,211,153,0.5)" />}
      </View>
      <IconBtn name="remove" size={18} color={C.emerald} onPress={() => onResize(-30)} disabled={minutes <= 30} style={{ width: 30, height: 30 }} />
      <IconBtn name="add" size={18} color={C.emerald} onPress={() => onResize(30)} style={{ width: 30, height: 30 }} />
      <IconBtn name="close" size={18} color={C.emerald} onPress={onRemove} style={{ width: 30, height: 30 }} />
    </View>
  );
}

const WEEKDAY3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Plans cancelled through "Fix my week": kept so they can come back when you have energy. */
export function ParkedPlans() {
  const [items, setItems] = useState<ParkedPlan[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => api.parked().then(setItems).catch(() => undefined);
  useEffect(() => {
    load();
    return onDataChanged(load);
  }, []);
  if (items.length === 0 && !msg) return null;
  return (
    <Card>
      <Label>Parked</Label>
      {msg && <T small style={{ color: C.emerald, marginBottom: 6 }}>{msg}</T>}
      {items.map((p) => (
        <View key={p.id} style={[s.row, { gap: 8, paddingVertical: 4 }]}>
          <Icon name="local-parking" size={18} color={C.faint} />
          <T numberOfLines={1} style={{ flex: 1 }}>
            {p.title}
          </T>
          {p.suggestion ? (
            <Button
              small
              ghost
              icon="undo"
              label={WEEKDAY3[new Date(`${p.suggestion.date}T12:00:00`).getDay()]}
              onPress={async () => {
                const sug = p.suggestion!;
                const back = async (tell: boolean) => {
                  setMsg((await api.restoreParked(p.id, sug.date, tell)).message);
                  emitDataChanged();
                };
                if (!sug.messages?.length) return back(false);
                // People on it: show what they'd get, and let you choose whether to send it.
                const names = sug.messages.map((m) => m.name).join(' & ');
                Alert.alert(
                  `Bring back ${p.title}?`,
                  `${new Date(sug.start).toLocaleDateString([], { weekday: 'long' })} at ${fmtTime(sug.start)}.\n\n${sug.messages
                    .map((m) => `${sug.messages!.length > 1 ? `${m.name}: ` : ''}“${m.text}”`)
                    .join('\n\n')}`,
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Just put it back', onPress: () => back(false) },
                    { text: `Bring back & tell ${names}`, onPress: () => back(true) },
                  ]
                );
              }}
            />
          ) : (
            <T small faint>
              No room
            </T>
          )}
          <IconBtn
            name="close"
            size={18}
            onPress={async () => {
              await api.dropParked(p.id);
              load();
            }}
            style={{ width: 30, height: 30 }}
          />
        </View>
      ))}
    </Card>
  );
}

/** "Google Calendar · 3:05 PM ⟳": sync now from the phone (signing in stays on the computer). */
export function CalendarLine({ onSynced }: { onSynced: () => void }) {
  const [status, setStatus] = useState<{ configured: boolean; connected: boolean; lastSyncedAt: string | null } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => api.calendarStatus().then(setStatus).catch(() => undefined);
  useEffect(() => {
    refresh();
  }, []);
  if (!status?.configured) return null;
  if (!status.connected)
    return (
      <View style={[s.row, { gap: 6 }]}>
        <Icon name="event-busy" size={16} color={C.faint} />
        <T small faint>
          Connect Google Calendar in Downtime on your computer.
        </T>
      </View>
    );
  return (
    <View style={[s.row, { gap: 6 }]}>
      <Icon name="event-available" size={16} color={C.faint} />
      <T small faint numberOfLines={1} style={{ flexShrink: 1 }}>
        Google Calendar{status.lastSyncedAt ? ` · ${fmtTime(status.lastSyncedAt)}` : ''}
      </T>
      <IconBtn
        name="sync"
        size={16}
        disabled={syncing}
        style={{ width: 26, height: 26 }}
        onPress={async () => {
          setSyncing(true);
          setErr(null);
          try {
            const { synced } = await api.syncCalendar();
            if (synced === 0) setErr('Found 0 events.');
            await refresh();
            onSynced();
          } catch (e) {
            setErr(e instanceof Error ? e.message : 'Sync failed.');
          } finally {
            setSyncing(false);
          }
        }}
      />
      {syncing && <T small faint>Syncing…</T>}
      {err && (
        <T small numberOfLines={1} style={{ color: C.amber, flexShrink: 1 }}>
          {err}
        </T>
      )}
    </View>
  );
}
