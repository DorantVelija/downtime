import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, Platform, Pressable, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import * as Clipboard from 'expo-clipboard';
import * as Notifications from 'expo-notifications';
import { api, getPairing, unpair, type AutopilotSettings, type Routine, type SocialPreferences } from '../api';
import { emitDataChanged, onDataChanged, openSheet } from '../bus';
import { DEFAULT_SETTINGS, getNotifySettings, saveNotifySettings, scheduleMorningCheckin, type NotifySettings } from '../notify';
import { C } from '../theme';
import { RechargeCard } from '../components/RechargeCard';
import { PresentationDemoCard } from '../components/PresentationDemoCard';
import { Button, Card, Chips, Icon, IconBtn, Label, SwitchRow, T, TabScreen, s, type IconName } from '../ui';

const DAY_LABEL: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

function Fold({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <Pressable onPress={() => setOpen(!open)} style={[s.row, { gap: 6 }]}>
        <Icon name={icon} size={15} color={C.faint} />
        <Text style={s.label}>{title}</Text>
        <Icon name={open ? 'expand-less' : 'expand-more'} size={20} color={C.faint} style={{ marginLeft: 'auto' }} />
      </Pressable>
      {open && <View style={{ marginTop: 14, gap: 10 }}>{children}</View>}
    </Card>
  );
}

function Pref<V extends string>({ label, value, options, onChange }: { label: string; value: V | undefined; options: { value: V; label: string }[]; onChange: (v: V) => void }) {
  return (
    <View style={{ gap: 6, marginBottom: 14 }}>
      <T style={{ fontSize: 14 }}>{label}</T>
      <Chips value={value} options={options} onChange={onChange} />
    </View>
  );
}

