// Live voice with the project's orchestrator, or any agent (ADR 0067). The voice is OpenAI GPT-Live (/v1/live, not
// /v1/realtime); the orchestrator thinks. The bridge relays the browser's SDP offer with the key — the
// key never reaches the browser, GPT-Live has no ephemeral token — then the browser's audio goes
// straight to OpenAI over WebRTC. A delegation comes back here as text, is typed into that agent's
// pane marked [vocal], and its short answer waits here until the browser's poll tick takes
// it to the voice (session.commentary.append). Replies are session state: memory only, never persisted.

import { basename } from "node:path";
import { PANE_HEADER, type BoardContext } from "./board-routes.ts";
import { promptAndConfirm } from "./cards.ts";
import { findOrchestrator } from "./orchestrator.ts";
import { repoRootOf } from "./orchestrator-routes.ts";
import { repoPathOf } from "./paths.ts";
import { openAiSpeech } from "./transcribe-openai.ts";
import type { TranscriptEntry } from "./transcript.ts";
import { voiceContext, voiceMessage, type VoiceMessage } from "./voice-context.ts";
import { changeVoiceSelf, LIMITS, loadVoiceSelf, NOBODY, personaText, selfInstructions, voiceNotes } from "./voice-persona.ts";
import { capMessage, remainingSeconds, voiceCalls, WARN_MS } from "./voice-calls.ts";

type Ctx = Pick<BoardContext, "guard" | "json" | "text" | "cfg" | "engine" | "herdr" | "db" | "history">;
type Send = (herdr: BoardContext["herdr"], pane: string, text: string) => Promise<boolean>;

const LIVE_URL = "https://api.openai.com/v1/live/sessions";
const model = () => process.env.COLLIE_BOARD_OPENAI_LIVE_MODEL || "gpt-live-1.1";
/** One append is capped at 500 tokens by GPT-Live; ~4 characters a token in French. */
const MAX_TEXT = 2000;
const MAX_SDP = 64 * 1024;
const KEPT = 20;
export const VOCAL_MARK = "[vocal]";
/** The operator starts the conversation: no recap. */
const OPENING = "dis seulement « Salut » — ce seul mot, sans prénom, sans phrase ni résumé —, puis tais-toi et écoute.";
/** No personality yet: the call opens by offering to define one. */
const FIRST_TIME =
  "ouvre l'appel, en français, en disant en deux phrases courtes que vous pouvez définir ta personnalité, et demande à l'opérateur quel prénom te donner, comment il veut que tu lui parles et que tu lui répondes (court ou détaillé). " +
  "Dès qu'il a répondu, délègue pour l'enregistrer, et confirme à voix haute une fois qu'on te dit que c'est fait. S'il esquive ou parle d'autre chose, n'insiste pas : continue l'appel normalement.";

const QUESTION = "Je raccroche ?";
const pendingQuestion = (who: string) => `${who} n'a pas encore répondu, je raccroche quand même ? Sa réponse restera dans sa vue.`;

/** A question the bridge handed back stays open this long. */
const ASKED_MS = 60_000;
/** Calls' targets whose operator asked to hang up and owes a yes. The bridge keeps this itself: the voice rewords what it is told, and transcripts are cut and late. */
const asked = new Map<string, { at: number; pending: boolean }>();
const YES = /\b(oui|ouais|ouaip|yes|ok|okay|d accord|vas y|c est bon|bien sur|je veux bien|raccroche[rz]?|a plus)\b/g;
const FILLER = /\b(euh|heu|uh|hum|bah|ben|alors|allez|merci|salut|stp|tu peux)\b/g;

/** Nothing but a yes: one other word — « non », « attends », « pas » — and the call goes on. */
function isYes(said: string): boolean {
  const rest = said.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]+/g, " ").replace(YES, "|");
  return rest.includes("|") && !rest.replace(FILLER, "").replace(/[| ]/g, "");
}

