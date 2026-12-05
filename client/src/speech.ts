// Spoken replies in an ElevenLabs voice (through the server, which holds the key), so the
// assistant sounds like a person instead of the browser's robotic voice. Falls back to the
// browser's voice when the server has no key or ElevenLabs can't be reached.
import { api } from './api';

let available: Promise<boolean> | null = null;
let current: HTMLAudioElement | null = null;
let turn = 0;

function browserSpeak(text: string, onDone?: () => void) {
  if (!('speechSynthesis' in window)) return onDone?.();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 1.05;
  utterance.onend = () => onDone?.();
  utterance.onerror = () => onDone?.();
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  turn += 1;
  current?.pause();
  current = null;
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

export function speak(text: string, onDone?: () => void): void {
  stopSpeaking();
  const mine = turn;
  available ??= api
    .voiceStatus()
    .then((s) => Boolean(s.speak))
    .catch(() => false);
  void available.then((ok) => {
    if (mine !== turn) return; // something else spoke (or stopped) meanwhile
    if (!ok) return browserSpeak(text, onDone);
    const audio = new Audio(`/api/voice/speak?text=${encodeURIComponent(text)}`);
    current = audio;
    let settled = false;
    const finish = (fallback: boolean) => {
      if (settled || mine !== turn) return;
      settled = true;
      current = null;
      if (fallback) browserSpeak(text, onDone);
      else onDone?.();
    };
    audio.onended = () => finish(false);
    audio.onerror = () => finish(true);
    audio.play().catch(() => finish(true));
  });
}
