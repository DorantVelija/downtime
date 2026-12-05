import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { api } from '../api';
import { emitDataChanged } from '../bus';
import { C } from '../theme';
import { Button, Chip, Input, Sheet, SwitchRow, T, s } from '../ui';
import { DurationPicker, TimePicker } from '../components/When';
import { ACTIVITY_TYPES } from './AddEventSheet';

const DAYS = [
  { value: 'mon', label: 'Mon' },
  { value: 'tue', label: 'Tue' },
  { value: 'wed', label: 'Wed' },
  { value: 'thu', label: 'Thu' },
  { value: 'fri', label: 'Fri' },
  { value: 'sat', label: 'Sat' },
  { value: 'sun', label: 'Sun' },
];

export function AddRoutineSheet({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [activityType, setActivityType] = useState('work');
  const [days, setDays] = useState<string[]>(['mon', 'tue', 'wed', 'thu', 'fri']);
  const [startTime, setStartTime] = useState('09:00');
  const [durationHours, setDurationHours] = useState(1);
  const [mandatory, setMandatory] = useState(true);
  const [isWork, setIsWork] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!title.trim() || days.length === 0) return setError('Give it a title and at least one day.');
    setSubmitting(true);
    try {
      await api.createRoutine({ title: title.trim(), activity_type: activityType, days_of_week: days, start_time: startTime, duration_hours: durationHours, mandatory, is_work: isWork });
      emitDataChanged();
      onClose();
    } catch {
      setError('Could not save that routine.');
      setSubmitting(false);
    }
  }

  return (
    <Sheet
      title="Add a routine"
      onClose={onClose}
      footer={
        <View style={[s.row, { gap: 8 }]}>
          <Button label="Cancel" onPress={onClose} style={{ flex: 1 }} />
          <Button label={submitting ? 'Saving…' : 'Save routine'} primary onPress={submit} busy={submitting} style={{ flex: 2 }} />
        </View>
      }
    >
      <Input label="Title" value={title} onChangeText={setTitle} placeholder="Work, Gym, Sleep..." />
      <View style={{ gap: 6 }}>
        <T small muted>
          Days
        </T>
        <View style={s.wrap}>
          {DAYS.map((d) => (
            <Chip key={d.value} label={d.label} active={days.includes(d.value)} tone={{ fg: C.indigo, bg: C.indigoBg }} onPress={() => setDays((cur) => (cur.includes(d.value) ? cur.filter((x) => x !== d.value) : [...cur, d.value]))} />
          ))}
        </View>
      </View>
      <View style={{ gap: 6 }}>
        <T small muted>
          Starts
        </T>
        <TimePicker value={startTime} onChange={setStartTime} />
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
      <View style={[s.row, { gap: 8 }]}>
        <Button label="Mandatory" icon="lock" onPress={() => setMandatory(true)} style={{ flex: 1, ...(mandatory ? { backgroundColor: C.amberBg } : {}) }} />
        <Button label="Flexible" icon="swap-horiz" onPress={() => setMandatory(false)} style={{ flex: 1, ...(!mandatory ? { backgroundColor: C.emeraldBg } : {}) }} />
      </View>
      {error && <T small style={{ color: C.red }}>{error}</T>}
    </Sheet>
  );
}
