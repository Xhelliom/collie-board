// Card lifecycle — where the durable board meets the ephemeral herd.
//
// THE CENTRAL RULE (see db.ts): `card` is durable, `session` is ephemeral. This module is the one
// place the two are reconciled, and it runs off the SAME snapshot poll Collie already does — no
// second source of truth, no event-sourcing, nothing to resync. Every tick:
//
//   1. an open session whose pane is gone → the session is `lost` and the card is `orphaned`
//      (relaunchable from its last handoff, never an error state);
//   2. a card with a live pane mirrors that pane's `agent_status` into its column, which is what
//      makes cards move on their own;
//   3. the pane's reported agent-session id is copied onto the session, so the transcript (and the
//      context gauge built on it) can be found later even after the pane dies.
//
// Nothing here writes runtime state INTO the database beyond those three facts: a card's live
// status, cwd and agent all still come from the snapshot on every read.

import { mentionNotice, mentionOwed, recordMentionTold, whileLaunching } from "./mention-wake.ts";
import { leanArgs } from "./lean-launch.ts";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { BUILTIN_ADAPTERS, type AgentAdapter } from "./adapters.ts";
import { syncAtLaunch } from "./model-file.ts";
import type { Config } from "./config.ts";
import {
  EVENT_WINDOW,
  isAutoHandoffOffered,
  isAutoHandoffPending,
  isLiveStatus,
  isPendingWrapup,
  type BoardDb,
  type Card,
  type CardSession,
  type CardStatus,
} from "./db.ts";
import { installDeps } from "./deps.ts";
import { baseOf, branchExists, ensureBoardExcluded, syncBaseWithOrigin, type GitRunner } from "./git.ts";
import { landedBase } from "./lot.ts";
import { boardTab, type BoardTab, type CreatedWorktree, type Mux, type WireAgent } from "./mux/mux.ts";
import { HC_NO_NOTIFY_HINT, HC_SPACE } from "./mux/hc.ts";
import { BILAN_REL_PATH, bilanPrompt } from "./lead.ts";
import { manualChecksPrompt } from "./recette.ts";
import { ClaudeTranscriptSource } from "./transcript.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { claimForLaunch } from "./claim.ts";
import { gateHolder, gatesRunning, gatesWaiting } from "./gate.ts";
import { owedStep, resolvePipeline } from "./flows.ts";
import { composePrompt, modelArgs } from "./templates.ts";
import { stripControls } from "./paste.ts";
import type { AgentStatus, AgentView } from "./types.ts";

/**
 * How long after a session opens before its pane is allowed to be "missing".
 *
 * A card is started and its session recorded in the same breath as `worktree.create` returns, but
 * the snapshot that proves the pane exists is up to one poll interval behind. Without this window
 * the very next tick would orphan a card that started perfectly. It only ever DELAYS an orphaning,
 * never suppresses one.
 */
const ORPHAN_GRACE_MS = 15_000;

/**
 * How long a started card's pane may stay a bare shell before the board calls the start failed. The
 * launch waits 60 s for the agent (`AGENT_READY_TIMEOUT_MS`) after the deps install; a bridge restart
 * mid-launch (2026-11-06) leaves the shell with nobody to say so — this is who says it.
 */
/** A card's tab in herdr-app (hc): one per card, « <dépôt> · <titre court> ». */
export const cardTab = (card: { id: string; title: string; repoPath?: string | null }): BoardTab =>
  boardTab(card.id, card.repoPath ?? "", card.title.slice(0, 40));

export const NO_AGENT_MS = 10 * 60_000;

/** What a resumed agent is told: it already holds the task, so no spec — just that it was cut off. */
export const RESUME_PROMPT = "Ta session précédente a été interrompue (l'agent n'est plus là, redémarrage probable). Reprends la tâche de cette carte là où tu t'es arrêté : vérifie l'état du worktree avant de continuer.";
export const NO_AGENT_REASON = "no agent ever came up in this pane — start the card again";

/** How Herdr's agent status maps onto a board column. `unknown` deliberately maps to nothing. */
const STATUS_COLUMN: Partial<Record<AgentStatus, CardStatus>> = {
  working: "working",
  // An idle agent is sitting at its prompt with the task still open — that is "in progress" on a
  // board, not "waiting for you". Herdr fires `blocked` when it actually wants an answer.
  idle: "working",
  blocked: "blocked",
  done: "review",
};

/**
 * Why a column move happened, for the journal — and named because `board-notify.ts` READS BOTH BACK.
 * Every column this module writes is one it DERIVED from something that already speaks: a pane's own
 * status, or a container's children. So neither is allowed to notify a second time — the pane's
 * `done` transition is exactly the alert N4 already sends, and a container deriving `review` from a
 * child would make two alerts out of one landing (docs/dev/NOTIFY_AUDIT.md §6.1 test 3, §4.3).
 */
export const paneReason = (status: AgentStatus | undefined): string => `agent ${status}`;
export const DERIVED_REASON = "derived from sub-tasks";

/**
 * A container card's status, derived from its children's. Urgency first, exactly like the board's
 * own column order: the point of a container is to answer "does anything under here need me?" in
 * one glance, so a single blocked child outranks three that are quietly working.
 *
 * `archived` children are excluded (archiving one is how you take it out of the reckoning), and a
 * container whose children are ALL archived derives nothing — `null` means "leave it alone".
 *
 * Pure + exported: this is the whole grammar of a container, and it is worth pinning in a test
 * rather than re-deriving it from a board that looks wrong.
 */
export function deriveParentStatus(children: readonly CardStatus[]): CardStatus | null {
  const live = children.filter((s) => s !== "archived");
  if (live.length === 0) return null;
  // An orphaned child sits with the blocked ones: both mean a human has to do something.
  if (live.some((s) => s === "blocked" || s === "orphaned")) return "blocked";
  if (live.some((s) => s === "review")) return "review";
  if (live.some((s) => s === "working" || s === "starting")) return "working";
  if (live.every((s) => s === "done")) return "done";
  return "backlog";
}

/**
 * Would pointing `cardId`'s `field` at `target` close a loop?
 *
 * The copilot cannot produce one (its indices only ever point backward), but a hand edit from the
 * API can, and a cycle here is not cosmetic: two cards each waiting on the other are two cards that
 * can never be started again, with no error to explain why. Walks the chain from the proposed
 * target; `seen` also catches a loop that somehow predates this edit, so the walk always terminates.
 */