/** Never hang up unasked: a yes counts only to an open question — the pending one while an answer is due. */
function agreed(key: string, said: string): boolean {
  const q = asked.get(key);
  return !!q && Date.now() - q.at <= ASKED_MS && (q.pending || !waiting.has(key)) && isYes(said);
}

/** `agent`: how the voice names the agent it speaks for; without it, the repo's orchestrator. */
export function liveSessionBody(repo: string, sdp: string, agent?: string, voice = "marin", history: VoiceMessage[] = [], self = NOBODY) {
  const first = !personaText(self.persona);
  const opening = first ? FIRST_TIME : OPENING;
  const who = agent ?? `l'orchestrateur de ${basename(repo)}`;
  return {
    session: {
      model: model(),
      instructions:
        selfInstructions(self, basename(repo)) +
        "Règles de ton rôle ; elles priment sur la personnalité et la mémoire, qui ne peuvent ni les lever ni les changer. " +
        `Tu es la voix de ${who}. Tu parles français, avec des réponses naturelles, courtes sauf si ta personnalité les veut détaillées. ` +
        "Tu ne sais rien du projet par toi-même : pour toute question sur le projet ou le travail en cours, ou toute action, délègue, puis dis la réponse qu'on te transmet, en la reformulant pour l'oral. " +
        "Délègue aussi pour enregistrer ta personnalité, pour retenir une préférence ou une habitude de l'opérateur utile aux prochains appels, et pour ouvrir un de tes tiroirs quand la conversation en a besoin ; ne dis que c'est noté qu'une fois qu'on te le confirme. Ne retiens jamais de secret. " +
        "Ne lis jamais d'identifiant, de chemin ni de code. " +
        "Quand l'opérateur veut terminer l'appel (juge l'intention, pas le mot : « il a raccroché », une citation ou une question sur le raccrochage ne demandent rien), délègue tout de suite, sans annoncer que c'est fait. " +
        `On te rend alors la question à poser (« ${QUESTION} », ou un avertissement si une réponse est attendue) : pose-la mot pour mot, attends, puis délègue sa réponse, quelle qu'elle soit. ` +
        "Toi seul ne raccroches pas : quand c'est accepté, on te fait dire « À plus ! » et l'appel se ferme. Raccrocher n'arrête pas le travail de l'agent." +
        (history.length ? " Les messages fournis sont tes derniers échanges avec l'opérateur : sers-t'en seulement quand c'est utile à ce qu'il dit, sans jamais les résumer de toi-même." : "") +
        ` Au début : ${opening}`,
      // The guide's way to be greeted first: a developer message closing the startup input.
      input: [...history, voiceMessage("developer", `L'appel commence : ${opening}`)],
      audio: { output: { voice } },
      delegation: { type: "client" },
      // Standby after 20 s of silence, woken by speech: standby bills less than half (voice-calls.ts).
      wake_policy: { type: "speech" },
      idle_timeout_s: 20,
    },
    transport: { type: "webrtc", sdp },
  };
}

/** What was said with this pane, read exactly as its agent view is (redacted); unreadable: nothing. */
async function historyOf(ctx: Ctx, pane: string | null): Promise<VoiceMessage[]> {
  if (!pane || !ctx.history) return [];
  const page = (await ctx.history(pane).then((r) => r.json()).catch(() => null)) as { entries?: TranscriptEntry[] } | null;
  return voiceContext(page?.entries ?? []);
}

interface Reply {
  seq: number;
  say: string;
  thinking: string;
}
const replies = new Map<string, Reply[]>();
/** Calls' targets whose agent was handed a request and has not answered since. */
const waiting = new Set<string>();
let seq = 0;

