import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { api, type AppNotification, type NotificationAction } from '../api';
import { emitDataChanged, openSheet } from '../bus';
import { C } from '../theme';
import { speak } from '../voice';
import { Button, Icon, IconBtn, T, s, type IconName } from '../ui';

const POLL_MS = 15_000;
const LAST_SEEN_KEY = 'downtime.lastNotificationId';
const AUTO_DISMISS_MS = 12_000;

function actionOf(n: AppNotification): NotificationAction | null {
  try {
    return n.action ? (JSON.parse(n.action) as NotificationAction) : null;
  } catch {
    return null;
  }
}

const ICON: Record<AppNotification['kind'], { name: IconName; color: string }> = {
  checkin: { name: 'sentiment-satisfied', color: C.indigo },
  nudge: { name: 'rate-review', color: C.indigo },
  autopilot: { name: 'spa', color: C.emerald },
  briefing: { name: 'wb-sunny', color: C.amber },
  suggestion: { name: 'auto-fix-high', color: C.orange },
};

const FACES: IconName[] = ['sentiment-very-dissatisfied', 'sentiment-dissatisfied', 'sentiment-neutral', 'sentiment-satisfied', 'sentiment-very-satisfied'];

/** What the server did on its own (moved a plan, recharge time, an invite reply draft,
 * "how was it?"), shown as cards at the top with their buttons, like the web app. */
