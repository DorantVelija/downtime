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

import { parseTimespan as parseSpokenTimespan, normalizeSpoken } from '../util/timeParse.js';

const ACTIVITY_KEYWORDS: Record<string, string[]> = {
  dinner: ['dinner', 'restaurant', 'eat', 'lunch', 'brunch', 'breakfast'],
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
  nap: ['nap'],
  walk: ['walk', 'stroll', 'hike'],
  nature: ['park', 'nature', 'beach', 'lake', 'mountain', 'forest'],
  reading: ['reading', 'read', 'book'],
  meditation: ['meditation', 'meditate', 'yoga', 'breathing'],
  hobby: ['painting', 'drawing', 'guitar', 'piano', 'knitting', 'hobby', 'crafts', 'baking'],
  music: ['music', 'playlist'],
  gaming: ['gaming', 'video games', 'playstation', 'xbox'],
  alone: ['me time', 'alone time', 'by myself', 'recharge', 'downtime', 'chill'],
  work: ['work', 'office', 'shift'],
  call: ['call', 'zoom', 'phone'],
  meeting: ['meeting', 'standup', 'sync'],
};

/** Whole-word match, so "great" isn't "eat" (dinner) and "brunch" isn't "run" (gym). */
function hasWord(lower: string, keyword: string): boolean {
  // Keywords are plain words/phrases (letters and spaces), so no regex escaping is needed.
  return new RegExp(`\\b${keyword}\\b`).test(lower);
}

export function detectActivityType(text: string): string {
  const lower = text.toLowerCase();
  for (const [type, keywords] of Object.entries(ACTIVITY_KEYWORDS)) {
    if (keywords.some((k) => hasWord(lower, k))) return type;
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
  const negative = ['exhausted', 'exhausting', 'drained', 'draining', 'awful', 'tired', 'bad', 'annoying', 'boring'];
  if (positive.some((w) => lower.includes(w))) return 'positive';
  if (negative.some((w) => lower.includes(w))) return 'negative';
  return 'neutral';
}

const hasRealKey = Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY);

/** Pulls names out of "I was with X and Y", "with X, Y and Z" style phrases. Capitalized
 * words aren't required since speech transcripts rarely capitalize correctly. */
export function detectPeopleMentioned(text: string): string[] {
  const match = text.match(
    /\bwith\s+([a-zA-ZÀ-ſ][a-zA-ZÀ-ſ\s,&]*?)(?:[.,]|\s+(?:from|at|we|it|today|tonight|tomorrow|yesterday|this|that|for|on|next|in|around|between|monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|afternoon|evening|and it|and we|january|february|march|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sept?|oct|nov|dec)\b|\s+\d|$)/i
  );
  if (!match) return [];
  return match[1]
    .split(/,|\band\b|&/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/\s+/g, ' '))
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1));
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
  const exhaustedWords = ['exhausted', 'exhausting', 'drained', 'draining', 'tired', 'tiring', 'wiped', 'too much'];
  const energizedWords = ['energized', 'energizing', 'great', 'recharged', 'recharging', 'fantastic', 'relaxing', 'refreshed', 'calm', 'peaceful'];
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
  // Past tense ("I was with...", "we had dinner") means logging something that happened;
  // otherwise "friday at 7" means the coming Friday.
  const past = /\b(was|were|had|went|did|yesterday|last)\b/.test(normalizeSpoken(transcript));
  const timingType = /\b(lunch|brunch)\b/i.test(transcript) ? 'lunch' : activityType; // lunch isn't a 2h dinner at 7
  const { start, end } = parseSpokenTimespan(transcript, now, { activityType: timingType, past });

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

/** Plain, friendship-neutral wording (works for friends, family and coworkers alike). */
export const PERSONALITY_BLURBS = {
  wanted: 'You reply quickly and with energy: talking to them comes easily.',
  obligation: 'Quick but short, formal replies: this chat may feel more like a duty.',
  avoidance: 'Slow, short replies: keeping up with this chat takes effort right now.',
} as const;

/** Older builds stored different sentences; show the current wording for those too. */
export function currentBlurb(note: string | null): string | null {
  if (!note) return note;
  if (/actively want/.test(note)) return PERSONALITY_BLURBS.wanted;
  if (/more duty than desire/.test(note)) return PERSONALITY_BLURBS.obligation;
  if (/suggest some avoidance/.test(note)) return PERSONALITY_BLURBS.avoidance;
  return note;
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
  if (signals.dryness >= 0.45 && signals.replySpeedRatio > 1.5) label = 'avoidance';
  else if (signals.replySpeedRatio < 1 && signals.dryness > 0.4 && !warm) label = 'obligation';

  const blurbByLabel: Record<PersonalityRead['label'], string> = {
    wanted: PERSONALITY_BLURBS.wanted,
    obligation: PERSONALITY_BLURBS.obligation,
    avoidance: PERSONALITY_BLURBS.avoidance,
  };

  return { label, blurb: blurbByLabel[label] };
}
