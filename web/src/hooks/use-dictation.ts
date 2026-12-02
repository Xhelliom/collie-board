import { useCallback, useEffect, useRef, useState } from "react";

import { flushSync } from "react-dom";

import { encodeWav } from "@/lib/wav";

const TICK_MS = 1500;

// Asked once per page load: the bridge answers whether whisper-cli + the model are there.
let availability: Promise<boolean> | null = null;
const checkAvailable = () =>
  (availability ??= fetch("/api/transcribe")
    .then((r) => (r.ok ? r.json() : { available: false }))
    .then((j: { available?: boolean }) => !!j.available && !!navigator.mediaDevices?.getUserMedia)
    .catch(() => false));

async function transcribe(wav: Uint8Array, final: boolean): Promise<string> {
  const res = await fetch(`/api/transcribe${final ? "?final=1" : ""}`, { method: "POST", headers: { "content-type": "audio/wav" }, body: wav as BodyInit });
  if (!res.ok) throw new Error(String(res.status));
  return ((await res.json()) as { text: string }).text;
}

export type DictationState = "idle" | "recording" | "finalizing";

/** Tap to record, tap again to stop. `partial` is the provisional text; `onFinal` gets the final one. */
export function useDictation(onFinal: (text: string) => void) {
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<DictationState>("idle");
  const [partial, setPartial] = useState("");
  const stopRef = useRef<(() => void) | null>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;

  useEffect(() => {
    let live = true;
    void checkAvailable().then((a) => live && setAvailable(a));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => () => stopRef.current?.(), []);

  const start = useCallback(async () => {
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
    let busy = false;
    let recording = true;
    const timer = setInterval(() => {
      if (busy || !chunks.length) return; // one calculation at a time: skip this tick
      busy = true;
      transcribe(wav(), false)
        .then((t) => recording && setPartial(t))
        .catch(() => {})
        .finally(() => (busy = false));
    }, TICK_MS);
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
      transcribe(wav(), true).then(done, () => done(""));
    };
  }, []);

  const toggle = useCallback(() => (stopRef.current ? stopRef.current() : void start()), [start]);
  return { available, state, partial, toggle };
}
