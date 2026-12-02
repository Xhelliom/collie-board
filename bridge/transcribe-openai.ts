// Dictation engine #2: OpenAI Realtime transcription, streamed. The bridge is the only one to hold the
// key and to speak to OpenAI (the browser's CSP `connect-src 'self'` stays): the browser POSTs PCM chunks
// here and reads back the running text. Off by default — it spends the operator's quota — and the key is
// write-only: stored 0600 in the state dir, never in a response (ADR 0065).

import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { DEFAULT_CAP_MIN } from "./voice-calls.ts";

type Ctx = Pick<BoardContext, "guard" | "json" | "text" | "cfg">;
const URL_ = "wss://api.openai.com/v1/realtime?intent=transcription";
const model = () => process.env.COLLIE_BOARD_OPENAI_TRANSCRIBE_MODEL || "gpt-live-transcribe";
const MAX_CHUNK = 1024 * 1024;
const COMMIT_WAIT_MS = 8000;
const IDLE_MS = 5 * 60_000;
export const VOICES = ["marin", "cedar", "coral", "sage", "ash", "nova"];

/** GPT-Live's own catalogue (live-conversations guide, 2026-12-02), French first. `lang`: how the voice speaks; marin, the default, is undocumented. */
export const LIVE_VOICES: { id: string; lang?: string }[] = [
  ["brise", "fr"], ["sillage", "fr"], ["marin"],
  ["pearl", "en-AU"], ["quartz", "en-AU"], ["ripple", "en-AU"], ["halo", "en-GB"], ["vesper", "en-GB"], ["willow", "en-IE"], ["stone", "en-IE"],
  ["gleam", "en-US"], ["meridian", "en-US"], ["delta", "en-US"], ["cinder", "en-US"], ["beacon", "en-PH"], ["bossa", "pt-BR"], ["tempo", "pt-BR"],
  ["calandria", "es-AR"], ["compas", "es-AR"], ["hornero", "es-AR"], ["luciernaga", "es-MX"], ["destello", "es-MX"],
  ["nuri", "de"], ["juni", "de"], ["flitz", "de"], ["nira", "hi"], ["harema", "ja"], ["shida", "ja"], ["noeul", "ko"],
].map(([id, lang]) => ({ id: id!, ...(lang && { lang }) }));
export const isLiveVoice = (v: unknown): v is string => LIVE_VOICES.some((x) => x.id === v);

interface Settings {
  enabled?: boolean;
  key?: string;
  voice?: string;
  liveVoice?: string;
  /** Minutes of live call allowed per day (voice-calls.ts). */
  liveCapMin?: number;
}
const file = (ctx: Ctx) => join(ctx.cfg.stateDir, "openai-dictation.json");
async function load(ctx: Ctx): Promise<Settings> {
  try {
    return JSON.parse(await readFile(file(ctx), "utf8")) as Settings;
  } catch {
    return {};
  }
}
async function save(ctx: Ctx, s: Settings): Promise<void> {
  await writeFile(file(ctx), JSON.stringify(s), { mode: 0o600 });
  await chmod(file(ctx), 0o600); // writeFile's mode only applies on creation
}
/** The stored key, else `OPENAI_API_KEY` from the service env. Never leaves this module. */
const keyOf = (s: Settings) => s.key || process.env.OPENAI_API_KEY || "";

/** The key for the other OpenAI relays (bridge/speech.ts) — same store, same write-only rule. */
export const openAiSpeech = async (ctx: Ctx) => {
  const s = await load(ctx);
  return { key: keyOf(s), enabled: !!s.enabled, voice: voiceOf(s), liveVoice: liveVoiceOf(s), liveCapMin: capOf(s) };
};
const liveVoiceOf = (s: Settings) => (isLiveVoice(s.liveVoice) ? s.liveVoice : "marin");
const voiceOf = (s: Settings) => (VOICES.includes(s.voice ?? "") ? s.voice! : VOICES[0]!);
const capOf = (s: Settings) => s.liveCapMin ?? DEFAULT_CAP_MIN;
// Booleans only about the key: whether one exists, never what it is.
const view = (s: Settings) => ({ enabled: !!s.enabled, keyConfigured: !!keyOf(s), ready: !!s.enabled && !!keyOf(s), voice: voiceOf(s), voices: VOICES, liveVoice: liveVoiceOf(s), liveVoices: LIVE_VOICES, liveCapMin: capOf(s) });

interface Session {
  ws: WebSocket;
  ready: Promise<void>;
  interim: string;
  final: string | null;
  error: string | null;
  finished: Promise<void>;
  idle: ReturnType<typeof setTimeout>;
}
const sessions = new Map<string, Session>();

function end(id: string) {
  const s = sessions.get(id);
  if (!s) return;
  clearTimeout(s.idle);
  sessions.delete(id);
  try {
    s.ws.close();
  } catch {}
}

