// « Écouter » in Settings → Dictation: a fixed French sentence per voice. GPT-Live has no sample to
// download, so the bridge opens a short WebSocket session of its own, has the voice say the sentence and
// hangs up; the read-aloud voices come from the TTS endpoint. Either way the PCM is kept in the state dir:
// a voice is paid for once.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BoardContext } from "./board-routes.ts";
import { TTS_INSTRUCTIONS, ttsModel } from "./speech.ts";
import { isLiveVoice, openAiSpeech, VOICES } from "./transcribe-openai.ts";
import type { Sock } from "./voice-calls.ts";

type Ctx = Pick<BoardContext, "guard" | "json" | "text" | "cfg">;

export const SAMPLE = "Bonjour, je suis la voix de ton orchestrateur.";
const LIVE_WS = "wss://api.openai.com/v1/live/sessions";
const RATE = 24_000;

const REAL = {
  connect: (url: string, key: string) => new WebSocket(url, { headers: { Authorization: `Bearer ${key}` } } as never) as unknown as Sock,
  /** GPT-Live expects its input audio to keep running, silence included. */
  tickMs: 100,
  /** No audible output for this long after speech: the sentence is over (there is no output-done event). */
  quietMs: 1500,
  capMs: 20_000,
};
type Deps = typeof REAL;

/** Cuts the silence around the speech, keeping 0.1 s each side. PCM16 mono. */
function trim(pcm: Buffer): Buffer {
  const loud = (i: number) => Math.abs(pcm.readInt16LE(i)) > 500;
  let a = 0;
  let b = (pcm.length & ~1) - 2;
  while (a < b && !loud(a)) a += 2;
  while (b > a && !loud(b)) b -= 2;
  const pad = RATE * 0.1 * 2;
  return pcm.subarray(Math.max(0, a - pad), Math.min(pcm.length, b + 2 + pad));
}

/** One GPT-Live session that says SAMPLE; null unless its transcript shows the whole sentence was said. */
function liveSample(key: string, voice: string, deps: Deps): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const sock = deps.connect(LIVE_WS, key);
    const chunks: Buffer[] = [];
    let heard = "";
    let lastLoud = 0;
    let done = false;
    let tick: ReturnType<typeof setInterval> | undefined;
    const send = (ev: object) => {
      try {
        sock.send(JSON.stringify(ev));
      } catch {}
    };
    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(tick);
      clearTimeout(cap);
      send({ type: "session.close" }); // ends the billing; `session.closed` then releases the socket
      const release = setTimeout(() => sock.close(), 5000);
      sock.onmessage = (e) => {
        if (String(e.data).includes('"session.closed"')) (clearTimeout(release), sock.close());
      };
      sock.onclose = () => clearTimeout(release);
      // The last word of SAMPLE: a cut or improvised take is not kept for ever.
      resolve(lastLoud && /orchestrateur/i.test(heard) ? trim(Buffer.concat(chunks)) : null);
    };
    const cap = setTimeout(finish, deps.capMs);
    sock.onopen = () =>
      send({
        type: "session.start",
        session: {
          model: process.env.COLLIE_BOARD_OPENAI_LIVE_MODEL || "gpt-live-1.1",
          instructions: "Tu enregistres un extrait de ta voix, en français. Tu ne dis que la phrase demandée, puis tu te tais.",
          audio: { format: { type: "audio/pcm", rate: RATE }, output: { voice } },
          delegation: { type: "client" },
        },
      });
    sock.onerror = sock.onclose = finish;
    sock.onmessage = (e) => {
      let ev: { type?: string; delta?: string };
      try {
        ev = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (ev.type === "session.started") {
        send({ type: "session.instructions.append", event_id: "sample", delegation_id: null, content: `Dis immédiatement, exactement et en entier, cette phrase, sans rien ajouter : « ${SAMPLE} »` });
        const silence = Buffer.alloc((RATE * 2 * deps.tickMs) / 1000).toString("base64");
        tick = setInterval(() => {
          if (lastLoud && Date.now() - lastLoud >= deps.quietMs) return finish();
          send({ type: "session.input_audio.append", audio: silence });
        }, deps.tickMs);
      } else if (ev.type === "session.output_audio.delta" && ev.delta) {
        const pcm = Buffer.from(ev.delta, "base64");
        chunks.push(pcm);
        for (let i = 0; i + 1 < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) > 500) return void (lastLoud = Date.now());
      } else if (ev.type === "session.output_transcript.delta") heard += ev.delta ?? "";
      else if (ev.type === "error" || ev.type === "session.closed") finish();
    };
  });
}

async function ttsSample(key: string, voice: string): Promise<Buffer | null> {
  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: ttsModel(), voice, instructions: TTS_INSTRUCTIONS, input: SAMPLE, response_format: "pcm" }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  const pcm = res?.ok ? Buffer.from(await res.arrayBuffer().catch(() => new ArrayBuffer(0))) : null;
  return pcm?.length ? pcm : null;
}

/** One generation per file at a time: a second tap waits for the first instead of paying again. */
const making = new Map<string, Promise<Buffer | null>>();

async function sample(file: string, make: () => Promise<Buffer | null>): Promise<Buffer | null> {
  const cached = await readFile(file).catch(() => null);
  if (cached) return cached;
  let p = making.get(file);
  if (!p) {
    p = make()
      .then(async (pcm) => {
        if (!pcm) return null;
        await mkdir(join(file, ".."), { recursive: true });
        await writeFile(`${file}.tmp`, pcm);
        await rename(`${file}.tmp`, file);
        return pcm;
      })
      .finally(() => making.delete(file));
    making.set(file, p);
  }
  return p;
}

export async function handleVoicePreview(pathname: string, req: Request, ctx: Ctx, deps: Partial<Deps> = {}): Promise<Response | null> {
  if (pathname !== "/api/voice/preview" || req.method !== "POST") return null;
  const denied = ctx.guard("write"); // a first listen spends the operator's quota
  if (denied) return denied;
  const b = ((await req.json().catch(() => null)) ?? {}) as { kind?: unknown; voice?: unknown };
  const { kind, voice } = b;
  // The catalogue check is also what keeps the file name ours.
  if (typeof voice !== "string" || !(kind === "live" ? isLiveVoice(voice) : kind === "tts" && VOICES.includes(voice))) return ctx.text("bad voice", 400);
  const { key } = await openAiSpeech(ctx);
  if (!key) return ctx.text("openai key not configured", 503);
  // shortcut: these seconds are outside the day's call cap — bounded by one generation per voice.
  const pcm = await sample(join(ctx.cfg.stateDir, "voice-previews", `${kind}-${voice}.pcm`), () => (kind === "live" ? liveSample(key, voice, { ...REAL, ...deps }) : ttsSample(key, voice)));
  if (!pcm) return ctx.text("openai failed", 502);
  return new Response(new Uint8Array(pcm), { headers: { "content-type": `audio/pcm;rate=${RATE}`, "cache-control": "no-store" } });
}
