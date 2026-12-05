// Phone notifications, all scheduled on the phone itself (works in Expo Go, no push server):
//  - "How was Dinner with Ana?" 15 minutes after each plan ends -> opens the rating screen
//  - 08:00 "How's your energy?" check-in
//  - Android: a quiet, always-there notification with your battery ("live" status)
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type { EventWithPrediction, WeekPayload } from './api';

export interface NotifySettings {
  ratingReminders: boolean;
  morningCheckin: boolean;
  liveBattery: boolean; // Android only
}

const SETTINGS_KEY = 'downtime.notify';
const RATE_PREFIX = 'rate-';
const CHECKIN_ID = 'checkin-daily';
const LIVE_ID = 'battery-live';
const RATE_DELAY_MIN = 15;

export const DEFAULT_SETTINGS: NotifySettings = { ratingReminders: true, morningCheckin: true, liveBattery: Platform.OS === 'android' };

export async function getNotifySettings(): Promise<NotifySettings> {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse((await AsyncStorage.getItem(SETTINGS_KEY)) ?? '{}') as Partial<NotifySettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveNotifySettings(s: NotifySettings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const quiet = n.request.identifier === LIVE_ID;
    return { shouldShowBanner: !quiet, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
  },
});

export async function setupNotifications(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Reminders', importance: Notifications.AndroidImportance.HIGH });
    await Notifications.setNotificationChannelAsync('live', { name: 'Battery status', importance: Notifications.AndroidImportance.LOW });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: true } });
  return asked.granted;
}

/** Re-plans the rating reminders for the next week of plans (call on every app open). */
let lastPlan = '';

export async function scheduleRatingReminders(events: EventWithPrediction[], settings: NotifySettings): Promise<number> {
  // Same plans, same settings: nothing to re-plan (Week refreshes every minute).
  const plan = JSON.stringify([settings.ratingReminders, events.map((e) => [e.id, e.end, e.rated])]);
  if (plan === lastPlan) return -1;
  lastPlan = plan;
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(scheduled.filter((r) => r.identifier.startsWith(RATE_PREFIX)).map((r) => Notifications.cancelScheduledNotificationAsync(r.identifier)));
  if (!settings.ratingReminders) return 0;

  let n = 0;
  const now = Date.now();
  for (const e of events) {
    if (e.source === 'routine' || e.rated || e.activity_type === 'sleep') continue; // same rule as the server's nudges
    const at = new Date(new Date(e.end).getTime() + RATE_DELAY_MIN * 60_000);
    if (at.getTime() <= now + 30_000) continue;
    const who = e.attendees?.length ? ` with ${e.attendees.map((a) => a.display_name.split(' ')[0]).join(', ')}` : '';
    await Notifications.scheduleNotificationAsync({
      identifier: `${RATE_PREFIX}${e.id}`,
      content: {
        title: `How was ${e.title}?`,
        body: `Tap to rate it${who ? ` (time${who})` : ''}. Takes 10 seconds.`,
        data: { type: 'rate', eventId: e.id },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: 'default' },
    });
    n += 1;
  }
  return n;
}

export async function scheduleMorningCheckin(settings: NotifySettings): Promise<void> {
  await Notifications.cancelScheduledNotificationAsync(CHECKIN_ID).catch(() => undefined);
  if (!settings.morningCheckin) return;
  const content = { title: "How's your energy this morning?", body: 'Tap to check in: it adjusts today’s plan.', data: { type: 'checkin' } };
  await Notifications.scheduleNotificationAsync({
    identifier: CHECKIN_ID,
    content,
    trigger:
      Platform.OS === 'ios'
        ? { type: Notifications.SchedulableTriggerInputTypes.CALENDAR, hour: 8, minute: 0, repeats: true }
        : { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: 8, minute: 0, channelId: 'default' },
  });
}

/** Android "live activity": an ongoing, silent notification with the battery and what's next. */
export async function updateLiveBattery(week: WeekPayload | null, next: EventWithPrediction | null, settings: NotifySettings): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (!settings.liveBattery || !week) {
    await Notifications.dismissNotificationAsync(LIVE_ID).catch(() => undefined);
    return;
  }
  const today = week.forecast[0];
  const nextText = next
    ? `Next: ${next.title} ${new Date(next.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} (${next.prediction.predictedCost < 0 ? '+' : '−'}${Math.abs(Math.round(next.prediction.predictedCost))}%)`
    : 'Nothing else planned today';
  await Notifications.scheduleNotificationAsync({
    identifier: LIVE_ID,
    content: {
      title: `Battery ${week.batteryNow}%${today ? ` · ends today ~${today.endOfDayBattery}%` : ''}`,
      body: `${nextText} · Up for plans: ${today?.willingness.label.toLowerCase() ?? '?'}`,
      sticky: true,
      autoDismiss: false,
      data: { type: 'open' },
    },
    trigger: { channelId: 'live' } as Notifications.NotificationTriggerInput,
  });
}
