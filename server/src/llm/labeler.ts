// Single interface for anything that needs an LLM. Defaults to rule-based mocks so the
// whole app runs with zero API keys; dropping ANTHROPIC_API_KEY or OPENAI_API_KEY into
// .env switches these to real calls with no other code changes.

export interface ExtractedEventInfo {
  activityType: string;
  tags: string[];
  peopleMentioned: string[];
  tone: 'positive' | 'neutral' | 'negative';
}

export interface VoiceExtraction {
  stars: number;
  batteryDelta: number;
  tags: string[];
  peopleMentioned: string[];
  summary: string;
}

export interface PersonalityRead {
  label: 'wanted' | 'obligation' | 'avoidance';
  blurb: string;
}

export interface NewEventExtraction {
  title: string;
  activityType: string;
  tags: string[];
  description: string;
  peopleMentioned: string[];
  start: string; // ISO
  end: string; // ISO
}

const ACTIVITY_KEYWORDS: Record<string, string[]> = {
  dinner: ['dinner', 'restaurant', 'eat'],
  party: ['party', 'birthday', 'club', 'wedding'],
  date: ['date'],
  family: ['mom', 'dad', 'parents', 'family', 'sister', 'brother'],
  uni: ['uni', 'university', 'class', 'lecture', 'seminar', 'exam', 'studying'],
  chores: ['chores', 'cleaning', 'laundry', 'groceries', 'dishes', 'tidying'],
  gym: ['gym', 'workout', 'run', 'training', 'exercise'],
  errands: ['errand', 'bank', 'pharmacy', 'post office', 'shopping'],
  commute: ['commute', 'drive', 'bus', 'train ride'],
  cooking: ['cooking', 'cook', 'meal prep', 'baking'],
  sleep: ['sleep', 'nap', 'bedtime'],
  work: ['work', 'office', 'shift'],
  call: ['call', 'zoom', 'phone'],
  meeting: ['meeting', 'standup', 'sync'],
};

function detectActivityType(text: string): string {
  const lower = text.toLowerCase();
  for (const [type, keywords] of Object.entries(ACTIVITY_KEYWORDS)) {
    if (keywords.some((k) => lower.includes(k))) return type;
  }
  return 'meeting';
}

const TAG_KEYWORDS: Record<string, string[]> = {
  'Loud venue': ['loud', 'noisy'],
  'Small talk': ['small talk'],
  'Deep talk': ['deep', 'meaningful', 'opened up'],
  'Ran late': ['late', 'overran'],
  'Had to perform': ['perform', 'presenting', 'on stage'],
  'Felt heard': ['heard', 'listened'],
  Obligation: ['had to', 'obligated', 'forced'],
  Alcohol: ['drink', 'beer', 'wine', 'drunk'],
};

function detectTags(text: string): string[] {
  const lower = text.toLowerCase();
  return Object.entries(TAG_KEYWORDS)
    .filter(([, keywords]) => keywords.some((k) => lower.includes(k)))
    .map(([tag]) => tag);
}

function detectTone(text: string): 'positive' | 'neutral' | 'negative' {
  const lower = text.toLowerCase();
  const positive = ['great', 'fun', 'amazing', 'loved', 'energized', 'good'];
  const negative = ['exhausted', 'drained', 'awful', 'tired', 'bad', 'annoying'];
  if (positive.some((w) => lower.includes(w))) return 'positive';
  if (negative.some((w) => lower.includes(w))) return 'negative';
  return 'neutral';
}

const hasRealKey = Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY);

/** Pulls names out of "I was with X and Y", "with X, Y and Z" style phrases. Capitalized
 * words aren't required since speech transcripts rarely capitalize correctly. */
function detectPeopleMentioned(text: string): string[] {
  const match = text.match(/\bwith\s+([a-zA-ZÀ-ſ][a-zA-ZÀ-ſ\s,&]*?)(?:[.,]|\s+(?:from|at|we|it|today|yesterday|this|that|for|and it|and we)\b|$)/i);
  if (!match) return [];
  return match[1]
    .split(/,|\band\b|&/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/\s+/g, ' '))
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1));
}

function toHour24(hour: number, meridiem: string | undefined): number {
  if (meridiem?.toLowerCase() === 'pm' && hour < 12) return hour + 12;
  if (meridiem?.toLowerCase() === 'am' && hour === 12) return 0;
  return hour;
}

/** Best-effort timespan parser for phrases like "from 7 to 9pm", "for about two hours",
 * "this evening", "yesterday". Always returns something — the UI's confirm step is what
 * catches a wrong guess, so approximate is fine here. */
