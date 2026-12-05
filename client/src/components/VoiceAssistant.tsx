import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { ConversationProvider, useConversation, useConversationClientTool } from '@elevenlabs/react';
import { api, type CommandResult } from '../api';
import { emitDataChanged } from '../appEvents';

// A floating "talk to your calendar" button, available on every tab.
//
// Two engines, same brain (POST /api/voice/command does the parsing and the action):
//  - Browser (default, zero keys): SpeechRecognition -> command -> reply spoken with
//    speechSynthesis. Push to talk; it re-opens the mic by itself when it asked a yes/no.
//  - ElevenLabs hands-free (when ELEVENLABS_ASSISTANT_AGENT_ID is set): a real voice
//    conversation; the agent calls the `app_command` client tool for anything it needs.

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function speak(text: string, onDone?: () => void) {
  if (!('speechSynthesis' in window)) return onDone?.();
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 1.05;
  utterance.onend = () => onDone?.();
  utterance.onerror = () => onDone?.();
  window.speechSynthesis.speak(utterance);
}

type Line = { who: 'you' | 'app'; text: string };

const EXAMPLES = [
  "How's my battery?",
  'Add dinner with Ana Friday at 7',
  'Should I go to the party Saturday?',
  'Fix my week',
  'Why is Thursday red?',
];

export function VoiceAssistant() {
  const [open, setOpen] = useState(false);
  const [assistantConfigured, setAssistantConfigured] = useState(false);

  useEffect(() => {
    api
      .voiceStatus()
      .then((s) => setAssistantConfigured(s.assistantConfigured))
      .catch(() => undefined);
  }, []);

  return (
    <>
      <button
        onClick={() => setOpen((o) => !o)}
        title="Talk to your calendar"
        className="fixed bottom-20 right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-neutral-900 text-white shadow-lg ring-1 ring-black/10 transition hover:scale-105 dark:bg-white dark:text-neutral-900 lg:bottom-6 lg:right-6"
      >
        <Icon name={open ? 'close' : 'graphic_eq'} size={22} />
      </button>
      {open && (
        <ConversationProvider>
          <AssistantPanel assistantConfigured={assistantConfigured} />
        </ConversationProvider>
      )}
    </>
  );
}

