import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, Switch, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { api, type AutopilotSettings, type EventWithPrediction, type RecoveryBlock, type WeekPayload } from '../api';
import { onDataChanged, openSheet } from '../bus';
import { getNotifySettings, scheduleRatingReminders, updateLiveBattery } from '../notify';
import { C, levelLabel } from '../theme';
import { speak } from '../voice';
import { BodyCard } from '../components/BodyCard';
import { BatteryGauge, CalendarLine, EventCard, ForecastStrip, ParkedPlans, RecoveryBlockCard } from '../components/WeekParts';
import { Button, Card, Icon, IconBtn, Label, Notice, T, TabScreen, s, type IconName } from '../ui';

const PREVIEW_COUNT = 5;

type TimelineItem = { kind: 'event'; start: string; event: EventWithPrediction } | { kind: 'block'; start: string; block: RecoveryBlock };

const FEELINGS: { level: number; icon: IconName; label: string }[] = [
  { level: 1, icon: 'sentiment-very-dissatisfied', label: 'Exhausted' },
  { level: 2, icon: 'sentiment-dissatisfied', label: 'Low' },
  { level: 3, icon: 'sentiment-neutral', label: 'Okay' },
  { level: 4, icon: 'sentiment-satisfied', label: 'Good' },
  { level: 5, icon: 'sentiment-very-satisfied', label: 'Great' },
];

