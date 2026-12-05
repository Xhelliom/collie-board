// The recette: what the operator can test by hand at the end of the day, once lots have run.
//
// Structured data on the card, not an HTML file: a page served by the bridge is scrubbed and
// sandboxed (no interactivity), and one file edited by two pairs conflicts in git where the journal
// does not. The steps are the card's to write (its agent, the orchestrator, the operator — PATCH);
// the verdict is the operator's alone — an agent does not pass its own recette.
//
// It reads as USE, not as code: an entry is titled by what the user can now do, grouped by the use it
// serves, and says nothing the project page already shows (PR, diff, files). A card with no step —
// purely internal work — is simply absent.

import { basename, join } from "node:path";

import type { BoardContext } from "./board-routes.ts";
import { promptAndConfirm } from "./cards.ts";
import { findOrchestrator } from "./orchestrator.ts";
import { deliverablesRoot, listDeliverables, servedAs } from "./deliverables.ts";
import { appliedTriages, foldTriage, handleTriageRoute, type EntryOut } from "./recette-triage.ts";
import { CHECK_STATUSES, EVENT_WINDOW, type BoardEvent, type Card, type CardPatch, type CheckStatus, type ManualCheck } from "./db.ts";

/** One line a person reads at a glance: verb + where + what to expect. */
export const CHECK_TEXT_MAX = 100;
const MAX_CHECKS = 10;

/**
 * Validate the recette fields of an untrusted card body. A step without an id gets one from its text,
 * so rewriting the same step keeps its verdict and rewording it asks for a fresh one.
 */
export function parseRecetteBody(
  o: Record<string, unknown>,
): { ok: true; value: Pick<CardPatch, "manualChecks" | "capability" | "usageGroup"> } | { ok: false; error: string } {
  const out: Pick<CardPatch, "manualChecks" | "capability" | "usageGroup"> = {};
  for (const key of ["capability", "usageGroup"] as const) {
    if (!(key in o)) continue;
    const v = o[key];
    if (v !== null && typeof v !== "string") return { ok: false, error: `bad ${key}` };
    if (typeof v === "string" && v.trim().length > CHECK_TEXT_MAX) return { ok: false, error: `${key} over ${CHECK_TEXT_MAX} chars` };
    out[key] = v === null ? null : v.trim() || null;
  }
  if (!("manualChecks" in o)) return { ok: true, value: out };
  if (!Array.isArray(o.manualChecks) || o.manualChecks.length > MAX_CHECKS) {
    return { ok: false, error: `manualChecks must be an array of at most ${MAX_CHECKS} steps` };
  }
  const steps: ManualCheck[] = [];
  for (const raw of o.manualChecks as unknown[]) {
    const s = (typeof raw === "string" ? { text: raw } : raw) as Record<string, unknown> | null;
    if (typeof s !== "object" || s === null || typeof s.text !== "string" || !s.text.trim()) return { ok: false, error: "a step needs a text" };
    const step: ManualCheck = { id: "", text: s.text.trim() };
    for (const key of ["id", "expected", "shot"] as const) {
      if (s[key] === undefined || s[key] === null) continue;
      if (typeof s[key] !== "string") return { ok: false, error: `bad step ${key}` };
      const v = (s[key] as string).trim();
      if (v) step[key] = v;
    }
    if (step.text.length > CHECK_TEXT_MAX || (step.expected?.length ?? 0) > CHECK_TEXT_MAX) {
      return { ok: false, error: `a step is one line: ${CHECK_TEXT_MAX} chars max` };
    }
    step.id ||= Bun.hash(step.text).toString(36);
    if (steps.some((x) => x.id === step.id)) return { ok: false, error: `duplicate step ${step.id}` };
    steps.push(step);
  }
  out.manualChecks = steps;
  return { ok: true, value: out };
}

export type RecetteState = "todo" | "ok" | "ko";

/** KO as soon as one step failed; OK once every step has a verdict; to test otherwise. */
export function recetteState(card: Pick<Card, "manualChecks" | "checkVerdicts">): RecetteState {
  const statuses = card.manualChecks.map((c) => card.checkVerdicts[c.id]?.status);
  if (statuses.includes("ko")) return "ko";
  return statuses.every(Boolean) ? "ok" : "todo";
}