function AssistantPanel({ assistantConfigured }: { assistantConfigured: boolean }) {
  const [lines, setLines] = useState<Line[]>([
    { who: 'app', text: 'Hi! Tap the mic and tell me what to do with your calendar, or type below.' },
  ]);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'browser' | 'elevenlabs'>('browser');
  const [handsFreeActive, setHandsFreeActive] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const supported = Boolean(getSpeechRecognition());

  const add = useCallback((line: Line) => setLines((l) => [...l, line]), []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [lines, interim]);

  // Stop talking/listening when the panel closes.
  useEffect(
    () => () => {
      recognitionRef.current?.stop();
      window.speechSynthesis?.cancel();
    },
    []
  );

  const run = useCallback(
    async (text: string): Promise<CommandResult | null> => {
      try {
        const result = await api.voiceCommand(text);
        if (result.changed) emitDataChanged();
        return result;
      } catch {
        return { intent: 'error', reply: "I couldn't reach the server. Is it running?", changed: false };
      }
    },
    []
  );

  // ---- ElevenLabs hands-free mode ----
  // The agent's only tool: hand the user's request to our command engine, speak its reply.
  // Registered on the provider, so it applies to whatever session startSession() opens.
  useConversationClientTool('app_command', async (params: Record<string, unknown>) => {
    const result = await run(String(params?.command ?? ''));
    return result?.reply ?? 'Done.';
  });

  const conversation = useConversation({
    onMessage: (msg: { source?: string; message: string }) => {
      add({ who: msg.source === 'ai' ? 'app' : 'you', text: msg.message });
    },
    onDisconnect: () => setHandsFreeActive(false),
    onError: () => {
      add({ who: 'app', text: 'The ElevenLabs voice session failed. Switching back to browser voice.' });
      setHandsFreeActive(false);
      setMode('browser');
    },
  });

  async function startHandsFree() {
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      const res = await fetch('/api/voice/assistant-signed-url');
      const body = (await res.json()) as { signedUrl?: string; error?: string };
      if (!res.ok || !body.signedUrl) throw new Error(body.error ?? 'no signed url');
      conversation.startSession({
        signedUrl: body.signedUrl,
        dynamicVariables: { today: new Date().toDateString(), now: new Date().toLocaleTimeString() },
      });
      setHandsFreeActive(true);
    } catch (e) {
      add({ who: 'app', text: `Couldn't start hands-free mode: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  // ---- Browser speech mode ----
  const handleUtterance = useCallback(
    async (text: string) => {
      if (!text.trim()) return;
      add({ who: 'you', text });
      setBusy(true);
      const result = await run(text);
      setBusy(false);
      if (!result) return;
      add({ who: 'app', text: result.reply });
      // If it asked yes/no, open the mic again by itself once it finished talking.
      speak(result.reply, () => {
        if (result.awaitingConfirmation && supported) startListening();
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [add, run, supported]
  );

  function startListening() {
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;
    window.speechSynthesis?.cancel();
    const recognition = new Ctor();
    recognition.lang = navigator.language || 'en-US';
    recognition.continuous = false; // one command per press; it stops when you stop talking
    recognition.interimResults = true;
    let finalText = '';
    recognition.onresult = (event) => {
      let text = '';
      for (let i = 0; i < event.results.length; i++) text += event.results[i][0].transcript;
      finalText = text;
      setInterim(text);
    };
    recognition.onerror = (event) => {
      if (event.error && event.error !== 'no-speech' && event.error !== 'aborted') {
        add({ who: 'app', text: `Mic problem (${event.error}). You can type instead.` });
      }
    };
    recognition.onend = () => {
      setListening(false);
      setInterim('');
      if (finalText) handleUtterance(finalText);
    };
    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  }

  return (
    <div className="fixed bottom-36 right-4 z-40 flex max-h-[70vh] w-[calc(100%-2rem)] max-w-sm flex-col rounded-3xl bg-white shadow-2xl ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10 lg:bottom-24 lg:right-6">
      <div className="flex items-center justify-between px-4 pb-1 pt-4">
        <div className="label">Assistant</div>
        {assistantConfigured && (
          <select
            value={mode}
            onChange={(e) => {
              if (handsFreeActive) conversation.endSession();
              setMode(e.target.value as 'browser' | 'elevenlabs');
            }}
            className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-xs text-neutral-700 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-300"
          >
            <option value="browser">Push to talk</option>
            <option value="elevenlabs">Hands-free (ElevenLabs)</option>
          </select>
        )}
      </div>

      <div ref={logRef} className="flex-1 space-y-2 overflow-y-auto p-3">
        {lines.map((l, i) => (
          <div key={i} className={`flex ${l.who === 'you' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${
                l.who === 'you'
                  ? 'bg-neutral-900 dark:bg-white dark:text-neutral-900 text-white'
                  : 'bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-100'
              }`}
            >
              {l.text}
            </div>
          </div>
        ))}
        {interim && (
          <div className="flex justify-end">
            <div className="max-w-[85%] rounded-2xl bg-neutral-100 px-3 py-2 text-sm italic text-neutral-500 dark:bg-neutral-800">
              {interim}
            </div>
          </div>
        )}
        {busy && <div className="text-xs text-neutral-400">Working on it...</div>}
        {lines.length === 1 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                onClick={() => handleUtterance(ex)}
                className="rounded-full bg-neutral-100 px-2.5 py-1 text-xs text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700"
              >
                {ex}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="p-3">
        {mode === 'elevenlabs' ? (
          <button
            onClick={() => (handsFreeActive ? conversation.endSession() : startHandsFree())}
            className={`w-full rounded-full py-2 text-sm font-medium text-white ${handsFreeActive ? 'bg-red-500' : 'bg-neutral-900 dark:bg-white dark:text-neutral-900'}`}
          >
            <span className="inline-flex items-center gap-1.5"><Icon name={handsFreeActive ? (conversation.isSpeaking ? 'volume_up' : 'mic') : 'mic'} size={18} />{handsFreeActive ? (conversation.isSpeaking ? 'Speaking' : 'Listening') : 'Start hands-free'}</span>
          </button>
        ) : (
          <div className="flex gap-2">
            {supported && (
              <button
                onClick={() => (listening ? recognitionRef.current?.stop() : startListening())}
                className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-white ${
                  listening ? 'animate-pulse bg-red-500' : 'bg-neutral-900 dark:bg-white dark:text-neutral-900'
                }`}
                title={listening ? 'Stop' : 'Speak'}
              >
                <Icon name="mic" size={18} />
              </button>
            )}
            <form
              className="flex flex-1 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const text = typed;
                setTyped('');
                handleUtterance(text);
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={supported ? 'Or type a command...' : 'Type a command (no mic support in this browser)'}
                className="min-w-0 flex-1 rounded-full bg-neutral-100 px-3 text-sm text-neutral-900 focus:outline-none focus:ring-1 focus:ring-neutral-400 dark:bg-neutral-800 dark:text-neutral-100"
              />
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
