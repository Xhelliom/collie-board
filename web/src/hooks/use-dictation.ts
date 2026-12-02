import { useCallback, useEffect, useRef, useState } from "react";

import { flushSync } from "react-dom";
import { toast } from "sonner";

import { useT } from "@/i18n";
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

/** Tap to record, tap again to stop. `partial` is the provisional text; `onFinal` gets the final one. */
export function useDictation(onFinal: (text: string) => void) {
  const t = useT();
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<DictationState>("idle");
  const [partial, setPartial] = useState("");
  const stopRef = useRef<(() => void) | null>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  useEffect(() => {
    let live = true;
    void probe().then((a) => live && setAvailable(canRecord() && (a.local || a.openai)));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => () => stopRef.current?.(), []);

  const start = useCallback(async () => {
    const engines = await probe();
    if (!engines.local && !engines.openai) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return; // permission refused: nothing to dictate
    }
    // shortcut: ScriptProcessorNode (deprecated, still everywhere), no AudioWorklet file; swap if browsers drop it.
    const ctx = new AudioContext({ sampleRate: 16000 });
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    node.onaudioprocess = (e) => void chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    ctx.createMediaStreamSource(stream).connect(node);
    node.connect(ctx.destination);
    const wav = () => {
      const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
      let o = 0;
      for (const c of chunks) {
        all.set(c, o);
        o += c.length;
      }
      return encodeWav(all, ctx.sampleRate);
    };
    // `openai`: streamed through the bridge. Any failure drops to the local engine, which still has every
    // chunk, so nothing said is lost — only the first words of grey text are late.
    let openai = engines.openai;
    let sid: string | null = null;
    let sent = 0;
    let recording = true;
    let inflight: Promise<unknown> = Promise.resolve();
    const fallback = () => {
      openai = false;
      sid = null;
      if (recording) setPartial("");
      toast.message(t("dictation.fallback"));
    };
    /** Sends what was said since the last push; resolves to the running text. */
    const push = async (final: boolean): Promise<string> => {
      sid ??= (await post("/api/transcribe/stream", "")).id!;
      const fresh = chunks.slice(sent);
      sent = chunks.length;
      const all = new Float32Array(fresh.reduce((n, c) => n + c.length, 0));
      let o = 0;
      for (const c of fresh) {
        all.set(c, o);
        o += c.length;
      }
      // PCM16 at 24 kHz is what Realtime takes: the WAV encoder resamples, its 44-byte header is dropped.
      const body = encodeWav(all, ctx.sampleRate, 24000).slice(44);
      return (await post(`/api/transcribe/stream/${sid}${final ? "?final=1" : ""}`, body as BodyInit)).text ?? "";
    };
    const step = () => {
      if (!chunks.length) return;
      if (openai) {
        inflight = inflight.then(() =>
          openai
            ? push(false).then((t) => recording && setPartial(t), fallback)
            : undefined,
        );
      } else {
        const wavNow = wav();
        inflight = inflight.then(() => transcribe(wavNow, false).then((t) => recording && !openai && setPartial(t), () => {}));
      }
    };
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
    stopRef.current = () => {
      stopRef.current = null;
      recording = false;
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      node.disconnect();
      void ctx.close();
      setState("finalizing");
      const done = (text: string) => {
        // Leave dictation mode first, so the field is back on the caller's value when the text lands.
        flushSync(() => {
          setPartial("");
          setState("idle");
        });
        if (text) onFinalRef.current(text);
      };
      const local = () => (engines.local ? transcribe(wav(), true).then(done, () => done("")) : done(""));
      void inflight.then(() => (openai ? push(true).then(done, () => (fallback(), local())) : local()));
    };
  }, [t]);

  const toggle = useCallback(() => (stopRef.current ? stopRef.current() : void start()), [start]);
  return { available, state, partial, toggle };
}