/** The worker's closing ask, beside its bilan or its report. */
export function manualChecksPrompt(cardId: string): string {
  return [
    "If this card changes something a person can see or do, write its manual test (« recette ») on the card",
    `before you stop — 1 to 5 steps, each ONE line (≤ ${CHECK_TEXT_MAX} chars): verb + where + what to expect, in the`,
    "user's words. Never a route, a file name or a PR: the card already shows those. `capability` is what the",
    "user can now DO (« Lancer une carte sur dev depuis l'éditeur »), `usageGroup` the use it serves",
    "(« Piloter une autre machine »). A step may point at a deliverable you published: \"shot\":\"<its name>\".",
    `  curl -s -X PATCH "http://127.0.0.1:\${HERDWISE_PORT:-8788}/api/cards/${cardId}" -H 'content-type: application/json' \\`,
    `    -H "x-herdwise-pane: \${HERDR_PANE_ID:-$HC_TERMINAL_ID}" -d '{"capability":"…","usageGroup":"…","manualChecks":[{"text":"…","expected":"…"}]}'`,
    "Purely internal work (tests, refactor, an invisible fix): write nothing.",
    "Then read GET /api/recette?repo=<this card's repo>: if a `todo` entry of ANOTHER card describes a screen or",
    "a label this card just changed, rewrite its steps (same PATCH on its id, same rules). Never a verdict.",
  ].join("\n");
}

const VERDICT_ROUTE = /^\/api\/cards\/([^/]+)\/checks\/([^/]+)$/;
const PREPARE_ROUTE = /^\/api\/cards\/([^/]+)\/checks\/([^/]+)\/prepare$/;

/** What the orchestrator reads when the operator asks to be brought to a step. Pure. */
export function prepareMessage(card: Pick<Card, "id" | "title" | "capability">, step: Pick<ManualCheck, "text" | "expected">): string {
  return [
    `L'opérateur va vérifier à la main une étape de la recette et te demande de l'y amener.`,
    `Carte : « ${card.title} » (${card.id})${card.capability ? ` — ce qu'on peut faire maintenant : « ${card.capability} »` : ""}.`,
    `Étape : ${step.text}`,
    ...(step.expected ? [`Attendu : ${step.expected}`] : []),
    "Amène-le au bon endroit : ouvre la bonne vue, prépare l'état qu'il faut, lance ce qui doit tourner. Ne rends pas le verdict à sa place.",
    "Réponds-lui ici, dans ton panneau, en deux lignes au plus : où aller et quoi faire.",
  ].join("\n");
}

/** The open card that fixes a KO of `cardId` — one per tested card, so a second « Pas bon » reuses it. Pure. */
export function openFixOf(cards: readonly Pick<Card, "id" | "originCardId" | "status">[], cardId: string): string | null {
  return cards.find((c) => c.originCardId === cardId && c.status !== "done" && c.status !== "archived")?.id ?? null;
}
const RECETTE_ROUTE = "/api/recette";
const ASIDE_ROUTE = /^\/api\/cards\/([^/]+)\/recette-aside$/;
const DAY_MS = 86_400_000;

/**
 * Out of the active queue: the last gesture decides; with none, a delivery older than `days` that no
 * verdict ever touched. Never lost — the « Mises de côté » filter lists it. Pure.
 */
export function isAside(card: Pick<Card, "checkAside" | "checkVerdicts">, deliveredAt: number, days: number, now = Date.now()): boolean {
  if (card.checkAside) return card.checkAside.aside;
  return Object.keys(card.checkVerdicts).length === 0 && now - deliveredAt > days * DAY_MS;
}

/**
 * When a card was delivered: its merge, else its move to done, else its last write — null when it is
 * not delivered yet. A card of a one-PR lot (ADR 0041) is delivered when the lot's PR is merged on its
 * base, not when it folds into the lot branch: `card.pr_merged` journaled on a member that folded
 * (the closer — `lotPrCard`), or on the card itself. Until then it is not in the recette. Pure.
 */
