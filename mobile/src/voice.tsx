// The mic. Expo Go has no speech recognition of its own, so: record on the phone, the
// server turns it into text (ElevenLabs speech-to-text, with the key that stays on your
// computer), and the text goes to the same assistant as the web mic. Replies are spoken in
// an ElevenLabs voice from the server too (the phone's own voice if that fails). Without an
// ElevenLabs key, the keyboard's dictation button works everywhere instead.
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { AudioModule, RecordingPresets, createAudioPlayer, setAudioModeAsync, useAudioRecorder, type AudioPlayer } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { api, speakUrl } from './api';
import { C } from './theme';
import { Icon, Pulse } from './ui';

const MAX_SECONDS = 45;

export type MicState = 'idle' | 'recording' | 'working';

let voiceAvailable: Promise<boolean> | null = null;
let player: AudioPlayer | null = null;
let turn = 0;

function phoneVoice(text: string, onDone?: () => void) {
  Speech.speak(text, { rate: 1.0, onDone, onError: () => onDone?.() });
}

export function stopSpeaking() {
  turn += 1;
  Speech.stop();
  if (player) {
    try {
      player.pause();
      player.remove();
    } catch {
      /* already gone */
    }
    player = null;
  }
}

/** Says `text` in the ElevenLabs voice (downloaded from the server, then played). */
export function speak(text: string, onDone?: () => void) {
  stopSpeaking();
  const mine = turn;
  voiceAvailable ??= api
    .voiceStatus()
    .then((st) => Boolean(st.speak))
    .catch(() => false);
  void (async () => {
    const url = speakUrl(text);
    if (!(await voiceAvailable) || !url) return mine === turn && phoneVoice(text, onDone);
    if (mine !== turn) return;
    try {
      let source = url;
      let file: File | null = null;
      if (Platform.OS !== 'web') {
        file = await File.downloadFileAsync(url, new File(Paths.cache, `say-${Date.now()}.mp3`), { idempotent: true });
        source = file.uri;
      }
      if (mine !== turn) return file?.delete();
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      const p = createAudioPlayer(source);
      player = p;
      const sub = p.addListener('playbackStatusUpdate', (st) => {
        if (!st.didJustFinish) return;
        sub.remove();
        if (player === p) {
          p.remove();
          player = null;
        }
        try {
          file?.delete();
        } catch {
          /* cache: cleaned up by the system anyway */
        }
        if (mine === turn) onDone?.();
      });
      p.play();
    } catch {
      if (mine === turn) phoneVoice(text, onDone);
    }
  })();
}

/** Tap to talk, tap again to stop: calls onText with what you said. */
export function useVoiceInput(onText: (text: string) => void) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [state, setState] = useState<MicState>('idle');
  const [error, setError] = useState<string | null>(null);
  const cb = useRef(onText);
  cb.current = onText;
  const limit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateRef = useRef<MicState>('idle');
  const set = (st: MicState) => {
    stateRef.current = st;
    setState(st);
  };

  useEffect(
    () => () => {
      if (limit.current) clearTimeout(limit.current);
      if (stateRef.current === 'recording') recorder.stop().catch(() => undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  async function start() {
    setError(null);
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError('Microphone access is off. Allow it in Settings, or use the keyboard’s mic.');
      return;
    }
    stopSpeaking();
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    set('recording');
    limit.current = setTimeout(() => stop(), MAX_SECONDS * 1000);
  }

  async function stop() {
    if (stateRef.current !== 'recording') return;
    if (limit.current) clearTimeout(limit.current);
    set('working');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await recorder.stop();
      // Back to normal playback so spoken replies come out of the speaker, not the earpiece.
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      const uri = recorder.uri;
      if (!uri) throw new Error('Nothing was recorded.');
      const audio = await new File(uri).base64();
      const { text } = await api.transcribe(audio, 'audio/mp4');
      set('idle');
      if (text) cb.current(text);
      else setError('Didn’t catch that. Try again a bit closer to the phone.');
    } catch (e) {
      set('idle');
      const msg = e instanceof Error ? e.message : String(e);
      setError(/ELEVENLABS|ElevenLabs|503/.test(msg) ? 'Voice typing isn’t set up on the server. Use the keyboard’s 🎤 instead.' : `Couldn’t hear that: ${msg}`);
    }
  }

  const toggle = () => (stateRef.current === 'recording' ? stop() : stateRef.current === 'idle' ? start() : undefined);
  return { state, error, toggle, clearError: () => setError(null) };
}

/** Big round mic button with its state. */
export function MicButton({ state, onPress, size = 64 }: { state: MicState; onPress: () => void; size?: number }) {
  const rec = state === 'recording';
  return (
    <View style={{ alignItems: 'center', gap: 8 }}>
      <Pressable
        onPress={onPress}
        style={({ pressed }) => ({
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: rec ? C.red : C.text,
          opacity: pressed || state === 'working' ? 0.7 : 1,
        })}
      >
        <Icon name={rec ? 'stop' : state === 'working' ? 'more-horiz' : 'mic'} size={size * 0.45} color={rec ? C.white : C.bg} />
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 16 }}>
        {rec && <Pulse />}
        <Text style={{ color: C.faint, fontSize: 12 }}>{rec ? 'Listening… tap to stop' : state === 'working' ? 'Got it, thinking…' : 'Tap to talk'}</Text>
      </View>
    </View>
  );
}