export function NotificationCenter({ canVoice }: { canVoice: boolean }) {
  const [toasts, setToasts] = useState<AppNotification[]>([]);
  const lastId = useRef<number | null>(null);
  const insets = useSafeAreaInsets();

  function dismiss(id: number) {
    setToasts((t) => t.filter((n) => n.id !== id));
  }

  function finish(n: AppNotification, body: string) {
    setToasts((t) => t.map((x) => (x.id === n.id ? { ...x, kind: 'autopilot', title: 'Done', body, action: null } : x)));
    emitDataChanged();
    setTimeout(() => dismiss(n.id), AUTO_DISMISS_MS);
  }

  useEffect(() => {
    let cancelled = false;
    async function poll(first: boolean) {
      if (AppState.currentState !== 'active') return;
      try {
        if (lastId.current === null) lastId.current = Number((await AsyncStorage.getItem(LAST_SEEN_KEY)) ?? 0);
        const fresh = await api.notifications(lastId.current);
        if (cancelled || fresh.length === 0) return;
        lastId.current = fresh[fresh.length - 1].id;
        AsyncStorage.setItem(LAST_SEEN_KEY, String(lastId.current));
        const toShow = first ? fresh.slice(-1) : fresh;
        setToasts((t) => {
          const merged = [...t];
          for (const n of toShow) if (!merged.some((x) => x.id === n.id || (x.title === n.title && x.body === n.body))) merged.push(n);
          return merged.slice(-3);
        });
        if (fresh.some((n) => n.kind === 'autopilot')) emitDataChanged();
        for (const n of toShow) {
          const undo = actionOf(n)?.type === 'undo';
          // A message you still need to send to someone stays until you deal with it.
          const keep = actionOf(n)?.type === 'tell';
          if ((n.kind === 'autopilot' || n.kind === 'briefing') && !keep) setTimeout(() => dismiss(n.id), undo ? 60_000 : AUTO_DISMISS_MS);
        }
        const morning = toShow.filter((n) => n.kind === 'briefing' && n.title.startsWith('Good morning'));
        if (morning.length) speak(`${morning[morning.length - 1].title}. ${morning[morning.length - 1].body ?? ''}`);
      } catch {
        // server unreachable: try again next tick
      }
    }
    poll(true);
    const timer = setInterval(() => poll(false), POLL_MS);
    const sub = AppState.addEventListener('change', (st) => st === 'active' && poll(false));
    return () => {
      cancelled = true;
      clearInterval(timer);
      sub.remove();
    };
  }, []);

  // Changes can cancel plans and message people, so you see each one in Fix my week (one tap
  // each there) instead of all of them happening from here.
  function applySuggestion(n: AppNotification) {
    openSheet({ kind: 'fix' });
    dismiss(n.id);
  }

  if (toasts.length === 0) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 6, left: 10, right: 10, gap: 8 }}>
      {toasts.map((n) => {
        const ic = ICON[n.kind] ?? ICON.autopilot;
        const a = actionOf(n);
        return (
          <View key={n.id} style={[s.card, { padding: 14, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 12 }]}>
            <View style={[s.row, { gap: 10, alignItems: 'flex-start' }]}>
              <Icon name={ic.name} size={20} color={ic.color} style={{ marginTop: 1 }} />
              <View style={{ flex: 1 }}>
                <T bold style={{ fontSize: 14.5 }}>
                  {n.title}
                </T>
                {n.body ? (
                  <T small muted numberOfLines={4} style={{ marginTop: 2 }}>
                    {n.body}
                  </T>
                ) : null}
              </View>
              <IconBtn name="close" size={18} onPress={() => dismiss(n.id)} style={{ width: 28, height: 28, marginTop: -4, marginRight: -4 }} />
            </View>

            {a?.type === 'energy' && (
              <View style={[s.row, { marginTop: 10, backgroundColor: C.sunk, borderRadius: 12, padding: 3 }]}>
                {FACES.map((icon, i) => (
                  <Pressable
                    key={icon}
                    onPress={async () => {
                      const r = await api.logEnergy(i + 1);
                      finish(n, r.followUp ?? 'Updated today’s plan.');
                    }}
                    style={{ flex: 1, alignItems: 'center', paddingVertical: 6 }}
                  >
                    <Icon name={icon} size={24} color={C.muted} />
                  </Pressable>
                ))}
              </View>
            )}

            {a?.type === 'undo' && (
              <View style={[s.row, { marginTop: 10, gap: 6, justifyContent: 'flex-end' }]}>
                <Button small label="Keep" onPress={() => dismiss(n.id)} style={{ backgroundColor: 'transparent' }} />
                <Button small icon="undo" label="Undo" onPress={async () => finish(n, (await api.undoFix(a)).message)} />
              </View>
            )}

            {a?.type === 'invite' && (
              <View style={{ marginTop: 10, gap: 8 }}>
                <View style={s.sunk}>
                  <T small style={{ fontStyle: 'italic' }}>
                    “{a.draft}”
                  </T>
                </View>
                <View style={[s.row, { gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
                  {a.free && <Button small label="Not now" onPress={() => dismiss(n.id)} style={{ backgroundColor: 'transparent' }} />}
                  {!a.added && (
                    <Button
                      small
                      label={a.free ? 'Just add' : "I'll go anyway"}
                      onPress={async () => (a.start && a.end ? finish(n, (await api.acceptInvite(a.personName, a.start, a.end)).message) : dismiss(n.id))}
                      style={{ backgroundColor: 'transparent' }}
                    />
                  )}
                  <Button
                    small
                    icon="content-copy"
                    label="Copy"
                    onPress={async () => {
                      await Clipboard.setStringAsync(a.draft);
                      finish(n, `Copied. Paste it to ${a.personName} when you're ready.`);
                    }}
                  />
                  {a.chatName ? (
                    <Button
                      small
                      primary
                      icon="send"
                      label={a.added ? 'Confirm on WhatsApp' : a.free ? 'Say yes on WhatsApp' : 'Send on WhatsApp'}
                      onPress={async () => {
                        const r = await api.sendInviteReply(a.chatName!, a.draft, a.sentAt).catch((e) => ({ ok: false, message: String(e) }));
                        if (!r.ok) return setToasts((t) => t.map((x) => (x.id === n.id ? { ...x, body: r.message } : x)));
                        const added = a.free && !a.added && a.start && a.end ? ` ${(await api.acceptInvite(a.personName, a.start, a.end)).message}` : '';
                        finish(n, r.message + added);
                      }}
                    />
                  ) : (
                    <Button
                      small
                      primary
                      icon="share"
                      label="Send…"
                      onPress={async () => {
                        await Share.share({ message: a.draft }).catch(() => undefined);
                        finish(n, `Pick WhatsApp to send it to ${a.personName}.`);
                      }}
                    />
                  )}
                </View>
              </View>
            )}

            {a?.type === 'tell' && (
              <View style={{ marginTop: 10, gap: 8 }}>
                <View style={s.sunk}>
                  <T small style={{ fontStyle: 'italic' }}>
                    “{a.draft}”
                  </T>
                </View>
                {a.queued ? (
                  <View style={[s.row, { gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
                    <Button
                      small
                      label="Don't send"
                      onPress={async () => {
                        const r = await api.cancelOutbox(a.queued!).catch(() => ({ ok: false }));
                        finish(n, r.ok ? `Okay, ${a.personName} won't get it.` : 'Too late: it was already sent.');
                      }}
                      style={{ backgroundColor: 'transparent' }}
                    />
                    <Button
                      small
                      primary
                      icon="share"
                      label="Send from phone"
                      onPress={async () => {
                        const r = await api.cancelOutbox(a.queued!).catch(() => ({ ok: false }));
                        if (!r.ok) return finish(n, 'It was already sent from WhatsApp Web.');
                        await Share.share({ message: a.draft }).catch(() => undefined);
                        finish(n, `Pick WhatsApp to send it to ${a.personName}. It won't be sent from your computer.`);
                      }}
                    />
                  </View>
                ) : (
                <View style={[s.row, { gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
                  <Button
                    small
                    icon="content-copy"
                    label="Copy"
                    onPress={async () => {
                      await Clipboard.setStringAsync(a.draft);
                      finish(n, `Copied. Paste it to ${a.personName} on WhatsApp.`);
                    }}
                  />
                  <Button
                    small
                    icon="computer"
                    label="From computer"
                    onPress={async () => {
                      const r = await api.sendInviteReply(a.chatName, a.draft).catch((e) => ({ ok: false, message: String(e) }));
                      if (!r.ok) return setToasts((t) => t.map((x) => (x.id === n.id ? { ...x, body: r.message } : x)));
                      finish(n, r.message);
                    }}
                  />
                  <Button
                    small
                    primary
                    icon="share"
                    label="Send…"
                    onPress={async () => {
                      await Share.share({ message: a.draft }).catch(() => undefined);
                      finish(n, `Pick WhatsApp to send it to ${a.personName}.`);
                    }}
                  />
                </View>
                )}
              </View>
            )}

            {a?.type === 'restore' && !!a.messages?.length && (
              <View style={{ marginTop: 10, gap: 6 }}>
                {a.messages.map((m) => (
                  <View key={m.name} style={s.sunk}>
                    <T small style={{ fontStyle: 'italic' }}>
                      {a.messages!.length > 1 ? `${m.name}: ` : ''}“{m.text}”
                    </T>
                  </View>
                ))}
              </View>
            )}

            {n.kind === 'suggestion' && a?.type !== 'invite' && a?.type !== 'tell' && (
              <View style={[s.row, { marginTop: 10, gap: 6, justifyContent: 'flex-end' }]}>
                <Button small label="Not now" onPress={() => dismiss(n.id)} style={{ backgroundColor: 'transparent' }} />
                {a?.type === 'fix_week' ? (
                  <Button
                    small
                    primary
                    label="Review"
                    onPress={() => {
                      openSheet({ kind: 'fix' });
                      dismiss(n.id);
                    }}
                  />
                ) : a?.type === 'restore' && a.messages?.length ? (
                  <>
                    <Button small label="Just put it back" onPress={async () => finish(n, (await api.restoreParked(a.parkedId, a.date, false)).message)} />
                    <Button
                      small
                      primary
                      icon="send"
                      label={`Bring back & tell ${a.messages.map((m) => m.name).join(' & ')}`}
                      onPress={async () => finish(n, (await api.restoreParked(a.parkedId, a.date, true)).message)}
                    />
                  </>
                ) : a?.type === 'restore' ? (
                  <Button small primary label="Bring back" onPress={async () => finish(n, (await api.restoreParked(a.parkedId, a.date)).message)} />
                ) : (
                  <Button small primary label="Fix it" onPress={() => applySuggestion(n)} />
                )}
              </View>
            )}

            {a?.type === 'estimate' && (
              <View style={[s.row, { marginTop: 10, gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }]}>
                <Button
                  small
                  label="Not quite"
                  style={{ backgroundColor: 'transparent' }}
                  onPress={() => {
                    openSheet({ kind: 'rating', eventId: a.eventId });
                    dismiss(n.id);
                  }}
                />
                <Button
                  small
                  primary
                  icon="check"
                  label="Yes, about right"
                  onPress={async () => {
                    await api.rateEvent(a.eventId, { stars: a.stars, batteryDelta: a.batteryDelta, inferred: true });
                    finish(n, 'Saved. That helps the predictions.');
                  }}
                />
              </View>
            )}

            {n.kind === 'nudge' && n.event_id && a?.type !== 'estimate' && (
              <View style={[s.row, { marginTop: 10, gap: 6, justifyContent: 'flex-end' }]}>
                {canVoice && (
                  <Button
                    small
                    icon="mic"
                    label="Voice"
                    onPress={() => {
                      openSheet({ kind: 'rating', eventId: n.event_id!, voice: true });
                      dismiss(n.id);
                    }}
                  />
                )}
                <Button
                  small
                  primary
                  label="Rate"
                  onPress={() => {
                    openSheet({ kind: 'rating', eventId: n.event_id! });
                    dismiss(n.id);
                  }}
                />
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
