import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, type SocialPreferences } from '../api';
import { C } from '../theme';
import { Button, Icon, SwitchRow, T, s } from '../ui';

interface Step {
  key: keyof SocialPreferences;
  question: string;
  type: 'single' | 'multi' | 'about';
  options: { value: string; label: string }[];
}

const STEPS: Step[] = [
  {
    key: 'gender',
    question: 'A bit about you',
    type: 'about',
    options: [
      { value: 'woman', label: 'Woman' },
      { value: 'man', label: 'Man' },
      { value: 'nonbinary', label: 'Non-binary' },
      { value: 'unspecified', label: 'Prefer not to say' },
    ],
  },
  {
    key: 'socialEnergy',
    question: 'When you spend time with people, how do you usually feel afterward?',
    type: 'single',
    options: [
      { value: 'energized', label: 'Energized — I usually feel more charged up' },
      { value: 'balanced', label: 'Depends on the situation' },
      { value: 'drained', label: 'Drained — I usually need to recover alone' },
    ],
  },
  {
    key: 'preferredGroupSize',
    question: 'What group size do you enjoy most?',
    type: 'single',
    options: [
      { value: 'small', label: 'Small (1-on-1 or a few close people)' },
      { value: 'medium', label: 'Medium groups' },
      { value: 'large', label: 'Large groups / parties' },
      { value: 'no_preference', label: 'No strong preference' },
    ],
  },
  {
    key: 'outVsIn',
    question: 'Given a free evening, what sounds better?',
    type: 'single',
    options: [
      { value: 'out', label: 'Going out' },
      { value: 'in', label: 'Staying in' },
      { value: 'balanced', label: 'Either, depending on the week' },
    ],
  },
  {
    key: 'socialFrequency',
    question: 'How often do you want to see people socially?',
    type: 'single',
    options: [
      { value: 'daily', label: 'Most days' },
      { value: 'few_times_week', label: 'A few times a week' },
      { value: 'weekly', label: 'About once a week' },
      { value: 'few_times_month', label: 'A few times a month' },
      { value: 'rarely', label: 'Rarely' },
    ],
  },
  {
    key: 'spontaneity',
    question: 'Plans that come up last-minute — how do you feel about them?',
    type: 'single',
    options: [
      { value: 'planner', label: "I'd rather plan ahead" },
      { value: 'spontaneous', label: 'I love spontaneity' },
      { value: 'mixed', label: 'A mix of both' },
    ],
  },
  {
    key: 'recoveryMethods',
    question: 'How do you usually recharge? (pick any)',
    type: 'multi',
    options: [
      { value: 'alone_time', label: 'Alone time' },
      { value: 'sleep', label: 'Sleep' },
      { value: 'exercise', label: 'Exercise' },
      { value: 'nature', label: 'Being outside / nature' },
      { value: 'screen_time', label: 'Screens / games / shows' },
      { value: 'creative', label: 'Something creative' },
    ],
  },
  {
    key: 'favoriteActivities',
    question: 'Which of these do you usually enjoy?',
    type: 'multi',
    options: [
      { value: 'dinner', label: 'Dinners' },
      { value: 'call', label: 'Calls' },
      { value: 'party', label: 'Parties' },
      { value: 'gym', label: 'Exercise' },
      { value: 'date', label: 'Dates' },
      { value: 'family', label: 'Family time' },
    ],
  },
  {
    key: 'leastFavoriteActivities',
    question: 'Which of these drain you the most?',
    type: 'multi',
    options: [
      { value: 'dinner', label: 'Dinners' },
      { value: 'call', label: 'Calls' },
      { value: 'party', label: 'Parties' },
      { value: 'meeting', label: 'Meetings' },
      { value: 'family', label: 'Family obligations' },
      { value: 'errands', label: 'Errands' },
    ],
  },
];

function Option({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[s.row, { gap: 10, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: active ? C.indigo : C.line, backgroundColor: active ? C.indigoBg : 'transparent' }]}
    >
      <Text style={{ color: active ? '#c7d2fe' : C.text, fontSize: 15, flex: 1 }}>{label}</Text>
      {active && <Icon name="check" size={18} color={C.indigo} />}
    </Pressable>
  );
}

/** The sign-up questions, same as the web app's: a starting point for predictions. */
export function OnboardingScreen({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<SocialPreferences>({});
  const [saving, setSaving] = useState(false);
  const step = STEPS[i];
  const isLast = i === STEPS.length - 1;
  const single = answers[step.key] as string | undefined;
  const multi = (answers[step.key] as string[] | undefined) ?? [];

  async function finish() {
    setSaving(true);
    await api.savePreferences(answers, true).catch(() => undefined);
    onDone();
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 10, flexGrow: 1 }}>
        <View style={[s.row, { gap: 4, marginBottom: 16 }]}>
          {STEPS.map((_, k) => (
            <View key={k} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: k <= i ? C.indigo : C.card2 }} />
          ))}
        </View>
        <Text style={{ color: C.indigo, fontSize: 12, fontWeight: '600' }}>
          {i + 1} / {STEPS.length}
        </Text>
        <Text style={{ color: C.text, fontSize: 21, fontWeight: '700', marginBottom: 12 }}>{step.question}</Text>

        {step.type === 'about' ? (
          <>
            <T small muted>
              Gender
            </T>
            {step.options.map((o) => (
              <Option
                key={o.value}
                label={o.label}
                active={answers.gender === o.value}
                onPress={() => setAnswers((a) => ({ ...a, gender: o.value as SocialPreferences['gender'], cycleTracking: o.value === 'woman' }))}
              />
            ))}
            <View style={[s.card, { marginTop: 10, paddingVertical: 8 }]}>
              <SwitchRow
                label="Track my menstrual cycle"
                hint="Energy often shifts across the cycle; the forecast takes it into account. Turn it on or off any time in Settings."
                value={Boolean(answers.cycleTracking)}
                onChange={(v) => setAnswers((a) => ({ ...a, cycleTracking: v }))}
              />
            </View>
          </>
        ) : step.type === 'single' ? (
          step.options.map((o) => <Option key={o.value} label={o.label} active={single === o.value} onPress={() => setAnswers((a) => ({ ...a, [step.key]: o.value }))} />)
        ) : (
          step.options.map((o) => (
            <Option
              key={o.value}
              label={o.label}
              active={multi.includes(o.value)}
              onPress={() => setAnswers((a) => ({ ...a, [step.key]: multi.includes(o.value) ? multi.filter((v) => v !== o.value) : [...multi, o.value] }))}
            />
          ))
        )}

        <View style={{ flex: 1 }} />
        <View style={[s.row, { marginTop: 20 }]}>
          <Button label="Skip for now" onPress={finish} disabled={saving} style={{ backgroundColor: 'transparent' }} />
          {i > 0 && <Button label="Back" onPress={() => setI(i - 1)} style={{ marginLeft: 'auto', backgroundColor: 'transparent' }} />}
          <Button label={isLast ? (saving ? 'Building your week…' : 'Finish') : 'Next'} primary busy={saving} onPress={isLast ? finish : () => setI(i + 1)} style={{ marginLeft: i > 0 ? 6 : 'auto', paddingHorizontal: 24 }} />
        </View>
        <T small faint style={{ textAlign: 'center', marginTop: 16 }}>
          This just gives the app a starting point. Your actual ratings always matter more over time. Change any of this later in Settings.
        </T>
      </ScrollView>
    </SafeAreaView>
  );
}
