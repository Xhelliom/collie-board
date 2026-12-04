import { createContext, useCallback, useEffect, useRef, useState } from "react";

import { flushSync } from "react-dom";
import { toast } from "sonner";

import { useT } from "@/i18n";
import { dictationPrefs, rms, silenceDetector } from "@/lib/dictation-vad";
import { encodeWav } from "@/lib/wav";

const TICK_MS = 1500;
const STREAM_TICK_MS = 400; // OpenAI streaming: small chunks, so the grey text follows the voice

const getJson = (url: string): Promise<Record<string, boolean>> => fetch(url).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
// The bridge answers whether whisper-cli + the model are there (local), and whether the operator turned
// OpenAI streaming on with a key. Asked at mount and again at each recording: the switch is in Settings.
const probe = async () => {
  const [local, openai] = await Promise.all([getJson("/api/transcribe"), getJson("/api/transcribe/openai")]);
  return { local: !!local.available, openai: !!openai.ready };
};
const canRecord = () => !!navigator.mediaDevices?.getUserMedia;

const post = async (url: string, body: BodyInit): Promise<{ text?: string; id?: string }> => {
  const res = await fetch(url, { method: "POST", body });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
};

async function transcribe(wav: Uint8Array, final: boolean): Promise<string> {
  const res = await fetch(`/api/transcribe${final ? "?final=1" : ""}`, { method: "POST", headers: { "content-type": "audio/wav" }, body: wav as BodyInit });
  if (!res.ok) throw new Error(String(res.status));
  return ((await res.json()) as { text: string }).text;
}

export type DictationState = "idle" | "recording" | "finalizing";

const join = (chunks: Float32Array[]) => {
  const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return all;
};

/** The message box's dictation, for the button at its right end (reply-send-slot). */
export const DictationContext = createContext<{ state: DictationState; partial: string; stop: () => Promise<unknown> } | null>(null);

/** What was said between two pauses: transcribed and validated on its own. */
interface Segment {
  chunks: Float32Array[];
  /** Chunks already pushed to the OpenAI session. */
  sent: number;
  sid: string | null;
  voiced: boolean;
  partial: string;
}
const segment = (): Segment => ({ chunks: [], sent: 0, sid: null, voiced: false, partial: "" });

/**
 * Tap to record, tap again to stop. `partial` is the provisional text of the current segment; `onFinal` gets
 * each validated one — at every pause (recording goes on), and at the stop (tap or long silence).
 */