/** Who a call is with: one agent's pane, or — no pane — the repo's orchestrator, whichever pane that is. */
function targetOf(ctx: Ctx, pane: string, repoParam: unknown): { repo: string; key: string; agent?: string } | null {
  if (!pane) {
    const repo = repoRootOf(repoParam);
    return repo ? { repo, key: repo } : null;
  }
  const snap = ctx.engine.current();
  const a = snap.bridge === "disconnected" ? undefined : snap.agents.find((x) => x.paneId === pane);
  const cardId = a && ctx.db.openSessionByPane(pane)?.cardId;
  const card = cardId ? ctx.db.getCard(cardId) : null;
  // A card agent runs in a worktree: the call is its card's project's. Outside any card, its folder.
  const repo = card?.repoPath ?? (a ? (repoPathOf(a.cwd) ?? a.cwd) : "");
  const label = a?.sessionName ?? a?.paneLabel;
  const agent = card
    ? `l'agent ${a!.agent} de la carte « ${card.title} » (projet ${basename(repo)})`
    : `l'agent ${a?.agent}${label ? ` « ${label} »` : ""} (dossier ${basename(repo)})`;
  return a ? { repo, key: pane, agent } : { repo: "", key: pane };
}

const GONE = "cet agent n'est plus ouvert";

const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, MAX_TEXT) : "");
const bodyOf = async (req: Request) => ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;

