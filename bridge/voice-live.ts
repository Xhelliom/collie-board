// Live voice with the project's orchestrator (ADR 0067). The voice is OpenAI GPT-Live (/v1/live, not
// /v1/realtime); the orchestrator thinks. The bridge relays the browser's SDP offer with the key — the
// key never reaches the browser, GPT-Live has no ephemeral token — then the browser's audio goes
// straight to OpenAI over WebRTC. A delegation comes back here as text, is typed into the orchestrator's
// pane marked [vocal], and the orchestrator's short answer waits here until the browser's poll tick takes
// it to the voice (session.commentary.append). Replies are session state: memory only, never persisted.

import { basename } from "node:path";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { promptAndConfirm } from "./cards.ts";
import { findOrchestrator } from "./orchestrator.ts";
import { repoRootOf } from "./orchestrator-routes.ts";
import { repoPathOf } from "./paths.ts";
import { openAiSpeech } from "./transcribe-openai.ts";
import { capMessage, remainingSeconds, voiceCalls, WARN_MS } from "./voice-calls.ts";

type Ctx = Pick<BoardContext, "guard" | "json" | "text" | "cfg" | "engine" | "herdr" | "db">;
type Send = (herdr: BoardContext["herdr"], pane: string, text: string) => Promise<boolean>;

const LIVE_URL = "https://api.openai.com/v1/live/sessions";
const model = () => process.env.COLLIE_BOARD_OPENAI_LIVE_MODEL || "gpt-live-1.1";
/** One append is capped at 500 tokens by GPT-Live; ~4 characters a token in French. */
const MAX_TEXT = 2000;
const MAX_SDP = 64 * 1024;
const KEPT = 20;
export const VOCAL_MARK = "[vocal]";

export function liveSessionBody(repo: string, sdp: string) {
  const name = basename(repo);
  return {
    session: {
      model: model(),
      instructions:
        `Tu es la voix de l'orchestrateur de ${name}. Tu parles français, avec des réponses courtes et naturelles. ` +
        "Tu ne sais rien du projet par toi-même : pour toute question sur le projet ou toute action, délègue, puis dis la réponse qu'on te transmet, en la reformulant brièvement. " +
        "Ne lis jamais d'identifiant, de chemin ni de code.",
      audio: { output: { voice: "marin" } },
      delegation: { type: "client" },
      // Standby after 20 s of silence, woken by speech: standby bills less than half (voice-calls.ts).
      wake_policy: { type: "speech" },
      idle_timeout_s: 20,
    },
    transport: { type: "webrtc", sdp },
  };
}

interface Reply {
  seq: number;
  say: string;
  thinking: string;
}
const replies = new Map<string, Reply[]>();
let seq = 0;

const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_TEXT) : "");
const bodyOf = async (req: Request) => ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

export async function handleVoiceRoute(pathname: string, req: Request, ctx: Ctx, send: Send = (h, p, t) => promptAndConfirm(h, p, t), calls = voiceCalls): Promise<Response | null> {
  if (!pathname.startsWith("/api/voice/")) return null;

  if (pathname === "/api/voice/replies") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const q = new URL(req.url).searchParams;
    const repo = repoRootOf(q.get("repo"));
    if (!repo) return ctx.text("repo must be the root of a repository", 400);
    const list = replies.get(repo) ?? [];
    const after = q.get("after");
    const ended = calls.ended(q.get("call") ?? "");
    // No cursor: the call just started — what was said before it is not for this call.
    return ctx.json({ cursor: list.at(-1)?.seq ?? seq, replies: after === null ? [] : list.filter((r) => r.seq > Number(after)), ...(ended && { ended }) });
  }

  if (req.method !== "POST") return null;
  const denied = ctx.guard("write"); // a call spends the operator's quota, an ask types into a pane
  if (denied) return denied;
  const b = await bodyOf(req);

  if (pathname === "/api/voice/reply") {
    // Only the orchestrator its own pane header names may speak, and only for its own repo.
    const pane = req.headers.get(PANE_HEADER)?.trim();
    const snap = ctx.engine.current();
    const me = pane && snap.bridge !== "disconnected" ? snap.agents.find((a) => a.paneId === pane) : undefined;
    if (!me?.cwd || findOrchestrator(snap, me.cwd) !== pane) return ctx.text("only a project's orchestrator answers the voice", 403);
    const say = str(b.say);
    if (!say) return ctx.text("say required", 400);
    const repo = repoPathOf(me.cwd) ?? me.cwd;
    replies.set(repo, [...(replies.get(repo) ?? []), { seq: ++seq, say, thinking: str(b.thinking) }].slice(-KEPT));
    return ctx.json({ ok: true });
  }

  if (pathname === "/api/voice/hangup") {
    calls.hangUp(str(b.call));
    return ctx.json({ ok: true });
  }

  const repo = repoRootOf(b.repo);
  if (!repo) return ctx.text("repo must be the root of a repository", 400);

  if (pathname === "/api/voice/session") {
    const { key, liveCapMin } = await openAiSpeech(ctx);
    if (!key) return ctx.text("clé OpenAI non configurée : ajoutez-la dans Réglages › Dictée", 503);
    const sdp = typeof b.sdp === "string" ? b.sdp : "";
    if (!sdp || sdp.length > MAX_SDP) return ctx.text("sdp required", 400);
    if (remainingSeconds(ctx.db, liveCapMin, calls.now(), calls) * 1000 <= WARN_MS) return ctx.text(capMessage(liveCapMin), 429);
    const upstream = await fetch(LIVE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(liveSessionBody(repo, sdp)),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const made = upstream?.ok ? ((await upstream.json().catch(() => null)) as { session?: { id?: string }; transport?: { sdp?: string } } | null) : null;
    const id = made?.session?.id;
    const answer = made?.transport?.sdp;
    if (!id || !answer) return ctx.text(`openai failed${upstream ? ` (${upstream.status})` : ""}`, 502);
    if (!(await calls.open({ id, repo, key, db: ctx.db, capMin: liveCapMin }))) return ctx.text("openai failed (sideband)", 502);
    return ctx.json({ sdp: answer, call: id });
  }

  if (pathname === "/api/voice/ask") {
    const text = str(b.text);
    if (!text) return ctx.text("text required", 400);
    const snap = ctx.engine.current();
    const pane = snap.bridge === "disconnected" ? null : findOrchestrator(snap, repo);
    if (!pane) return ctx.text("pas d'orchestrateur ouvert pour ce projet", 409);
    const ok = await send(ctx.herdr, pane, `${VOCAL_MARK} ${text}`);
    return ok ? ctx.json({ ok: true }) : ctx.text("the orchestrator did not take the message", 502);
  }
  return null;
}
