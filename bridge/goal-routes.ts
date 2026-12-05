// A repo's objective — ADR 0056, amended by 0057. The operator pauses, abandons and validates it; an
// agent pane may read it, claim it reached, write one on the operator's spoken yes and edit the one a
// pane wrote. Its lots are derived (launched while it was
// open), never declared, and its quota is the week's gauge the dashboard already reads.

import type { BoardContext } from "./board-routes.ts";
import type { BoardDb, Goal, GoalStatus } from "./db.ts";
import { repoPathOf } from "./paths.ts";
import { USAGE_TTL_MS, usageTracker, type ClaudeUsage } from "./usage.ts";

const GOALS = "/api/goals";
const GOAL = /^\/api\/goals\/([^/]+)(?:\/(pause|resume|claim|achieve|abandon|activate))?$/;

const MAX_TEXT = 2_000;
const MAX_CRITERION = 500;
const MAX_CRITERIA = 20;
export const DEFAULT_BUDGET: Goal["budget"] = { maxLots: 10, quotaPct: 80, deadline: null };

/** Which statuses each gesture moves from, and to. `claim` is the only one an agent pane may make. */
const MOVES: Record<string, { from: GoalStatus[]; to: GoalStatus }> = {
  pause: { from: ["active", "claimed"], to: "paused" },
  resume: { from: ["paused", "claimed"], to: "active" },
  claim: { from: ["active"], to: "claimed" },
  achieve: { from: ["active", "claimed", "paused"], to: "achieved" },
  abandon: { from: ["active", "claimed", "paused"], to: "abandoned" },
  // The next objective, prepared while one was open: started by hand when nothing is open (validating the current one starts it on its own).
  activate: { from: ["queued"], to: "active" },
};
const OPEN = MOVES.abandon!.from;

/** The objective's journal: what goes there instead of the phone while it is open (goal-mode.ts). */
export const GOAL_JOURNAL = "goal.journal";
export const GOAL_CHECKPOINT = "goal.checkpoint";
export type CheckpointReason = "half" | "spent" | "claimed" | "decision" | "paused";
export interface GoalJournalEntry {
  ts: number;
  type: typeof GOAL_JOURNAL | typeof GOAL_CHECKPOINT;
  reason: CheckpointReason | null;
  /** The orchestrator's words (a lot's bilan, a decision asked), or the checkpoint's summary. */
  message: string;
}

export interface GoalView extends Goal {
  /**
   * What the objective has spent — `lots`, the ones launched while it was open, is what the budget counts —
   * and what is attached to it: those lots plus the ones planned while it was open, their cards and the
   * cards of its phases (the repo's phases created while it was open).
   */
  spent: { lots: number; lotIds: string[]; cardIds: string[]; phaseIds: string[]; quotaPct: number | null };
  /** How far it got: lots finished, cards filed, cards stuck, filed cards carrying a manual test. */
  progress: { lotsDone: number; cardsDone: number; cardsBlocked: number; recettes: number };
  journal: GoalJournalEntry[];
  /** The orchestrator's newest claim: one proof per criterion, in the criteria's order. */
  claim: { ts: number; proofs: string[] } | null;
}

const FILED = new Set(["done", "archived"]);
const STUCK = new Set(["blocked", "orphaned"]);
const within = (g: Goal, t: number) => t >= g.createdAt && (g.endedAt === null || t <= g.endedAt);

/** The week's all-models limit, as the gauge reads it — the one the budget's `quotaPct` is about. */
export function weekPercent(u: ClaudeUsage | null): number | null {
  const week = u?.limits.filter((l) => /week/i.test(l.label)) ?? [];
  return (week.find((l) => /all models/i.test(l.label)) ?? week[0])?.percent ?? null;
}

/** {@link weekPercent} of a reading no older than the TTL, else null: a stale gauge journaled as a fact is worse than « inconnu ». */
export const freshWeekPercent = (u: ClaudeUsage | null, now = Date.now()): number | null => weekPercent(u && now - u.checkedAt < USAGE_TTL_MS ? u : null);