function open(id: string, key: string): Session {
  const ws = new WebSocket(URL_, { headers: { Authorization: `Bearer ${key}` } } as never);
  let settle!: () => void;
  const finished = new Promise<void>((r) => (settle = r));
  const s: Session = { ws, interim: "", final: null, error: null, finished, ready: null as never, idle: setTimeout(() => end(id), IDLE_MS) };
  s.ready = new Promise<void>((resolve, reject) => {
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "session.update",
          session: {
            type: "transcription",
            audio: { input: { format: { type: "audio/pcm", rate: 24000 }, transcription: { model: model() }, turn_detection: null } },
          },
        }),
      );
      resolve();
    };
    ws.onerror = () => {
      s.error ??= "connection";
      reject(new Error("connection"));
      settle();
    };
  });
  s.ready.catch(() => {});
  ws.onclose = () => {
    s.error ??= s.final === null ? "closed" : null;
    settle();
  };
  ws.onmessage = (e) => {
    let ev: { type?: string; delta?: string; transcript?: string; error?: { message?: string } };
    try {
      ev = JSON.parse(String(e.data));
    } catch {
      return;
    }
    if (ev.type?.endsWith("input_audio_transcription.delta")) s.interim += ev.delta ?? "";
    else if (ev.type?.endsWith("input_audio_transcription.completed")) {
      s.final = (ev.transcript ?? s.interim).trim();
      settle();
    } else if (ev.type === "error" || ev.type?.endsWith("input_audio_transcription.failed")) {
      s.error ??= ev.error?.message ?? "error";
      settle();
    }
  };
  return s;
}

export async function handleOpenAiRoute(pathname: string, req: Request, ctx: Ctx): Promise<Response | null> {
  if (pathname === "/api/transcribe/openai") {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      const s = await load(ctx);
      return ctx.json(view(s));
    }
    if (req.method !== "POST") return null;
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the OpenAI dictation key is the operator's setting — an agent pane may not change it", 403);
    const body = (await req.json().catch(() => ({}))) as { enabled?: unknown; key?: unknown; voice?: unknown; liveVoice?: unknown; liveCapMin?: unknown };
    const s = await load(ctx);
    if (typeof body.enabled === "boolean") s.enabled = body.enabled;
    if (body.key === null || body.key === "") delete s.key;
    else if (typeof body.key === "string") {
      if (!/^[\w-]{8,300}$/.test(body.key.trim())) return ctx.text("bad key", 400);
      s.key = body.key.trim();
    }
    if (body.voice !== undefined) {
      if (typeof body.voice !== "string" || !VOICES.includes(body.voice)) return ctx.text("bad voice", 400);
      s.voice = body.voice;
    }
    if (body.liveVoice !== undefined) {
      if (!isLiveVoice(body.liveVoice)) return ctx.text("bad liveVoice", 400);
      s.liveVoice = body.liveVoice;
    }
    if (body.liveCapMin !== undefined) {
      const n = body.liveCapMin;
      if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 1440) return ctx.text("bad liveCapMin", 400);
      s.liveCapMin = n;
    }
    await save(ctx, s);
    return ctx.json(view(s));
  }

  if (pathname !== "/api/transcribe/stream" && !pathname.startsWith("/api/transcribe/stream/")) return null;
  if (req.method !== "POST") return null;
  const denied = ctx.guard("write"); // it spends the operator's quota: typing-into-a-pane level
  if (denied) return denied;
  const settings = await load(ctx);
  const key = keyOf(settings);
  if (!settings.enabled || !key) return ctx.text("openai dictation off", 503);

  if (pathname === "/api/transcribe/stream") {
    const id = crypto.randomUUID();
    const s = open(id, key);
    sessions.set(id, s);
    try {
      await s.ready;
    } catch {
      end(id);
      return ctx.text("openai unreachable", 502);
    }
    return ctx.json({ id });
  }

  const id = pathname.slice("/api/transcribe/stream/".length);
  const s = sessions.get(id);
  if (!s) return ctx.text("no such session", 404);
  const pcm = new Uint8Array(await req.arrayBuffer());
  if (pcm.length > MAX_CHUNK) return ctx.text("chunk too big", 400);
  clearTimeout(s.idle);
  s.idle = setTimeout(() => end(id), IDLE_MS);
  const fail = () => (end(id), ctx.text("openai failed", 502));
  if (s.error || s.ws.readyState !== WebSocket.OPEN) return fail();
  if (pcm.length) s.ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: Buffer.from(pcm).toString("base64") }));
  if (new URL(req.url).searchParams.get("final") !== "1") return ctx.json({ text: s.interim.trim() });
  s.ws.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
  await Promise.race([s.finished, new Promise((r) => setTimeout(r, COMMIT_WAIT_MS))]);
  const text = s.final ?? s.interim.trim();
  const error = s.error && s.final === null && !text;
  end(id);
  return error ? ctx.text("openai failed", 502) : ctx.json({ text });
}
