import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import { api, type DemoStatus } from '../api';
import { emitDataChanged } from '../bus';
import { Button, Card, Input, Label, T } from '../ui';

/** One tap fills the app with a believable history and this week's plans, so every
 * automation shows up. "Clear demo data" removes exactly that again. */
export function PresentationDemoCard() {
  const [status, setStatus] = useState<DemoStatus | null>(null);
  const [friend, setFriend] = useState('');
  const [busy, setBusy] = useState<'load' | 'clear' | 'reset' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    api
      .demoStatus()
      .then((st) => {
        setStatus(st);
        if (st.friendReal && st.friend) setFriend(st.friend); // reloads keep the real chat
      })
      .catch(() => undefined);
  }, []);

  async function run(kind: 'load' | 'clear' | 'reset') {
    setBusy(kind);
    setMsg(null);
    try {
      const f = friend.trim() || undefined;
      const r = kind === 'load' ? await api.demoLoad(f) : kind === 'reset' ? await api.demoReset(f) : await api.demoClear();
      setMsg(r.message);
      setStatus(await api.demoStatus());
      emitDataChanged();
    } catch (err) {
      const text = String(err instanceof Error ? err.message : err);
      setMsg(text.match(/"error":"([^"]+)"/)?.[1] ?? 'That didn’t work.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <Label icon="slideshow">Presentation demo</Label>
      <T small muted>
        Adds demo people (Lena, Marko, Sara), weeks of rated plans, body data, recharge history and plans this week, next to your real calendar, then lets the
        automations run on it. Rain is simulated. Demo people never get real messages.
      </T>
      <View style={{ marginTop: 10 }}>
        <Input label="Teammate's WhatsApp chat as the friend (optional)" value={friend} onChangeText={setFriend} placeholder="Empty = Sara, demo only" />
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <Button small primary label={busy === 'load' ? 'Loading…' : status?.loaded ? 'Reload demo data' : 'Load demo data'} disabled={busy !== null} onPress={() => run('load')} />
        {status?.loaded && <Button small label={busy === 'clear' ? 'Clearing…' : 'Clear demo data'} disabled={busy !== null} onPress={() => run('clear')} />}
        <Button
          small
          danger
          label={busy === 'reset' ? 'Resetting…' : 'Reset everything to demo'}
          disabled={busy !== null}
          onPress={() =>
            Alert.alert(
              'Reset everything to the demo?',
              'This deletes ALL data in the app (plans, people, ratings, routines) and all your own events on Google Calendar, then loads the demo week. A backup is saved in server/backups.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Reset', style: 'destructive', onPress: () => run('reset') },
              ]
            )
          }
        />
      </View>
      {msg && (
        <T small style={{ marginTop: 8 }}>
          {msg}
        </T>
      )}
    </Card>
  );
}