/** Journals the week gauge at a lot's start — off the request (the CLI read can take seconds); null if the read fails. */
export function recordStartGauge(db: BoardDb, runId: string, read: () => Promise<ClaudeUsage | null> = () => usageTracker.get()): Promise<void> {
  return read().catch(() => null).then((u) => void db.recordRunEvent(null, "run.quota", { runId, at: "start", percent: freshWeekPercent(u) }));
}

function claimOf(db: BoardDb, goalId: string): GoalView["claim"] {
  const e = db.lastGoalClaim(goalId);
  const proofs = (e?.payload as { proofs?: unknown } | null)?.proofs;
  return e && Array.isArray(proofs) ? { ts: e.ts, proofs: proofs.map(String) } : null;
}

/** Pure over the db: the repo's lots launched while the objective was open are its lots. */
export function goalView(db: BoardDb, g: Goal, quotaPct: number | null): GoalView {
  const runs = db.listRuns(g.repoPath);
  const launched = runs.filter((r) => r.launchedAt !== null && within(g, r.launchedAt));
  const lots = [...launched, ...runs.filter((r) => r.launchedAt === null && within(g, r.createdAt))];
  const phaseIds = db.listPhases(g.repoPath).filter((p) => within(g, p.createdAt)).map((p) => p.id);
  const inPhases = phaseIds.length ? db.listCards().filter((c) => c.phaseId !== null && phaseIds.includes(c.phaseId)) : [];
  const cards = [...new Map([...lots.flatMap((r) => db.runMembers(r.id)), ...inPhases].map((c) => [c.id, c])).values()];
  const done = cards.filter((c) => FILED.has(c.status));
  return {
    ...g,
    spent: { lots: launched.length, lotIds: lots.map((r) => r.id), cardIds: cards.map((c) => c.id), phaseIds, quotaPct },
    progress: {
      lotsDone: launched.filter((r) => db.runFinished(r.id)).length,
      cardsDone: done.length,
      cardsBlocked: cards.filter((c) => STUCK.has(c.status)).length,
      recettes: done.filter((c) => c.manualChecks.length > 0).length,
    },
    journal: db.goalJournal(g.id).map((e) => {
      const p = (e.payload ?? {}) as { reason?: CheckpointReason; message?: string; summary?: string };
      return { ts: e.ts, type: e.type as GoalJournalEntry["type"], reason: p.reason ?? null, message: p.message ?? p.summary ?? "" };
    }),
    claim: claimOf(db, g.id),
  };
}

/** The budget bound the objective has reached, or null — lots, the week's quota, the deadline. Pure. */
export function goalBound(db: BoardDb, g: Goal, quotaPct: number | null, now = Date.now()): string | null {
  const lots = goalView(db, g, quotaPct).spent.lots;
  if (lots >= g.budget.maxLots) return `budget de l'objectif atteint : ${lots} lot(s) sur ${g.budget.maxLots}`;
  if (quotaPct !== null && quotaPct >= g.budget.quotaPct) return `quota de la semaine à ${quotaPct} % (borne ${g.budget.quotaPct} %)`;
  if (g.budget.deadline !== null && now > g.budget.deadline) return "l'échéance de l'objectif est passée";
  return null;
}

/** `budget` as the operator may send it, merged over `base`; a string says what is wrong. */
export function parseBudget(v: unknown, base: Goal["budget"]): Goal["budget"] | string {
  if (v === undefined) return base;
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "bad budget";
  const b = { ...base, ...(v as Partial<Goal["budget"]>) };
  if (!Number.isInteger(b.maxLots) || b.maxLots < 1 || b.maxLots > 1000) return "budget.maxLots must be a whole number from 1 to 1000";
  if (!Number.isInteger(b.quotaPct) || b.quotaPct < 1 || b.quotaPct > 100) return "budget.quotaPct must be a whole number from 1 to 100";
  if (b.deadline !== null && !(typeof b.deadline === "number" && Number.isFinite(b.deadline) && b.deadline > 0)) return "budget.deadline must be epoch ms or null";
  return { maxLots: b.maxLots, quotaPct: b.quotaPct, deadline: b.deadline };
}