export function WeekScreen({ highlightCheckin, canVoice, onError }: { highlightCheckin: boolean; canVoice: boolean; onError: (e: unknown) => void }) {
  const [week, setWeek] = useState<WeekPayload | null>(null);
  const [events, setEvents] = useState<EventWithPrediction[]>([]);
  const [blocks, setBlocks] = useState<RecoveryBlock[]>([]);
  const [autopilot, setAutopilot] = useState<AutopilotSettings | null>(null);
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const loading = useRef(false);

  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const [w, ev, bl, ap] = await Promise.all([api.week(), api.events(), api.recoveryBlocks(), api.autopilot()]);
      setWeek(w);
      setEvents(ev);
      setBlocks(bl);
      setAutopilot(ap.settings);
      // Keep the phone's own reminders and the live battery in step with the calendar.
      if (Platform.OS === 'web') return;
      const settings = await getNotifySettings();
      scheduleRatingReminders(ev, settings).catch(() => undefined);
      const now = Date.now();
      const next = ev.find((e) => new Date(e.end).getTime() > now && new Date(e.start).toDateString() === new Date().toDateString() && e.activity_type !== 'sleep') ?? null;
      updateLiveBattery(w, next, settings).catch(() => undefined);
    } catch (e) {
      onError(e);
    } finally {
      loading.current = false;
    }
  }, [onError]);

  useEffect(() => {
    refresh();
    const off = onDataChanged(refresh);
    const app = AppState.addEventListener('change', (st) => st === 'active' && refresh());
    // Battery recovers and plans pass while the app is open.
    const tick = setInterval(() => AppState.currentState === 'active' && refresh(), 60_000);
    return () => {
      off();
      app.remove();
      clearInterval(tick);
    };
  }, [refresh]);

  if (!week)
    return (
      <TabScreen>
        <T muted style={{ textAlign: 'center', marginTop: 80 }}>
          Loading…
        </T>
      </TabScreen>
    );

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const acceptedBlocks = blocks.filter((b) => b.status === 'accepted' && new Date(b.end) >= todayStart);
  const timeline: TimelineItem[] = [
    ...events.map((event): TimelineItem => ({ kind: 'event', start: event.start, event })),
    ...acceptedBlocks.map((block): TimelineItem => ({ kind: 'block', start: block.start, block })),
  ].sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  const upcomingBlocks = acceptedBlocks.filter((b) => new Date(b.end) > new Date());
  const proposed = blocks.filter((b) => b.status === 'proposed');
  const anyRed = week.forecast.some((d) => d.overbooked);
  const shown = showAll ? timeline : timeline.slice(0, PREVIEW_COUNT);
  const willingness = week.forecast[0]?.willingness.label;

  async function respondBlock(id: number, status: 'accepted' | 'declined') {
    const r = await api.respondRecoveryBlock(id, status);
    if (r.googleError) setNotice(status === 'accepted' ? `Saved here, but couldn't add it to Google Calendar: ${r.googleError}` : `Removed here, but couldn't remove it from Google Calendar: ${r.googleError}`);
    refresh();
  }

  async function resizeBlock(b: RecoveryBlock, delta: number) {
    const current = Math.round((new Date(b.end).getTime() - new Date(b.start).getTime()) / 60_000);
    await api.resizeRecoveryBlock(b.id, current + delta);
    refresh();
  }

  async function logEnergy(level: number) {
    Haptics.selectionAsync();
    const r = await api.logEnergy(level);
    if (r.followUp) setNotice(r.followUp);
    refresh();
  }

  async function toggleAutopilot() {
    if (!autopilot) return;
    setAutopilotBusy(true);
    const r = await api.saveAutopilot({ enabled: !autopilot.enabled });
    setAutopilotBusy(false);
    setNotice(
      r.settings.enabled
        ? `Autopilot on: ${r.lastRun.created} new recharge block${r.lastRun.created === 1 ? '' : 's'} added.`
        : `Autopilot off: ${r.lastRun.removed} recharge block${r.lastRun.removed === 1 ? '' : 's'} it added removed. Turn it on to add them back.`
    );
    refresh();
  }

  return (
    <TabScreen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await refresh();
        setRefreshing(false);
      }}
    >
      <View style={[s.row, { alignItems: 'flex-end' }]}>
        <View style={{ flex: 1 }}>
          <T small faint>
            {new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
          </T>
          <Text style={s.h1}>Your week</Text>
        </View>
        <IconBtn
          name="wb-sunny"
          onPress={async () => {
            const b = await api.briefingNow();
            setNotice(b.body);
            speak(`${b.title}. ${b.body}`);
          }}
        />
      </View>

      <CalendarLine onSynced={refresh} />
      {notice && <Notice text={notice} onClose={() => setNotice(null)} />}

      <Card>
        <View style={[s.row, { gap: 18 }]}>
          <BatteryGauge level={week.batteryNow} />
          <View style={{ gap: 8, flex: 1 }}>
            <View>
              <Text style={s.label}>Battery</Text>
              <T style={{ fontSize: 18, fontWeight: '600' }}>{levelLabel(week.batteryNow)}</T>
            </View>
            {willingness && (
              <View>
                <Text style={s.label}>Up for plans</Text>
                <T>{willingness}</T>
              </View>
            )}
          </View>
        </View>

        <View style={[s.row, { marginTop: 16, backgroundColor: C.sunk, borderRadius: 14, padding: 4 }, highlightCheckin && { borderWidth: 1, borderColor: C.text }]}>
          {FEELINGS.map((f) => {
            const active = week.signals.selfReport?.level === f.level;
            return (
              <Pressable key={f.level} onPress={() => logEnergy(f.level)} accessibilityLabel={f.label} style={{ flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 10, backgroundColor: active ? C.card2 : 'transparent' }}>
                <Icon name={f.icon} size={26} color={active ? C.text : C.faint} />
              </Pressable>
            );
          })}
        </View>
        {highlightCheckin && !week.signals.selfReport && (
          <T small muted style={{ marginTop: 6, textAlign: 'center' }}>
            How’s your energy? Tap a face.
          </T>
        )}
        {week.signals.reasons.length > 0 && (
          <T small faint style={{ marginTop: 8 }}>
            Adjusted from {week.modelBattery}%: {week.signals.reasons[0]}
            {week.signals.reasons.length > 1 ? ` +${week.signals.reasons.length - 1} more` : ''}
          </T>
        )}
        <BodyCard key={JSON.stringify(week.signals.wellness)} signals={week.signals} onSaved={refresh} />
      </Card>

      <Card>
        <Label
          right={
            <Button
              small
              icon="auto-fix-high"
              label="Fix"
              onPress={() => openSheet({ kind: 'fix' })}
              style={anyRed ? { backgroundColor: C.redBg } : { backgroundColor: 'transparent' }}
            />
          }
          style={{ marginBottom: 6 }}
        >
          Next 7 days
        </Label>
        <ForecastStrip forecast={week.forecast} />
      </Card>

      {autopilot && (
        <Card style={[s.row, { gap: 12, paddingVertical: 12 }]}>
          <Icon name="nights-stay" size={22} color={autopilot.enabled ? C.emerald : C.faint} />
          <View style={{ flex: 1 }}>
            <T bold style={{ fontSize: 14 }}>
              Autopilot
            </T>
            <T small faint>
              {autopilot.enabled ? `${upcomingBlocks.length} recharge block${upcomingBlocks.length === 1 ? '' : 's'} protected` : 'Off'}
            </T>
          </View>
          <Switch value={autopilot.enabled} disabled={autopilotBusy} onValueChange={toggleAutopilot} trackColor={{ true: '#10b981', false: C.card2 }} thumbColor={C.white} />
        </Card>
      )}

      <ParkedPlans />

      {proposed.map((b) => (
        <Card key={b.id} style={[s.row, { gap: 10, paddingVertical: 10 }]}>
          <Icon name="spa" color={C.emerald} />
          <T numberOfLines={1} style={{ flex: 1, fontSize: 14 }}>
            Recharge after {b.after_title}?
          </T>
          <Button small primary label="Add" onPress={() => respondBlock(b.id, 'accepted')} />
          <IconBtn name="close" size={18} onPress={() => respondBlock(b.id, 'declined')} style={{ width: 30, height: 30 }} />
        </Card>
      ))}

      <View>
        <Label
          style={{ marginBottom: 8 }}
          right={
            <View style={[s.row, { gap: 6 }]}>
              <IconBtn name="mic" onPress={() => openSheet({ kind: 'addEvent', voice: true })} />
              <IconBtn name="add" filled onPress={() => openSheet({ kind: 'addEvent' })} />
            </View>
          }
        >
          Coming up
        </Label>

        {timeline.length === 0 && (
          <Card style={{ alignItems: 'center', paddingVertical: 32 }}>
            <Icon name="event-available" size={28} color={C.faint} />
            <T muted small style={{ marginTop: 6 }}>
              Nothing planned
            </T>
          </Card>
        )}

        <View style={{ gap: 8 }}>
          {shown.map((item) =>
            item.kind === 'event' ? (
              <EventCard key={`e${item.event.id}`} event={item.event} onChanged={refresh} canVoice={canVoice} />
            ) : (
              <RecoveryBlockCard key={`b${item.block.id}`} block={item.block} onRemove={() => respondBlock(item.block.id, 'declined')} onResize={(d) => resizeBlock(item.block, d)} />
            )
          )}
        </View>

        {timeline.length > PREVIEW_COUNT && (
          <Button
            ghost
            label={showAll ? 'Show less' : `Show all ${timeline.length}`}
            icon={showAll ? 'expand-less' : 'expand-more'}
            onPress={() => setShowAll((v) => !v)}
            style={{ marginTop: 8, borderWidth: 0 }}
          />
        )}
      </View>
    </TabScreen>
  );
}
