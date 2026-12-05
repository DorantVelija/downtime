// Picking a day and a time without the platform date pickers (which differ a lot between
// iOS and Android): day chips for the next two weeks, and a time you nudge or tap.
import { ScrollView, Text, View } from 'react-native';
import { C } from '../theme';
import { Chip, IconBtn, T, s } from '../ui';

const pad = (n: number) => String(n).padStart(2, '0');

export function nextHour(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

function dayChipLabel(d: Date, i: number) {
  if (i === 0) return 'Today';
  if (i === 1) return 'Tomorrow';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric' });
}

export function DayPicker({ value, onChange }: { value: Date; onChange: (d: Date) => void }) {
  const base = new Date();
  base.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 14 }, (_, i) => new Date(base.getTime() + i * 86_400_000));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {days.map((d, i) => (
        <Chip
          key={d.toDateString()}
          label={dayChipLabel(d, i)}
          active={d.toDateString() === value.toDateString()}
          onPress={() => {
            const n = new Date(d);
            n.setHours(value.getHours(), value.getMinutes(), 0, 0);
            onChange(n);
          }}
        />
      ))}
    </ScrollView>
  );
}

/** "19:30" with −/+ 15 minutes and a few common times. Works on a "HH:MM" string. */
export function TimePicker({ value, onChange }: { value: string; onChange: (hhmm: string) => void }) {
  const [h, m] = value.split(':').map(Number);
  const shift = (delta: number) => {
    const total = (((h * 60 + m + delta) % 1440) + 1440) % 1440;
    onChange(`${pad(Math.floor(total / 60))}:${pad(total % 60)}`);
  };
  const shown = new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <View style={{ gap: 8 }}>
      <View style={[s.row, { gap: 10 }]}>
        <IconBtn name="remove" onPress={() => shift(-15)} style={{ backgroundColor: C.card2 }} />
        <Text style={{ color: C.text, fontSize: 24, fontWeight: '700', minWidth: 110, textAlign: 'center', fontVariant: ['tabular-nums'] }}>{shown}</Text>
        <IconBtn name="add" onPress={() => shift(15)} style={{ backgroundColor: C.card2 }} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {['07:00', '09:00', '12:00', '15:00', '17:00', '18:00', '19:00', '20:00', '21:00'].map((t) => (
          <Chip key={t} label={new Date(2000, 0, 1, Number(t.slice(0, 2)), 0).toLocaleTimeString([], { hour: 'numeric' })} active={value === t} onPress={() => onChange(t)} />
        ))}
      </ScrollView>
    </View>
  );
}

export function DurationPicker({ value, onChange }: { value: number; onChange: (h: number) => void }) {
  return (
    <View style={[s.row, { gap: 10 }]}>
      <IconBtn name="remove" onPress={() => onChange(Math.max(0.25, value - 0.25))} style={{ backgroundColor: C.card2 }} />
      <T bold style={{ minWidth: 64, textAlign: 'center', fontSize: 17 }}>
        {value < 1 ? `${Math.round(value * 60)} min` : `${value} h`}
      </T>
      <IconBtn name="add" onPress={() => onChange(Math.min(12, value + 0.25))} style={{ backgroundColor: C.card2 }} />
    </View>
  );
}

export const toHHMM = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export function withTime(d: Date, hhmm: string): Date {
  const n = new Date(d);
  const [h, m] = hhmm.split(':').map(Number);
  n.setHours(h, m, 0, 0);
  return n;
}