const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" && v.length <= MAX_TEXT ? v.trim() : null);
const criteria = (v: unknown): string[] | null => {
  if (!Array.isArray(v) || v.length > MAX_CRITERIA) return null;
  const out = v.map((c) => (typeof c === "string" && c.length <= MAX_CRITERION ? c.trim() : ""));
  return out.length > 0 && out.every(Boolean) ? out : null;
};

async function bodyOf(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = await req.json();
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `pane` is the caller's `x-herdwise-pane`. Null: not ours. */
export async function handleGoalRoute(pathname: string, req: Request, ctx: BoardContext, pane: string | null): Promise<Response | null> {
  const m = GOAL.exec(pathname);
  if (pathname !== GOALS && !m) return null;
  const { db } = ctx;
  const quota = () => weekPercent(usageTracker.peek());
  const audit = (action: string, detail: Record<string, unknown>) => ctx.audit.record({ action, session: ctx.session, device: ctx.device, detail });

  if (req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    if (m && m[2]) return ctx.text("method not allowed", 405);
    if (m) {
      const g = db.getGoal(m[1]!);
      return g ? ctx.json({ goal: goalView(db, g, quota()) }) : ctx.text("not found", 404);
    }
    const q = new URL(req.url).searchParams.get("repo");
    const q2 = q === null ? undefined : (repoPathOf(q) ?? q);
    const pct = quota();
    return ctx.json({ goals: db.listGoals(q2).map((g) => goalView(db, g, pct)) });
  }

  const denied = ctx.guard("write");
  if (denied) return denied;
  const move = m?.[2];
  // Pausing, resuming, abandoning, validating, starting and deleting the objective are the operator's
  // (ADR 0056). Writing one, and editing one a pane wrote, are open to a pane (ADR 0057).
  const writes = !move && (pathname === GOALS ? req.method === "POST" : req.method === "PATCH");
  if (pane && move !== "claim" && !writes) return ctx.text("pausing, resuming, validating, abandoning, starting and deleting the objective are the operator's", 403);

  if (pathname === GOALS) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    const b = await bodyOf(req);
    if (!b) return ctx.text("bad body", 400);
    const repoPath = repoPathOf(b.repoPath);
    if (!repoPath) return ctx.text("repoPath must be an absolute path", 400);
    const t = text(b.text);
    if (!t) return ctx.text("text required", 400);
    const c = criteria(b.criteria);
    if (!c) return ctx.text(`criteria: 1 to ${MAX_CRITERIA} non-empty strings`, 400);
    const budget = parseBudget(b.budget, DEFAULT_BUDGET);
    if (typeof budget === "string") return ctx.text(budget, 400);
    // `next`: the objective to start once the open one is validated — one, prepared while it runs.
    // A pane has no choice to make: its objective is the next one whenever one is open (ADR 0057).
    const next = b.next === true || (pane !== null && db.listGoals(repoPath).some((x) => OPEN.includes(x.status)));
    if (next && !db.listGoals(repoPath).some((x) => OPEN.includes(x.status))) return ctx.text("no open objective to queue behind — set this one as the objective", 409);
    const g = db.createGoal({ repoPath, text: t, criteria: c, budget }, next ? "queued" : "active", pane ? "agent" : null);
    if (!g) return ctx.text(next ? "this repo already has a next objective — edit or delete it" : "this repo already has an open objective — finish, abandon or edit it", 409);
    audit("goal.create", { goalId: g.id, repoPath, ...(next ? { next } : {}), ...(pane ? { pane } : {}) });
    if (next) return ctx.json({ goal: goalView(db, g, quota()) }, 201);
    // Journaled for the orchestrator nudger: with no lot running, no end of lot would ever start the objective.
    db.recordEvent(null, "goal.created", { goalId: g.id });
    return ctx.json({ goal: goalView(db, g, quota()) }, 201);
  }

  const g = db.getGoal(m![1]!);
  if (!g) return ctx.text("not found", 404);

  if (!move && req.method === "DELETE") {
    if (!db.deleteQueuedGoal(g.id)) return ctx.text("only a next objective, still waiting, may be deleted", 409);
    audit("goal.delete", { goalId: g.id, repoPath: g.repoPath });
    return new Response(null, { status: 204 });
  }
  if (!move) {
    if (req.method !== "PATCH") return ctx.text("method not allowed", 405);
    if (pane && (g.origin !== "agent" || (g.status !== "queued" && g.status !== "active")))
      return ctx.text("an agent pane may only edit a queued or active objective a pane wrote", 403);
    if (g.status !== "queued" && !OPEN.includes(g.status)) return ctx.text(`a ${g.status} objective is closed`, 409);
    const b = await bodyOf(req);
    if (!b) return ctx.text("bad body", 400);
    const t = b.text === undefined ? g.text : text(b.text);
    if (!t) return ctx.text("bad text", 400);
    const c = b.criteria === undefined ? g.criteria : criteria(b.criteria);
    if (!c) return ctx.text(`criteria: 1 to ${MAX_CRITERIA} non-empty strings`, 400);
    const budget = parseBudget(b.budget, g.budget);
    if (typeof budget === "string") return ctx.text(budget, 400);
    const edited = db.editGoal(g.id, { text: t, criteria: c, budget })!;
    audit("goal.edit", { goalId: g.id, repoPath: g.repoPath, ...(pane ? { pane } : {}) });
    return ctx.json({ goal: goalView(db, edited, quota()) });
  }

  if (req.method !== "POST") return ctx.text("method not allowed", 405);
  const { from, to } = MOVES[move]!;
  // Resuming a claimed objective is refusing the claim: the operator says why, and that is what wakes the orchestrator.
  const body = move === "resume" || move === "claim" ? await bodyOf(req) : null;
  const comment = move === "resume" ? text(body?.comment) : null;
  if (move === "resume" && g.status === "claimed" && !comment) return ctx.text("refusing a claimed objective needs a comment: what is still missing", 400);
  // A claim proves each criterion, in order: the operator validates on that, not on trust.
  const proofs = move === "claim" ? (Array.isArray(body?.proofs) ? body.proofs.map(text) : []) : null;
  if (proofs && (proofs.length !== g.criteria.length || proofs.some((p) => p === null)))
    return ctx.text(`claiming needs {proofs: [..]}: one non-empty proof per criterion (${g.criteria.length}), in their order`, 400);
  if (!db.setGoalStatus(g.id, from, to)) return ctx.text(`cannot ${move} a ${g.status} objective`, 409);
  audit(`goal.${move}`, { goalId: g.id, repoPath: g.repoPath, ...(comment ? { comment } : {}) });
  // Journaled for the orchestrator nudger (ADR 0028): nothing runs while it was stopped, so no end of lot would wake it.
  if (move === "claim") db.recordEvent(null, "goal.claim", { goalId: g.id, proofs });
  if (move === "resume") db.recordEvent(null, "goal.resumed", { goalId: g.id, from: g.status, comment });
  if (move === "activate") db.recordEvent(null, "goal.created", { goalId: g.id });
  // The phases the orchestrator cut during the objective are not validated one by one: validating the objective closes them.
  if (move === "achieve")
    for (const id of goalView(db, g, null).spent.phaseIds)
      if (db.getPhase(id)?.closedAt === null && !db.phaseHasUnfinishedLot(id)) db.closePhase(id, { moveOpenTo: null, note: "close par la validation de l'objectif" });
  // Validating starts the next objective, if one waits — and wakes the orchestrator as setting it would have.
  const queued = move === "achieve" ? db.listGoals(g.repoPath).find((x) => x.status === "queued") : undefined;
  if (queued && db.setGoalStatus(queued.id, ["queued"], "active")) {
    audit("goal.activate", { goalId: queued.id, repoPath: g.repoPath });
    db.recordEvent(null, "goal.created", { goalId: queued.id });
  }
  return ctx.json({ goal: goalView(db, db.getGoal(g.id)!, quota()) });
}
