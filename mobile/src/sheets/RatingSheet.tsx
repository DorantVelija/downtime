import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import * as Haptics from 'expo-haptics';
import { api, type EventWithPrediction } from '../api';
import { emitDataChanged } from '../bus';
import { C } from '../theme';
import { Button, Chip, Icon, Input, Sheet, T, s } from '../ui';
import { MicButton, useVoiceInput } from '../voice';

const TAG_OPTIONS = ['Loud venue', 'Small talk', 'Deep talk', 'Ran late', 'Had to perform', 'Felt heard', 'Obligation', 'Alcohol'];

/** "How was it?": stars, drained ↔ recharged, tags, who drained or lifted you, one line.
 * With voice: say how it went and the fields fill themselves in, then check and save. */
export function RatingSheet({ eventId, voice, onClose }: { eventId: number; voice?: boolean; onClose: () => void }) {
  const [event, setEvent] = useState<EventWithPrediction | null>(null);
  const [missing, setMissing] = useState(false);
  const [stars, setStars] = useState(3);
  const [batteryDelta, setBatteryDelta] = useState(-15);
  const [tags, setTags] = useState<string[]>([]);
  const [description, setDescription] = useState('');
  const [drainIds, setDrainIds] = useState<number[]>([]);
  const [highlightIds, setHighlightIds] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [fromVoice, setFromVoice] = useState(false);
  const [heard, setHeard] = useState<string | null>(null);

  useEffect(() => {
    api.event(eventId).then(setEvent).catch(() => setMissing(true));
  }, [eventId]);

  const mic = useVoiceInput(async (text) => {
    setHeard(text);
    const x = await api.voiceCheckin(eventId, text).catch(() => null);
    if (!x) return;
    setStars(x.stars);
    setBatteryDelta(Math.max(-50, Math.min(30, x.batteryDelta)));
    setTags(x.tags.filter((t) => TAG_OPTIONS.includes(t)));
    setDescription(x.summary);
    setFromVoice(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  });

  const toggleTag = (t: string) => setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  function toggleFlag(id: number, kind: 'drain' | 'highlight') {
    const [list, setList, setOther] = kind === 'drain' ? [drainIds, setDrainIds, setHighlightIds] : [highlightIds, setHighlightIds, setDrainIds];
    if (list.includes(id)) setList(list.filter((x) => x !== id));
    else {
      setList([...list, id]);
      setOther((ids) => ids.filter((x) => x !== id));
    }
  }

  async function submit() {
    setSubmitting(true);
    try {
      await api.rateEvent(eventId, { stars, batteryDelta, tags, description, drainPersonIds: drainIds, highlightPersonIds: highlightIds, source: fromVoice ? 'voice' : 'manual' });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      emitDataChanged();
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  async function skip() {
    await api.dismissPrompt(eventId).catch(() => undefined);
    emitDataChanged();
    onClose();
  }

  if (missing)
    return (
      <Sheet title="Rate" onClose={onClose}>
        <T muted>That plan no longer exists.</T>
      </Sheet>
    );

  return (
    <Sheet
      title={
        <View>
          <Text style={{ color: C.text, fontSize: 19, fontWeight: '700' }} numberOfLines={2}>
            {event?.title ?? '…'}
          </Text>
          <T small muted>
            How was it?
          </T>
        </View>
      }
      onClose={onClose}
      footer={
        <View style={[s.row, { gap: 8 }]}>
          <Button label="Skip" onPress={skip} style={{ flex: 1 }} />
          <Button label={submitting ? 'Saving…' : 'Save'} primary onPress={submit} busy={submitting} style={{ flex: 2 }} />
        </View>
      }
    >
      {voice && (
        <View style={[s.sunk, { alignItems: 'center', gap: 8, paddingVertical: 14 }]}>
          <T small muted style={{ textAlign: 'center' }}>
            {fromVoice ? 'Filled in from what you said. Check it, then save.' : 'Tell me how it went: who was there, how you feel now.'}
          </T>
          <MicButton state={mic.state} onPress={mic.toggle} size={56} />
          {heard && (
            <T small faint style={{ fontStyle: 'italic', textAlign: 'center' }}>
              “{heard}”
            </T>
          )}
          {mic.error && <T small style={{ color: C.amber, textAlign: 'center' }}>{mic.error}</T>}
        </View>
      )}

      <View style={[s.row, { justifyContent: 'center', gap: 6 }]}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} onPress={() => setStars(n)} hitSlop={4} accessibilityLabel={`${n} stars`}>
            <Icon name={n <= stars ? 'star' : 'star-border'} size={38} color={n <= stars ? C.amber : C.faint} />
          </Pressable>
        ))}
      </View>

      <View>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <T small muted>
            Drained you
          </T>
          <T small muted>
            Recharged you
          </T>
        </View>
        <Slider
          minimumValue={-50}
          maximumValue={30}
          step={1}
          value={batteryDelta}
          onValueChange={setBatteryDelta}
          minimumTrackTintColor={batteryDelta < 0 ? C.amber : C.emerald}
          maximumTrackTintColor={C.card2}
          thumbTintColor={C.text}
        />
        <T bold style={{ textAlign: 'center' }}>
          {batteryDelta > 0 ? `+${batteryDelta}%` : `${batteryDelta}%`}
        </T>
      </View>

      <View style={s.wrap}>
        {TAG_OPTIONS.map((t) => (
          <Chip key={t} label={t} active={tags.includes(t)} tone={{ fg: C.indigo, bg: C.indigoBg }} onPress={() => toggleTag(t)} />
        ))}
      </View>

      {event && event.attendees.length > 0 && (
        <View style={{ gap: 8 }}>
          {event.attendees.map((p) => (
            <View key={p.id} style={[s.row, { gap: 6 }]}>
              <T style={{ flex: 1 }}>{p.display_name}</T>
              <Chip label="Drain" active={drainIds.includes(p.id)} tone={{ fg: C.red, bg: C.redBg }} onPress={() => toggleFlag(p.id, 'drain')} />
              <Chip label="Highlight" active={highlightIds.includes(p.id)} tone={{ fg: C.emerald, bg: C.emeraldBg }} onPress={() => toggleFlag(p.id, 'highlight')} />
            </View>
          ))}
        </View>
      )}

      <Input value={description} onChangeText={setDescription} placeholder="One line about it..." multiline style={{ minHeight: 60, textAlignVertical: 'top' }} />
    </Sheet>
  );
}
