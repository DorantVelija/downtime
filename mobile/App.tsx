// Downtime on your phone: the whole web app (Week, People, Log, Settings, the assistant,
// every sheet and notification), talking to the server on your computer over Wi-Fi.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Platform, Pressable, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { api, connect } from './src/api';
import { onOpenSheet, openSheet, type SheetRequest } from './src/bus';
import { getNotifySettings, scheduleMorningCheckin, setupNotifications } from './src/notify';
import { C } from './src/theme';
import { Button, Icon, T, s, type IconName } from './src/ui';
import { NotificationCenter } from './src/components/NotificationCenter';
import { WeekScreen } from './src/screens/Week';
import { PeopleScreen } from './src/screens/People';
import { LogScreen } from './src/screens/Log';
import { SettingsScreen } from './src/screens/Settings';
import { PairScreen } from './src/screens/Pair';
import { OnboardingScreen } from './src/screens/Onboarding';
import { RatingSheet } from './src/sheets/RatingSheet';
import { AddEventSheet } from './src/sheets/AddEventSheet';
import { AddRoutineSheet } from './src/sheets/AddRoutineSheet';
import { DaySheet, FixWeekSheet } from './src/sheets/PlanSheets';
import { PersonSheet } from './src/sheets/PersonSheet';
import { AssistantSheet } from './src/sheets/AssistantSheet';

type Tab = 'week' | 'people' | 'log' | 'settings';
type Phase = 'connecting' | 'pair' | 'signin' | 'onboarding' | 'app';
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'week', label: 'Week', icon: 'calendar-view-week' },
  { id: 'people', label: 'People', icon: 'group' },
  { id: 'log', label: 'Log', icon: 'history' },
  { id: 'settings', label: 'Settings', icon: 'tune' },
];

type TapData = { type?: string; eventId?: number };

