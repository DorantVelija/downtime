// Tiny app-wide event bus so things that happen outside a page (the voice assistant, a
// notification's "Rate now" button) can tell the page to refresh or open a sheet.
export const DATA_CHANGED = 'sb:data-changed';
export const OPEN_RATING = 'sb:open-rating';

export interface RatingRequest {
  eventId: number;
  voice: boolean;
}

// Held until the Week page picks it up, since it may not be mounted when "Rate now" is
// pressed on another tab (App switches to Week, which consumes this on mount).
let pendingRating: RatingRequest | null = null;

export function emitDataChanged(): void {
  window.dispatchEvent(new Event(DATA_CHANGED));
}

export function emitOpenRating(eventId: number, voice = false): void {
  pendingRating = { eventId, voice };
  window.dispatchEvent(new CustomEvent(OPEN_RATING, { detail: pendingRating }));
}

export function takePendingRating(): RatingRequest | null {
  const r = pendingRating;
  pendingRating = null;
  return r;
}

// Plan sheets (mounted once in App): "Fix my week" review and a day's "why" breakdown.
export const OPEN_FIX_WEEK = 'sb:open-fix-week';
export const OPEN_DAY = 'sb:open-day';

export function emitOpenFixWeek(): void {
  window.dispatchEvent(new Event(OPEN_FIX_WEEK));
}

export function emitOpenDay(date: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_DAY, { detail: date }));
}

export const OPEN_PERSON = 'sb:open-person';
export function emitOpenPerson(personId: number): void {
  window.dispatchEvent(new CustomEvent(OPEN_PERSON, { detail: personId }));
}