export function deliveredAt(
  card: Pick<Card, "updatedAt">,
  events: readonly BoardEvent[],
  lot: { branch: string; members: readonly (readonly BoardEvent[])[] } | null,
): number | null {
  const newest = (es: readonly BoardEvent[]) => (es.length ? Math.max(...es.map((e) => e.ts)) : null);
  if (lot) {
    // Its own merge: its own PR (done outside the lot, or the closer's), or merged by hand on anything but the lot branch.
    const own = events.filter((e) => e.type === "card.pr_merged" || (e.type === "card.merged" && (e.payload as { base?: string } | null)?.base !== lot.branch));
    const lotPr = lot.members.filter((es) => es.some((e) => e.type === "card.lot_merged")).flatMap((es) => es.filter((e) => e.type === "card.pr_merged"));
    return newest(own) ?? newest(lotPr);
  }
  const merged = events.filter((e) => e.type === "card.merged" || e.type === "card.pr_merged");
  const done = events.filter((e) => e.type === "card.status" && (e.payload as { to?: string } | null)?.to === "done");
  return newest(merged.length ? merged : done) ?? card.updatedAt;
}

/** The newest PR url journaled across these event lists — a card's own, or a one-PR lot's members. Pure. */
export function newestPrUrl(lists: readonly (readonly BoardEvent[])[]): string | null {
  let best: { url: string; ts: number } | null = null;
  for (const e of lists.flat()) {
    const url = (e.payload as { url?: unknown } | null)?.url;
    if ((e.type === "card.pr_opened" || e.type === "card.pr_updated") && typeof url === "string" && (!best || e.ts > best.ts)) best = { url, ts: e.ts };
  }
  return best?.url ?? null;
}

/** The lot a card is delivered with, read off the db: only a one-PR lot that cut its branch. */
function lotOf(ctx: BoardContext, card: Card) {
  const run = card.runId ? ctx.db.getRun(card.runId) : null;
  if (run?.integration !== "lot" || !run.lotBranch) return null;
  return { branch: run.lotBranch, members: ctx.db.runMembers(run.id).map((m) => ctx.db.listEvents(m.id, EVENT_WINDOW)) };
}

