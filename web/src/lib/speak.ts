// Read-aloud: one playback at a time, module-scoped. The browser's speechSynthesis by default (free, on
// the device); the bridge's OpenAI voice / spoken summary when this device asks for them AND a key exists.
// The key never reaches here — the bridge relays (bridge/speech.ts). Audio is decoded with Web Audio, not
// an <audio blob:> element: the CSP's `default-src 'self'` would refuse it.
import { useSyncExternalStore } from "react";
import { apiRequest } from "@/lib/api";
import { getLocale } from "@/i18n";
import { speechText, type SpeechLabels } from "@/lib/speech-text";

const KEY = "collie-board.speech";
export interface SpeechPrefs {
  openaiVoice: boolean;
  summarize: boolean;
}
const read = (): SpeechPrefs => {
  try {
    return { openaiVoice: false, summarize: false, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { openaiVoice: false, summarize: false };
  }
};
let prefs = read();
let playing: string | null = null;
let stopCurrent: (() => void) | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const useSpeechPrefs = () => useSyncExternalStore(subscribe, () => prefs);
export const useIsSpeaking = (id: string) => useSyncExternalStore(subscribe, () => playing === id);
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

async function openaiSpeak(text: string, done: () => void, alive: () => boolean): Promise<boolean> {
  try {
    const res = await fetch("/api/speech/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), credentials: "same-origin" });
    if (!res.ok) return false;
    const ctx = new AudioContext();
    const buf = await ctx.decodeAudioData(await res.arrayBuffer());
    if (!alive()) return void ctx.close(), true;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => (void ctx.close(), done());
    stopCurrent = () => (src.onended = null, src.stop(), void ctx.close());
    src.start();
    return true;
  } catch {
    return false; // the caller falls back to the browser's voice
  }
}

/** Tap = read, tap again = stop; starting another reply stops this one. `raw` is the reply's markdown. */
export async function toggleSpeak(id: string, raw: string, labels: SpeechLabels) {
  if (playing === id) return stopSpeaking();
  stopSpeaking();
  playing = id;
  emit();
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
  if (prefs.openaiVoice && (await openaiSpeak(text, done, alive))) return;
  if (alive()) browserSpeak(text, done);
}
