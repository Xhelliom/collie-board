// Dictation pauses: when to validate a segment, when to stop — and the two delays (per device).
import { useSyncExternalStore } from "react";

export const PAUSE_CHOICES = [1, 1.5, 2, 3];
export const STOP_CHOICES = [5, 8, 15, 30];

export interface DictationPrefs {
  /** Seconds without voice before the grey text is validated. */
  pause: number;
  /** Seconds of continuous silence before the mic cuts. */
  stop: number;
}
const KEY = "collie-board.dictation";
const read = (): DictationPrefs => {
  try {
    return { pause: 1.5, stop: 8, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { pause: 1.5, stop: 8 };
  }
};
let prefs = read();
const subs = new Set<() => void>();
export const dictationPrefs = () => prefs;
export const useDictationPrefs = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), dictationPrefs);
export function setDictationPrefs(patch: Partial<DictationPrefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
  subs.forEach((f) => f());
}

export const rms = (samples: Float32Array) => Math.sqrt(samples.reduce((n, v) => n + v * v, 0) / (samples.length || 1));

// shortcut: loudness against a slowly rising noise floor, not a real voice detector; swap for one if a noisy room never pauses.
const MIN_VOICE = 0.012;
const MIN_FLOOR = 0.002;
const FLOOR_RISE_PER_S = 1.08;

/** Feed it each audio frame (level, duration). "pause" fires once after speech; "stop" after a long silence. */
export function silenceDetector({ pause, stop }: DictationPrefs) {
  let floor = 0.004;
  let quiet = 0;
  let speaking = false;
  return (level: number, ms: number): { voice: boolean; event: "pause" | "stop" | null } => {
    floor = Math.max(MIN_FLOOR, Math.min(level, floor * FLOOR_RISE_PER_S ** (ms / 1000)));
    const voice = level > Math.max(MIN_VOICE, floor * 3);
    if (voice) {
      quiet = 0;
      speaking = true;
      return { voice, event: null };
    }
    quiet += ms;
    if (quiet >= stop * 1000) return { voice, event: "stop" };
    if (speaking && quiet >= pause * 1000) {
      speaking = false;
      return { voice, event: "pause" };
    }
    return { voice, event: null };
  };
}