export function wouldCycle(
  db: BoardDb,
  cardId: string,
  target: string | null,
  field: "dependsOn" | "parentId",
): boolean {
  const seen = new Set<string>();
  let cursor = target;
  while (cursor) {
    if (cursor === cardId || seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = db.getCard(cursor)?.[field] ?? null;
  }
  return false;
}

/** The runtime half of a card — read fresh from the snapshot, never stored. */
export interface CardRuntime {
  paneId: string;
  agent: string;
  agentStatus: AgentStatus;
  cwd: string;
  workspaceId: string;
  workspaceLabel: string;
  /** Mirrors AgentView's own naming fields, so `paneDisplayName()` can name the PANE, not just the card. */
  paneLabel?: string;
  sessionName?: string;
}

/** A card as the API serves it: durable fields, its open session, and live herd state. */
export interface CardView extends Card {
  /** The pipeline role a tap would hand this card to next (ADR 0031), or null. Set by the routes, not here. */
  nextStep?: { templateId: string; name: string } | null;
  /** The session currently running for this card, or null (backlog, done, orphaned…). */
  session: CardSession | null;
  /** Live pane state, or null when no pane backs this card right now. */
  runtime: CardRuntime | null;
  /** How many sessions this card has been through — the handoff chain's length. */
  sessionCount: number;
  /**
   * The copilot is rewriting or reviewing this card right now.
   *
   * Purely a display fact, and the whole point is what it rules out: a card sitting there as a bare
   * title looks exactly the same whether the copilot has it, is switched off, or died. Runtime only —
   * a restart cancels the work, and this forgets it in the same instant.
   */
  copilotBusy: boolean;
  /** The card's gate is queued behind another card's (one gate at a time per machine, audit P5). Runtime only. */
  gateWaiting: boolean;
  /** When its gate started running, or joined the queue when `gateWaiting`; null without a gate. Runtime only. */
  gateSince: number | null;
  /** While `gateWaiting`: the title of the card whose gate holds the queue, when it named one. */
  gateBehind: string | null;
  /**
   * The card was filed done and its agent is still writing the closing report `WrapupCoordinator`
   * (wrapup.ts) is waiting to collect, into a checkout `cleanup` would delete out from under it.
   *
   * Exists so the UI can hold off "Clean up worktree" BEFORE the tap, not just refuse it after —
   * `session` is already null by this point (the session closed the instant the card was filed), so
   * without this the screen has nothing to show that a note is still in flight.
   */
  wrapupPending: boolean;
  /**
   * The url of the card's PR, from its newest `card.pr_opened`/`card.pr_updated`; null when it has
   * none. One card's view only — the list does not read every journal. A lot's own PR is `lotView`'s.
   */
  prUrl?: string | null;
  /** Since when (epoch ms) the card is in its status: its last `card.status` event, else its creation. */
  statusSince: number;
}

/** The card's most recent session, closed or not — for facts that outlive the session itself. */
export function lastSessionOf(db: BoardDb, cardId: string): CardSession | null {
  return db.listSessions(cardId).at(-1) ?? null;
}

function runtimeOf(pane: AgentView): CardRuntime {
  return {
    paneId: pane.paneId,
    agent: pane.agent,
    agentStatus: pane.status,
    cwd: pane.cwd,
    workspaceId: pane.workspaceId,
    workspaceLabel: pane.workspaceLabel,
    paneLabel: pane.paneLabel,
    sessionName: pane.sessionName,
  };
}

/**
 * Overlay the board-card fields onto the panes that back an open session — the same `branch`
 * `CardView`/`CardTile` carry, made available to the pane screen and the home list, which read
 * `AgentView` rather than `CardView` (UI_AUDIT.md G1/G2). A pane with no open session is returned
 * untouched; nothing here reads a transcript or shells out — it's a join against data reconciliation
 * already computed this tick.
 *
 * Context occupancy is NOT here: `ContextTracker.enrich()` puts it on every agent pane, card-backed
 * or not (G3), so reading it off the card session as well would be a second, staler source.
 *
 * Takes the open-session list rather than re-querying it, so a caller enriching both `agents` and
 * `shellPanes` off one snapshot (server.ts) pays for `listOpenSessions()` once, not twice.
 */
export function withCardFields(panes: AgentView[], sessions: CardSession[], db: BoardDb): AgentView[] {
  const open = sessions.filter((s) => s.paneId);
  if (open.length === 0) return panes;
  const byPane = new Map(open.map((s) => [s.paneId!, s]));
  return panes.map((p) => {
    const session = byPane.get(p.paneId);
    if (!session) return p;
    const card = db.getCard(session.cardId);
    return {
      ...p,
      branch: card?.branch ?? undefined,
      cardId: card?.id,
      cardTitle: card?.title,
      cardStatus: card?.status,
      ...(isAutoHandoffOffered(session, Date.now()) ? { handoffReady: true } : {}),
      ...(card?.held ? { held: true } : {}),
    };
  });
}

/** Index a snapshot's panes (agents AND bare shells) by pane id. */
export function panesById(snap: EngineSnapshot): Map<string, AgentView> {
  const map = new Map<string, AgentView>();
  for (const p of [...snap.agents, ...snap.shellPanes]) map.set(p.paneId, p);
  return map;
}

/**
 * Decide what a single open session's pane implies, without touching the database. Pure so the
 * whole reconciliation grammar — including the grace window and the "leave it alone" cases — is
 * unit-testable with plain objects.
 *
 * `null` means "nothing to do".
 */
export function reconcileOne(
  card: Card,
  session: CardSession,
  pane: AgentView | undefined,
  now: number,
): { kind: "orphan" } | { kind: "no-agent" } | { kind: "column"; status: CardStatus } | null {
  if (pane === undefined) {
    // Not yet visible in a snapshot taken moments after the start — give it one grace window.
    if (session.paneId === null) return null;
    if (now - session.startedAt < ORPHAN_GRACE_MS) return null;
    return card.status === "orphaned" ? null : { kind: "orphan" };
  }
  // REVIEW IS A LANDING, NOT A READING OF THE PANE. An agent that finished its turn reports `done`
  // for a moment and then `idle` for as long as it sits at its prompt, so mirroring `idle` bounces
  // the card straight back out of review — and then in again on the next turn, and out again. That
  // is not cosmetic: the copilot only ever reviews a card that IS in `review` on the tick it looks
  // (copilot.ts), so a card can finish its work and never be reviewed, with nothing to say so.
  // Real work takes it back out (the operator asked for more), and so does a question; sitting
  // quietly does not.
  if (card.status === "review" && pane.status === "idle") return null;
  // A bare shell is not an agent at its prompt: its `idle` must not move a card that never got one.
  if (pane.kind === "shell") {
    return card.status === "starting" && now - session.startedAt >= NO_AGENT_MS ? { kind: "no-agent" } : null;
  }
  const status = STATUS_COLUMN[pane.status];
  if (!status || status === card.status) return null;
  return { kind: "column", status };
}

/**
 * Close the card's open session when the operator moves it out of the live columns by hand.
 *
 * Without this a manual status never sticks: `setStatus` records no provenance, so the very next
 * poll reconciles the card back to whatever its pane is doing, and "Done" on a card whose agent is
 * still sitting there silently undoes itself a second later.
 *
 * The PANE IS LEFT ALONE, deliberately — closing a terminal is irreversible and can throw away
 * uncommitted work, and it must never be the side effect of moving a card between columns
 * (ADR 0002). The session row is a board fact; the pane belongs to the herd.
 */
export function releaseSession(db: BoardDb, cardId: string, status: CardStatus): void {
  if (isLiveStatus(status)) return;
  const session = db.openSessionFor(cardId);
  if (!session) return;
  // `done` for the one column that means the work is finished; `abandoned` for every other, which is
  // the same outcome a failed start already uses. ARCHIVED IS ABANDONED, not done: archiving a card
  // whose agent is still running is interrupting it, and recording that as a clean finish would make
  // the journal claim a completion that never happened.
  db.closeSession(session.id, status === "done" ? "done" : "abandoned");
}

/**
 * Open sessions whose pane the snapshot may not show yet: mid-migration, or migrated to hc on a bridge
 * that does not read hc (migrate-hc.ts). Reconcile spares them from orphaning while their pane is
 * absent, and drops them from here the first time it is present. In memory on purpose (`session` is
 * ephemeral): after a restart, a bridge that cannot see the pane orphans it — which is true.
 */
export const outOfSight = new Set<string>();

/**
 * Reconcile the whole board against one snapshot. Called from the state engine's update hook, so it
 * runs at exactly the poll cadence and nowhere else.
 *
 * A DISCONNECTED snapshot is ignored outright: its pane list is the last good one, not a current
 * one, and treating "the bridge lost Herdr" as "every pane vanished" would orphan the entire board
 * on a socket blip.
 */
export function reconcile(db: BoardDb, snap: EngineSnapshot, now: number = Date.now()): void {
  if (snap.bridge === "disconnected") return;
  const panes = panesById(snap);

  for (const session of db.listOpenSessions()) {
    if (outOfSight.has(session.id)) {
      // Unseen until its pane shows up in a snapshot; from then on, followed like any other.
      if (!session.paneId || !panes.has(session.paneId)) continue;
      outOfSight.delete(session.id);
    }
    const card = db.getCard(session.cardId);
    if (!card) continue;
    const pane = session.paneId ? panes.get(session.paneId) : undefined;

    // Copy the agent's own session id across as soon as Herdr reports one: the pane will die, the
    // transcript won't, and this is the only link between them.
    if (pane?.agentSessionId && pane.agentSessionId !== session.agentSessionId) {
      db.patchSession(session.id, { agentSessionId: pane.agentSessionId });
    }

    // The board's own handoff prompt is running (auto-handoff.ts): that spell is not the pane speaking,
    // and mirroring it would bounce a card out of `review` and back in. A question still gets through.
    if (pane && pane.status !== "blocked" && isAutoHandoffPending(session)) continue;

    const action = reconcileOne(card, session, pane, now);
    if (!action) continue;
    if (action.kind === "orphan") {
      db.closeSession(session.id, "lost");
      db.setStatus(card.id, "orphaned", "pane vanished from snapshot");
    } else if (action.kind === "no-agent") {
      // As a failed `agent.start`: the pane stays, so the next start re-opens it and launches there.
      db.closeSession(session.id, "abandoned");
      db.setStatus(card.id, "ready", NO_AGENT_REASON);
      db.recordEvent(card.id, "card.start_failed", { stage: "no-agent", paneId: session.paneId, error: NO_AGENT_REASON });
    } else {
      db.setStatus(card.id, action.status, paneReason(pane?.status));
    }
  }

  reconcileParents(db);
}

/**
 * Move every container card to whatever its children say. Runs in the same tick as the session
 * reconciliation and AFTER it, so a child that just changed column is already accounted for.
 *
 * A container has no pane of its own, so nothing else would ever move it — without this it would
 * sit in `backlog` while all its children finished.
 */
function reconcileParents(db: BoardDb): void {
  for (const [parentId, statuses] of db.childStatusesByParent()) {
    const parent = db.getCard(parentId);
    // An archived container is one you have put away on purpose — its children don't get to
    // resurrect it.
    if (!parent || parent.status === "archived") continue;
    const want = deriveParentStatus(statuses);
    if (want && want !== parent.status) db.setStatus(parentId, want, DERIVED_REASON);
  }
}

/**
 * Assemble the API view of every card, merging in live snapshot state.
 *
 * `copilotBusy` is the coordinator's in-flight set, passed in rather than looked up so this stays a
 * pure function of (database, snapshot, runtime facts).
 */
export function cardViews(
  db: BoardDb,
  snap: EngineSnapshot,
  opts: { includeArchived?: boolean; copilotBusy?: ReadonlySet<string> } = {},
): CardView[] {
  const panes = panesById(snap);
  const since = db.statusSince();
  return db.listCards(opts).map((card) => {
    const session = db.openSessionFor(card.id);
    const pane = session?.paneId ? panes.get(session.paneId) : undefined;
    const sessions = db.listSessions(card.id);
    const last = sessions.at(-1);
    return {
      ...card,
      session,
      runtime: pane ? runtimeOf(pane) : null,
      sessionCount: sessions.length,
      copilotBusy: opts.copilotBusy?.has(card.id) ?? false,
      ...gateOf(db, card.id),
      wrapupPending: last ? isPendingWrapup(last) : false,
      statusSince: since.get(card.id) ?? card.createdAt,
    };
  });
}

/** Where the card's gate stands: queued behind whom, running, and since when. */
function gateOf(db: BoardDb, id: string): Pick<CardView, "gateWaiting" | "gateSince" | "gateBehind"> {
  const queued = gatesWaiting.get(id);
  const holder = queued !== undefined ? gateHolder() : undefined;
  return {
    gateWaiting: queued !== undefined,
    gateSince: queued ?? gatesRunning.get(id) ?? null,
    gateBehind: holder ? (db.getCard(holder)?.title ?? null) : null,
  };
}

/** One card's view, or null when the id is unknown. */
export function cardView(
  db: BoardDb,
  snap: EngineSnapshot,
  id: string,
  copilotBusy?: ReadonlySet<string>,
): CardView | null {
  const card = db.getCard(id);
  if (!card) return null;
  const session = db.openSessionFor(card.id);
  const pane = session?.paneId ? panesById(snap).get(session.paneId) : undefined;
  const sessions = db.listSessions(card.id);
  const last = sessions.at(-1);
  return {
    ...card,
    session,
    copilotBusy: copilotBusy?.has(card.id) ?? false,
    ...gateOf(db, card.id),
    runtime: pane ? runtimeOf(pane) : null,
    sessionCount: sessions.length,
    wrapupPending: last ? isPendingWrapup(last) : false,
    prUrl: prUrlOf(db, card.id),
    statusSince: db.statusSince(card.id).get(card.id) ?? card.createdAt,
  };
}

/** See {@link CardView.prUrl}. Read by whoever decides between merging the PR and merging locally. */
export function prUrlOf(db: Pick<BoardDb, "listEvents">, cardId: string): string | null {
  const e = db.listEvents(cardId, EVENT_WINDOW).find((e) => e.type === "card.pr_opened" || e.type === "card.pr_updated");
  const url = (e?.payload as { url?: unknown } | undefined)?.url;
  return typeof url === "string" ? url : null;
}

// ── starting a card ───────────────────────────────────────────────────────────
//
// One call does the whole thing: `worktree.create` gives us a checkout, a workspace, a tab and a
// shell pane in a single RPC; `agent.start` turns that shell into an agent and waits for its TUI to
// be ready; `agent.prompt` hands it the spec. 1 card = 1 branch = 1 workspace, which is what makes
// the card's diff naturally scoped later on (git.ts) with no path bookkeeping at all.

/**
 * A git branch name from a card title. Git refuses a lot of things in a ref name (spaces, `..`, `~`,
 * `^`, `:`, `?`, `*`, `[`, `\`, a trailing `.` or `.lock`, a leading/trailing `/`), and a dictated
 * title contains most of them sooner or later — so this is a strict allowlist, not a blocklist.
 *
 * Pure + exported: this string ends up on disk as a directory name and in `git worktree add`, so
 * its edge cases are worth pinning down in a test rather than discovering from a shell error.
 */
export function branchFromTitle(title: string, prefix = "board/", max = 48): string {
  const slug = title
    .normalize("NFKD")
    // Drop combining marks so "réécrire" becomes "reecrire" rather than "r-crire".
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
  // An all-punctuation title slugs to nothing; a timestamp-free fallback would collide, so use the
  // card's own uniqueness instead (callers pass a suffix when they have one).
  return `${prefix}${slug || "card"}`;
}

/**
 * A herdr agent NAME from a branch. Live-verified constraint (0.7.5): `agent.start` rejects
 * anything that isn't `^[a-z][a-z0-9_-]{0,31}$` with `invalid_agent_name` — which a branch name
 * fails immediately, since it carries the `board/` prefix. So the slug after the last `/` is
 * sanitised again, more strictly, for this one field.
 *
 * Pure + exported: this is a server-side validation we can only satisfy by construction.
 */
export function agentNameFor(branch: string): string {
  const base = branch.split("/").pop() ?? branch;
  const name = base
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    // Must START with a letter — a branch like `2fa-login` would be rejected outright.
    .replace(/^[^a-z]+/, "")
    .slice(0, 32)
    .replace(/[-_]+$/, "");
  return name || "card";
}

/**
 * The start sequence races herdr twice, and both races are timing, not failure. Live-verified on
 * 0.7.5 with the identical call succeeding a second later:
 *
 *  - `agent.start` right after `worktree.create` → `agent_pane_busy: … is not an available shell`.
 *    The pane exists, but its shell is still sourcing its rc.
 *  - `agent.prompt` right after `agent.start` → `agent_not_ready: … is not an active named agent`.
 *    `agent.start` returns `interactive_ready: true`, yet the agent is not registered as a prompt
 *    target for another beat.
 *
 * So both calls retry on THOSE error codes and nothing else. A retry loop that swallows real
 * failures is worse than no retry loop — a bad agent kind must fail on the first attempt.
 *
 * Sized for the slow case: a fat zsh/bash rc, and a TUI that takes a moment to register.
 */
const HERDR_RETRY_ATTEMPTS = 6;
const HERDR_RETRY_BACKOFF_MS = 1000;

/** Herdr error codes that mean "not yet", as opposed to "no". */
const TRANSIENT_CODES = ["agent_pane_busy", "agent_not_ready"];

/**
 * How long to wait for a freshly launched agent's TUI to accept prompts.
 *
 * `agent.start` returns in milliseconds and does NOT wait (see mux/herdr09.ts) — the agent stays
 * `launch_pending` for seconds afterwards, and a prompt sent in that window is refused with
 * `agent_not_ready`. Claude Code cold-starts in ~2-4 s here; the budget is sized for a cold cache
 * and a slow disk.
 */
const AGENT_READY_TIMEOUT_MS = 60_000;
const AGENT_READY_POLL_MS = 1000;

/** How long to give a prompt to visibly land before we check whether it was submitted at all. */
const PROMPT_SETTLE_MS = 1500;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** True only for the two documented "not yet" codes above. Pure + exported for the test. */
export function isTransientHerdrError(err: unknown): boolean {
  return err instanceof Error && TRANSIENT_CODES.some((code) => err.message.includes(code));
}

/**
 * True when herdr's answer means the PANE OUTLIVED THE AGENT inside it — a restart, a crash, an agent
 * that exited on its own. The board's own session row still says "running", because nothing about a
 * dead agent reaches us until we try to talk to it.
 *
 * The counterpart of `isTransientHerdrError`: that one means "not yet", this one means "not any
 * more". Every caller that prompts a card's agent already has a branch for the session it KNOWS is
 * over — "this card has no running agent" — and this is that same situation, discovered one step
 * later. Forwarding herdr's own code instead is what put `agent_not_found: agent target w44:p1 not
 * found` on a phone screen, in place of the one sentence that helps: start the card again.
 *
 * Pure + exported for the test.
 */
export function isAgentGone(err: unknown): boolean {
  return err instanceof Error && err.message.includes("agent_not_found");
}

/** Run `fn`, retrying while herdr says "not yet". Every other error propagates immediately. */
async function retryWhileNotReady<T>(fn: () => Promise<T>, wait: (ms: number) => Promise<void>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= HERDR_RETRY_ATTEMPTS || !isTransientHerdrError(err)) throw err;
      await wait(HERDR_RETRY_BACKOFF_MS);
    }
  }
}