export function useDictation(onFinal: (text: string) => void) {
  const t = useT();
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<DictationState>("idle");
  const [partial, setPartial] = useState("");
  const stopRef = useRef<(() => void) | null>(null);
  const doneRef = useRef<Promise<unknown>>(Promise.resolve()); // the last stop, its final text delivered
  const startingRef = useRef(false); // the mic takes a moment to open, and nothing shows yet
  const goneRef = useRef(false);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  useEffect(() => {
    let live = true;
    void probe().then((a) => live && setAvailable(canRecord() && (a.local || a.openai)));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      stopRef.current?.();
    };
  }, []);

  const start = useCallback(async () => {
    const engines = await probe();
    if (!engines.local && !engines.openai) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return; // permission refused: nothing to dictate
    }
    if (goneRef.current) return stream.getTracks().forEach((t) => t.stop());
    // shortcut: ScriptProcessorNode (deprecated, still everywhere), no AudioWorklet file; swap if browsers drop it.
    const ctx = new AudioContext({ sampleRate: 16000 });
    const node = ctx.createScriptProcessor(4096, 1, 1);
    let seg = segment();
    let cuts = 0;
    const detect = silenceDetector(dictationPrefs());
    // The first segment is always transcribed (a voice too low to be detected is not lost); a later one
    // without a voice is the trailing silence, on which the engines make words up.
    const worth = (s: Segment) => s.chunks.length > 0 && (s.voiced || cuts === 0);
    const wav = (s: Segment) => encodeWav(join(s.chunks), ctx.sampleRate);
    // `openai`: streamed through the bridge. Any failure drops to the local engine, which still has the
    // segment's chunks, so nothing said is lost — only the first words of grey text are late.
    let openai = engines.openai;
    let recording = true;
    let inflight: Promise<unknown> = Promise.resolve();
    const show = (s: Segment, text: string) => {
      s.partial = text;
      if (recording) setPartial(text);
    };
    const fallback = () => {
      openai = false;
      if (recording) setPartial("");
      toast.message(t("dictation.fallback"));
    };
    /** Sends what was said since the last push; resolves to the segment's running text. */
    const push = async (s: Segment, final: boolean): Promise<string> => {
      s.sid ??= (await post("/api/transcribe/stream", "")).id!;
      const fresh = s.chunks.slice(s.sent);
      s.sent = s.chunks.length;
      // PCM16 at 24 kHz is what Realtime takes: the WAV encoder resamples, its 44-byte header is dropped.
      const body = encodeWav(join(fresh), ctx.sampleRate, 24000).slice(44);
      return (await post(`/api/transcribe/stream/${s.sid}${final ? "?final=1" : ""}`, body as BodyInit)).text ?? "";
    };
    /** The segment's definitive text; `?final=1` answers on OpenAI's end-of-segment event. */
    const settle = async (s: Segment): Promise<string> => {
      if (openai) {
        try {
          return await push(s, true);
        } catch {
          fallback();
        }
      }
      return engines.local ? transcribe(wav(s), true).catch(() => s.partial) : s.partial;
    };
    // The grey goes first, so the field is back on the caller's value when the text lands.
    const commit = (text: string, last: boolean) => {
      flushSync(() => {
        setPartial("");
        if (last) setState("idle");
      });
      if (text) onFinalRef.current(text);
    };
    const cut = () => {
      const s = seg;
      seg = segment();
      cuts++;
      inflight = inflight.then(() => settle(s)).then((text) => commit(text, false));
    };
    const step = () => {
      const s = seg;
      if (!worth(s)) return;
      inflight = inflight.then(() => {
        if (openai) return push(s, false).then((text) => show(s, text), fallback);
        return transcribe(wav(s), false).then((text) => show(s, text), () => {});
      });
    };
    node.onaudioprocess = (e) => {
      if (!recording) return;
      const chunk = new Float32Array(e.inputBuffer.getChannelData(0));
      seg.chunks.push(chunk);
      const { voice, event } = detect(rms(chunk), (chunk.length / ctx.sampleRate) * 1000);
      seg.voiced ||= voice;
      if (event === "stop") stopRef.current?.();
      else if (event === "pause") cut();
    };
    ctx.createMediaStreamSource(stream).connect(node);
    node.connect(ctx.destination);
    // One calculation at a time: a tick is skipped while the previous one is still running.
    let pending = false;
    const timer = setInterval(() => {
      if (pending) return;
      pending = true;
      step();
      void inflight.finally(() => (pending = false));
    }, engines.openai ? STREAM_TICK_MS : TICK_MS);
    setPartial("");
    setState("recording");
    navigator.vibrate?.(30); // felt only once the mic really records
    stopRef.current = () => {
      stopRef.current = null;
      recording = false;
      navigator.vibrate?.(12);
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      node.disconnect();
      void ctx.close();
      setState("finalizing");
      const s = seg;
      doneRef.current = inflight.then(() => (worth(s) ? settle(s) : "")).then((text) => commit(text, true));
    };
  }, [t]);

  const toggle = useCallback(() => {
    if (stopRef.current) return stopRef.current();
    // A second start would leave the first recording with no stop: open for good, and its silence cutting every later one.
    if (startingRef.current) return;
    startingRef.current = true;
    void start().finally(() => (startingRef.current = false));
  }, [start]);
  /** Stops if recording; resolves once every piece has reached `onFinal`. */
  const stop = useCallback(() => (stopRef.current?.(), doneRef.current), []);
  return { available, state, partial, toggle, stop };
}
