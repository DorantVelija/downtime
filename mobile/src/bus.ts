// The app-wide event bus (same idea as the web app's appEvents.ts): things outside a tab,
// like the assistant or a notification, tell tabs to refresh or open a sheet.
type Listener = (detail?: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

export function on(name: string, fn: Listener): () => void {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name)!.add(fn);
  return () => listeners.get(name)?.delete(fn);
}

function emit(name: string, detail?: unknown) {
  for (const fn of listeners.get(name) ?? []) fn(detail);
}

export const DATA_CHANGED = 'data-changed';
export const OPEN = 'open-sheet';

export type SheetRequest =
  | { kind: 'rating'; eventId: number; voice?: boolean }
  | { kind: 'fix' }
  | { kind: 'day'; date: string }
  | { kind: 'person'; personId: number }
  | { kind: 'addEvent'; voice?: boolean }
  | { kind: 'addRoutine' }
  | { kind: 'assistant' };

export const emitDataChanged = () => emit(DATA_CHANGED);
export const openSheet = (r: SheetRequest) => emit(OPEN, r);
export const onDataChanged = (fn: () => void) => on(DATA_CHANGED, fn);
export const onOpenSheet = (fn: (r: SheetRequest) => void) => on(OPEN, (d) => fn(d as SheetRequest));