/**
 * Block until a freshly started agent will accept a prompt, or throw.
 *
 * Polls `agent.get` for `interactive_ready`, because that is the only signal herdr gives that
 * `agent.prompt` won't be refused — `agent.start` returns long before it (live-probed 2026-07-28,
 * ~2 ms, `agent_status: "unknown"`, `launch_pending: true`). A read that fails mid-launch is
 * treated as "not ready yet" rather than fatal: the pane is being rewritten under us.
 */
export async function waitForAgentReady(
  herdr: Mux,
  paneId: string,
  wait: (ms: number) => Promise<void> = sleep,
  budgetMs = AGENT_READY_TIMEOUT_MS,
): Promise<void> {
  const attempts = Math.max(1, Math.ceil(budgetMs / AGENT_READY_POLL_MS));
  for (let i = 0; i < attempts; i++) {
    try {
      const agent = await herdr.getAgent(paneId);
      if (agent.interactive_ready === true) return;
    } catch {
      // Mid-launch the pane may not resolve as an agent yet — keep waiting, not failing.
    }
    await wait(AGENT_READY_POLL_MS);
  }
  throw new Error(`agent did not become ready within ${Math.round(budgetMs / 1000)}s`);
}

/** Why a start attempt was refused, in the words the phone will show. */
export type StartError =
  | { kind: "no-repo"; message: string }
  | { kind: "busy"; message: string }
  | { kind: "already-running"; message: string }
  /** The card holds sub-tasks; the work is in those, not in it. */
  | { kind: "container"; message: string }
  /** The card declares a predecessor that hasn't finished. A gate, NOT a queue — see below. */
  | { kind: "blocked-by"; message: string }
  /** The local base and origin's could not be brought level — see `syncBaseWithOrigin`. */
  | { kind: "stale-base"; message: string }
  /** The card runs in a peer's environment: only its own start route sends it there (remote-launch.ts). */
  | { kind: "remote"; message: string }
  /** A shared card another pair claimed, or whose claim could not be pushed (ADR 0048 §7). */
  | { kind: "claimed"; message: string }
  | { kind: "herdr"; message: string };

