import { useState } from 'react';
import { api, type SocialPreferences } from '../api';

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
      { value: 'spontaneous', label: "I love spontaneity" },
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

export function OnboardingQuiz({ onDone }: { onDone: () => void }) {
  const [stepIndex, setStepIndex] = useState(0);
  const [answers, setAnswers] = useState<SocialPreferences>({});
  const [saving, setSaving] = useState(false);
  const step = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;

  function selectSingle(value: string) {
    setAnswers((a) => ({ ...a, [step.key]: value }));
  }

  // Gender only suggests cycle tracking; the switch below is what counts, for anyone.
  function selectGender(value: string) {
    setAnswers((a) => ({ ...a, gender: value as SocialPreferences['gender'], cycleTracking: value === 'woman' }));
  }

  function toggleMulti(value: string) {
    setAnswers((a) => {
      const current = (a[step.key] as string[] | undefined) ?? [];
      const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
      return { ...a, [step.key]: next };
    });
  }

  async function next() {
    if (isLast) {
      setSaving(true);
      await api.savePreferences(answers, true);
      onDone();
      return;
    }
    setStepIndex((i) => i + 1);
  }

  const singleValue = answers[step.key] as string | undefined;
  const multiValue = (answers[step.key] as string[] | undefined) ?? [];
  const canSkipAll = true;

  async function skip() {
    setSaving(true);
    await api.savePreferences(answers, true);
    onDone();
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-white dark:bg-neutral-900 p-6">
      <div className="w-full max-w-md">
        <div className="mb-6 flex gap-1">
          {STEPS.map((_, i) => (
            <div key={i} className={`h-1 flex-1 rounded-full ${i <= stepIndex ? 'bg-indigo-500' : 'bg-neutral-200 dark:bg-neutral-700'}`} />
          ))}
        </div>

        <div className="mb-1 text-xs font-medium text-indigo-600 dark:text-indigo-400">
          {stepIndex + 1} / {STEPS.length}
        </div>
        <div className="mb-6 text-lg font-medium text-neutral-900 dark:text-neutral-100">{step.question}</div>

        <div className="space-y-2">
          {step.type === 'about' ? (
            <>
              <div className="mb-1 text-sm text-neutral-500 dark:text-neutral-400">Gender</div>
              <div className="grid grid-cols-2 gap-2">
                {step.options.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => selectGender(opt.value)}
                    className={`rounded-lg border p-3 text-left text-sm ${
                      answers.gender === opt.value
                        ? 'border-indigo-400 bg-indigo-50 text-indigo-800 dark:border-indigo-500 dark:bg-indigo-900/30 dark:text-indigo-200'
                        : 'border-neutral-200 text-neutral-700 dark:border-neutral-700 dark:text-neutral-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
                <input
                  type="checkbox"
                  checked={Boolean(answers.cycleTracking)}
                  onChange={(e) => setAnswers((a) => ({ ...a, cycleTracking: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-indigo-600"
                />
                <span className="text-sm">
                  <span className="block text-neutral-800 dark:text-neutral-200">Track my menstrual cycle</span>
                  <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                    Energy often shifts across the cycle; the forecast takes it into account. Turn it on or off any time in Settings.
                  </span>
                </span>
              </label>
            </>
          ) : step.type === 'single'
            ? step.options.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => selectSingle(opt.value)}
                  className={`block w-full rounded-lg border p-3 text-left text-sm ${
                    singleValue === opt.value ? 'border-indigo-400 dark:border-indigo-500 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-800 dark:text-indigo-200' : 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))
            : step.options.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => toggleMulti(opt.value)}
                  className={`block w-full rounded-lg border p-3 text-left text-sm ${
                    multiValue.includes(opt.value) ? 'border-indigo-400 dark:border-indigo-500 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-800 dark:text-indigo-200' : 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
        </div>

        <div className="mt-6 flex items-center justify-between">
          {canSkipAll && (
            <button onClick={skip} disabled={saving} className="text-sm text-neutral-400 dark:text-neutral-500 underline">
              Skip for now
            </button>
          )}
          <button
            onClick={next}
            disabled={saving}
            className="ml-auto rounded-md bg-neutral-900 dark:bg-white dark:text-neutral-900 px-5 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {isLast ? (saving ? 'Building your week…' : 'Finish') : 'Next'}
          </button>
        </div>

        <div className="mt-6 text-center text-xs text-neutral-400 dark:text-neutral-500">
          This just gives the app a starting point — nothing here locks you in, and your
          actual ratings always matter more over time. Change any of this later in Settings.
        </div>
      </div>
    </div>
  );
}
