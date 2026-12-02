// Read-aloud: one playback at a time, module-scoped. The browser's speechSynthesis by default (free, on
// the device); the bridge's OpenAI voice / spoken summary when this device asks for them AND a key exists.
// The key never reaches here — the bridge relays (bridge/speech.ts). The audio is raw PCM scheduled on Web
// Audio as it arrives, not an <audio blob:> element: the CSP's `default-src 'self'` would refuse it.
import { useSyncExternalStore } from "react";
import { apiRequest } from "@/lib/api";
import { getLocale } from "@/i18n";
import { speechText, type SpeechLabels } from "@/lib/speech-text";

const KEY = "collie-board.speech";
export interface SpeechPrefs {
  /** Unset = never chosen on this device: the bridge decides (on when the OpenAI engine is). */
  openaiVoice?: boolean;
  summarize: boolean;
}
const read = (): SpeechPrefs => {
  try {
    return { summarize: false, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { summarize: false };
  }
};
let prefs = read();
let playing: string | null = null;
let loading = false;
let stopCurrent: (() => void) | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const useSpeechPrefs = () => useSyncExternalStore(subscribe, () => prefs);
export const useIsSpeaking = (id: string) => useSyncExternalStore(subscribe, () => playing === id);
export const useIsPreparing = (id: string) => useSyncExternalStore(subscribe, () => loading && playing === id);

/** A voice's sample sentence (bridge/voice-preview.ts): tap = listen, tap again = stop. False: it could not be had. */
export async function previewVoice(kind: "live" | "tts", voice: string): Promise<boolean> {
  const id = `voice:${kind}:${voice}`;
  if (playing === id) return stopSpeaking(), true;
  stopSpeaking();
  if (typeof AudioContext === "undefined") return false;
  const ac = new AudioContext(); // inside the tap, before any await (iOS)
  void ac.resume();
  playing = id;
  loading = true; // a first listen generates the sample: several seconds of silence
  emit();
  const done = () => void (playing === id && stopSpeaking());
  const ok = await openaiSpeak(ac, "/api/voice/preview", { kind, voice }, done, () => ((loading = false), emit()));
  if (!ok) done();
  return ok;
}
export function setSpeechPrefs(patch: Partial<SpeechPrefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
  emit();
}

export function stopSpeaking() {
  stopCurrent?.();
  stopCurrent = null;
  playing = null;
  loading = false;
  emit();
}

/** The French voice if the device has one — speechSynthesis otherwise picks the page language itself. */
function browserSpeak(text: string, done: () => void) {
  if (typeof speechSynthesis === "undefined") return done();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = getLocale();
  u.voice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(getLocale())) ?? null;
  u.onend = u.onerror = done;
  stopCurrent = () => speechSynthesis.cancel();
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

const PCM_RATE = 24_000; // OpenAI's `pcm`: 16-bit little-endian mono
const MIN_CHUNK = PCM_RATE * 0.4; // bytes (0.2 s) — tinier buffers click at their seams

async function openaiSpeak(ac: AudioContext, url: string, body: object, done: () => void, onStart?: () => void): Promise<boolean> {
  const abort = new AbortController();
  const close = () => void (ac.state !== "closed" && ac.close());
  stopCurrent = () => (abort.abort(), close());
  let at = 0;
  let queued = 0;
  let complete = false;
  const finish = () => complete && !queued && !abort.signal.aborted && (close(), done());
  const play = (bytes: Uint8Array) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const samples = new Float32Array(bytes.length >> 1);
    for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
    const buf = ac.createBuffer(1, samples.length, PCM_RATE);
    buf.copyToChannel(samples, 0);
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.onended = () => (queued--, finish());
    at = Math.max(at, ac.currentTime + 0.05);
    if (!queued++) onStart?.();
    src.start(at);
    at += buf.duration;
  };
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin", signal: abort.signal });
    if (!res.ok || !res.body) return close(), false;
    const reader = res.body.getReader();
    let pending = new Uint8Array(0);
    for (;;) {
      const { done: end, value } = await reader.read();
      if (value) {
        const joined = new Uint8Array(pending.length + value.length);
        joined.set(pending);
        joined.set(value, pending.length);
        pending = joined;
      }
      if (pending.length >= (end ? 2 : MIN_CHUNK)) {
        const even = pending.length & ~1; // a chunk may split a sample
        play(pending.subarray(0, even));
        pending = pending.slice(even);
      }
      if (end) break;
    }
  } catch {
    // Stopped, or the stream broke: see below — a reply already half heard is not read again.
  }
  if (abort.signal.aborted) return true;
  if (!at) return close(), false; // nothing played: the caller falls back to the browser's voice
  complete = true;
  finish();
  return true;
}

/** Created inside the tap, before any await: iOS only starts audio from a user gesture. */
function audioContext(): AudioContext | null {
  if (prefs.openaiVoice === false || typeof AudioContext === "undefined") return null;
  const ac = new AudioContext();
  void ac.resume();
  return ac;
}

/** Tap = read, tap again = stop; starting another reply stops this one. `raw` is the reply's markdown. */
export async function toggleSpeak(id: string, raw: string, labels: SpeechLabels) {
  if (playing === id) return stopSpeaking();
  stopSpeaking();
  playing = id;
  emit();
  const ac = audioContext();
  const drop = () => void (ac && ac.state !== "closed" && ac.close());
  stopCurrent = drop;
  const alive = () => playing === id;
  const done = () => alive() && stopSpeaking();
  let text = speechText(raw, labels);
  if (prefs.summarize) {
    // Needs the key; any failure reads the cleaned text instead.
    const r = await apiRequest<{ text: string }>("/api/speech/summary", { method: "POST", body: JSON.stringify({ text }) }).catch(() => null);
    if (r?.text) text = speechText(r.text, labels);
    if (!alive()) return;
  }
  if (!text) return done();
  if (ac && (await openaiSpeak(ac, "/api/speech/tts", { text, auto: prefs.openaiVoice === undefined }, done))) return;
  if (alive()) browserSpeak(text, done);
}
