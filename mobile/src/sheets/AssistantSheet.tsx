import { useRef, useState } from 'react';
import { ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { api, type CommandResult } from '../api';
import { emitDataChanged } from '../bus';
import { C } from '../theme';
import { Button, Chip, IconBtn, Input, Sheet, T, s } from '../ui';
import { MicButton, speak, stopSpeaking, useVoiceInput } from '../voice';

type Line = { who: 'you' | 'app'; text: string };

const EXAMPLES = ["How's my battery?", 'Add dinner with Ana Friday at 7', 'Should I go to the party Saturday?', 'Fix my week', 'Why is Thursday red?'];

/** "Talk to your calendar": the same brain as the web mic and Siri (POST /voice/command). */
export function AssistantSheet({ onClose }: { onClose: () => void }) {
  const [lines, setLines] = useState<Line[]>([{ who: 'app', text: 'Hi! Tap the mic and tell me what to do with your calendar, or type below.' }]);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [awaiting, setAwaiting] = useState(false);
  const [muted, setMuted] = useState(false);
  const log = useRef<ScrollViewInstance>(null);

  async function run(text: string) {
    const said = text.trim();
    if (!said) return;
    setLines((l) => [...l, { who: 'you', text: said }]);
    setBusy(true);
    let r: CommandResult;
    try {
      r = await api.voiceCommand(said);
    } catch {
      r = { intent: 'error', reply: "I couldn't reach the server. Is it running?", changed: false };
    }
    setBusy(false);
    setLines((l) => [...l, { who: 'app', text: r.reply }]);
    setAwaiting(Boolean(r.awaitingConfirmation));
    if (r.changed) emitDataChanged();
    if (!muted) speak(r.reply);
    setTimeout(() => log.current?.scrollToEnd({ animated: true }), 50);
  }

  const mic = useVoiceInput(run);

  return (
    <Sheet
      onClose={() => {
        stopSpeaking();
        onClose();
      }}
      title={
        <View style={[s.row, { gap: 6 }]}>
          <Text style={s.sheetTitle}>Ask Downtime</Text>
          <IconBtn
            name={muted ? 'volume-off' : 'volume-up'}
            size={18}
            onPress={() => {
              if (!muted) stopSpeaking();
              setMuted(!muted);
            }}
          />
        </View>
      }
      footer={
        <View style={{ gap: 10 }}>
          {awaiting && (
            <View style={[s.row, { gap: 8 }]}>
              <Button primary icon="check" label="Yes" onPress={() => run('yes')} style={{ flex: 1 }} />
              <Button icon="close" label="No" onPress={() => run('no')} style={{ flex: 1 }} />
            </View>
          )}
          <MicButton state={busy ? 'working' : mic.state} onPress={mic.toggle} />
          {mic.error && <T small style={{ color: C.amber, textAlign: 'center' }}>{mic.error}</T>}
          <View style={[s.row, { gap: 6 }]}>
            <View style={{ flex: 1 }}>
              <Input
                value={typed}
                onChangeText={setTyped}
                placeholder="Type a command…"
                returnKeyType="send"
                onSubmitEditing={() => {
                  run(typed);
                  setTyped('');
                }}
              />
            </View>
            <IconBtn
              name="send"
              filled
              onPress={() => {
                run(typed);
                setTyped('');
              }}
            />
          </View>
        </View>
      }
    >
      <ScrollView ref={log} style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 8 }} onContentSizeChange={() => log.current?.scrollToEnd({ animated: true })}>
        {lines.map((l, i) => (
          <View
            key={i}
            style={{
              alignSelf: l.who === 'you' ? 'flex-end' : 'flex-start',
              maxWidth: '85%',
              backgroundColor: l.who === 'you' ? C.text : C.card2,
              borderRadius: 16,
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
          >
            <Text style={{ color: l.who === 'you' ? C.bg : C.text, fontSize: 14.5, lineHeight: 20 }}>{l.text}</Text>
          </View>
        ))}
      </ScrollView>
      {lines.length <= 1 && (
        <View style={s.wrap}>
          {EXAMPLES.map((e) => (
            <Chip key={e} label={e} onPress={() => run(e)} />
          ))}
        </View>
      )}
    </Sheet>
  );
}
