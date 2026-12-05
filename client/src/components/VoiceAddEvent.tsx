import { useRef, useState } from 'react';
import { Icon } from './Icon';
import { api } from '../api';
import type { AddEventInitial } from './AddEventModal';

// Uses the browser's built-in SpeechRecognition (no key needed) for one-shot dictation —
// unlike the check-in's ElevenLabs conversation, this is "say the whole thing once," since
// there's nothing for an agent to ask back. Falls back to typing if unsupported.
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

type Phase = 'idle' | 'listening' | 'extracting' | 'error';

export function VoiceAddEvent({ onClose, onDraftReady }: { onClose: () => void; onDraftReady: (draft: AddEventInitial) => void }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [transcript, setTranscript] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const supported = Boolean(getSpeechRecognition());

  function startListening() {
    const SpeechRecognitionCtor = getSpeechRecognition();
    if (!SpeechRecognitionCtor) return;
    const recognition = new SpeechRecognitionCtor();
    recognition.lang = 'en-US';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      let text = '';
      for (let i = 0; i < event.results.length; i++) text += event.results[i][0].transcript;
      setTranscript(text);
    };
    recognition.onerror = () => setError('Microphone access failed — try typing instead.');
    recognition.onend = () => setPhase((p) => (p === 'listening' ? 'idle' : p));
    recognitionRef.current = recognition;
    recognition.start();
    setPhase('listening');
    setError(null);
  }

  function stopListening() {
    recognitionRef.current?.stop();
    setPhase('idle');
  }

  async function extract(text: string) {
    if (!text.trim()) return;
    setPhase('extracting');
    try {
      const draft = await api.voiceDraftEvent(text);
      onDraftReady({
        title: draft.title,
        activityType: draft.activityType,
        start: new Date(draft.start),
        durationHours: Math.max(0.25, (new Date(draft.end).getTime() - new Date(draft.start).getTime()) / 3_600_000),
        selectedIds: draft.matchedPeople.filter((p) => p.personId !== null).map((p) => p.personId!),
        pendingNewNames: draft.matchedPeople.filter((p) => p.personId === null).map((p) => p.spokenName),
      });
    } catch {
      setError("Couldn't understand that — try again or use the regular form.");
      setPhase('error');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 text-center shadow-2xl ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10">
        <div className="mb-1 text-lg font-medium text-neutral-900 dark:text-neutral-100">Speak to add</div>
        <div className="mb-4 text-sm text-neutral-500 dark:text-neutral-400">
          Try: "I was with Besart and Arbresha, we had dinner, it was loud, from 7 to 9pm."
        </div>

        {supported ? (
          <>
            {phase === 'idle' && (
              <button onClick={startListening} className="rounded-full bg-neutral-900 dark:bg-white dark:text-neutral-900 px-6 py-3 text-sm font-medium text-white hover:bg-neutral-700 dark:hover:bg-neutral-200">
                <span className="inline-flex items-center gap-1.5"><Icon name="mic" size={18} /> Start speaking</span>
              </button>
            )}
            {phase === 'listening' && (
              <div className="space-y-3">
                <div className="mx-auto h-16 w-16 animate-pulse rounded-full bg-indigo-500" />
                <div className="min-h-10 rounded-md bg-neutral-50 dark:bg-neutral-800 p-2 text-left text-sm text-neutral-700 dark:text-neutral-300">{transcript || 'Listening...'}</div>
                <button onClick={stopListening} className="rounded-md border border-neutral-300 dark:border-neutral-600 px-4 py-2 text-sm text-neutral-700 dark:text-neutral-300">
                  Done talking
                </button>
              </div>
            )}
            {phase === 'idle' && transcript && (
              <div className="mt-3 space-y-2">
                <div className="rounded-md bg-neutral-50 dark:bg-neutral-800 p-2 text-left text-sm text-neutral-700 dark:text-neutral-300">{transcript}</div>
                <button onClick={() => extract(transcript)} className="w-full rounded-md bg-neutral-900 dark:bg-white dark:text-neutral-900 py-2 text-sm font-medium text-white">
                  Use this
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="space-y-3">
            <textarea
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Speech recognition isn't available here — type it instead."
              rows={3}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-600 p-2 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-neutral-100"
            />
            <button
              onClick={() => extract(typed)}
              disabled={!typed.trim()}
              className="w-full rounded-md bg-neutral-900 dark:bg-white dark:text-neutral-900 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              Use this
            </button>
          </div>
        )}

        {phase === 'extracting' && <div className="mt-3 text-sm text-neutral-500 dark:text-neutral-400">Figuring out who, what, and when...</div>}
        {error && <div className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</div>}

        <button onClick={onClose} className="mt-4 block w-full text-sm text-neutral-500 dark:text-neutral-400 underline">
          Cancel
        </button>
      </div>
    </div>
  );
}