export interface StartResult {
  card: Card;
  session: CardSession;
  worktree: CreatedWorktree;
  /** An agent was already in the pane and kept, so `promptText` was NOT sent — see the adopt branch. */
  adopted: boolean;
}

/**
 * How many cards currently hold a running agent. The semaphore is counted from the DATABASE, not
 * from a counter in memory: a bridge restart must not forget that three agents are already running.
 */
export function runningCards(db: BoardDb): number {
  return db.listOpenSessions().length;
}

/**
 * Is an agent already running in this pane?
 *
 * One `pane.get`, on an action path — never the poll loop. Any failure answers "no", which degrades
 * to the old behaviour (try to launch, and let herdr refuse); guessing "yes" on a broken read would
 * hand the card a session with nothing behind it.
 */
async function agentInPane(herdr: Mux, paneId: string): Promise<string | null> {
  try {
    const pane = await herdr.getPane(paneId);
    return pane.agent?.trim() ? pane.agent : null;
  } catch {
    return null;
  }
}

/**
 * Start (or relaunch) a card: worktree → agent → prompt.
 *
 * Idempotent-ish by design. `worktree.create` fails when the checkout directory already exists
 * (live-verified — herdr surfaces git's own "existe déjà"), which is precisely the relaunch case,
 * so we fall back to `worktree.open`, which returns the live workspace with `already_open: true`.
 * That single fallback covers both "this card ran before and its pane died" and "someone opened the
 * worktree by hand in the TUI".
 *
 * `promptText` defaults to the card's spec. A relaunch passes the handoff instead (see handoff.ts).
 */

/**
 * Send a prompt and make sure it was actually RECEIVED. Two failures, both live-verified on herdr
 * 0.7.5 (2026-07-28), and neither of which the ack tells you about:
 *
 * 1. **The prompt is typed but not submitted.** A multi-line prompt lands in Claude Code's box as
 *    `[Pasted text #N +M lines]` and sits there; one `Enter` afterwards submits it untouched. Same
 *    class as the `send_text` + `send_keys` race docs/reference/HERDR_API.md documents — an ack means herdr took
 *    the bytes, never that the TUI acted on them.
 *
 * 2. **The prompt is swallowed whole by a first-run modal.** Claude Code asks "Is this a project you
 *    trust?" the first time it runs in a directory — and herdr reports `interactive_ready: true`
 *    while that dialog is up, so there is no state to wait for. The prompt text is eaten by the
 *    select and its Enter answers "Yes, I trust this folder". Nothing is typed, nothing runs, and
 *    the pane looks perfectly normal afterwards. This hits EVERY card, because every card gets a
 *    brand-new worktree directory, and it is silent.
 *    **No longer true (herdr 0.9.5 + Claude Code 2.1.318, docs/reference/HERDR_API.md):** the default is now
 *    « No, exit », herdr reports the dialog as `blocked` and refuses the prompt (`agent_blocked`).
 *    `blocked` counts as landed below, so no Enter ever reaches it; `startCard` pre-trusts instead.
 *
 * So: read the state back and look, the same rule `web/src/lib/reply-action.ts` applies to replies.
 * An agent that received a prompt is `working` (or `blocked`); one still `idle` did not.
 *
 * `firstAfterLaunch` enables the second re-send, and is set ONLY right after a launch — where the
 * modal can appear. Re-sending a follow-up whose turn merely finished inside the settle window
 * would make the agent do the work twice.
 */

/**
 * `~/.claude.json` with `dir` marked trusted: Claude Code's « Do you trust this folder » never shows
 * there. Pure. Both slash forms on Windows — shortcut: the key format Claude Code uses there was not
 * verified live; drop the one it doesn't read once it is.
 */
export function withTrustedFolder(config: Record<string, unknown>, dir: string): Record<string, unknown> {
  const projects = { ...((config.projects as Record<string, Record<string, unknown>> | undefined) ?? {}) };
  for (const key of new Set([dir, dir.replaceAll("\\", "/")])) projects[key] = { ...projects[key], hasTrustDialogAccepted: true };
  return { ...config, projects };
}

/**
 * Pre-approve a checkout in Claude Code, for every launch (a card, a peer's): since Claude Code 2.1.x
 * the trust dialog defaults to « No, exit », and herdr 0.9 refuses to prompt past it (docs/reference/HERDR_API.md).
 * `$CLAUDE_CONFIG_DIR/.claude.json` when set — where Claude Code reads it. Best-effort.
 */
export function trustFolder(dir: string, file = join(process.env.CLAUDE_CONFIG_DIR || homedir(), ".claude.json")): void {
  try {
    let cfg: Record<string, unknown> = {};
    try {
      cfg = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") return; // unreadable or mid-write: never clobber it
    }
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(withTrustedFolder(cfg, dir), null, 2), { mode: 0o600 });
    renameSync(tmp, file);
  } catch (err) {
    console.warn(`[board] could not pre-trust ${dir}: ${(err as Error).message}`);
  }
}

/**
 * Launch an agent in a pane and don't return until it will accept a prompt.
 *
 * Wraps the two herdr races this project keeps tripping over (see the TRANSIENT_CODES comment): the
 * pane's shell may still be sourcing its rc, and `agent.start` returns long before the agent is a
 * valid prompt target. Every caller that starts an agent must go through here — a direct
 * `startAgent` is how you get a pane with a shell prompt and no agent in it.
 */