/** `GET /api/recette` and `POST /api/cards/<id>/checks/<stepId>`, or null when `pathname` is neither. */
export async function handleRecetteRoute(pathname: string, req: Request, ctx: BoardContext): Promise<Response | null> {
  if (pathname === RECETTE_ROUTE) {
    if (req.method !== "GET") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("read");
    if (denied) return denied;
    const q = new URL(req.url).searchParams;
    const repo = q.get("repo");
    const sinceRaw = q.get("since");
    const since = sinceRaw ? (/^\d+$/.test(sinceRaw) ? Number(sinceRaw) : Date.parse(sinceRaw)) : 0;
    if (Number.isNaN(since)) return ctx.text("since must be epoch ms or a date", 400);
    const all = q.get("all") === "1";
    const cards = ctx.db.listCards({ includeArchived: true });
    const delivered = (c: Card) => c.status === "done" || c.status === "archived";
    // A KO stays until the card that fixes it is delivered — then it is over too.
    const fixed = new Set(cards.filter((c) => c.originCardId && delivered(c)).map((c) => c.originCardId));
    // The newest card filed off each one (its correction): the page links it.
    const fixOf = new Map<string, string>();
    for (const c of [...cards].sort((a, b) => a.createdAt - b.createdAt)) if (c.originCardId) fixOf.set(c.originCardId, c.id);
    const candidates = cards
      .filter((c) => delivered(c) && c.manualChecks.length > 0 && (!repo || c.repoPath === repo))
      .map((c) => {
        const events = ctx.db.listEvents(c.id, EVENT_WINDOW);
        const lot = lotOf(ctx, c);
        // Its own PR, else — a one-PR lot — the lot's, journaled on whichever member opened it.
        const prUrl = newestPrUrl([events]) ?? (lot ? newestPrUrl(lot.members) : null);
        const at = deliveredAt(c, events, lot);
        const aside = at !== null && isAside(c, at, ctx.db.recetteAsideDaysOf(c.repoPath));
        return { card: c, at, state: recetteState(c), aside, followUpDone: fixed.has(c.id), prUrl };
      })
      .filter((e): e is typeof e & { at: number } => e.at !== null);
    const stateDir = ctx.cfg.stateDir;
    let entries: EntryOut[] = [];
    for (const { card, at, state, aside, followUpDone, prUrl } of candidates) {
      // The captures lead each entry: its image deliverables, read off disk (no store: none).
      const shots = stateDir
        ? (await listDeliverables(join(deliverablesRoot(stateDir), card.id))).filter((d) => servedAs(d.name).kind === "image").map((d) => d.name)
        : [];
      entries.push({
        cardId: card.id,
        capability: card.capability ?? card.title,
        title: card.title,
        usage: card.usageGroup,
        repoPath: card.repoPath,
        assignee: card.assignee,
        // Code or business — the page filters on it.
        category: card.category,
        state,
        // Out of the active queue (the counter ignores it) but listed under « Mises de côté »; who and why ride along.
        aside,
        asideBy: card.checkAside,
        followUpDone,
        fixCardId: fixOf.get(card.id) ?? null,
        shots,
        deliveredAt: at,
        // The thread back to the delivery: project (only when the view spans repos), phase, lot, PR.
        project: !repo && card.repoPath ? basename(card.repoPath) : null,
        phaseId: card.phaseId,
        phase: card.phaseId ? (ctx.db.getPhase(card.phaseId)?.name ?? null) : null,
        runId: card.runId,
        lot: card.runId ? (ctx.db.getRun(card.runId)?.name ?? null) : null,
        prUrl,
        // Each step names its card: a triage folds several cards into one entry (recette-triage.ts).
        steps: card.manualChecks.map((s) => ({ ...s, cardId: card.id, verdict: card.checkVerdicts[s.id] ?? null })),
      });
    }
    const titleOf = (id: string) => ctx.db.getCard(id)?.title ?? id;
    for (const [triageRepo, proposal] of appliedTriages(ctx.db)) {
      const inRepo = entries.filter((e) => e.repoPath === triageRepo);
      if (inRepo.length) entries = [...entries.filter((e) => e.repoPath !== triageRepo), ...foldTriage(inRepo, proposal, titleOf)];
    }
    const groups = new Map<string, unknown[]>();
    for (const e of entries
      .filter((e) => e.deliveredAt >= since && (all || (!e.aside && e.state !== "ok" && !(e.state === "ko" && e.followUpDone))))
      .sort((a, b) => b.deliveredAt - a.deliveredAt)) {
      const usage = e.usage ?? "";
      if (!groups.has(usage)) groups.set(usage, []);
      groups.get(usage)!.push(e);
    }
    return ctx.json({ groups: [...groups].map(([usage, items]) => ({ usage: usage || null, entries: items })) });
  }

  const triage = await handleTriageRoute(pathname, req, ctx);
  if (triage) return triage;

  const asideM = ASIDE_ROUTE.exec(pathname);
  if (asideM) return asideRoute(asideM, req, ctx);

  const prep = PREPARE_ROUTE.exec(pathname);
  if (prep) return prepareRoute(prep, req, ctx);

  const m = VERDICT_ROUTE.exec(pathname);
  if (!m) return null;
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  if (req.headers.get("x-herdwise-pane")?.trim()) return ctx.text("the verdict is the operator's — an agent does not pass its own recette", 403);
  const denied = ctx.guard("write");
  if (denied) return denied;
  let cardId: string, stepId: string;
  try {
    cardId = decodeURIComponent(m[1]!);
    stepId = decodeURIComponent(m[2]!);
  } catch {
    return ctx.text("not found", 404);
  }
  const card = ctx.db.getCard(cardId);
  if (!card) return ctx.text("card not found", 404);
  const step = card.manualChecks.find((s) => s.id === stepId);
  if (!step) return ctx.text("step not found", 404);
  const body = ((await req.json().catch(() => null)) ?? {}) as { status?: unknown; note?: unknown; followUp?: unknown };
  if (!CHECK_STATUSES.includes(body.status as CheckStatus)) return ctx.text(`status must be ${CHECK_STATUSES.join(", ")}`, 400);
  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") return ctx.text("bad note", 400);
  const note = typeof body.note === "string" ? body.note.trim() : "";
  const status = body.status as CheckStatus;
  if (body.followUp === true && status !== "ko") return ctx.text("a follow-up needs a KO", 400);
  // Derived, never declared: the pair's git identity on a shared repo, the operator otherwise.
  const repo = card.repoPath;
  const by = (repo && ctx.db.repoShare(repo) && ctx.db.peerIdentity(repo)) || "operator";
  const updated = ctx.db.setCheckVerdict(cardId, stepId, { status, by, at: Date.now(), ...(note ? { note } : {}) });
  // The operator's « Pas bon »: the card that fixes it, in the tested card's phase, linked back to it.
  // One per tested card — a second KO, or a note added later, lands in the same one.
  let followUp: Card | null = null;
  if (body.followUp === true) {
    const observed = `Étape : ${step.text}${step.expected ? ` — attendu : ${step.expected}` : ""}${note ? ` — observé : ${note}` : ""}`;
    const openId = openFixOf(ctx.db.listCards(), card.id);
    const open = openId ? ctx.db.getCard(openId) : null;
    followUp = open
      ? open.spec?.includes(observed)
        ? open
        : ctx.db.patchCard(open.id, { spec: [open.spec, observed].filter(Boolean).join("\n") })
      : ctx.db.createCard({
          title: `Corriger : ${card.capability ?? card.title}`.slice(0, 200),
          spec: [`La recette de « ${card.title} » ne passe pas.`, observed].join("\n"),
          repoPath: repo,
          baseRef: card.baseRef,
          phaseId: card.phaseId,
          originCardId: card.id,
        });
  }
  ctx.audit.record({
    action: "card.check",
    session: ctx.session,
    device: ctx.device,
    detail: { cardId, stepId, status, ...(note ? { note } : {}), ...(followUp ? { followUp: followUp.id, followUpTitle: followUp.title } : {}) },
  });
  return ctx.json({ ok: true, card: updated, followUp });
}

