import { useCallback, useRef, useState } from 'react';
import { useConversation } from '@elevenlabs/react';
import { api, type EventWithPrediction } from '../api';
import type { RatingDraft } from './RatingSheet';

type Phase = 'idle' | 'connecting' | 'talking' | 'extracting' | 'error';

export function VoiceCheckin({
  event,
  onClose,
  onDraftReady,
}: {
  event: EventWithPrediction;
  onClose: () => void;
  onDraftReady: (draft: Partial<RatingDraft>) => void;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const transcriptRef = useRef<string[]>([]);

  const conversation = useConversation({
    onMessage: (msg: { source: string; message: string }) => {
      transcriptRef.current.push(`${msg.source === 'ai' ? 'Agent' : 'You'}: ${msg.message}`);
    },
    onDisconnect: async () => {
      if (transcriptRef.current.length === 0) {
        setPhase('idle');
        return;
      }
      setPhase('extracting');
      try {
        const extracted = await api.voiceCheckin(event.id, transcriptRef.current.join('\n'));
        onDraftReady({ stars: extracted.stars, batteryDelta: extracted.batteryDelta, tags: extracted.tags, description: extracted.summary });
      } catch {
        setError("Couldn't process the transcript. Try the manual log instead.");
        setPhase('error');
      }
    },
    onError: () => {
      setError('Voice connection failed. Check ELEVENLABS_API_KEY/ELEVENLABS_AGENT_ID in server/.env.');
      setPhase('error');
    },
  });

  const start = useCallback(async () => {
    setPhase('connecting');
    setError(null);
    transcriptRef.current = [];
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      const res = await fetch(`/api/voice/signed-url?eventTitle=${encodeURIComponent(event.title)}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: 'unknown' }));
        throw new Error(body.error ?? 'failed to get signed url');
      }
      const { signedUrl } = (await res.json()) as { signedUrl: string };
      await conversation.startSession({ signedUrl, dynamicVariables: { event_title: event.title } });
      setPhase('talking');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start voice check-in.');
      setPhase('error');
    }
  }, [conversation, event.title]);

  const stop = useCallback(async () => {
    await conversation.endSession();
  }, [conversation]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 text-center shadow-xl">
        <div className="mb-1 text-lg font-medium text-gray-900 dark:text-gray-100">Voice check-in</div>
        <div className="mb-4 text-sm text-gray-500 dark:text-gray-400">{event.title}</div>

        {phase === 'idle' && (
          <button onClick={start} className="rounded-full bg-violet-600 px-6 py-3 text-sm font-medium text-white hover:bg-violet-500">
            🎙️ Start talking
          </button>
        )}

        {phase === 'connecting' && <div className="text-sm text-gray-500 dark:text-gray-400">Connecting...</div>}

        {phase === 'talking' && (
          <div className="space-y-3">
            <div
              className={`mx-auto h-16 w-16 rounded-full ${
                conversation.isSpeaking ? 'animate-pulse bg-violet-500' : 'bg-violet-700'
              }`}
            />
            <div className="text-sm text-gray-500 dark:text-gray-400">{conversation.isSpeaking ? 'Agent is talking...' : 'Listening...'}</div>
            <button onClick={stop} className="rounded-md border border-gray-300 dark:border-gray-600 px-4 py-2 text-sm text-gray-700 dark:text-gray-300">
              End check-in
            </button>
          </div>
        )}

        {phase === 'extracting' && <div className="text-sm text-gray-500 dark:text-gray-400">Extracting your rating...</div>}

        {phase === 'error' && (
          <div className="space-y-3">
            <div className="text-sm text-red-600 dark:text-red-400">{error}</div>
            <button onClick={start} className="rounded-md border border-gray-300 dark:border-gray-600 px-4 py-2 text-sm text-gray-700 dark:text-gray-300">
              Retry
            </button>
          </div>
        )}

        <button onClick={onClose} className="mt-4 block w-full text-sm text-gray-500 dark:text-gray-400 underline">
          Cancel and log manually
        </button>
      </div>
    </div>
  );
}