export async function launchAgent(
  herdr: Mux,
  paneId: string,
  kind: string,
  name: string,
  wait: (ms: number) => Promise<void> = sleep,
  /** Extra CLI arguments for the agent — a template's model flag (ADR 0026). */
  args: string[] = [],
): Promise<void> {
  await retryWhileNotReady(() => herdr.startAgent({ paneId, kind, name, ...(args.length ? { args } : {}) }), wait);
  await waitForAgentReady(herdr, paneId, wait);
}

/**
 * "It landed" = the agent is doing something, or — hc only — it has started a turn since before the
 * send: a turn of a few seconds is already `done` when we look again. `idle` with the same turn
 * means it never saw it. Herdr 0.9 has no turn counter (`revision` there is the pane's), so it keeps
 * the status rule alone. Pure.
 */
export function promptLanded(a: Pick<WireAgent, "agent_status" | "turn"> | undefined, turnBefore: number | undefined): boolean {
  if (a?.agent_status === "working" || a?.agent_status === "blocked") return true;
  return typeof turnBefore === "number" && typeof a?.turn === "number" && a.turn > turnBefore;
}

export async function promptAndConfirm(
  herdr: Mux,
  paneId: string,
  text: string,
  wait: (ms: number) => Promise<void> = sleep,
  /** `local`: an agent's own command (`/clear`, `/model`) — it starts no turn, so nothing could confirm it. */
  opts: { firstAfterLaunch?: boolean; local?: boolean } = {},
): Promise<boolean> {
  text = stripControls(text); // a spec, a comment, an agent's text: no escape sequence reaches the pane (S9)
  if (opts.local) {
    // shortcut: sent, never confirmed — no Enter into an empty box, no false « did not take ».
    await retryWhileNotReady(() => herdr.promptAgent({ target: paneId, text }), wait);
    await wait(PROMPT_SETTLE_MS);
    return true;
  }
  const read = () => herdr.getAgent(paneId).catch(() => undefined);
  const turnBefore = (await read())?.turn;
  const landed = (a: Pick<WireAgent, "agent_status" | "turn"> | undefined) => promptLanded(a, turnBefore);

  const started = await retryWhileNotReady(() => herdr.promptAgent({ target: paneId, text }), wait);
  if (started === true) return true;
  if (started !== undefined) {
    // hc said it did not take (HERDR_CORE_API.md §2b): the draft sits in the box. Enter submits it —
    // but ONLY in front of an agent reporting itself at rest. Without a status, what is on screen may
    // be the trust dialog, where an Enter answers « No, exit » (§2c). Never resent: no double work.
    const agent = await read();
    if (landed(agent)) return true; // a short turn already over: hc missed its `working`
    if (agent?.agent && (agent.agent_status === "idle" || agent.agent_status === "done")) {
      await herdr.sendPaneKeys(paneId, ["Enter"]);
      await wait(PROMPT_SETTLE_MS);
      if (landed(await read())) return true;
    }
    console.warn(`[board] pane ${paneId}: prompt did not take`);
    return false;
  }
  await wait(PROMPT_SETTLE_MS);
  if (landed(await read())) return true;

  // Either the text is sitting unsubmitted in the box, or a modal is in front of it. One Enter
  // covers both: it submits the draft, or it answers the modal.
  await herdr.sendPaneKeys(paneId, ["Enter"]);
  await wait(PROMPT_SETTLE_MS);
  const now = landed(await read());
  if (now || !opts.firstAfterLaunch) return now;

  // Still nothing, on the FIRST prompt after a launch — the text was swallowed whole. Re-send it
  // now that whatever ate it is gone. Only ever on a first prompt (see the header): re-sending a
  // follow-up whose turn merely finished fast would make the agent do the work twice.
  await retryWhileNotReady(() => herdr.promptAgent({ target: paneId, text }), wait);
  await wait(PROMPT_SETTLE_MS);
  if (landed(await read())) return true;
  console.warn(`[board] pane ${paneId}: prompt did not take after two attempts`);
  return false;
}

/** The card's start, with the mention waker kept out until it has typed its first prompt (mention-wake.ts). */
export function startCard(...args: Parameters<typeof startCardNow>): ReturnType<typeof startCardNow> {
  return whileLaunching(args[3], () => startCardNow(...args));
}