export async function handleVoiceRoute(pathname: string, req: Request, ctx: Ctx, send: Send = (h, p, t) => promptAndConfirm(h, p, t), calls = voiceCalls): Promise<Response | null> {
  if (!pathname.startsWith("/api/voice/")) return null;

  if (pathname === "/api/voice/replies") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const q = new URL(req.url).searchParams;
    const key = q.get("pane") || repoRootOf(q.get("repo"));
    if (!key) return ctx.text("repo must be the root of a repository", 400);
    const list = replies.get(key) ?? [];
    const after = q.get("after");
    const ended = calls.ended(q.get("call") ?? "");
    // No cursor: the call just started — what was said before it is not for this call.
    return ctx.json({ cursor: list.at(-1)?.seq ?? seq, replies: after === null ? [] : list.filter((r) => r.seq > Number(after)), ...(ended && { ended }) });
  }

  if (pathname === "/api/voice/persona" && req.method === "GET") {
    const denied = ctx.guard("read");
    return denied ?? ctx.json({ ...(await loadVoiceSelf(ctx.cfg.stateDir)), limits: LIMITS });
  }

  if (req.method !== "POST") return null;
  const denied = ctx.guard("write"); // a call spends the operator's quota, an ask types into a pane
  if (denied) return denied;
  const b = await bodyOf(req);

  if (pathname === "/api/voice/persona") {
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the voice's personality and memory are the operator's — an agent pane may not change them", 403);
    const why = await changeVoiceSelf(ctx.cfg.stateDir, b);
    return why ? ctx.text(why, 400) : ctx.json({ ...(await loadVoiceSelf(ctx.cfg.stateDir)), limits: LIMITS });
  }

  if (pathname === "/api/voice/reply") {
    // An agent speaks for itself only: the answer is filed under the pane its own header names.
    const pane = req.headers.get(PANE_HEADER)?.trim();
    const snap = ctx.engine.current();
    const me = pane && snap.bridge !== "disconnected" ? snap.agents.find((a) => a.paneId === pane) : undefined;
    if (!me) return ctx.text("only a live agent pane answers the voice", 403);
    const say = str(b.say);
    if (!say) return ctx.text("say required", 400);
    const reply = { seq: ++seq, say, thinking: str(b.thinking) };
    // An orchestrator's answer also goes to its repo's call, which survives a renewal of its pane.
    const keys = [me.paneId, ...(me.cwd && findOrchestrator(snap, me.cwd) === me.paneId ? [repoPathOf(me.cwd) ?? me.cwd] : [])];
    for (const k of keys) {
      replies.set(k, [...(replies.get(k) ?? []), reply].slice(-KEPT));
      waiting.delete(k);
    }
    return ctx.json({ ok: true });
  }

  if (pathname === "/api/voice/hangup") {
    calls.hangUp(str(b.call));
    return ctx.json({ ok: true });
  }

  const to = targetOf(ctx, str(b.pane), b.repo);
  if (!to) return ctx.text("repo must be the root of a repository", 400);
  if (!to.repo) return ctx.text(GONE, 409);
  const { repo } = to;

  if (pathname === "/api/voice/session") {
    const { key, liveCapMin, liveVoice } = await openAiSpeech(ctx);
    if (!key) return ctx.text("clé OpenAI non configurée : ajoutez-la dans Réglages › Dictée", 503);
    const sdp = typeof b.sdp === "string" ? b.sdp : "";
    if (!sdp || sdp.length > MAX_SDP) return ctx.text("sdp required", 400);
    if (remainingSeconds(ctx.db, liveCapMin, calls.now(), calls) * 1000 <= WARN_MS) return ctx.text(capMessage(liveCapMin), 429);
    const snap = ctx.engine.current();
    const history = await historyOf(ctx, to.agent ? to.key : snap.bridge === "disconnected" ? null : findOrchestrator(snap, repo));
    const upstream = await fetch(LIVE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(liveSessionBody(repo, sdp, to.agent, liveVoice, history, await loadVoiceSelf(ctx.cfg.stateDir))),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const made = upstream?.ok ? ((await upstream.json().catch(() => null)) as { session?: { id?: string }; transport?: { sdp?: string } } | null) : null;
    const id = made?.session?.id;
    const answer = made?.transport?.sdp;
    if (!id || !answer) return ctx.text(`openai failed${upstream ? ` (${upstream.status})` : ""}`, 502);
    asked.delete(to.key); // a new call owes no yes to the last one
    if (!(await calls.open({ id, repo, key, db: ctx.db, capMin: liveCapMin }))) return ctx.text("openai failed (sideband)", 502);
    return ctx.json({ sdp: answer, call: id });
  }

  if (pathname === "/api/voice/ask") {
    const text = str(b.text);
    if (!text) return ctx.text("text required", 400);
    const operator = !req.headers.get(PANE_HEADER)?.trim();
    if (operator && agreed(to.key, text)) return (asked.delete(to.key), ctx.json({ hangup: true }));
    // `confirm`: the phone's own check for a yes the voice did not delegate — it hangs up or does nothing.
    if (b.confirm) return ctx.json({});
    asked.delete(to.key); // anything else the operator said closes the question
    // What concerns the voice itself (personality, memory) stops here; an agent's pane never gets to write it.
    const { key } = await openAiSpeech(ctx);
    const notes = key && operator ? await voiceNotes({ key, stateDir: ctx.cfg.stateDir, project: basename(repo), text, talk: str(b.talk) }) : null;
    // Asked once the agent has what it must hear: hanging up never drops a request, it only warns that its answer is due.
    const done = () => {
      if (notes?.hangup) {
        const pending = waiting.has(to.key);
        asked.set(to.key, { at: Date.now(), pending });
        return ctx.json({ ok: true, confirm: true, say: pending ? pendingQuestion(to.agent ? "L'agent" : "L'orchestrateur") : QUESTION });
      }
      return ctx.json({ ok: true, ...(notes && (notes.say || notes.thinking) ? { say: notes.say, thinking: notes.thinking } : {}) });
    };
    if (notes && !notes.ask) return done();
    const snap = ctx.engine.current();
    const pane = to.agent ? to.key : snap.bridge === "disconnected" ? null : findOrchestrator(snap, repo);
    if (!pane) return ctx.text("pas d'orchestrateur ouvert pour ce projet", 409);
    // The prompt's Enter would answer whatever permission dialog a blocked agent has up.
    if (to.agent && snap.agents.find((a) => a.paneId === pane)?.status === "blocked") return ctx.text("l'agent attend une réponse à l'écran : répondez-y d'abord", 409);
    const ok = await send(ctx.herdr, pane, `${VOCAL_MARK} ${text}`);
    if (!ok) return ctx.text("the agent did not take the message", 502);
    waiting.add(to.key);
    return done();
  }
  return null;
}