/** `POST /api/cards/<id>/checks/<stepId>/prepare` — the operator asks the project's orchestrator to bring them to a step. */
async function prepareRoute(m: RegExpExecArray, req: Request, ctx: BoardContext): Promise<Response> {
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  if (req.headers.get("x-herdwise-pane")?.trim()) return ctx.text("asking for a test to be prepared is the operator's gesture", 403);
  const denied = ctx.guard("write");
  if (denied) return denied;
  let cardId: string, stepId: string;
  try {
    cardId = decodeURIComponent(m[1]!);
    stepId = decodeURIComponent(m[2]!);
  } catch {
    return ctx.text("not found", 404);
  }
  const card = ctx.db.getCard(cardId);
  if (!card) return ctx.text("card not found", 404);
  const step = card.manualChecks.find((s) => s.id === stepId);
  if (!step) return ctx.text("step not found", 404);
  const snap = ctx.engine.current();
  // shortcut: always the project's orchestrator; a per-repo choice of agent can come later.
  const paneId = card.repoPath && snap.bridge !== "disconnected" ? findOrchestrator(snap, card.repoPath) : null;
  if (!paneId) return ctx.json({ ok: false, error: "no orchestrator is running for this repo", kind: "no-session" }, 409);
  try {
    await promptAndConfirm(ctx.herdr, paneId, prepareMessage(card, step));
  } catch (err) {
    return ctx.json({ ok: false, error: (err as Error).message, kind: "herdr" }, 502);
  }
  ctx.audit.record({ action: "card.check_prepare", session: ctx.session, device: ctx.device, detail: { cardId, stepId } });
  return ctx.json({ ok: true, paneId });
}

/**
 * `POST /api/cards/<id>/recette-aside` `{aside, note?}` — set an entry aside, or put it back in the queue.
 * NOT a verdict: an agent (the orchestrator, the triage card) may do it, but must say why (`note`); the
 * gesture is traced with who and why, derived from the headers, never the body.
 */
async function asideRoute(m: RegExpExecArray, req: Request, ctx: BoardContext): Promise<Response> {
  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  const denied = ctx.guard("write");
  if (denied) return denied;
  let cardId: string;
  try {
    cardId = decodeURIComponent(m[1]!);
  } catch {
    return ctx.text("not found", 404);
  }
  const card = ctx.db.getCard(cardId);
  if (!card) return ctx.text("card not found", 404);
  const body = ((await req.json().catch(() => null)) ?? {}) as { aside?: unknown; note?: unknown };
  if (typeof body.aside !== "boolean") return ctx.text("aside must be a boolean", 400);
  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") return ctx.text("bad note", 400);
  const note = typeof body.note === "string" ? body.note.trim() : "";
  const pane = req.headers.get("x-herdwise-pane")?.trim();
  if (pane && !note) return ctx.text("an agent says why: a note is required", 400);
  const repo = card.repoPath;
  const by = pane ? `agent ${pane}` : (repo && ctx.db.repoShare(repo) && ctx.db.peerIdentity(repo)) || "operator";
  const updated = ctx.db.setCheckAside(cardId, { aside: body.aside, by, at: Date.now(), ...(note ? { note } : {}) });
  ctx.audit.record({ action: "card.recette_aside", session: ctx.session, device: ctx.device, detail: { cardId, aside: body.aside, by, ...(note ? { note } : {}) } });
  return ctx.json({ ok: true, card: updated });
}
