// Dictation: `GET /api/transcribe` says whether it is available, `POST /api/transcribe[?final=1]` turns a
// 16 kHz mono WAV body into text. The browser records PCM and re-sends the whole buffer every ~1.5 s
// (provisional text), then once more with `final=1`: stateless, so no session to track or expire.
// 100 % local: whisper.cpp's `whisper-cli`, run as argv (never a shell — ADR 0065), no network.
// A second engine (OpenAI streaming, next card) is one more `Transcriber`.

import { existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";

export interface Transcriber {
  id: string;
  available(): boolean;
  transcribe(wav: Uint8Array): Promise<string>;
}

const BINARIES = ["whisper-cli", "whisper-cpp"];
const MODEL_DIRS = [join(homedir(), ".local/share/collie-board/models"), join(homedir(), ".local/share/loquivox/models")];
const PROMPT = "git, pull request, merge, lot, carte, Collie";
const MAX_WAV_BYTES = 32 * 1024 * 1024; // ~16 min of 16 kHz mono
const WHISPER_TIMEOUT_MS = 120_000;

/** The models the operator can fetch (sizes in MB, approximate), best first: the first one present is used. */
export const MODELS = [
  { name: "large-v3-turbo", mb: 1620 },
  { name: "small", mb: 488 },
  { name: "base", mb: 148 },
  { name: "tiny", mb: 78 },
];
const OWN_DIR = MODEL_DIRS[0]!;
const modelUrl = (name: string) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${name}.bin`;
const modelPath = (name: string) => MODEL_DIRS.map((d) => join(d, `ggml-${name}.bin`)).find((p) => existsSync(p)) ?? null;

/** The model in use: `COLLIE_BOARD_WHISPER_MODEL` when set, else the best one present. Never a path. */
export function findModel(name = process.env.COLLIE_BOARD_WHISPER_MODEL): string | null {
  if (name) return /^[\w.-]+$/.test(name) ? modelPath(name) : null;
  for (const m of MODELS) {
    const p = modelPath(m.name);
    if (p) return p;
  }
  return null;
}

// Downloads in flight (memory only): name → bytes received / total. The only outbound request of the
// feature, and only on the operator's tap (ADR 0065).
const downloads = new Map<string, { got: number; total: number }>();

async function download(name: string): Promise<void> {
  const state = { got: 0, total: 0 };
  downloads.set(name, state);
  const part = join(OWN_DIR, `ggml-${name}.bin.part`);
  try {
    await mkdir(OWN_DIR, { recursive: true });
    const res = await fetch(modelUrl(name));
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    state.total = Number(res.headers.get("content-length")) || 0;
    const sink = Bun.file(part).writer();
    const reader = res.body.getReader();
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      sink.write(r.value);
      state.got += r.value.length;
    }
    await sink.end();
    await rename(part, join(OWN_DIR, `ggml-${name}.bin`));
  } catch {
    await rm(part, { force: true });
  } finally {
    downloads.delete(name);
  }
}

export function modelList() {
  return MODELS.map((m) => {
    const p = modelPath(m.name);
    const d = downloads.get(m.name);
    return { name: m.name, mb: m.mb, present: !!p, bytes: p ? statSync(p).size : 0, deletable: !!p && p.startsWith(OWN_DIR), downloading: !!d, progress: d && d.total ? d.got / d.total : null };
  });
}

/** Drop whisper's non-speech markers (`[BLANK_AUDIO]`, `[MUSIC]`…) and collapse whitespace. */
export function cleanTranscript(raw: string): string {
  return raw.replace(/\[[A-Z_ ]+\]/g, "").replace(/\s+/g, " ").trim();
}

export const whisperCpp: Transcriber = {
  id: "whisper.cpp",
  available: () => !!BINARIES.some((b) => Bun.which(b)) && !!findModel(),
  async transcribe(wav) {
    const bin = BINARIES.map((b) => Bun.which(b)).find(Boolean);
    const model = findModel();
    if (!bin || !model) throw new Error("whisper.cpp unavailable");
    const dir = await mkdtemp(join(tmpdir(), "collie-dictee-"));
    try {
      const file = join(dir, "in.wav");
      await writeFile(file, wav);
      const proc = Bun.spawn([bin, "-m", model, "-f", file, "-l", "auto", "-nt", "-np", "--prompt", PROMPT], {
        stdout: "pipe",
        stderr: "ignore",
        timeout: WHISPER_TIMEOUT_MS,
      });
      const out = await new Response(proc.stdout).text();
      if ((await proc.exited) !== 0) throw new Error("whisper-cli failed");
      return cleanTranscript(out);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
};

// One whisper run at a time: a slow tick must not stack CPU-bound processes.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};

export async function handleTranscribeRoute(
  pathname: string,
  req: Request,
  ctx: Pick<BoardContext, "guard" | "json" | "text">,
  engine: Transcriber = whisperCpp,
): Promise<Response | null> {
  if (pathname.startsWith("/api/transcribe/models")) return handleModels(pathname, req, ctx);
  if (pathname !== "/api/transcribe") return null;
  if (req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    return ctx.json({ available: engine.available(), engine: engine.id });
  }
  if (req.method !== "POST") return null;
  const denied = ctx.guard("write"); // it spends CPU: same level as typing into a pane
  if (denied) return denied;
  if (!engine.available()) return ctx.text("dictation unavailable", 503);
  const wav = new Uint8Array(await req.arrayBuffer());
  if (wav.length < 44 || wav.length > MAX_WAV_BYTES) return ctx.text("bad audio", 400);
  try {
    return ctx.json({ text: await serial(() => engine.transcribe(wav)) });
  } catch {
    return ctx.text("transcription failed", 500);
  }
}

async function handleModels(pathname: string, req: Request, ctx: Pick<BoardContext, "guard" | "json" | "text">): Promise<Response | null> {
  if (pathname === "/api/transcribe/models" && req.method === "GET") {
    const denied = ctx.guard("read");
    return denied ?? ctx.json({ models: modelList() });
  }
  const action = pathname.replace("/api/transcribe/models/", "");
  if (req.method !== "POST" || (action !== "download" && action !== "delete")) return null;
  const denied = ctx.guard("write");
  if (denied) return denied;
  if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the dictation model is the operator's setting — an agent pane may not change it", 403);
  const name = ((await req.json().catch(() => ({}))) as { name?: unknown }).name;
  const model = MODELS.find((m) => m.name === name);
  if (!model) return ctx.text("unknown model", 400);
  if (action === "download") {
    if (modelPath(model.name) || downloads.has(model.name)) return ctx.text("already present or downloading", 409);
    void download(model.name);
    return ctx.json({ ok: true }, 202);
  }
  // Only the board's own copy: a model borrowed from loquivox is not ours to remove.
  if (downloads.has(model.name)) return ctx.text("downloading", 409);
  await rm(join(OWN_DIR, `ggml-${model.name}.bin`), { force: true });
  return ctx.json({ ok: true });
}
