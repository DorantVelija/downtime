// Best-effort natural-language date/time parsing for spoken commands, e.g.
//   "dinner with Ana friday at 7"           -> next Friday 19:00-21:00
//   "team lunch tomorrow from 12:30 to 2pm" -> tomorrow 12:30-14:00
//   "party on saturday for three hours"     -> next Saturday 20:00-23:00
//   "I was at a party yesterday from 9 to 11" (past tense, for logging)
// Approximate is fine: every caller tells the user what it understood in its reply.

const NUMBER_WORDS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12',
};

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const MONTH_DAY = new RegExp(String.raw`\b${MONTH}\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?`);
const DAY_MONTH = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH}\b(?:,?\s+(\d{4}))?`);

/** Lowercases and smooths over typical speech-to-text output ("7 p.m.", "seven thirty"). */
export function normalizeSpoken(text: string): string {
  let t = ` ${text.toLowerCase()} `;
  t = t.replace(/\b(a|p)\.\s?m\.?/g, '$1m');
  t = t.replace(/\bo'?clock\b/g, '');
  t = t.replace(/\bhalf an? hour\b/g, '30 minutes');
  t = t.replace(/\ban hour and a half\b/g, '1.5 hours');
  t = t.replace(/\b(an|a) hour\b/g, '1 hour');
  t = t.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, (w) => NUMBER_WORDS[w]);
  t = t.replace(/\b(\d{1,2}) thirty\b/g, '$1:30');
  t = t.replace(/\b(\d{1,2}) fifteen\b/g, '$1:15');
  t = t.replace(/\b(\d{1,2}) forty[- ]five\b/g, '$1:45');
  t = t.replace(/\bnoon\b/g, '12pm');
  t = t.replace(/\s+/g, ' ');
  return t.trim();
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** The day a phrase refers to, or null if none is mentioned. Weekdays resolve to the next
 * occurrence (today counts unless "next" is said), or the previous one when `past`. */
export function parseDay(text: string, now: Date, past = false): Date | null {
  const t = normalizeSpoken(text);
  const today = startOfDay(now);
  const plus = (n: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + n);
    return d;
  };

  // A calendar date: "december 26", "dec 26th", "26 december", "the 26th of december",
  // "12/26" (month first, the way WhatsApp shows dates here; "26/12" works too), "the 26th".
  // A date that already passed this year means next year (unless talking about the past).
  const onDate = (month: number, day: number, year?: number): Date | null => {
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    const make = (y: number) => {
      const d = new Date(y, month, day);
      return d.getMonth() === month ? d : null; // "february 30"
    };
    let d = make(year ?? today.getFullYear());
    if (d && !year && !past && d < plus(-1)) d = make(today.getFullYear() + 1);
    if (d && !year && past && d > today) d = make(today.getFullYear() - 1);
    return d;
  };
  const monthIndex = (m: string) => MONTHS.indexOf(m.slice(0, 3));
  const md = t.match(MONTH_DAY);
  if (md) {
    const d = onDate(monthIndex(md[1]), Number(md[2]), md[3] ? Number(md[3]) : undefined);
    if (d) return d;
  }
  const dm = t.match(DAY_MONTH);
  if (dm) {
    const d = onDate(monthIndex(dm[2]), Number(dm[1]), dm[3] ? Number(dm[3]) : undefined);
    if (d) return d;
  }
  const numeric = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (numeric) {
    const a = Number(numeric[1]);
    const b = Number(numeric[2]);
    const y = numeric[3] ? (numeric[3].length === 2 ? 2000 + Number(numeric[3]) : Number(numeric[3])) : undefined;
    const d = a > 12 ? onDate(b - 1, a, y) : onDate(a - 1, b, y);
    if (d) return d;
  }
  const nth = t.match(/\b(?:on )?the (\d{1,2})(?:st|nd|rd|th)\b/);
  if (nth) {
    const n = Number(nth[1]);
    let d = onDate(today.getMonth(), n, today.getFullYear());
    if (d && d < today && !past) d = onDate((today.getMonth() + 1) % 12, n, today.getFullYear() + (today.getMonth() === 11 ? 1 : 0));
    if (d) return d;
  }
  const inDays = t.match(/\bin (\d{1,2}) (days?|weeks?)\b/);
  if (inDays) return plus(Number(inDays[1]) * (inDays[2].startsWith('w') ? 7 : 1));

  if (/\bday after tomorrow\b/.test(t)) return plus(2);
  if (/\btomorrow\b/.test(t)) return plus(1);
  if (/\byesterday\b/.test(t)) return plus(-1);
  if (/\b(today|tonight|this (morning|afternoon|evening))\b/.test(t)) return today;

  const wd = t.match(/\b(next |this |last |on )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (wd) {
    const target = WEEKDAYS.indexOf(wd[2]);
    const current = today.getDay();
    if (past || wd[1] === 'last ') {
      let diff = current - target;
      if (diff <= 0) diff += 7;
      return plus(-diff);
    }
    let diff = (target - current + 7) % 7;
    if (wd[1] === 'next ' && diff === 0) diff = 7;
    return plus(diff);
  }
  return null;
}

function toHour24(hour: number, meridiem: string | undefined, guessEvening: boolean): number {
  if (meridiem === 'pm' && hour < 12) return hour + 12;
  if (meridiem === 'am' && hour === 12) return 0;
  if (!meridiem && guessEvening && hour >= 1 && hour <= 7) return hour + 12; // "at 7" for a dinner means 7pm
  return hour;
}

const DEFAULT_HOURS_BY_TYPE: Record<string, number> = { dinner: 2, party: 3, date: 2, family: 2, lunch: 1.5 };
const DEFAULT_START_BY_TYPE: Record<string, number> = { dinner: 19, party: 20, date: 19, lunch: 12.5, family: 18 };

/** Full start/end resolution. `activityType` only guides defaults (a dinner with no time
 * given defaults to 19:00 for 2h); explicit times always win. */
export function parseTimespan(
  text: string,
  now: Date,
  opts: { activityType?: string; past?: boolean } = {}
): { start: Date; end: Date; explicitTime: boolean } {
  const t = normalizeSpoken(text);
  const day = parseDay(t, now, opts.past) ?? startOfDay(now);
  const typeDefaultHours = DEFAULT_HOURS_BY_TYPE[opts.activityType ?? ''] ?? 1;

  const at = (h: number, m: number) => {
    const d = new Date(day);
    d.setHours(h, m, 0, 0);
    return d;
  };

  // "from 7 to 9pm", "7-9pm", "between 6 and 8"
  const range = t.match(
    /(?:from|between)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:to|until|till|-|and)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|(?:from|between)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:to|until|till|-|and)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/
  );
  if (range) {
    const g = range[1] !== undefined ? range.slice(1, 7) : range.slice(7, 13);
    const [h1, m1, mer1, h2, m2, mer2] = g;
    const mer = mer2 ?? mer1;
    const start = at(toHour24(Number(h1), mer1 ?? mer, true), Number(m1 ?? 0));
    const end = at(toHour24(Number(h2), mer2 ?? mer, true), Number(m2 ?? 0));
    if (end <= start) end.setDate(end.getDate() + 1);
    return { start, end, explicitTime: true };
  }

  let start: Date | null = null;
  const clock = t.match(/\bat (\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/) ?? t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (clock) {
    start = at(toHour24(Number(clock[1]), clock[3], true), Number(clock[2] ?? 0));
  } else if (/\bmorning\b/.test(t)) start = at(9, 0);
  else if (/\b(lunch|midday)\b/.test(t)) start = at(12, 30);
  else if (/\bafternoon\b/.test(t)) start = at(14, 0);
  else if (/\b(evening|tonight)\b/.test(t)) start = at(19, 0);
  else if (opts.activityType && DEFAULT_START_BY_TYPE[opts.activityType] !== undefined) {
    const h = DEFAULT_START_BY_TYPE[opts.activityType];
    start = at(Math.floor(h), Math.round((h % 1) * 60));
  }

  const explicitTime = Boolean(clock);
  if (!start) {
    // No time at all: "now" for today (logging something that just happened), else 6pm.
    start = day.getTime() === startOfDay(now).getTime() ? new Date(now) : at(18, 0);
  }

  const dur = t.match(/\bfor (?:about |around )?(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)\b/);
  let durationMs = typeDefaultHours * 3_600_000;
  if (dur) durationMs = Number(dur[1]) * (dur[2].startsWith('h') ? 3_600_000 : 60_000);

  return { start, end: new Date(start.getTime() + durationMs), explicitTime };
}

/** "2 hours", "90 minutes", "an hour and a half" -> minutes; null if no duration said. */
export function parseDurationMinutes(text: string): number | null {
  const t = normalizeSpoken(text);
  const m = t.match(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?)\b/);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2].startsWith('h') ? 60 : 1));
}