function CopyBox({ text }: { text: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      onPress={async () => {
        if (!text) return;
        await Clipboard.setStringAsync(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      style={[s.sunk, s.row, { gap: 8 }]}
    >
      <Text style={{ color: C.text, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 11, flex: 1 }} selectable>
        {text ?? 'Start the server to see it'}
      </Text>
      <Icon name={copied ? 'check' : 'content-copy'} size={16} color={copied ? C.emerald : C.faint} />
    </Pressable>
  );
}

const GENDERS: { value: NonNullable<SocialPreferences['gender']>; label: string }[] = [
  { value: 'woman', label: 'Woman' },
  { value: 'man', label: 'Man' },
  { value: 'nonbinary', label: 'Non-binary' },
  { value: 'unspecified', label: 'Prefer not to say' },
];

const DEMOS: { id: 'rough' | 'normal' | 'great'; icon: IconName; label: string; hint: string }[] = [
  { id: 'rough', icon: 'sentiment-dissatisfied', label: 'Rough day', hint: '4.8h sleep, high heart rate, a missed dose, lots of phone' },
  { id: 'normal', icon: 'sentiment-neutral', label: 'Normal day', hint: 'About your usual on everything' },
  { id: 'great', icon: 'sentiment-very-satisfied', label: 'Great day', hint: '8h+ sleep, 11k steps, calm heart' },
];

const NOTIFY_ROWS: { key: keyof NotifySettings; label: string; hint: string; android?: boolean }[] = [
  { key: 'ratingReminders', label: 'Rate after plans', hint: '“How was dinner?” 15 minutes after a plan ends.' },
  { key: 'morningCheckin', label: 'Morning check-in', hint: '08:00: how’s your energy? Adjusts the day.' },
  { key: 'liveBattery', label: 'Live battery', hint: 'A quiet, always-there notification with your battery and what’s next.', android: true },
];

const SIRI_STEPS = [
  'Shortcuts app → + → name it "Downtime" (that is what you say to Siri).',
  'Add "Dictate Text".',
  'Add "Get Contents of URL": the URL below, Method POST, Request Body JSON with a text field "text" = Dictated Text.',
  'Add "Speak Text" with the Contents of URL.',
  'Add "If" Contents of URL contains "?" → "Dictate Text" → "Get Contents of URL" (same URL and JSON body with the new Dictated Text) → "Speak Text". End If.',
];

export function SettingsScreen({ onRepair, onError }: { onRepair: () => void; onError: (e: unknown) => void }) {
  const [prefs, setPrefs] = useState<SocialPreferences>({});
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [autopilot, setAutopilot] = useState<AutopilotSettings | null>(null);
  const [autopilotMsg, setAutopilotMsg] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [notify, setNotify] = useState<NotifySettings>(DEFAULT_SETTINGS);
  const [testSent, setTestSent] = useState(false);
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const [demoMsg, setDemoMsg] = useState<string | null>(null);
  const [info, setInfo] = useState<{ urls: string[]; siriUrls: string[] } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [p, r, a] = await Promise.all([api.getPreferences(), api.routines(), api.autopilot()]);
      setPrefs(p.preferences);
      setRoutines(r);
      setAutopilot(a.settings);
    } catch (e) {
      onError(e);
    }
  }, [onError]);

  useEffect(() => {
    refresh();
    getNotifySettings().then(setNotify);
    api.importInfo().then(setInfo).catch(() => undefined);
    return onDataChanged(refresh);
  }, [refresh]);

  async function saveAutopilot(patch: Partial<AutopilotSettings>) {
    if (!autopilot) return;
    setAutopilot({ ...autopilot, ...patch });
    const result = await api.saveAutopilot(patch);
    setAutopilot(result.settings);
    const r = result.lastRun;
    setAutopilotMsg(
      result.settings.enabled
        ? `Saved. Autopilot re-ran: ${r.created} added, ${r.updated} moved, ${r.removed} removed.`
        : `Saved. Autopilot is off: ${r.removed} recharge block${r.removed === 1 ? '' : 's'} it added removed.`
    );
    emitDataChanged();
  }

  async function save(next: SocialPreferences) {
    setPrefs(next);
    await api.savePreferences(next, true);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  async function demo(id: 'rough' | 'normal' | 'great' | 'clear') {
    setDemoBusy(id);
    try {
      const st = await api.wellnessDemo(id);
      const d = st.dayAdjust.drain[0];
      setDemoMsg(
        id === 'clear'
          ? 'Demo data removed.'
          : `Loaded. ${st.body.length} signals today; plans cost ${d === 1 ? 'the usual' : d > 1 ? `${Math.round((d - 1) * 100)}% more` : `${Math.round((1 - d) * 100)}% less`}. See the Week tab.`
      );
      emitDataChanged();
    } finally {
      setDemoBusy(null);
    }
  }

  async function toggleNotify(key: keyof NotifySettings, value: boolean) {
    const next = { ...notify, [key]: value };
    setNotify(next);
    await saveNotifySettings(next);
    if (key === 'morningCheckin') await scheduleMorningCheckin(next);
    emitDataChanged(); // re-plans rating reminders / live battery
  }

  function deleteRoutine(id: number) {
    Alert.alert('Delete this routine?', 'Future occurrences will be removed from your calendar.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await api.deleteRoutine(id);
          refresh();
          emitDataChanged();
        },
      },
    ]);
  }

  const pairing = getPairing();

  return (
    <TabScreen>
      <Text style={s.h1}>Settings</Text>

      <PresentationDemoCard />

      {autopilot && (
        <Card>
          <Label icon="nights-stay">Autopilot</Label>
          <SwitchRow label="Protect recharge time" value={autopilot.enabled} onChange={(v) => saveAutopilot({ enabled: v })} />
          <SwitchRow label="Fix overbooked days for me" hint="Moves or shortens your own plans, with Undo. Never cancels without asking." value={autopilot.autoFix} onChange={(v) => saveAutopilot({ autoFix: v })} />
          <SwitchRow label="Keep evenings free on heavy days" value={autopilot.protectRedDays} onChange={(v) => saveAutopilot({ protectRedDays: v })} />
          <SwitchRow label="Add blocks to Google Calendar" value={autopilot.pushToGoogle} onChange={(v) => saveAutopilot({ pushToGoogle: v })} />
          <T style={{ fontSize: 14, marginTop: 10 }}>
            Buffer after anything draining <Text style={{ fontWeight: '700' }}>{autopilot.costThreshold}%+</Text>
          </T>
          <Slider
            minimumValue={20}
            maximumValue={70}
            step={5}
            value={autopilot.costThreshold}
            onValueChange={(v) => setAutopilot({ ...autopilot, costThreshold: v })}
            onSlidingComplete={(v) => saveAutopilot({ costThreshold: v })}
            minimumTrackTintColor={C.text}
            maximumTrackTintColor={C.card2}
            thumbTintColor={C.text}
          />
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <T small faint>More</T>
            <T small faint>Fewer</T>
          </View>
          {autopilotMsg && <T small style={{ color: C.emerald, marginTop: 6 }}>{autopilotMsg}</T>}
        </Card>
      )}

      <RechargeCard />

      <Card>
        <Label icon="favorite-border">Body & health</Label>
        <T style={{ fontSize: 14, marginBottom: 6 }}>Gender</T>
        <Chips
          value={prefs.gender}
          options={GENDERS}
          onChange={(g) => save({ ...prefs, gender: g, cycleTracking: prefs.gender === undefined ? g === 'woman' : prefs.cycleTracking }).then(emitDataChanged)}
        />
        <View style={{ marginTop: 8 }}>
          <SwitchRow
            label="Cycle tracking"
            hint="Uses your cycle day (from Health or typed in) to adjust energy across the week. Off: cycle data is ignored."
            value={Boolean(prefs.cycleTracking)}
            onChange={(v) => save({ ...prefs, cycleTracking: v }).then(emitDataChanged)}
          />
        </View>
        <T style={{ fontSize: 14, marginTop: 12 }}>Demo health data</T>
        <T small muted style={{ marginBottom: 8 }}>
          Fills two weeks of sleep, steps, heart rate, medication{prefs.cycleTracking ? ', cycle' : ''} and screen time, so you can see how each one moves the battery, the drain rate and willingness.
          It replaces only earlier demo data, never real imports.
        </T>
        <View style={{ gap: 8 }}>
          {DEMOS.map((d) => (
            <Pressable key={d.id} disabled={demoBusy !== null} onPress={() => demo(d.id)} style={({ pressed }) => [s.sunk, { padding: 12 }, (pressed || demoBusy !== null) && { opacity: 0.6 }]}>
              <View style={[s.row, { gap: 6 }]}>
                <Icon name={d.icon} size={18} color={C.text} />
                <T bold style={{ fontSize: 14 }}>
                  {demoBusy === d.id ? 'Loading…' : d.label}
                </T>
              </View>
              <T small muted style={{ marginTop: 2 }}>
                {d.hint}
              </T>
            </Pressable>
          ))}
        </View>
        <View style={[s.row, { marginTop: 8, gap: 8 }]}>
          <T small style={{ color: C.emerald, flex: 1 }}>
            {demoMsg ?? ''}
          </T>
          <Button small icon="delete" label="Remove demo data" disabled={demoBusy !== null} onPress={() => demo('clear')} style={{ backgroundColor: 'transparent' }} />
        </View>
      </Card>

      <Card>
        <Label icon="notifications-none">Phone notifications</Label>
        {NOTIFY_ROWS.filter((r) => !r.android || Platform.OS === 'android').map((r) => (
          <SwitchRow key={r.key} label={r.label} hint={r.hint} value={notify[r.key]} onChange={(v) => toggleNotify(r.key, v)} />
        ))}
        <Button
          icon="notifications"
          label={testSent ? 'Coming in 5 seconds: lock your phone' : 'Send a test notification'}
          style={{ marginTop: 8 }}
          onPress={async () => {
            await Notifications.scheduleNotificationAsync({
              content: { title: 'How was Dinner with Ana?', body: 'This is what a rating reminder looks like.', data: { type: 'test' } },
              trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5 },
            });
            setTestSent(true);
          }}
        />
        {Platform.OS === 'ios' && (
          <T small faint style={{ marginTop: 10 }}>
            A Lock Screen Live Activity needs a native iOS widget, which Expo Go can’t load (it takes Xcode and an Apple developer account). Reminders open the app because Expo Go doesn’t run in the background: open it once a day so they stay planned.
          </T>
        )}
      </Card>

      <Fold icon="record-voice-over" title="Siri">
        <T small muted>
          Say "Hey Siri, Downtime", then "add dinner with Ana Friday at 7". It reads it back with the predicted drain and buffer; say "yes" to add it.
        </T>
        {SIRI_STEPS.map((st, i) => (
          <T small key={st}>
            {i + 1}. {st}
          </T>
        ))}
        <Text style={s.label}>Your URL (tap to copy)</Text>
        <CopyBox text={info?.siriUrls[0] ?? null} />
        <T small faint>
          Phone and computer on the same Wi-Fi. The token in the URL is the only key: don't share it.
        </T>
      </Fold>

      <Fold icon="watch" title="Health & screen time">
        <T small muted>
          Sleep, steps, heart rate and phone screen time adjust your battery each morning. Any app that can send a web request works; everything stays on your computer.
        </T>
        <T small bold>iPhone / Apple Watch: Health Auto Export</T>
        <T small muted>
          Add a REST API automation to the URL below, JSON format, metrics: Sleep Analysis, Step Count, Exercise Minutes, Resting Heart Rate, Heart Rate Variability. Daily is enough.
        </T>
        <T small bold>iPhone Screen Time: Shortcuts</T>
        <T small muted>
          Apple doesn't let apps read Screen Time. Make an 8:00 automation that asks "Screen time yesterday (min)?", then Get Contents of URL (POST, JSON) with phoneScreenMinutes. Or type it on the Week tab under your battery.
        </T>
        <T small bold>Android</T>
        <T small muted>
          Tasker, MacroDroid or a Health Connect webhook app can POST the same JSON. Digital Wellbeing minutes go in phoneScreenMinutes.
        </T>
        <Text style={s.label}>Import URL (tap to copy)</Text>
        <CopyBox text={info?.urls[0] ?? null} />
      </Fold>

      <Card>
        <Label icon="tune">Preferences</Label>
        <Pref
          label="Socializing usually leaves me feeling..."
          value={prefs.socialEnergy}
          onChange={(v) => save({ ...prefs, socialEnergy: v })}
          options={[
            { value: 'energized', label: 'Energized' },
            { value: 'balanced', label: 'Depends on the situation' },
            { value: 'drained', label: 'Drained' },
          ]}
        />
        <Pref
          label="Preferred group size"
          value={prefs.preferredGroupSize}
          onChange={(v) => save({ ...prefs, preferredGroupSize: v })}
          options={[
            { value: 'small', label: 'Small' },
            { value: 'medium', label: 'Medium' },
            { value: 'large', label: 'Large' },
            { value: 'no_preference', label: 'No preference' },
          ]}
        />
        <Pref
          label="Given a free evening"
          value={prefs.outVsIn}
          onChange={(v) => save({ ...prefs, outVsIn: v })}
          options={[
            { value: 'out', label: 'Going out' },
            { value: 'in', label: 'Staying in' },
            { value: 'balanced', label: 'Either' },
          ]}
        />
        <Pref
          label="How often you want to see people"
          value={prefs.socialFrequency}
          onChange={(v) => save({ ...prefs, socialFrequency: v })}
          options={[
            { value: 'daily', label: 'Most days' },
            { value: 'few_times_week', label: 'A few times a week' },
            { value: 'weekly', label: 'About weekly' },
            { value: 'few_times_month', label: 'A few times a month' },
            { value: 'rarely', label: 'Rarely' },
          ]}
        />
        <Pref
          label="Last-minute plans"
          value={prefs.spontaneity}
          onChange={(v) => save({ ...prefs, spontaneity: v })}
          options={[
            { value: 'planner', label: "I'd rather plan ahead" },
            { value: 'spontaneous', label: 'I love spontaneity' },
            { value: 'mixed', label: 'A mix' },
          ]}
        />
        {saved && <T small style={{ color: C.emerald }}>Saved.</T>}
      </Card>

      <Card>
        <Label icon="event-repeat" right={<IconBtn name="add" onPress={() => openSheet({ kind: 'addRoutine' })} />}>
          Routines
        </Label>
        {routines.length === 0 && <T small muted>No routines yet.</T>}
        <View style={{ gap: 8 }}>
          {routines.map((r) => (
            <View key={r.id} style={[s.sunk, s.row, { paddingHorizontal: 12 }]}>
              <View style={{ flex: 1 }}>
                <View style={[s.row, { gap: 5 }]}>
                  <T bold style={{ fontSize: 14 }}>
                    {r.title}
                  </T>
                  {!!r.mandatory && <Icon name="lock" size={13} color={C.faint} />}
                </View>
                <T small faint>
                  {r.days_of_week
                    .split(',')
                    .map((d) => DAY_LABEL[d])
                    .join(', ')}{' '}
                  · {r.start_time} · {r.duration_hours}h
                </T>
              </View>
              <IconBtn name="delete-outline" size={20} onPress={() => deleteRoutine(r.id)} />
            </View>
          ))}
        </View>
      </Card>

      <Card>
        <Label icon="phonelink">Connection</Label>
        <T>{pairing ? pairing.url : 'Not connected'}</T>
        <T small muted style={{ marginTop: 2 }}>
          Your phone talks only to Downtime on your computer, on your Wi-Fi. Google sign-in stays on the computer.
        </T>
        <Button
          icon="qr-code-scanner"
          label="Pair again"
          style={{ marginTop: 12 }}
          onPress={async () => {
            await unpair();
            onRepair();
          }}
        />
      </Card>
    </TabScreen>
  );
}