async function startCardNow(
  db: BoardDb,
  herdr: Mux,
  cfg: Config,
  cardId: string,
  opts: {
    promptText?: string;
    sleep?: (ms: number) => Promise<void>;
    git?: GitRunner;
    /** For a template's model flag; the shipped table when absent (ADR 0026). */
    adapters?: Record<string, AgentAdapter>;
  } = {},
): Promise<{ ok: true; value: StartResult } | { ok: false; error: StartError }> {
  const card = db.getCard(cardId);
  if (!card) return { ok: false, error: { kind: "herdr", message: "card not found" } };

  // A container's children hold the work. Starting it would cut a branch and a worktree for a card
  // nobody is going to write in, and then its derived status would fight the agent's.
  const children = db.listChildren(cardId);
  if (children.length > 0) {
    return {
      ok: false,
      error: {
        kind: "container",
        message: `this card holds ${children.length} sub-task${children.length === 1 ? "" : "s"} — start one of those`,
      },
    };
  }

  // THE DEPENDENCY IS A GATE, NOT A TRIGGER. Nothing here ever starts a card on its own: when a
  // predecessor finishes, its successor becomes startABLE, and you are the one who starts it. An
  // agent that launches itself writes code and spends quota with nobody watching, which is the one
  // thing this whole board is arranged against.
  const predecessor = card.dependsOn ? db.getCard(card.dependsOn) : null;
  if (predecessor && predecessor.status !== "done" && predecessor.status !== "archived") {
    return {
      ok: false,
      error: { kind: "blocked-by", message: `waiting on “${predecessor.title}” to finish first` },
    };
  }

  // Never a local fallback for a card that names a peer's environment (ADR 0046 §4).
  if (card.environment) {
    return { ok: false, error: { kind: "remote", message: `this card runs in ${card.environment.name} on ${card.environment.peer} — start it from its card` } };
  }

  if (!card.repoPath) {
    return {
      ok: false,
      error: { kind: "no-repo", message: "set the card's repo path before starting it" },
    };
  }
  const open = db.openSessionFor(cardId);
  if (open) {
    // After a reboot the card's terminal comes back as a bare shell and its session stays open: that
    // is a card with no agent, and relaunching it is the way out. One still starting is not.
    if (card.status === "starting" || (open.paneId && (await agentInPane(herdr, open.paneId)))) {
      return {
        ok: false,
        error: { kind: "already-running", message: "this card already has a session running" },
      };
    }
    db.closeSession(open.id, "lost");
  }
  // The conversation the last agent held on this branch, resumed rather than restarted (`claude --resume`).
  const lastAgentSession = db.listSessions(cardId).findLast((s) => s.agentSessionId)?.agentSessionId ?? null;
  // The settings screen's number wins over the env default when it has been set — see
  // `BoardDb.maxAgents`. Read here rather than at boot, so raising it takes effect on the next tap
  // instead of on a bridge restart.
  const maxAgents = db.maxAgents() ?? cfg.boardMaxAgents;
  if (maxAgents > 0 && runningCards(db) >= maxAgents) {
    return {
      ok: false,
      error: {
        kind: "busy",
        message: `${maxAgents} agents already running — finish or hand one off first`,
      },
    };
  }

  // ADR 0048 §7: last of the gates, so a card that would not start anyway is not claimed for nothing.
  const refused = await claimForLaunch(db, card);
  if (refused) return { ok: false, error: { kind: "claimed", message: refused } };

  const branch = card.branch ?? branchFromTitle(card.title, cfg.boardBranchPrefix);
  // The card's own template, else its phase's (ADR 0026). Its kind yields to one the card names.
  const pipeline = resolvePipeline(card, card.phaseId ? db.getPhase(card.phaseId) : null, card.repoPath ? db.repoFlow(card.repoPath) : null, db.listTemplates(), db.listFlows());
  // A later step whose launch failed (ADR 0031) is resumed — that role, that prompt — not role 0 again.
  const owed = owedStep(db.listEvents(cardId, 200));
  const step = owed && pipeline[owed.index] ? owed : null;
  const template = pipeline[step?.index ?? 0] ?? null;
  const kind = card.agentKind ?? template?.agentKind ?? cfg.boardAgentKind;

  // THE REAL HANDOFF BETWEEN TWO CARDS IS THE BRANCH. A task that follows another needs the code
  // the first one wrote, not a summary of it — so a dependent card forks from its predecessor's
  // branch rather than from the repo's base ref. Falls back to its own base when the predecessor
  // never actually ran (it has no branch), OR when it ran and its branch was since cleaned up
  // after merge — `card.branch` outlives the ref (see `branchExists`), and handing a deleted ref
  // to `worktree.create` as `base` fails immediately, before this even reaches herdr's retry path.
  //
  // UNLESS THAT WORK HAS LANDED (ADR 0034). The board merges in squash, so a merged predecessor's
  // branch is not an ancestor of the base: forking from it re-carries its commits into this card's
  // PR, and its `changes/` fragment is released twice. Its code is in the base by then — fork there.
  const predecessorBranch =
    predecessor?.branch && !hasLanded(db, predecessor.id) && (await branchExists(card.repoPath, predecessor.branch, opts.git))
      ? predecessor.branch
      : null;
  // The card's own base (`baseOf`, git.ts): the one answer every diff of it will read later.
  // …unless that base is a finished lot's branch (a follow-up of one of its cards): that lot's base.
  const filedBase = await baseOf(card, opts.git);
  const ownBase = filedBase && landedBase(db, card, filedBase);
  const base = predecessorBranch ?? ownBase;

  // A NEW BRANCH FORKS FROM THE MORE COMPLETE OF THE LOCAL BASE AND ORIGIN'S — see
  // `syncBaseWithOrigin`. Not for a predecessor's branch: that one IS the handoff, as it stands.
  let baseSync: string | null = null;
  if (!predecessorBranch) {
    const synced = await syncBaseWithOrigin(card.repoPath, ownBase, branch, opts.git);
    if (!synced.ok) {
      db.recordEvent(cardId, "card.start_failed", { stage: "base", error: synced.error });
      return { ok: false, error: { kind: "stale-base", message: synced.error } };
    }
    baseSync = synced.note;
  }

  // Before the checkout exists, so the notes this bridge is about to write into it are invisible to
  // git from the first `status`. In `.git/info/exclude`, never the project's `.gitignore` — see
  // `ensureBoardExcluded`. Idempotent and best-effort: an unwritable .git is not a reason to refuse
  // to start a card.
  void ensureBoardExcluded(card.repoPath).catch(() => {});

  let worktree: CreatedWorktree;
  try {
    worktree = await herdr.createWorktree({
      cwd: card.repoPath,
      branch,
      base,
      label: card.title.slice(0, 40),
      show: cardTab(card),
    });
  } catch (createErr) {
    // The checkout already exists — the relaunch path. Open it instead; only if THAT fails too do
    // we report, and we report the create error, which is the one that names the real problem.
    try {
      worktree = await herdr.openWorktree({ cwd: card.repoPath, branch, show: cardTab(card) });
    } catch {
      return { ok: false, error: { kind: "herdr", message: (createErr as Error).message } };
    }
  }

  // Record the workspace BEFORE launching the agent: if agent.start times out, the card must still
  // remember which worktree it owns, or the next attempt would try to create it all over again.
  // `baseRef` is persisted as RESOLVED, not as configured: it is also the left side of every diff
  // this card shows (git.ts), so leaving it at "main" after forking from a predecessor would make
  // the card's diff include the predecessor's work as if this agent had written it.
  // NOT the resolved kind (ADR 0026): `card.agentKind` stays the operator's explicit choice, or the
  // pipeline's later roles would inherit the first role's kind (pipeline.ts). The session carries it.
  db.patchCard(cardId, { branch, baseRef: base, workspaceId: worktree.workspaceId });
  db.recordEvent(cardId, "card.worktree", {
    branch,
    base,
    ...(predecessor ? { after: predecessor.title } : {}),
    path: worktree.checkoutPath,
    workspaceId: worktree.workspaceId,
    reused: worktree.alreadyOpen,
    ...(baseSync ? { baseSync } : {}),
  });

  const session = db.openSession({ cardId, paneId: worktree.paneId, agentKind: kind });
  db.setStatus(cardId, "starting", "card started");

  // ADOPT AN AGENT THAT IS ALREADY THERE, rather than trying to launch a second one.
  //
  // Filing a card ends its SESSION, never its pane (ADR 0002) — so a card that was marked done and
  // is now being restarted still has its agent sitting in the worktree, holding the name. Launching
  // over it answers `agent_name_taken`, which is how this was found: a card that could not be
  // restarted to settle the merge conflict that was blocking it.
  //
  // Adopted WITHOUT a prompt: this agent already lived the task, and re-sending the spec would make
  // it start over. The card gets its session back and the operator says what happens next.
  const existing = await agentInPane(herdr, worktree.paneId);
  if (existing) {
    db.recordEvent(cardId, "card.agent_adopted", { paneId: worktree.paneId, agent: existing });
    db.setStatus(cardId, "working", "adopted the agent already in this worktree");
    return { ok: true, value: { card: db.getCard(cardId)!, session, worktree, adopted: true } };
  }

  // Dependencies before the first prompt. A failed install is told on the card and never blocks the start.
  const depFailures = await installDeps(worktree.checkoutPath).catch((e) => [(e as Error).message]);
  if (depFailures.length) db.recordEvent(cardId, "card.install_failed", { stage: "install", error: depFailures.join("\n") });

  let resumed: string | null = null;
  try {
    const wait = opts.sleep ?? sleep;
    resumed = kind === "claude" && !step && lastAgentSession && (await new ClaudeTranscriptSource(cfg.transcriptRoot).resolve(lastAgentSession)) ? lastAgentSession : null;
    const args = [...modelArgs(kind, template?.model, opts.adapters, db.repoModel(card.repoPath, kind)), ...(resumed ? ["--resume", resumed] : [])];
    syncAtLaunch((opts.adapters ?? BUILTIN_ADAPTERS)[kind], worktree.checkoutPath, card.repoPath, db.repoModel(card.repoPath, kind));
    if (template && !step) db.recordEvent(cardId, "card.template", { templateId: template.id, name: template.name, key: template.key, kind, ...(args.length ? { args, model: template.model } : {}) });
    // A repo never opened in Claude Code puts its trust dialog up, cursor on « No, exit ».
    if (kind === "claude") trustFolder(worktree.checkoutPath);
    await launchAgent(herdr, worktree.paneId, kind, agentNameFor(branch), wait, [...args, ...leanArgs(kind, cfg, card.repoPath, db.repoKeptMcp(card.repoPath), worktree.checkoutPath, card.spec)]);
    if (resumed) {
      db.patchSession(session.id, { agentSessionId: resumed });
      db.recordEvent(cardId, "session.resumed", { sessionId: session.id, paneId: worktree.paneId, agentSessionId: resumed });
    }
    if (step && template) {
      // Journaled once up, as `swapRole` does. The previous bilan is spent only when its report is in
      // the prompt — a step journaled without one (#77) falls back to brief + card, so the bilan stays.
      db.recordEvent(cardId, "card.pipeline_step", { index: step.index, to: session.id, templateId: template.id, name: template.name, kind, ...(args.length ? { args, model: template.model } : {}) });
      if (step.prompt) await Bun.file(join(worktree.checkoutPath, BILAN_REL_PATH)).delete().catch(() => {});
    }
  } catch (err) {
    // The agent never came up, so this session never existed in any meaningful sense — close it and
    // put the card back where it can be retried. Leaving it open would wedge the card: its pane is a
    // live SHELL, so reconciliation would never orphan it, and every retry would answer
    // "already running" forever. The worktree stays recorded, so the retry re-opens it rather than
    // rebuilding it, and lands on this very same shell pane.
    db.closeSession(session.id, "abandoned");
    db.setStatus(cardId, "ready", "agent failed to start");
    // A resumed step that fails again stays owed.
    db.recordEvent(cardId, "card.start_failed", step && template
      ? { stage: "pipeline", step: step.index, role: template.name, ...(step.prompt ? { prompt: step.prompt } : {}), error: (err as Error).message }
      : { stage: "agent.start", error: (err as Error).message });
    return { ok: false, error: { kind: "herdr", message: `agent.start: ${(err as Error).message}` } };
  }

  // The other half of the warm start: the code is already in the branch, and this says so — plus
  // whatever the copilot made of the predecessor's work, which is the closest thing to a handoff
  // note that exists across two cards.
  const after = predecessor
    ? { title: predecessor.title, notes: db.listReviews(predecessor.id).at(-1)?.notes ?? null }
    : undefined;
  // The brief goes in front of the card's first prompt — never in front of a special one (a conflict
  // to settle, say), which is a message to an agent that already has its role.
  const hcHint = worktree.workspaceId === HC_SPACE ? `\n\n${HC_NO_NOTIFY_HINT}` : "";
  // An `@agent` left while no agent ran is told here, in the brief (mention-wake.ts).
  const mention = mentionOwed(db, cardId);
  const briefText = opts.promptText ?? step?.prompt ?? (resumed ? RESUME_PROMPT : null) ?? composePrompt(template?.brief ?? "", `${initialPrompt(card, after)}${hcHint}\n\n${bilanPrompt()}\n\n${manualChecksPrompt(card.id)}`);
  const text = mention ? `${briefText}\n\n${mentionNotice(cardId, mention.from)}` : briefText;
  try {
    // First prompt after a launch: the draft may sit unsubmitted (the trust dialog is pre-empted above).
    const landed = await promptAndConfirm(herdr, worktree.paneId, text, opts.sleep ?? sleep, { firstAfterLaunch: true });
    db.recordEvent(cardId, "card.prompted", { chars: text.length });
    // Not landed: the waker tells it once the agent is at rest.
    if (mention && landed) recordMentionTold(db, cardId, mention);
  } catch (err) {
    // The agent IS up; only the prompt failed. That's recoverable by hand (or by POST …/prompt), so
    // don't tear anything down — say so and keep the session.
    db.recordEvent(cardId, "card.start_failed", { stage: "agent.prompt", error: (err as Error).message });
    return {
      ok: false,
      error: { kind: "herdr", message: `agent started but the prompt failed: ${(err as Error).message}` },
    };
  }

  return { ok: true, value: { card: db.getCard(cardId)!, session, worktree, adopted: false } };
}

