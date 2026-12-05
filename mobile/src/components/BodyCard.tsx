import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, type BodyEffect, type EnergySignals } from '../api';
import { C } from '../theme';
import { Button, Icon, Input, T, s, type IconName } from '../ui';

const ICON: Record<BodyEffect['key'], IconName> = {
  sleep: 'bedtime',
  steps: 'directions-walk',
  heart: 'monitor-heart',
  hrv: 'favorite',
  medication: 'medication',
  cycle: 'water-drop',
  screen: 'smartphone',
};

const tone = (e: BodyEffect) => {
  const score = e.start + e.willing - (e.drain - 1) * 60;
  return score < -1 ? C.red : score > 1 ? C.emerald : C.faint;
};

function effectText(e: BodyEffect) {
  const parts = [
    e.start !== 0 && `${e.start > 0 ? '+' : ''}${e.start}% battery`,
    e.drain !== 1 && `plans drain ${e.drain > 1 ? `${Math.round((e.drain - 1) * 100)}% more` : `${Math.round((1 - e.drain) * 100)}% less`}`,
    e.willing !== 0 && `${e.willing > 0 ? 'more' : 'less'} up for plans`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'no effect';
}

/** "Your body today": sleep, steps, heart, medication, cycle and screen time, each with what
 * it does to the battery, the drain rate and willingness. Tap to see the breakdown or type
 * numbers in. Demo data lives in Settings → Body & health. */
export function BodyCard({ signals, onSaved }: { signals: EnergySignals; onSaved: () => void }) {
  const w = signals.wellness;
  const body = signals.body ?? [];
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({
    sleep: w?.sleepHours?.toString() ?? '',
    steps: w?.steps?.toString() ?? '',
    hr: w?.restingHr ? String(Math.round(w.restingHr)) : '',
    screen: w?.phoneScreenMinutes ? String(Math.round((w.phoneScreenMinutes / 60) * 10) / 10) : '',
    bed: w?.phoneBeforeBedMinutes?.toString() ?? '',
    medsTaken: w?.medicationTaken?.toString() ?? '',
    medsPlanned: w?.medicationScheduled?.toString() ?? '',
    cycle: w?.cycleDay?.toString() ?? '',
  });
  const num = (v: string, mult = 1) => (v.trim() === '' || Number.isNaN(Number(v.replace(',', '.'))) ? undefined : Number(v.replace(',', '.')) * mult);
  const drainToday = signals.dayAdjust?.drain?.[0] ?? 1;

  async function save() {
    await api.saveWellness({
      sleepHours: num(f.sleep),
      steps: num(f.steps),
      restingHr: num(f.hr),
      phoneScreenMinutes: num(f.screen, 60),
      phoneBeforeBedMinutes: num(f.bed),
      medicationTaken: num(f.medsTaken),
      medicationScheduled: num(f.medsPlanned),
      cycleDay: num(f.cycle),
    });
    setEditing(false);
    onSaved();
  }

  const field = (key: keyof typeof f, label: string) => (
    <View style={{ width: '31%' }} key={key}>
      <Input label={label} value={f[key]} onChangeText={(v) => setF({ ...f, [key]: v })} keyboardType="decimal-pad" style={{ paddingVertical: 8 }} />
    </View>
  );

  return (
    <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderColor: C.line }}>
      <Pressable onPress={() => setOpen(!open)} style={[s.row, { gap: 10 }]}>
        {body.length ? (
          <View style={[s.row, { flexWrap: 'wrap', columnGap: 12, rowGap: 4, flex: 1 }]}>
            {body.map((e) => (
              <View key={e.key} style={[s.row, { gap: 3 }]}>
                <Icon name={ICON[e.key]} size={15} color={tone(e)} />
                <T small muted>
                  {e.label.replace(/ (sleep|resting|screen time|before bed)$/, '').replace(' steps', '')}
                </T>
              </View>
            ))}
          </View>
        ) : (
          <View style={[s.row, { gap: 6, flex: 1 }]}>
            <Icon name="favorite-border" size={16} color={C.faint} />
            <T small muted>
              Add body data (sleep, steps, heart…)
            </T>
          </View>
        )}
        <Icon name={open ? 'expand-less' : 'expand-more'} size={18} color={C.faint} />
      </Pressable>

      {open && (
        <View style={{ marginTop: 12, gap: 10 }}>
          {body.map((e) => (
            <View key={e.key} style={[s.row, { gap: 8, alignItems: 'flex-start' }]}>
              <Icon name={ICON[e.key]} size={16} color={tone(e)} style={{ marginTop: 1 }} />
              <View style={{ flex: 1 }}>
                <T small>{e.note.charAt(0).toUpperCase() + e.note.slice(1)}</T>
                <T small faint>
                  {effectText(e)}
                </T>
              </View>
            </View>
          ))}
          {drainToday !== 1 && (
            <View style={s.sunk}>
              <T small muted>
                Today, plans cost {drainToday > 1 ? `${Math.round((drainToday - 1) * 100)}% more` : `${Math.round((1 - drainToday) * 100)}% less`} than usual.
              </T>
            </View>
          )}

          {editing ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
              {field('sleep', 'Sleep (h)')}
              {field('steps', 'Steps')}
              {field('hr', 'Resting HR')}
              {field('screen', 'Phone (h)')}
              {field('bed', 'Before bed (m)')}
              {signals.cycleTracking ? field('cycle', 'Cycle day') : null}
              {field('medsTaken', 'Meds taken')}
              {field('medsPlanned', 'Meds planned')}
              <View style={[s.row, { width: '100%', justifyContent: 'flex-end', gap: 6, marginTop: 4 }]}>
                <Button small ghost label="Cancel" onPress={() => setEditing(false)} />
                <Button small primary label="Save" onPress={save} />
              </View>
            </View>
          ) : (
            <View style={[s.row, { gap: 8 }]}>
              <Button small ghost icon="edit" label="Enter" onPress={() => setEditing(true)} />
              <T small faint style={{ marginLeft: 'auto' }}>
                Demo data: Settings → Body & health
              </T>
            </View>
          )}
        </View>
      )}
    </View>
  );
}