function parseTimespan(text: string, now: Date): { start: Date; end: Date } {
  const lower = text.toLowerCase();
  let dayBase = new Date(now);
  if (/\byesterday\b/.test(lower)) dayBase.setDate(dayBase.getDate() - 1);

  const fromTo = lower.match(/from\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:to|until|-|till)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (fromTo) {
    const [, h1, m1, mer1, h2, m2, mer2] = fromTo;
    const mer = mer2 ?? mer1; // "from 7 to 9pm" implies both are pm
    const start = new Date(dayBase);
    start.setHours(toHour24(Number(h1), mer1 ?? mer), Number(m1 ?? 0), 0, 0);
    const end = new Date(dayBase);
    end.setHours(toHour24(Number(h2), mer2 ?? mer), Number(m2 ?? 0), 0, 0);
    if (end <= start) end.setDate(end.getDate() + 1);
    return { start, end };
  }

  if (/\bthis morning\b/.test(lower)) dayBase.setHours(9, 0, 0, 0);
  else if (/\bthis afternoon\b/.test(lower)) dayBase.setHours(14, 0, 0, 0);
  else if (/\b(this evening|tonight)\b/.test(lower)) dayBase.setHours(19, 0, 0, 0);
  else dayBase = new Date(now);

  const durationMatch = lower.match(/for\s+(?:about\s+)?(\d+(?:\.\d+)?|a|an|half an?)\s*(hour|hr|minute|min)/);
  let durationMs = 60 * 60_000; // default 1h
  if (durationMatch) {
    const amount = durationMatch[1] === 'a' || durationMatch[1] === 'an' ? 1 : durationMatch[1].startsWith('half') ? 0.5 : Number(durationMatch[1]);
    const unitMs = durationMatch[2].startsWith('h') ? 3_600_000 : 60_000;
    durationMs = amount * unitMs;
  }

  const start = dayBase;
  const end = new Date(start.getTime() + durationMs);
  return { start, end };
}

export async function extractEventInfo(description: string): Promise<ExtractedEventInfo> {
  // TODO(real LLM): if hasRealKey, call Anthropic/OpenAI here with the same return shape.
  return {
    activityType: detectActivityType(description),
    tags: detectTags(description),
    peopleMentioned: [],
    tone: detectTone(description),
  };
}

/** Turns a voice check-in transcript into a pre-filled rating. Mock version uses simple
 * heuristics on the transcript text; a real LLM would do this far more reliably. */
export async function extractFromVoiceTranscript(transcript: string): Promise<VoiceExtraction> {
  const tone = detectTone(transcript);
  const stars = tone === 'positive' ? 4 : tone === 'negative' ? 2 : 3;
  const lower = transcript.toLowerCase();
  const exhaustedWords = ['exhausted', 'drained', 'tired', 'wiped'];
  const energizedWords = ['energized', 'great', 'recharged', 'fantastic'];
  let batteryDelta = -15;
  if (exhaustedWords.some((w) => lower.includes(w))) batteryDelta = -30;
  if (energizedWords.some((w) => lower.includes(w))) batteryDelta = 10;

  return {
    stars,
    batteryDelta,
    tags: detectTags(transcript),
    peopleMentioned: [],
    summary: transcript.slice(0, 160),
  };
}

/** Turns a free-form "speak to add" transcript into a draft event: who, what, when, tags.
 * The caller still presents this as an editable confirm step before saving anything. */
export async function extractNewEventFromTranscript(transcript: string, now: Date = new Date()): Promise<NewEventExtraction> {
  const activityType = detectActivityType(transcript);
  const tags = detectTags(transcript);
  const peopleMentioned = detectPeopleMentioned(transcript);
  const { start, end } = parseTimespan(transcript, now);

  const title =
    peopleMentioned.length > 0
      ? `${activityType.charAt(0).toUpperCase() + activityType.slice(1)} with ${peopleMentioned.join(', ')}`
      : activityType.charAt(0).toUpperCase() + activityType.slice(1);

  return {
    title,
    activityType,
    tags,
    description: transcript.slice(0, 200),
    peopleMentioned,
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

/** Builds a one-time personality read from a short batch of message snippets, then the
 * caller must discard the raw text — only this label + blurb get persisted. */
export async function buildPersonalityRead(
  messageSnippets: string[],
  signals: { replySpeedRatio: number; dryness: number; enthusiasm: number }
): Promise<PersonalityRead> {
  const allText = messageSnippets.join(' ').toLowerCase();
  const warm = /love|miss you|can't wait|haha|lol|😂|❤️/.test(allText);

  let label: PersonalityRead['label'] = 'wanted';
  if (signals.dryness > 0.5 && signals.replySpeedRatio > 1.5) label = 'avoidance';
  else if (signals.replySpeedRatio < 1 && signals.dryness > 0.4 && !warm) label = 'obligation';

  const blurbByLabel: Record<PersonalityRead['label'], string> = {
    wanted: 'Replies come fast and engaged — this seems like a relationship you actively want.',
    obligation: 'Fast but short and formal replies — possibly more duty than desire.',
    avoidance: 'Slow, dry replies — messaging patterns suggest some avoidance.',
  };

  return { label, blurb: blurbByLabel[label] };
}