/** Why a suggestion too small for a card could not, in the end, be finished on the spot. */
export type FinishNowError =
  | { kind: "not-tiny"; message: string }
  | { kind: "already-done"; message: string }
  | { kind: "no-session"; message: string }
  | { kind: "herdr"; message: string };

/**
 * FINISH IT NOW. Hand a suggestion the copilot judged too small for a card (`TinyTodo`, criterion in
 * copilot.ts) straight to the agent that produced it.
 *
 * There is nothing to set up, and that is the whole point. The work belongs on the branch the
 * reviewed card is already sitting in, its agent is still at its prompt with the context open, and
 * a card — plus a worktree, plus a second agent — to write one line into a tracking file costs more
 * than the line. So this creates nothing and starts nothing: it prompts the reviewed card's own
 * open pane, and marks the suggestion as handed over.
 *
 * NOT AUTOMATIC, and it never will be. The operator taps it, exactly like `startCard` — an agent
 * that picks up work nobody handed it writes code and spends quota with nobody watching, which is
 * the one thing this board is arranged against.
 */
export async function finishNow(
  db: BoardDb,
  herdr: Mux,
  /** The REVIEWED card — the one whose agent does the work, and whose review holds the suggestion. */
  cardId: string,
  todo: { reviewId: string; title: string },
  /** Injectable so the tests don't pay promptAndConfirm's settle window. */
  wait?: (ms: number) => Promise<void>,
): Promise<{ ok: true; paneId: string } | { ok: false; error: FinishNowError }> {
  const review = db.getReview(todo.reviewId);
  const found = review?.cardId === cardId ? review.todos.find((t) => t.title === todo.title) : undefined;
  // A review id from another card must not reach through: the write gate is per-request, not per
  // card, and everything below prompts THIS card's pane with text taken from that review.
  if (!found?.tiny) {
    return {
      ok: false,
      error: { kind: "not-tiny", message: "no such suggestion on this card's reviews" },
    };
  }
  // Already sent. Refused rather than repeated — a second delivery makes the agent do the same edit
  // twice, which is the hazard promptAndConfirm's header is about.
  if (found.tiny.doneAt !== null) {
    return { ok: false, error: { kind: "already-done", message: "this one has already been sent" } };
  }
  const session = db.openSessionFor(cardId);
  if (!session?.paneId) {
    return {
      ok: false,
      // Says what is left, because something is: the suggestion stays on the review, spec and all,
      // for a person to act on or to make a card of.
      error: { kind: "no-session", message: "this card's agent is gone — the suggestion stays on the review" },
    };
  }
  const text = finishNowPrompt(found.title, found.tiny);
  try {
    await promptAndConfirm(herdr, session.paneId, text, wait);
  } catch (err) {
    // A pane whose agent died since the last snapshot is the same situation as no session at all,
    // and gets the same sentence — see requestHandoff, which reads the same way.
    if (isAgentGone(err)) {
      return {
        ok: false,
        error: { kind: "no-session", message: "this card's agent is gone — the suggestion stays on the review" },
      };
    }
    return { ok: false, error: { kind: "herdr", message: (err as Error).message } };
  }
  // Marked only once the prompt is confirmed delivered: a suggestion marked done by a send that
  // never landed is one nobody will ever look at again.
  db.markTinyTodoDone(todo.reviewId, todo.title);
  db.recordEvent(cardId, "card.finished_now", {
    paneId: session.paneId,
    reviewId: todo.reviewId,
    title: todo.title,
    chars: text.length,
  });
  return { ok: true, paneId: session.paneId };
}

/**
 * What the agent is asked, when a suggestion is finished on the spot rather than filed. Pure +
 * exported, same as {@link initialPrompt}, so the exact words are reviewable in a test.
 *
 * Says it is small and where it comes from, because the agent is mid-wrapup on the very work this
 * came out of: without that framing an instruction arriving out of nowhere reads as a new
 * assignment, and an agent that thinks it has a new assignment goes looking for a branch to cut.
 * It is already on the right one.
 */
export function finishNowPrompt(title: string, todo: { spec: string | null; acceptance: string[] }): string {
  // A commit ask is not "one more small edit": route it to the commit wording, which names the
  // exact git gesture — otherwise the agent gets "commit the files" with no command and improvises.
  if (isCommitFollowUp({ title, spec: todo.spec ?? undefined, acceptance: todo.acceptance })) {
    return commitRequestPrompt();
  }
  const parts = [
    [
      "One more small thing on the branch you are already in, before you stop. It came out of the",
      "review of the work you just finished, and it is too small to be worth its own card — do it",
      "here, now, and nothing else:",
    ].join("\n"),
    todo.spec?.trim() || title.trim(),
  ];
  if (todo.acceptance.length > 0) {
    parts.push(["It is done when:", ...todo.acceptance.map((a) => `- ${a}`)].join("\n"));
  }
  return parts.join("\n\n");
}

/**
 * A follow-up whose whole job is committing work the agent left uncommitted — and nothing else.
 *
 * The agent stopped one gesture before the end: modified and untracked files sit in its checkout,
 * and the review saw them in the working-tree diff. That is not a task for a new card, a new
 * worktree and a new agent — it is one prompt to the agent that is still sitting in the right
 * branch. Pure + exported so both the review filter (copilot.ts) and the commit route below agree
 * on what counts, instead of each guessing from the title.
 *
 * Bilingual on purpose (FR/EN): the copilot writes in either language. Narrow on purpose too: it
 * takes BOTH a commit word AND an uncommitted word — "commit and push the feature" is real work
 * with a commit in it, not a commit-only ask, and must stay a card.
 */
export function isCommitFollowUp(task: {
  title: string;
  spec?: string | null;
  acceptance?: string[];
}): boolean {
  const text = [task.title, task.spec ?? "", ...(task.acceptance ?? [])].join("\n").toLowerCase();
  const saysCommit =
    /commit/.test(text) || /\bcommi?t(e|er|ez|ter)\b/.test(text) || /valider? les fichiers/i.test(text);
  if (!saysCommit) return false;
  return (
    /uncommit/.test(text) ||
    /non[ -]?commit/.test(text) ||
    /non[ -]?commis/.test(text) ||
    /non[ -]?valid/.test(text) ||
    /untrack/.test(text) ||
    /oubli/.test(text) ||
    /forgot/.test(text) ||
    /not (yet )?committed/.test(text) ||
    /working[ -]?tree/.test(text) ||
    /modifi[^.]*non[^.]*commit/.test(text) ||
    /fichier[^.]*non[^.]*commit/.test(text)
  );
}

