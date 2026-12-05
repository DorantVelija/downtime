import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { api, OverlapError, type Overlap, type Person } from '../api';

const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
import { emitDataChanged } from '../bus';
import { C } from '../theme';
import { Button, Chip, Icon, Input, Sheet, SwitchRow, T, s } from '../ui';
import { MicButton, useVoiceInput } from '../voice';
import { DayPicker, DurationPicker, TimePicker, nextHour, toHHMM, withTime } from '../components/When';

export const ACTIVITY_TYPES = [
  'dinner', 'meeting', 'party', 'date', 'family', 'call', 'uni', 'chores', 'gym', 'errands', 'commute', 'cooking', 'sleep', 'work',
  'walk', 'nature', 'reading', 'meditation', 'hobby', 'music', 'gaming', 'nap', 'alone', 'other',
];

/** Add a plan, by typing or by saying it ("dinner with Ana Friday at 7"). */
export function AddEventSheet({ voice, onClose }: { voice?: boolean; onClose: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [title, setTitle] = useState('');
  const [activityType, setActivityType] = useState('meeting');
  const [isWork, setIsWork] = useState(false);
  const [day, setDay] = useState(nextHour());
  const [time, setTime] = useState(toHHMM(nextHour()));
  const [durationHours, setDurationHours] = useState(1);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [pendingNames, setPendingNames] = useState<string[]>([]);
  const [newName, setNewName] = useState('');
  const [said, setSaid] = useState('');
  const [drafted, setDrafted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The time is taken: what's there, and the nearest free time. */
  const [overlap, setOverlap] = useState<Overlap | null>(null);
  useEffect(() => setOverlap(null), [day, time, durationHours]);
  const [googleWarning, setGoogleWarning] = useState<string | null>(null);

  useEffect(() => {
    api.people().then(setPeople).catch(() => undefined);
  }, []);

  async function draftFrom(text: string) {
    if (!text.trim()) return;
    setSaid(text);
    try {
      const d = await api.voiceDraftEvent(text);
      const start = new Date(d.start);
      setTitle(d.title);
      setActivityType(ACTIVITY_TYPES.includes(d.activityType) ? d.activityType : 'other');
      setDay(start);
      setTime(toHHMM(start));
      setDurationHours(Math.max(0.25, Math.round(((new Date(d.end).getTime() - start.getTime()) / 3_600_000) * 4) / 4));
      setSelectedIds(d.matchedPeople.filter((m) => m.personId !== null).map((m) => m.personId as number));
      setPendingNames(d.matchedPeople.filter((m) => m.personId === null).map((m) => m.spokenName));
      setDrafted(true);
    } catch {
      setError('Couldn’t understand that one. Fill it in below.');
    }
  }

  const mic = useVoiceInput(draftFrom);
  const toggle = (id: number) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  async function addNewPerson() {
    const name = newName.trim();
    if (!name) return;
    const { id } = await api.createPerson({ display_name: name });
    setPeople((p) => [...p, { id, display_name: name, relationship: 'private', confirmed_label: null, vibe: null, score: null }]);
    setSelectedIds((ids) => [...ids, id]);
    setNewName('');
  }

  async function submit(opts: { at?: string; allowOverlap?: boolean } = {}) {
    if (!title.trim()) return setError('Give it a title.');
    setSubmitting(true);
    setError(null);
    try {
      const newIds = await Promise.all(pendingNames.map((name) => api.createPerson({ display_name: name })));
      const allIds = [...selectedIds, ...newIds.map((n) => n.id)];
      // Created once: a retry after "that time is taken" mustn't add them twice.
      if (newIds.length) {
        setSelectedIds(allIds);
        setPendingNames([]);
      }
      const start = opts.at ? new Date(opts.at) : withTime(day, time);
      const end = new Date(start.getTime() + durationHours * 3_600_000);
      const created = await api.createEvent({
        title: title.trim(),
        start: start.toISOString(),
        end: end.toISOString(),
        activity_type: activityType,
        is_work: isWork,
        group_size: allIds.length + 1,
        person_ids: allIds,
        allow_overlap: opts.allowOverlap,
      });
      emitDataChanged();
      if (created.googleSync && !created.googleSync.pushed && created.googleSync.error) {
        setGoogleWarning(created.googleSync.error);
        setSubmitting(false);
      } else onClose();
    } catch (err) {
      if (err instanceof OverlapError) setOverlap(err.overlap);
      else setError('Could not save that plan.');
      setSubmitting(false);
    }
  }

  return (
    <Sheet
      title={drafted ? 'Confirm what we heard' : 'Add a plan'}
      onClose={onClose}
      footer={
        <View style={[s.row, { gap: 8 }]}>
          <Button label={googleWarning ? 'Close' : 'Cancel'} onPress={onClose} style={{ flex: 1 }} />
          <Button label={submitting ? 'Saving…' : 'Save'} primary onPress={() => submit()} busy={submitting} disabled={Boolean(googleWarning)} style={{ flex: 2 }} />
        </View>
      }
    >
      {voice && !drafted && (
        <View style={[s.sunk, { alignItems: 'center', gap: 8, paddingVertical: 14 }]}>
          <T small muted style={{ textAlign: 'center' }}>
            Say it like “dinner with Ana Friday at 7”.
          </T>
          <MicButton state={mic.state} onPress={mic.toggle} size={56} />
          {mic.error && <T small style={{ color: C.amber, textAlign: 'center' }}>{mic.error}</T>}
          <View style={{ alignSelf: 'stretch' }}>
            <Input value={said} onChangeText={setSaid} placeholder="…or type / dictate it here" returnKeyType="done" onSubmitEditing={() => draftFrom(said)} />
          </View>
        </View>
      )}
      {drafted && said ? (
        <T small faint style={{ fontStyle: 'italic' }}>
          “{said}”
        </T>
      ) : null}

      <Input label="Title" value={title} onChangeText={setTitle} placeholder="Coffee with..." />

      <View style={{ gap: 6 }}>
        <T small muted>
          When
        </T>
        <DayPicker value={day} onChange={setDay} />
        <TimePicker value={time} onChange={setTime} />
      </View>

      <View style={[s.row, { gap: 12 }]}>
        <T small muted>
          How long
        </T>
        <DurationPicker value={durationHours} onChange={setDurationHours} />
      </View>

      <View style={{ gap: 6 }}>
        <T small muted>
          Type
        </T>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {ACTIVITY_TYPES.map((t) => (
            <Chip key={t} label={t.charAt(0).toUpperCase() + t.slice(1)} active={activityType === t} onPress={() => setActivityType(t)} />
          ))}
        </ScrollView>
      </View>
      <SwitchRow label="Work" value={isWork} onChange={setIsWork} />

      <View style={{ gap: 6 }}>
        <T small muted>
          Who's there
        </T>
        {pendingNames.length > 0 && (
          <View style={s.wrap}>
            {pendingNames.map((name) => (
              <Chip key={name} label={`${name} (new) ✕`} active tone={{ fg: C.amber, bg: C.amberBg }} onPress={() => setPendingNames((n) => n.filter((x) => x !== name))} />
            ))}
          </View>
        )}
        <View style={s.wrap}>
          {people.map((p) => (
            <Chip key={p.id} label={p.display_name} active={selectedIds.includes(p.id)} tone={{ fg: C.indigo, bg: C.indigoBg }} onPress={() => toggle(p.id)} />
          ))}
        </View>
        <View style={[s.row, { gap: 6 }]}>
          <View style={{ flex: 1 }}>
            <Input value={newName} onChangeText={setNewName} placeholder="Add someone new..." onSubmitEditing={addNewPerson} returnKeyType="done" />
          </View>
          <Button label="Add" small onPress={addNewPerson} />
        </View>
      </View>

      {error && <T small style={{ color: C.red }}>{error}</T>}
      {overlap && (
        <View style={{ gap: 8, backgroundColor: C.amberBg, borderRadius: 12, padding: 10 }}>
          <View style={[s.row, { gap: 6 }]}>
            <Icon name="event-busy" size={16} color={C.amber} />
            <T small style={{ color: C.amber, flex: 1 }}>
              That overlaps with {overlap.clash.title} ({hm(overlap.clash.start)}–{hm(overlap.clash.end)}).
              {overlap.suggestion ? ` ${hm(overlap.suggestion.start)} is free.` : ' The day has no free time around it.'}
            </T>
          </View>
          <View style={[s.row, { gap: 8 }]}>
            {overlap.suggestion && (
              <Button
                small
                primary
                label={`Move to ${hm(overlap.suggestion.start)}`}
                onPress={() => {
                  const at = new Date(overlap.suggestion!.start);
                  setDay(at);
                  setTime(toHHMM(at));
                  submit({ at: at.toISOString() });
                }}
              />
            )}
            <Button small label="Add anyway" onPress={() => submit({ allowOverlap: true })} />
          </View>
        </View>
      )}
      {googleWarning && (
        <View style={[s.row, { gap: 6, backgroundColor: C.amberBg, borderRadius: 12, padding: 10 }]}>
          <Icon name="warning" size={16} color={C.amber} />
          <T small style={{ color: C.amber, flex: 1 }}>
            Saved here, but couldn't add it to Google Calendar: {googleWarning}
          </T>
        </View>
      )}
    </Sheet>
  );
}