function Shell() {
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<Phase>('connecting');
  const [tab, setTab] = useState<Tab>('week');
  const [sheet, setSheet] = useState<SheetRequest | null>(null);
  const [checkinHint, setCheckinHint] = useState(false);
  const [canVoice, setCanVoice] = useState(false);
  const [offline, setOffline] = useState(false);
  const pendingTap = useRef<TapData | null>(null);
  const phaseRef = useRef<Phase>('connecting');
  phaseRef.current = phase;
  const sheetRef = useRef<SheetRequest | null>(null);
  sheetRef.current = sheet;

  // Tapping a phone notification: "How was it?" -> the rating sheet; 08:00 -> the check-in.
  const handleTap = useCallback((data: TapData | undefined) => {
    if (!data) return;
    if (phaseRef.current !== 'app') {
      pendingTap.current = data;
      return;
    }
    if (data.type === 'rate' && data.eventId) openSheet({ kind: 'rating', eventId: Number(data.eventId) });
    else if (data.type === 'checkin') {
      setTab('week');
      setCheckinHint(true);
    } else setTab('week');
  }, []);

  const start = useCallback(async () => {
    setPhase('connecting');
    setOffline(false);
    const p = await connect();
    if (!p) return setPhase('pair');
    // Permission + the 08:00 check-in, in the background (also for brand-new accounts).
    if (Platform.OS !== 'web')
      setupNotifications()
      .then(async (ok) => ok && scheduleMorningCheckin(await getNotifySettings()))
      .catch(() => undefined);
    try {
      const [cal, prefs, voice] = await Promise.all([api.calendarStatus(), api.getPreferences(), api.voiceStatus().catch(() => null)]);
      setCanVoice(Boolean(voice?.transcribe));
      if (cal.configured && !cal.connected) return setPhase('signin');
      if (!prefs.onboardingCompleted) return setPhase('onboarding');
      setPhase('app');
    } catch {
      return setPhase('pair');
    }
  }, []);

  useEffect(() => {
    start();
    const phone = Platform.OS !== 'web'; // the browser preview has no phone notifications
    if (phone) Notifications.getLastNotificationResponseAsync().then((r) => r && handleTap(r.notification.request.content.data as TapData));
    const tap = phone ? Notifications.addNotificationResponseReceivedListener((r) => handleTap(r.notification.request.content.data as TapData)) : null;
    const off = onOpenSheet((r) => {
      // One sheet at a time: close the current one first so the slide animations don't clash.
      if (sheetRef.current) {
        setSheet(null);
        setTimeout(() => setSheet(r), 350);
      } else setSheet(r);
    });
    return () => {
      tap?.remove();
      off();
    };
  }, [start, handleTap]);

  useEffect(() => {
    if (phase === 'app' && pendingTap.current) {
      const d = pendingTap.current;
      pendingTap.current = null;
      setTimeout(() => handleTap(d), 400);
    }
  }, [phase, handleTap]);

  // Android back: close a sheet (the sheet handles that), else go back to Week, else exit.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (phase === 'app' && tab !== 'week' && !sheet) {
        setTab('week');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [phase, tab, sheet]);

  // When the server can't be reached mid-use: a banner with Retry (Wi-Fi changed, laptop asleep).
  // Only for "can't reach it" (no network, timeout), not for a server error on one request.
  const onError = useCallback((e: unknown) => {
    if (e instanceof TypeError || (e instanceof Error && (e.name === 'AbortError' || /Network request failed|Not connected|aborted/i.test(e.message)))) setOffline(true);
  }, []);
  useEffect(() => {
    if (!offline) return;
    const sub = AppState.addEventListener('change', (st) => st === 'active' && start());
    return () => sub.remove();
  }, [offline, start]);

  if (phase === 'connecting')
    return (
      <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
        <ActivityIndicator color={C.muted} />
        <T small faint>
          Finding Downtime on your Wi-Fi…
        </T>
      </View>
    );
  if (phase === 'pair') return <PairScreen onPaired={start} />;
  if (phase === 'onboarding') return <OnboardingScreen onDone={() => setPhase('app')} />;
  if (phase === 'signin')
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg, justifyContent: 'center', padding: 24, gap: 14 }}>
        <Icon name="lock-outline" size={32} color={C.muted} />
        <Text style={s.h1}>Sign in on your computer</Text>
        <T muted>Downtime uses your Google account as the login. Open Downtime on your computer and sign in with Google once; the phone follows.</T>
        <Button primary icon="refresh" label="I've signed in" onPress={start} />
      </SafeAreaView>
    );

  const page =
    tab === 'week' ? (
      <WeekScreen highlightCheckin={checkinHint} canVoice={canVoice} onError={onError} />
    ) : tab === 'people' ? (
      <PeopleScreen onError={onError} />
    ) : tab === 'log' ? (
      <LogScreen onError={onError} />
    ) : (
      <SettingsScreen onRepair={() => setPhase('pair')} onError={onError} />
    );

  const close = () => setSheet(null);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      {page}

      {offline && (
        <View style={[s.row, { position: 'absolute', left: 12, right: 12, bottom: 76 + insets.bottom, gap: 10, backgroundColor: C.amberBg, borderRadius: 16, padding: 12, borderWidth: 1, borderColor: 'rgba(251,191,36,0.3)' }]}>
          <Icon name="wifi-off" size={18} color={C.amber} />
          <T small style={{ color: C.amber, flex: 1 }}>
            Can’t reach Downtime on your computer. Same Wi-Fi? Laptop awake?
          </T>
          <Button small label="Retry" onPress={start} />
        </View>
      )}

      {/* The assistant, on every tab (like the web app's round button). */}
      <Pressable
        onPress={() => openSheet({ kind: 'assistant' })}
        style={({ pressed }) => ({
          position: 'absolute',
          right: 16,
          bottom: 72 + insets.bottom,
          width: 54,
          height: 54,
          borderRadius: 27,
          backgroundColor: C.text,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? 0.8 : 1,
          shadowColor: '#000',
          shadowOpacity: 0.4,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
          elevation: 8,
        })}
      >
        <Icon name="graphic-eq" size={24} color={C.bg} />
      </Pressable>

      <View style={[s.row, { position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: insets.bottom, backgroundColor: 'rgba(10,10,10,0.96)', borderTopWidth: 1, borderColor: C.line }]}>
        {TABS.map((t) => {
          const active = tab === t.id;
          return (
            <Pressable
              key={t.id}
              onPress={() => {
                setTab(t.id);
                if (t.id !== 'week') setCheckinHint(false);
              }}
              style={{ flex: 1, alignItems: 'center', paddingVertical: 8, gap: 2 }}
            >
              <Icon name={t.icon} size={23} color={active ? C.text : C.faint} />
              <Text style={{ fontSize: 11, color: active ? C.text : C.faint, fontWeight: active ? '600' : '400' }}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <NotificationCenter canVoice={canVoice} />

      {sheet?.kind === 'rating' && <RatingSheet eventId={sheet.eventId} voice={sheet.voice} onClose={close} />}
      {sheet?.kind === 'addEvent' && <AddEventSheet voice={sheet.voice} onClose={close} />}
      {sheet?.kind === 'addRoutine' && <AddRoutineSheet onClose={close} />}
      {sheet?.kind === 'day' && <DaySheet date={sheet.date} onClose={close} />}
      {sheet?.kind === 'fix' && <FixWeekSheet onClose={close} />}
      {sheet?.kind === 'person' && <PersonSheet personId={sheet.personId} onClose={close} />}
      {sheet?.kind === 'assistant' && <AssistantSheet onClose={close} />}
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Shell />
    </SafeAreaProvider>
  );
}