/**
 * What the card's own agent is asked when it only has to commit. Pure + exported so the exact
 * words are reviewable in a test rather than only in a terminal.
 *
 * Names the gesture (`git add -A` + `git commit`, never push) because "commit your files" alone
 * leaves the agent to improvise — and an agent that improvises around uncommitted work sometimes
 * stashes, sometimes opens a new branch, sometimes does nothing. `.board/` is excluded for the
 * same reason every diff excludes it (git.ts `isBoardPath`): it is the bridge's own notes, not
 * the card's work. Nothing else: the agent stopped before the end, it does not get a new task.
 */
export function commitRequestPrompt(): string {
  return [
    "Commit now everything uncommitted on the branch you are already in, and nothing else.",
    "Run `git add -A` (excluding `.board/`, which is the board's own notes, never the work), then",
    "`git commit` with a short message describing the work. Do not push, do not start anything new,",
    "do not modify any file — only commit what is already there.",
    "Commite maintenant tout ce qui est non commité sur ta branche actuelle, et rien d'autre.",
  ].join("\n");
}

/** Why a commit request could not be sent to the card's agent. */
export type RequestCommitError =
  | { kind: "not-found"; message: string }
  | { kind: "no-session"; message: string }
  | { kind: "herdr"; message: string };

/**
 * ASK THE CARD'S OWN AGENT TO COMMIT. The counterpart of {@link finishNow} for the one ask that
 * is never a review suggestion: the agent stopped before `git commit`, and the fix is one prompt
 * to the pane that is still in the right worktree.
 *
 * Creates nothing and starts nothing — same rule as `finishNow`. The prompt is fixed (see
 * {@link commitRequestPrompt}), so the tap cannot drift into a new assignment. Pending commit
 * actions from past reviews are marked sent on success: the ask happened, and a second row saying
 * the same thing would only invite sending it twice.
 *
 * NOT AUTOMATIC, like every other prompt here: the operator taps it, and an agent that picks up
 * work nobody handed it is the one thing this board is arranged against.
 */
export async function requestCommit(
  db: BoardDb,
  herdr: Mux,
  cardId: string,
  wait?: (ms: number) => Promise<void>,
): Promise<{ ok: true; paneId: string } | { ok: false; error: RequestCommitError }> {
  const card = db.getCard(cardId);
  if (!card) {
    return { ok: false, error: { kind: "not-found", message: "card not found" } };
  }
  const session = db.openSessionFor(cardId);
  if (!session?.paneId) {
    return {
      ok: false,
      error: { kind: "no-session", message: "this card's agent is gone — relaunch it to commit" },
    };
  }
  try {
    await promptAndConfirm(herdr, session.paneId, commitRequestPrompt(), wait);
  } catch (err) {
    if (isAgentGone(err)) {
      return {
        ok: false,
        error: { kind: "no-session", message: "this card's agent is gone — relaunch it to commit" },
      };
    }
    return { ok: false, error: { kind: "herdr", message: (err as Error).message } };
  }
  // The ask happened — silence the pending commit rows so they cannot be sent twice. A second
  // delivery makes the agent commit an empty tree, or worse, commit work that landed since.
  for (const review of db.listReviews(cardId)) {
    for (const todo of review.todos) {
      if (!todo.tiny || todo.tiny.doneAt !== null) continue;
      if (isCommitFollowUp({ title: todo.title, spec: todo.tiny.spec, acceptance: todo.tiny.acceptance })) {
        db.markTinyTodoDone(review.id, todo.title);
      }
    }
  }
  db.recordEvent(cardId, "card.commit_requested", { paneId: session.paneId });
  return { ok: true, paneId: session.paneId };
}

/**
 * The verdict a converted card's review carries. Not one of the copilot's three (`complete`,
 * `partial`, `drift`) on purpose: the card screen prints the verdict as the block's title, and
 * "Reviewed" over an action a person attached by hand would be a sentence nobody wrote.
 */
export const CONVERTED_VERDICT = "converted";

/** Why a card could not be turned into an action on another one. */
export type ConvertError = { kind: "not-found" | "no-target" | "self"; message: string };

/**
 * CONVERT A CARD INTO AN ACTION. The manual half of the arbitrage the copilot already makes on its
 * own follow-ups (`isTinyFollowUp`, copilot.ts): this work does not deserve a card, a worktree and
 * an agent of its own — it deserves one prompt to an agent that is already in the right place.
 *
 * Same storage as the copilot's, deliberately: the card's spec and acceptance become a `TinyTodo` on
 * a review of the TARGET card, so it renders as the same row and `finishNow` hands it over the same
 * way. Nothing here starts anything — it is the operator who taps "finish it now" afterwards.
 *
 * And the card goes. Leaving it on the board is the one outcome this cannot have: the point of the
 * conversion is that the work stops being something to triage, filter and drag around, and a card
 * plus an action saying the same thing is that chore twice over. What was in it survives as the
 * action's spec, which the row shows in full when the target's agent is gone.
 */
export function convertToAction(
  db: BoardDb,
  /** The card that stops being one. */
  cardId: string,
  /** The card the action lands on — the one whose agent would do it. */
  targetId: string,
): { ok: true; reviewId: string; title: string } | { ok: false; error: ConvertError } {
  const card = db.getCard(cardId);
  if (!card) return { ok: false, error: { kind: "not-found", message: "card not found" } };
  const target = db.getCard(targetId);
  if (!target) {
    return { ok: false, error: { kind: "no-target", message: "no card to put the action on" } };
  }
  if (target.id === card.id) {
    return { ok: false, error: { kind: "self", message: "a card cannot become an action on itself" } };
  }
  // ponytail: one review row per conversion — two conversions onto the same card are two blocks on
  // its screen, each with its own timestamp. Append into one block if that ever reads as noise.
  const review = db.createReview({
    cardId: target.id,
    verdict: CONVERTED_VERDICT,
    todos: [
      {
        title: card.title,
        cardId: null,
        tiny: { spec: card.spec, acceptance: card.acceptance, doneAt: null },
      },
    ],
    convertedFrom: card.id,
  });
  // Children and dependents are detached rather than deleted by `deleteCard` — a sub-task of the
  // converted card is real work, and it stays on the board on its own.
  db.deleteCard(card.id);
  // The title comes back with the review id because `finishNow` matches a suggestion by EXACT title
  // and this one is the card's, not whatever the row that offered the conversion was labelled. A
  // caller that guesses gets it wrong the moment a promoted card was renamed — after the delete.
  return { ok: true, reviewId: review.id, title: card.title };
}

/**
 * Whether a card's work is in its base: the newest of its merges and its starts is a merge. A start
 * after the merge (a relaunch) means new work the base lacks, so its branch is the handoff again.
 * Read from the newest EVENT_WINDOW events: a merge is the last thing a card does, so it is among them.
 */
export function hasLanded(db: BoardDb, cardId: string): boolean {
  const last = db
    .listEvents(cardId, EVENT_WINDOW)
    .find((e) => e.type === "card.pr_merged" || e.type === "card.merged" || e.type === "card.worktree");
  return last !== undefined && last.type !== "card.worktree";
}

/** Closes every card's opening prompt: what it renders, the operator sees only if it is published (ADR 0045). */
export const PUBLISH_HINT =
  "Publish every visual render you make (image, GIF/WebP/MP4, screenshot, report) on this card with the collie-board MCP tool `publish_file` {path} — or the curl in the collie-board skill.";

/**
 * The prompt a fresh card opens with. Spec first, acceptance criteria as an explicit checklist —
 * an agent that can see the acceptance criteria writes toward them. Pure + exported so the exact
 * text is reviewable in a test rather than only in a terminal.
 *
 * `after` is the finished card this one follows. It matters more than it looks: the agent opens in
 * a worktree that ALREADY contains someone else's work, and an agent that believes it is on a
 * clean base will happily re-implement what is sitting next to it.
 */
export function initialPrompt(card: Card, after?: { title: string; notes: string | null }): string {
  const parts = [card.spec?.trim() || card.title.trim()];
  if (after) {
    parts.push(
      [
        `This task follows on from “${after.title}”, which is already finished. Its work is ALREADY`,
        "IN YOUR BRANCH — read the recent commits and the working tree before you start; you are not",
        "on a clean base.",
        ...(after.notes?.trim() ? ["", "How that work was reviewed:", after.notes.trim()] : []),
      ].join("\n"),
    );
  }
  if (card.acceptance.length > 0) {
    parts.push(
      ["Acceptance criteria — this task is done when all of these hold:", ...card.acceptance.map((a) => `- ${a}`)].join(
        "\n",
      ),
    );
  }
  parts.push(PUBLISH_HINT);
  return parts.join("\n\n");
}
