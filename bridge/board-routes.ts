// The board's HTTP surface, kept in its own module on purpose.
//
// Everything Collie-the-upstream serves lives in server.ts; everything the FORK adds lives here,
// behind a single `handleBoardRoute()` call. That keeps the diff against upstream to one import and
// one dispatch line, so rebasing stays trivial (see the fork's README → upstream posture).
//
// Auth is NOT re-implemented here: the caller hands in the same `guard()` it uses for every other
// route, so a board write is gated exactly like typing into a pane — because that is what starting
// a card eventually does.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import type { AuditLog } from "./audit.ts";
import { answerAutoHandoff } from "./auto-handoff.ts";
import { buildBackup, parseBackup, restoreBackup, writeSafetyBackup } from "./backup.ts";
import {
  cardView,
  cardViews,
  type CardView,
  convertToAction,
  finishNow,
  isAgentGone,
  promptAndConfirm,
  releaseSession,
  requestCommit,
  startCard,
  wouldCycle,
} from "./cards.ts";
import { cardsSummary } from "./cards-summary.ts";
import { createWarnings, unknownCardFields } from "./card-fields.ts";
import { hcSocketPath, type Config } from "./config.ts";
import { Hc } from "./mux/hc.ts";
import { CompositeMux } from "./mux/composite.ts";
import { keepableNames } from "./lean-launch.ts";
import type { CopilotCoordinator } from "./copilot.ts";
import type {
  BoardDb,
  BoardEvent,
  Card,
  CardCategory,
  CardPatch,
  CardStatus,
  PinTarget,
  ReviewTodo,
  TinyTodo,
} from "./db.ts";
import { CARD_CATEGORIES, DECLARABLE_CATEGORIES, isCardStatus, isIntegration, isLiveStatus, isMaxParallel, MAX_AGENTS_CAP, REPORT_TYPES, type DeclarableCategory, type Integration } from "./db.ts";
import { lotPrCard, lotView } from "./lot.ts";
import { lotOverlaps, overlapWarning, phaseStrayWarning } from "./lot-overlap.ts";
import {
  baseOf,
  cardDiffStat,
  cardDiffSummary,
  diffFile,
  diffStat,
  landedStat,
  gitUserEmail,
  readWorktreeFile,
  worktreePathFor,
  MERGE_MODES,
  type MergeMode,
} from "./git.ts";
import { redactDeep, redactText } from "./redact.ts";
import { gatesRunning, gatesWaiting, parseGate } from "./gate.ts";
import { HELD_ERROR, hold, release, writerOf } from "./held.ts";
import { recordOperatorSaid } from "./operator-said.ts";
import { handleOrchestratorRoute } from "./orchestrator-routes.ts";
import { handleHelpRoute } from "./help-routes.ts";
import { handleOpenRoute } from "./open-routes.ts";
import { handleUpdateRepairRoute } from "./update-repair.ts";
import { handleTidyRoute } from "./tidy.ts";
import { handleFlowRoute } from "./flow-routes.ts";
import { handleCostRoute, type CostTracker } from "./cost.ts";
import { handleCommentRoute, unreadCounts, paneAuthor } from "./comments.ts";
import { handleCostSumRoute } from "./cost-routes.ts";
import { handleTranscribeRoute } from "./transcribe.ts";
import { handleOpenAiRoute } from "./transcribe-openai.ts";
import { handleSpeechRoute } from "./speech.ts";
import { handleVoiceRoute } from "./voice-live.ts";
import { handleVoicePreview } from "./voice-preview.ts";
import { handleProfileRoute } from "./profile.ts";
import { handleDeliverablesRoute, removeCardDeliverables } from "./deliverables.ts";
import { advancePipeline, nextRole, nextStepOf, pipelineOf, readBilan } from "./pipeline.ts";
import { handleTemplateRoute } from "./template-routes.ts";
import { adapterFor, BUILTIN_ADAPTERS, unknownAdapter, type AgentAdapter } from "./adapters.ts";
import { LEAD_MODEL_KEY } from "./lead.ts";
import { EFFORTS, isEffort, isModel, isVariant, type RepoModel } from "./templates.ts";
import { CLAUDE_CHOICES, readOpencodeChoices } from "./model-choices.ts";
import { syncModelFile, worktreeDirs } from "./model-file.ts";
import { handleFactsRoute } from "./project-facts.ts";
import { handleQuickRoute } from "./project-quick.ts";
import { handleMcpSetupRoute } from "./mcp-setup.ts";
import { handleProjectRoute } from "./project-routes.ts";
import { GOAL_JOURNAL, goalView, handleGoalRoute, recordStartGauge, weekPercent } from "./goal-routes.ts";
import { isOrchestratorAgent } from "./orchestrator.ts";
import { goalOfOrchestrator, openGoalOf, recordCheckpoint } from "./goal-mode.ts";
import { handleRecetteRoute, parseRecetteBody } from "./recette.ts";
import { handleDocsRoute } from "./docs.ts";
import { handlePageTabsRoute } from "./page-tabs.ts";
import { handleBoardAgentsRoute } from "./board-agents.ts";
import { awaitingOn } from "./roadmap.ts";
import { suggestGate } from "./gate-suggest.ts";
import { NO_AGENT, requestHandoff } from "./handoff.ts";
import {
  cleanupCard,
  integrationFor,
  mergeCard,
  prForCard,
  prStatusFor,
  reopenForPr,
  resolveConflict,
} from "./integrate.ts";
import { memoOn } from "./http-cache.ts";
import { exclusive, integrating } from "./integration-lock.ts";
import { prResolvePorts, resolvePrConflict } from "./pr-resolve.ts";
import { providersUsage, usageTracker } from "./usage.ts";
import { fileAsDone } from "./wrapup.ts";
import { prDetail, prRerun, prUpdateBranch } from "./pr-detail.ts";
import { forgetPrRead, notePrOutcome, openPrs, prGesture } from "./prs.ts";
import { listRepos, scanRootsFor, withDefaultBaseRef, withDefaultBranches } from "./repos.ts";
import { handleShareRoute, journalStatus, readOnlyRefusal } from "./journal-sync.ts";
import type { Mux } from "./mux/mux.ts";
import { migrateBlock, migrationIdentity, migrateToHc } from "./migrate-hc.ts";
import { handleMigrateHcRoute } from "./migrate-hc-routes.ts";
import type { StateEngine } from "./state-engine.ts";
import type { OutboundPeer } from "./pairing.ts";
import { detachOnPeer, diffOnPeer, endOnPeer, environmentChangeRefusal, environmentsForRepo, parseCardEnvironment, promptOnPeer, remoteSessionFor, remoteStateOf, startOnPeer, type RemoteDeps } from "./remote-launch.ts";
import { assignedElsewhere } from "./claim.ts";

/** `/api/repos` — the new-card picker's source (see repos.ts). `/api/repos/hide` toggles one. */
const REPOS_ROUTE = "/api/repos";
const REPOS_HIDE_ROUTE = "/api/repos/hide";
/** `/api/repos/listed` — the repos the operator added to the project lists by hand: GET them, POST one in or out. */
const REPOS_LISTED_ROUTE = "/api/repos/listed";
/** `/api/repos/gate` — set or clear a repo's gate command (ADR 0020). */
const REPOS_GATE_ROUTE = "/api/repos/gate";
/** `/api/repos/integration` — how a run lands a repo's cards: a PR, or a merge direct (ADR 0043). */
const REPOS_INTEGRATION_ROUTE = "/api/repos/integration";
const REPOS_PLAN_EXPORT_ROUTE = "/api/repos/plan-export";
const REPOS_KEPT_MCP_ROUTE = "/api/repos/kept-mcp";
const REPOS_RECETTE_ASIDE_ROUTE = "/api/repos/recette-aside";
const REPOS_MODEL_ROUTE = "/api/repos/model";
/** `/api/repos/gate/suggest` — the copilot's suggestion for it. Returned, never saved. */
const REPOS_GATE_SUGGEST_ROUTE = "/api/repos/gate/suggest";
/** `/api/repos/environments?repo=` — the paired peers' environments whose origin is this repo's (ADR 0046 §4). */
const REPOS_ENVIRONMENTS_ROUTE = "/api/repos/environments";

/** `/api/board/prefs` — the board-wide switches (see BoardDb's `board_pref`). */
const BOARD_PREFS_ROUTE = "/api/board/prefs";

/** `/api/board/pins` — what the operator pinned to the sidebar: agent sessions, projects, cards (BoardDb `pins`). */
const BOARD_PINS_ROUTE = "/api/board/pins";

/** `/api/board/launch-engine` — where a new launch goes: hc, or herdr 0.9 and whether as a fallback (ADR 0052 §4.2). */
const BOARD_LAUNCH_ENGINE_ROUTE = "/api/board/launch-engine";

/** `/api/board/usage` — how much Claude Code quota is left (see usage.ts). */
const BOARD_USAGE_ROUTE = "/api/board/usage";

/** `/api/board/prs` — the cards whose PR is still open, `?check=1` to ask GitHub (see prs.ts). */
const BOARD_PRS_ROUTE = "/api/board/prs";
/** `POST /api/board/prs/{merge|close}` `{repo, number, mode?: squash|merge|rebase}` — the operator's tap on a PR, card or not. */
const BOARD_PRS_GESTURE = /^\/api\/board\/prs\/(merge|close)$/;

/** `GET /api/board/prs/<number>?repo=` — one open PR's sheet (see pr-detail.ts). */
const BOARD_PR_UPDATE = /^\/api\/board\/prs\/([^/]+)\/update-branch$/;
const BOARD_PR_RESOLVE = /^\/api\/board\/prs\/([^/]+)\/resolve$/;
const BOARD_PR_RERUN = /^\/api\/board\/prs\/([^/]+)\/rerun$/;
const BOARD_PR_SHEET = /^\/api\/board\/prs\/([^/]+)$/;

/** `/api/backup` — the whole durable state as one JSON document (see backup.ts). */
const BACKUP_ROUTE = "/api/backup";
/** `/api/backup/restore` — read one back, after exporting the current state as a safety net. */
const BACKUP_RESTORE_ROUTE = "/api/backup/restore";

/** `/api/runs` — the operator's "run these" gesture (ADR 0017). Records the set; starts nothing. */
const RUNS_ROUTE = "/api/runs";

/** `/api/board/notify` — an agent telling the operator something in its own words. Journaled (on its
 *  card, when it has one), and `board-notify.ts` takes it to the phone from there (ADR 0019). */
const NOTIFY_ROUTE = "/api/board/notify";
/** The markers a note may wear — see board-notify.ts's `NOTE_STATUS`. */
const NOTE_KINDS = new Set(["note", "question", "done"]);

/** Ceiling on a run's fold-in cap — the cap exists so a run cannot grow without limit. */
export const MAX_FOLD_IN_CAP = 20;

/**
 * How an agent filing a card says who it is: its herdr pane id, straight out of `HERDR_PANE_ID`.
 *
 * A HEADER and not a body field, because provenance is derived here and never declared — `origin`
 * and `originCardId` stay out of the create allowlist (see `parseCardBody`), so the caller says
 * only WHO it is and the bridge decides what that means. Same `x-collie-*` family as
 * `BUILD_HEADER`, and unset by every browser client, which is what keeps a person's card a
 * person's card. See ADR 0010.
 */
export const PANE_HEADER = "x-collie-pane";

/** `/api/cards` and `/api/cards/<id>[/<action>]`. */
const CARD_ROUTE =
  /^\/api\/cards(?:\/([^/]+))?(?:\/(start|finish-now|request-commit|to-action|diff|remote|detach|handoff|migrate-hc|resume|prompt|hold|next-step|sessions|events|review|reformulate|refine|revert|integration|pr|explain))?$/;

/**
 * Every path the board handler owns — what server.ts forwards to it. One list, so a new route family
 * can't be written, tested through `handleBoardRoute`, and still be answered with the SPA's HTML by
 * the real server (which is what happened to phases, the roadmap and `/api/runs/:id`).
 */
const BOARD_PREFIXES = ["/api/cards", "/api/cost", "/api/repos", "/api/board", "/api/backup", "/api/runs", "/api/phases", "/api/roadmap", "/api/orchestrator", "/api/help", "/api/project", "/api/templates", "/api/flows", "/api/tidy", "/api/recette", "/api/docs", "/api/goals", "/api/profile", "/api/transcribe", "/api/speech", "/api/voice", "/api/people", "/api/panes/migrate-hc", "/api/update/repair"];
// ^ MIGRATE_HC_ROUTE and UPDATE_REPAIR_ROUTE, spelled out: importing it here would read it before their files (which import us) has set it.
export const isBoardPath = (pathname: string): boolean =>
  BOARD_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** What the board handler needs from the server. Passed in so this module imports no HTTP helpers. */
export interface BoardContext {
  db: BoardDb;
  /** Reformulation on create. Inert when the copilot is disabled, so callers never branch on it. */
  copilot: CopilotCoordinator;
  engine: StateEngine;
  /** The primary session's socket client — starting a card and handing it off both drive Herdr. */
  herdr: Mux;
  cfg: Config;
  audit: Pick<AuditLog, "record">;
  /** The session name this board is bound to — recorded in the audit trail. */
  session: string;
  /** Returns a 403 Response to short-circuit, or null to proceed (server.ts's `guard`). */
  guard: (level: "read" | "write") => Response | null;
  /** The authorised device id for audit attribution, or null. */
  device: string | null;
  /** A pane's context occupancy (0-100) from the context tracker, or null when unknown (ADR 0023). */
  paneContext?: (paneId: string) => number | null;
  /** The same pane's model label and effort, from the same tracker; absent fields when unknown. */
  paneModel?: (paneId: string) => { model?: string; effort?: string };
  /** What a card has consumed in tokens (cost.ts); absent: unknown. */
  cardCost?: (cardId: string) => import("./cost.ts").CardCost;
  /** The tracker behind `GET /api/cost` (cost-routes.ts). */
  cost?: CostTracker;
  /** The agent table (adapters/agents.toml), for the one thing a start reads from it: a kind's model flag (ADR 0026). */
  adapters?: Record<string, AgentAdapter>;
  /** A pane's conversation as the history route answers it; the live call opens on it (voice-live.ts). */
  history?: (paneId: string) => Promise<Response>;
  /** JSON response; pass a status for the non-200 board errors (409 busy, 502 herdr). */
  json: (data: unknown, status?: number) => Response;
  text: (body: string, status: number) => Response;
  /** The machines this one drives (`peers.toml`), for a card that runs in a peer's environment. Absent: none. */
  peers?: { outbound(): readonly OutboundPeer[] };
  fetch?: typeof fetch;
  /** The hc core beside the bridge's own engine, for « Migrer vers herdr-core ». Absent: the default socket. */
  hc?: Mux;
}

const remoteDeps = (ctx: BoardContext): RemoteDeps => ({
  db: ctx.db,
  fetch: ctx.fetch ?? fetch,
  outbound: () => ctx.peers?.outbound() ?? [],
  branchPrefix: ctx.cfg.boardBranchPrefix,
});

/**
 * Validate an untrusted card body into the fields we accept. Pure + exported: this is the only
 * thing standing between a JSON body and a SQL write, and it is where a wrong status or a
 * non-string acceptance entry has to die.
 */
export function parseCardBody(
  v: unknown,
  opts: { requireTitle: boolean },
): { ok: true; value: CardPatch & { title?: string; category?: DeclarableCategory } } | { ok: false; error: string } {
  if (typeof v !== "object" || v === null) return { ok: false, error: "bad body" };
  const o = v as Record<string, unknown>;
  // A key this parser does not read is refused, never dropped: dropped, a brief sent as
  // `description` became a card with no spec and a 200 (card-fields.ts).
  const unknown = unknownCardFields(o);
  if (unknown) return { ok: false, error: unknown };
  const out: CardPatch & { title?: string; category?: DeclarableCategory } = {};

  if ("title" in o) {
    if (typeof o.title !== "string" || o.title.trim() === "") return { ok: false, error: "title required" };
    out.title = o.title.trim();
  } else if (opts.requireTitle) {
    return { ok: false, error: "title required" };
  }

  // parentId/dependsOn are card ids, so they get the same string-or-null treatment here and a
  // SEMANTIC check (does it exist, does it close a loop) in the route, which has the db.
  for (const key of [
    "spec",
    "rawInput",
    "repoPath",
    "baseRef",
    "branch",
    "agentKind",
    "parentId",
    "dependsOn",
    "duplicateOf",
    "phaseId",
    "templateId",
    "pipelineId",
    // A git identity, as an intention (ADR 0048 §5). `createdBy` is not here: derived, never declared.
    "assignee",
    // Shape only. The canonical form (case, spacing, length) is `normalizeTag`, applied in the db so
    // the copilot's writes get it too — see there.
    "tag",
  ] as const) {
    if (!(key in o)) continue;
    const value = o[key];
    if (value !== null && typeof value !== "string") return { ok: false, error: `bad ${key}` };
    out[key] = value === null ? null : value.trim() || null;
  }

  if ("acceptance" in o) {
    if (!Array.isArray(o.acceptance)) return { ok: false, error: "bad acceptance" };
    if (!o.acceptance.every((a) => typeof a === "string")) return { ok: false, error: "bad acceptance" };
    out.acceptance = (o.acceptance as string[]).map((a) => a.trim()).filter(Boolean);
  }

  if ("status" in o) {
    if (!isCardStatus(o.status)) return { ok: false, error: "bad status" };
    out.status = o.status as CardStatus;
  }

  if ("position" in o) {
    if (typeof o.position !== "number" || !Number.isFinite(o.position)) {
      return { ok: false, error: "bad position" };
    }
    out.position = o.position;
  }

  if ("keepWorktree" in o) {
    if (typeof o.keepWorktree !== "boolean") return { ok: false, error: "bad keepWorktree" };
    out.keepWorktree = o.keepWorktree;
  }

  // Create-only, and only `explore` or `business`: the categories that say what a card IS rather than why the
  // review filed it (see `Card.category`). Every other value stays the copilot's to set, and
  // `origin`/`originCardId` are still read from nowhere in this body (ADR 0010).
  if ("category" in o) {
    if (!opts.requireTitle) return { ok: false, error: "category is set at creation" };
    const c = DECLARABLE_CATEGORIES.find((d) => d === o.category);
    if (!c) return { ok: false, error: `category must be ${DECLARABLE_CATEGORIES.join(" or ")}` };
    out.category = c;
  }

  if ("environment" in o) {
    const env = parseCardEnvironment(o.environment);
    if (!env.ok) return env;
    out.environment = env.value;
  }

  const recette = parseRecetteBody(o);
  if (!recette.ok) return recette;
  Object.assign(out, recette.value);

  if ("autoHandoff" in o) {
    if (o.autoHandoff !== null && o.autoHandoff !== "on" && o.autoHandoff !== "off") {
      return { ok: false, error: "autoHandoff must be on, off or null" };
    }
    out.autoHandoff = o.autoHandoff;
  }

  return { ok: true, value: out };
}

/**
 * How much of a replaced spec the card view carries.
 *
 * The journal is polled — it rides `GET /api/cards/:id`, which the card screen re-reads every
 * 1.5 s — and every edit adds a full copy of the previous title, spec and acceptance to it. Left
 * whole, one card's response grows without bound with the number of times it has been rewritten.
 *
 * A preview is enough to DECIDE, which is all this screen has to support: you recognise your own
 * paragraph from its opening, and restoring is itself reversible, so the cost of guessing wrong is
 * one more tap. The full text is never lost — `revert` reads it from the row.
 */
const REPLACED_PREVIEW_CHARS = 160;

/**
 * Trim the bulky part of a journal entry for the polled card view. Only `card.edited` carries text
 * worth trimming; every other event type is small by construction and passes through untouched.
 */
function trimEvent(event: BoardEvent): BoardEvent {
  const payload = event.payload as { reason?: unknown; replaced?: Record<string, unknown> } | null;
  if (event.type !== "card.edited" || !payload?.replaced) return event;
  const replaced: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload.replaced)) {
    replaced[key] =
      typeof value === "string" && value.length > REPLACED_PREVIEW_CHARS
        ? `${value.slice(0, REPLACED_PREVIEW_CHARS)}…`
        : value;
  }
  // `truncated` so the client can say "preview" rather than quietly presenting a clipped spec as
  // the whole of what it would restore.
  const truncated = JSON.stringify(replaced) !== JSON.stringify(payload.replaced);
  return { ...event, payload: { ...payload, replaced, ...(truncated ? { truncated } : {}) } };
}

/** Just enough of a linked card to name it on screen. Never the whole card — this is a label. */
function linkSummary(card: Card): { id: string; title: string; status: CardStatus } {
  return { id: card.id, title: card.title, status: card.status };
}

/** A review's suggested follow-ups, resolved to the card each became — or null once it's been
 *  deleted, so the detail page can show what was suggested without linking to nothing. */
function resolveReviewTodos(
  db: BoardDb,
  todos: ReviewTodo[],
): { title: string; card: ReturnType<typeof linkSummary> | null; tiny?: TinyTodo }[] {
  return todos.map((t) => {
    const card = t.cardId ? db.getCard(t.cardId) : null;
    // `tiny` rides through untouched — there is no card to resolve it against, which IS the state
    // it records, and the card screen needs its spec to say what the one tap would send.
    return { title: t.title, card: card ? linkSummary(card) : null, ...(t.tiny ? { tiny: t.tiny } : {}) };
  });
}

/**
 * The half of card-link validation that needs the database: the target has to exist, and neither
 * link may close a loop. Returns an error message, or null when the edit is fine.
 *
 * Both matter for the same reason — a card pointing at a card that isn't there, or at itself
 * through a chain, is a card that can never be started again and never says why.
 */
function checkLinks(db: BoardDb, cardId: string, patch: CardPatch): string | null {
  for (const field of ["parentId", "dependsOn"] as const) {
    const target = patch[field];
    if (target === undefined || target === null) continue;
    if (!db.getCard(target)) return `${field}: no such card`;
    if (wouldCycle(db, cardId, target, field)) return `${field}: that would make a loop`;
  }
  // `duplicateOf` gets the existence check but NOT the cycle check: it blocks nothing and is walked
  // by nothing, so two cards pointing at each other is merely redundant, never a wedge.
  if (patch.duplicateOf && !db.getCard(patch.duplicateOf)) return "duplicateOf: no such card";
  if (patch.templateId && !db.getTemplate(patch.templateId)) return "templateId: no such template";
  if (patch.pipelineId && !db.getFlow(patch.pipelineId)) return "pipelineId: no such flow";
  // A phase groups ONE repo's cards (ADR 0021): it has to exist and be the card's own repo's.
  if (patch.phaseId) {
    const repo = patch.repoPath ?? (cardId ? db.getCard(cardId)?.repoPath : null) ?? null;
    if (db.getPhase(patch.phaseId)?.repoPath !== repo) return "phaseId: no such phase in this card's repo";
  }
  return null;
}

/**
 * Route a board request, or return null when `pathname` isn't one of ours (the caller then falls
 * through to Collie's own routes and the static PWA).
 */
export async function handleBoardRoute(
  pathname: string,
  req: Request,
  ctx: BoardContext,
): Promise<Response | null> {
  // Every audit line of a board write names the agent pane that sent it, so « quoi de neuf depuis »
  // (since.ts) can leave out what the orchestrator did itself.
  const pane = req.headers.get(PANE_HEADER)?.trim();
  if (pane) {
    const { audit } = ctx;
    ctx = { ...ctx, audit: { record: (e) => audit.record({ ...e, detail: { ...e.detail, pane } }) } };
  }
  try {
    // ADR 0048 §3: a shared repo whose remote refused this pair's push takes no more entity writes.
    const readOnly = await readOnlyRefusal(pathname, req, ctx.db);
    if (readOnly) return ctx.json({ ok: false, error: readOnly, kind: "read-only" }, 403);
    // The same pane signs the card's history (db.ts `recordEvent`): derived here, never read from a body.
    return await ctx.db.writtenBy(pane ? () => paneAuthor(ctx.engine, pane) : null, () => route(pathname, req, ctx));
  } catch (err) {
    // An unhandled throw here reaches Bun.serve, which answers with its own HTML error page and a
    // 500 — so a client polling JSON gets a document, and the cause is only visible in journalctl.
    // Every expected failure is already handled below; this is the net under the unexpected ones.
    console.error(`[board] ${req.method} ${pathname} failed: ${(err as Error).message}`);
    return ctx.json({ ok: false, error: (err as Error).message, kind: "internal" }, 500);
  }
}

async function route(
  pathname: string,
  req: Request,
  ctx: BoardContext,
): Promise<Response | null> {
  // Phases, lots, roadmap (ADR 0021) — new behaviour lives in its own file.
  // Before the project routes: it lives under their prefix.
  const opened = await handleOpenRoute(pathname, req, ctx);
  if (opened) return opened;
  const repair = await handleUpdateRepairRoute(pathname, req, ctx);
  if (repair) return repair;
  const project = await handleProjectRoute(pathname, req, ctx, req.headers.get(PANE_HEADER)?.trim() || null);
  if (project) return project;
  const orchestrator = await handleOrchestratorRoute(pathname, req, ctx);
  if (orchestrator) return orchestrator;
  const help = await handleHelpRoute(pathname, req, ctx);
  if (help) return help;
  const migrated = await handleMigrateHcRoute(pathname, req, ctx);
  if (migrated) return migrated;
  const comments = await handleCommentRoute(pathname, req, ctx, req.headers.get(PANE_HEADER)?.trim() || null);
  if (comments) return comments;
  const goals = await handleGoalRoute(pathname, req, ctx, req.headers.get(PANE_HEADER)?.trim() || null);
  if (goals) return goals;
  const templates = await handleTemplateRoute(pathname, req, ctx);
  if (templates) return templates;
  const flows = await handleFlowRoute(pathname, req, ctx);
  if (flows) return flows;
  const facts = handleFactsRoute(pathname, req, ctx);
  if (facts) return facts;
  const quick = handleQuickRoute(pathname, req, ctx);
  if (quick) return quick;
  const tidy = await handleTidyRoute(pathname, req, ctx);
  if (tidy) return tidy;
  const mcp = await handleMcpSetupRoute(pathname, req, ctx);
  if (mcp) return mcp;
  const cost = handleCostRoute(pathname, req, ctx);
  if (cost) return cost;
  const costSum = handleCostSumRoute(pathname, req, ctx);
  if (costSum) return costSum;
  const transcribe = (await handleOpenAiRoute(pathname, req, ctx)) ?? (await handleSpeechRoute(pathname, req, ctx)) ?? (await handleVoicePreview(pathname, req, ctx)) ?? (await handleVoiceRoute(pathname, req, ctx)) ?? (await handleTranscribeRoute(pathname, req, ctx));
  if (transcribe) return transcribe;
  const profile = await handleProfileRoute(pathname, req, ctx, req.headers.get(PANE_HEADER)?.trim() || null, async () => {
    // A shared repo the sync has not read yet (just after a restart) is read here, or its line would be skipped.
    for (const { path } of ctx.db.sharedRepos()) if (!ctx.db.peerIdentity(path)) ctx.db.setPeerIdentity(path, await gitUserEmail(path));
    // The global identity first (« Mon profil » is the person's), then each shared repo's own.
    const all = [await gitUserEmail(homedir()), ...ctx.db.peerEmails()].filter(Boolean);
    return all.filter((e, i) => all.findIndex((x) => x.toLowerCase() === e.toLowerCase()) === i);
  });
  if (profile) return profile;
  const deliverables = await handleDeliverablesRoute(pathname, req, ctx);
  if (deliverables) return deliverables;
  const share = await handleShareRoute(pathname, req, ctx);
  if (share) return share;
  const recette = await handleRecetteRoute(pathname, req, ctx);
  if (recette) return recette;
  const pageTabs = await handlePageTabsRoute(pathname, req, ctx);
  if (pageTabs) return pageTabs;
  const boardAgents = await handleBoardAgentsRoute(pathname, req, ctx);
  if (boardAgents) return boardAgents;
  const docs = await handleDocsRoute(pathname, req, ctx);
  if (docs) return docs;

  // The repo picker. A read, and on-demand only — it shells out per distinct pane cwd.
  if (pathname === REPOS_ROUTE) {
    if (req.method !== "GET") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("read");
    if (denied) return denied;
    const roots = scanRootsFor(ctx.cfg.boardRepoRoots, homedir(), existsSync);
    const q = new URL(req.url).searchParams;
    // `?branches=1`: the new-card sheet's base-ref pre-fill. Opt-in — it spawns ≈ 80 git, ≈ 300 ms of
    // blocked event loop, for a field only that sheet reads (docs/dev/mesure-p13-p14.md).
    const listed = await listRepos(ctx.db, ctx.engine.current(), roots);
    const all = q.get("branches") === "1" ? await withDefaultBranches(listed) : listed;
    // `?all=1` is how the client shows the hidden ones so they can be brought back.
    const showAll = q.get("all") === "1";
    return ctx.json({
      // `sync`: a shared repo's « N changements non envoyés » and read-only reason (ADR 0048 §3).
      repos: (showAll ? all : all.filter((r) => !r.hidden)).map((r) => ({ ...r, sync: journalStatus(ctx.db, r.path) })),
      hiddenCount: all.filter((r) => r.hidden).length,
    });
  }

  // Hide / unhide one repo. A preference, not a terminal action — but it writes, so it takes the
  // write gate like everything else that writes.
  if (pathname === REPOS_HIDE_ROUTE) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { path, hidden } = (body ?? {}) as { path?: unknown; hidden?: unknown };
    if (typeof path !== "string" || path.trim() === "") return ctx.text("path required", 400);
    if (typeof hidden !== "boolean") return ctx.text("hidden must be a boolean", 400);
    ctx.db.setRepoHidden(path.trim(), hidden);
    ctx.audit.record({
      action: "repo.hide",
      session: ctx.session,
      device: ctx.device,
      detail: { path: path.trim(), hidden },
    });
    return ctx.json({ ok: true });
  }

  // The project lists = repos with cards ∪ these. Cheap to GET (one query), unlike `/api/repos`.
  if (pathname === REPOS_LISTED_ROUTE) {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      return ctx.json({ paths: ctx.db.listedRepos() });
    }
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { path: raw, listed } = (body ?? {}) as { path?: unknown; listed?: unknown };
    if (typeof raw !== "string" || raw.trim() === "") return ctx.text("path required", 400);
    if (typeof listed !== "boolean") return ctx.text("listed must be a boolean", 400);
    const path = raw.trim().replace(/(.)\/+$/, "$1");
    // Taking one off accepts any stored path (a repo since moved away included); adding needs a real one.
    if (listed && (!isAbsolute(path) || !existsSync(join(path, ".git"))))
      return ctx.text("path must be the root of a repository", 400);
    ctx.db.setRepoListed(path, listed);
    ctx.audit.record({ action: "repo.listed", session: ctx.session, device: ctx.device, detail: { path, listed } });
    return ctx.json({ ok: true, paths: ctx.db.listedRepos() });
  }

  // Ask the copilot what the gate should be. The operator's tap spends the quota (the copilot is off
  // by default and nothing else calls this); the answer is returned and NOT saved — saving is the
  // other route, because the gate is a command the bridge will run (ADR 0020).
  if (pathname === REPOS_GATE_SUGGEST_ROUTE) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { path } = (body ?? {}) as { path?: unknown };
    // The path lands in a prompt the copilot reads files from: a repository's root, nothing looser.
    if (typeof path !== "string" || !isAbsolute(path) || !existsSync(join(path, ".git")))
      return ctx.text("path must be the root of a repository", 400);
    if (!ctx.cfg.boardCopilot)
      return ctx.json({ ok: false, error: "the copilot is off (COLLIE_BOARD_COPILOT)", kind: "disabled" }, 409);
    const outcome = await suggestGate((build) => ctx.copilot.ask(build), path);
    ctx.audit.record({ action: "repo.gate_suggest", session: ctx.session, device: ctx.device, detail: { path, ok: outcome.ok } });
    return ctx.json(outcome, outcome.ok ? 200 : 502);
  }

  if (pathname === REPOS_ENVIRONMENTS_ROUTE) {
    if (req.method !== "GET") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("read");
    if (denied) return denied;
    const repo = new URL(req.url).searchParams.get("repo") ?? "";
    if (!isAbsolute(repo)) return ctx.text("repo must be an absolute path", 400);
    return ctx.json(await environmentsForRepo(remoteDeps(ctx), repo));
  }

  // A repo's gate: a command the bridge will RUN in a run's worker checkout — remote execution by
  // another name, so it is write-gated, audited, and the only place it can be set (ADR 0020).
  if (pathname === REPOS_GATE_ROUTE) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the gate is the operator's setting — an agent pane may not change it", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { path, gate } = (body ?? {}) as { path?: unknown; gate?: unknown };
    if (typeof path !== "string" || path.trim() === "") return ctx.text("path required", 400);
    if (gate !== null && typeof gate !== "string") return ctx.text("gate must be a command or null", 400);
    const argv = gate === null ? null : parseGate(gate);
    if (gate !== null && !argv) return ctx.text("gate must be a command or null", 400);
    ctx.db.setRepoGate(path.trim(), argv ? argv.join(" ") : null);
    ctx.audit.record({ action: "repo.gate", session: ctx.session, device: ctx.device, detail: { path: path.trim(), gate: argv?.join(" ") ?? null } });
    return ctx.json({ ok: true });
  }

  // How a run lands a repo's cards (ADR 0043). Merged direct, a card reaches the base with no PR to
  // look at: the operator's decision, as the gate is — an agent pane may read it, never set it.
  if (pathname === REPOS_INTEGRATION_ROUTE) {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      const repo = new URL(req.url).searchParams.get("repo");
      if (!repo) return ctx.text("repo required", 400);
      return ctx.json({ integration: ctx.db.repoIntegration(repo) });
    }
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the integration mode is the operator's setting — an agent pane may not change it", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { path, integration } = (body ?? {}) as { path?: unknown; integration?: unknown };
    if (typeof path !== "string" || path.trim() === "") return ctx.text("path required", 400);
    if (integration !== "pr" && integration !== "direct") return ctx.text('integration must be "pr" or "direct"', 400);
    ctx.db.setRepoIntegration(path.trim(), integration);
    ctx.audit.record({ action: "repo.integration", session: ctx.session, device: ctx.device, detail: { path: path.trim(), integration } });
    return ctx.json({ ok: true, integration });
  }

  // Whether a lot's end opens the « docs(plan) » PR (plan-export.ts). On by default; the operator's
  // switch, like the integration mode — an agent pane may read it, never set it.
  if (pathname === REPOS_PLAN_EXPORT_ROUTE) {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      const repo = new URL(req.url).searchParams.get("repo");
      if (!repo) return ctx.text("repo required", 400);
      return ctx.json({ enabled: ctx.db.planExportOf(repo) });
    }
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the plan export is the operator's setting — an agent pane may not change it", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { path, enabled } = (body ?? {}) as { path?: unknown; enabled?: unknown };
    if (typeof path !== "string" || path.trim() === "") return ctx.text("path required", 400);
    if (typeof enabled !== "boolean") return ctx.text("enabled must be a boolean", 400);
    ctx.db.setPlanExport(path.trim(), enabled);
    ctx.audit.record({ action: "repo.plan_export", session: ctx.session, device: ctx.device, detail: { path: path.trim(), enabled } });
    return ctx.json({ ok: true, enabled });
  }

  // The MCP servers / plugins a board agent of this repo keeps beside collie-board (lean-launch.ts).
  // The operator's setting — an agent pane may read it, never set it.
  if (pathname === REPOS_KEPT_MCP_ROUTE) {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      const repo = new URL(req.url).searchParams.get("repo");
      if (!repo) return ctx.text("repo required", 400);
      return ctx.json({ kept: ctx.db.repoKeptMcp(repo), available: keepableNames(repo) });
    }
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the kept MCP servers are the operator's setting — an agent pane may not change them", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    const body = (await req.json().catch(() => null)) as { path?: unknown; kept?: unknown } | null;
    const path = typeof body?.path === "string" ? body.path.trim() : "";
    if (!path) return ctx.text("path required", 400);
    if (!Array.isArray(body?.kept) || !body.kept.every((n) => typeof n === "string" && n.length <= 200)) return ctx.text("kept must be an array of names", 400);
    ctx.db.setRepoKeptMcp(path, body.kept as string[]);
    ctx.audit.record({ action: "repo.kept_mcp", session: ctx.session, device: ctx.device, detail: { path, kept: ctx.db.repoKeptMcp(path) } });
    return ctx.json({ ok: true, kept: ctx.db.repoKeptMcp(path) });
  }

  // Recette: days after which a delivery with no verdict leaves the active queue (default 30). The
  // operator's setting — an agent pane may read it, never set it.
  if (pathname === REPOS_RECETTE_ASIDE_ROUTE) {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      const repo = new URL(req.url).searchParams.get("repo");
      if (!repo) return ctx.text("repo required", 400);
      return ctx.json({ days: ctx.db.recetteAsideDaysOf(repo) });
    }
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the recette threshold is the operator's setting — an agent pane may not change it", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    const { path, days } = ((await req.json().catch(() => null)) ?? {}) as { path?: unknown; days?: unknown };
    if (typeof path !== "string" || path.trim() === "") return ctx.text("path required", 400);
    if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 3650) return ctx.text("days must be a whole number from 1 to 3650", 400);
    ctx.db.setRecetteAsideDays(path.trim(), days);
    ctx.audit.record({ action: "repo.recette_aside_days", session: ctx.session, device: ctx.device, detail: { path: path.trim(), days } });
    return ctx.json({ ok: true, days });
  }

  // The model (and effort) of every launch in this repo whose template names none, per harness. The
  // operator's setting, like the two above — an agent pane may read it, never set it.
  if (pathname === REPOS_MODEL_ROUTE) {
    // The harnesses a model can reach: a verified flag, or a config file the TUI reads (adapters.ts).
    const harnesses = Object.values(ctx.adapters ?? BUILTIN_ADAPTERS).filter((a) => a.modelFlag || a.modelFile);
    // The run's lead (lead.ts): a Claude alias, no effort; none = Sonnet.
    const lead = { ...unknownAdapter(LEAD_MODEL_KEY), modelFlag: "--model" };
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      const repo = new URL(req.url).searchParams.get("repo");
      if (!repo) return ctx.text("repo required", 400);
      const values = ctx.db.repoModels(repo);
      return ctx.json({
        harnesses: harnesses.map((a) => ({
          kind: a.kind,
          // A flag takes a model, not a provider; a config file takes `provider/model#variant`.
          provider: !a.modelFlag,
          // Read here, when the settings open — never polled.
          providers: a.kind === "claude" ? CLAUDE_CHOICES : a.kind === "opencode" ? readOpencodeChoices() : [],
          value: values[a.kind] ?? null,
        })).concat({ kind: LEAD_MODEL_KEY, provider: false, providers: CLAUDE_CHOICES.map((p) => ({ ...p, models: p.models.map((m) => ({ ...m, efforts: [] })) })), value: values[LEAD_MODEL_KEY] ?? null }),
      });
    }
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("the default model is the operator's setting — an agent pane may not change it", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { path, kind, provider = null, model = null, effort = null } = (body ?? {}) as Record<string, unknown>;
    if (typeof path !== "string" || path.trim() === "") return ctx.text("path required", 400);
    const adapter = [...harnesses, lead].find((a) => a.kind === kind);
    if (!adapter) return ctx.text(`kind must be one of ${harnesses.map((a) => a.kind).join(", ")}`, 400);
    if (provider !== null && (adapter.modelFlag || !isModel(provider) || provider.includes("/"))) return ctx.text("provider must be a provider id or null", 400);
    if (model !== null && !isModel(model)) return ctx.text("model must be a model name or null", 400);
    if (effort !== null && !(adapter.effortFlag ? isEffort(effort) : !adapter.modelFlag && isVariant(effort)))
      return ctx.text(adapter.effortFlag ? `effort must be one of ${EFFORTS.join(", ")} or null` : "effort must be a variant name or null", 400);
    const repo = path.trim();
    const value = { provider, model, effort } as RepoModel;
    ctx.db.setRepoModel(repo, adapter.kind, value);
    // The file beside the repo's worktrees follows the setting at once, « None » included.
    if (adapter.modelFile) for (const dir of await worktreeDirs(repo)) syncModelFile(adapter, dir, ctx.db.repoModel(repo, adapter.kind));
    ctx.audit.record({ action: "repo.model", session: ctx.session, device: ctx.device, detail: { path: repo, kind: adapter.kind, provider, model, effort } });
    return ctx.json({ kind: adapter.kind, value: ctx.db.repoModel(repo, adapter.kind) });
  }

  // The board's switches: whether a review's follow-up suggestions become cards, and how many agents
  // may run at once. Read to GET (a preference is not terminal-driving), write to change — same rule
  // as hiding a repo. POST is a PATCH in spirit: only the keys present change, so the two controls on
  // the settings screen never overwrite each other's value with a stale copy.
  // The Claude Code quota gauge. A read, cached for the TTL in usage.ts, so the dashboard asking on
  // every visit costs one subprocess per quarter hour rather than one per page load. `?refresh=1` is
  // the refresh control on that gauge — it skips the cache, which is the whole point of the button.
  if (pathname === BOARD_USAGE_ROUTE) {
    if (req.method !== "GET") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("read");
    if (denied) return denied;
    const force = new URL(req.url).searchParams.get("refresh") === "1";
    // null when there is no reading to be had (no `claude` installed, an unrecognised panel): the
    // client then shows nothing rather than a made-up number.
    // `usage` stays Claude's, for clients that predate `providers` (one entry per provider with a reading).
    const providers = await providersUsage(force);
    return ctx.json({ usage: providers.length ? await usageTracker.get(false) : null, providers });
  }

  // The open PRs. Read from the journal alone; `?check=1` is the Check tap, the one thing that asks
  // GitHub about all of them — and journals the ones that are over, which is how they leave the list.
  if (pathname === BOARD_PRS_ROUTE) {
    if (req.method !== "GET") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("read");
    if (denied) return denied;
    const check = new URL(req.url).searchParams.get("check") === "1";
    return ctx.json(await openPrs(ctx.db, check));
  }

  const prGestureMatch = BOARD_PRS_GESTURE.exec(pathname);
  if (prGestureMatch) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("merging or closing a PR is the operator's gesture — an agent pane may not", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { repo, number, mode } = (body ?? {}) as { repo?: unknown; number?: unknown; mode?: unknown };
    if (typeof repo !== "string" || typeof number !== "number") return ctx.text("repo and number required", 400);
    const what = prGestureMatch[1] as "merge" | "close";
    const r = await prGesture(ctx.db, repo, number, what, undefined, (mode ?? "squash") as MergeMode);
    ctx.audit.record({ action: `pr.${what}`, session: ctx.session, device: ctx.device, detail: { path: repo, number, ok: r.ok } });
    return r.ok ? ctx.json({ ok: true }) : ctx.json({ error: r.error }, r.status);
  }

  // Re-run a PR's failed jobs: the operator's tap, never a pane's (as merge/close).
  const prRerunMatch = BOARD_PR_RERUN.exec(pathname);
  if (prRerunMatch) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("re-running a check is the operator's gesture — an agent pane may not", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { repo, runId } = (body ?? {}) as { repo?: unknown; runId?: unknown };
    if (typeof repo !== "string") return ctx.text("repo and runId required", 400);
    const r = await prRerun(ctx.db, repo, decodeURIComponent(prRerunMatch[1]!), runId);
    ctx.audit.record({ action: "pr.rerun", session: ctx.session, device: ctx.device, detail: { path: repo, number: prRerunMatch[1], runId, ok: r.ok } });
    return r.ok ? ctx.json({ ok: true }) : ctx.json({ error: r.error }, r.status);
  }

  // Hand a PR's conflict to an agent (the card's own, or a card filed for it): starts one, so the operator's tap, never a pane's.
  const prResolveMatch = BOARD_PR_RESOLVE.exec(pathname);
  if (prResolveMatch) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("starting an agent on a PR's conflict is the operator's gesture — an agent pane may not", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { repo } = (body ?? {}) as { repo?: unknown };
    if (typeof repo !== "string") return ctx.text("repo required", 400);
    const n = decodeURIComponent(prResolveMatch[1]!);
    // One tap at a time per PR: a double tap must not file two cards.
    const held = await exclusive(integrating, `pr:${repo}#${n}`, () => resolvePrConflict(ctx.db, repo, n, prResolvePorts(ctx.db, ctx.herdr, ctx.cfg)));
    if (held.busy) return ctx.json({ error: "a conflict resolution is already starting on this PR" }, 409);
    const r = held.value;
    ctx.audit.record({ action: "pr.resolve", session: ctx.session, device: ctx.device, detail: { path: repo, number: n, ok: r.ok, ...(r.ok ? { cardId: r.card.id } : {}) } });
    return r.ok ? ctx.json({ ok: true, card: r.card }) : ctx.json({ error: r.error }, r.status);
  }

  // Bring a PR's branch up to its base: the operator's tap, never a pane's.
  const prUpdateMatch = BOARD_PR_UPDATE.exec(pathname);
  if (prUpdateMatch) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("updating a PR's branch is the operator's gesture — an agent pane may not", 403);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { repo, mode } = (body ?? {}) as { repo?: unknown; mode?: unknown };
    if (typeof repo !== "string") return ctx.text("repo required", 400);
    const r = await prUpdateBranch(ctx.db, repo, decodeURIComponent(prUpdateMatch[1]!), mode);
    ctx.audit.record({ action: "pr.update_branch", session: ctx.session, device: ctx.device, detail: { path: repo, number: prUpdateMatch[1], mode: mode ?? "merge", ok: r.ok } });
    return r.ok ? ctx.json({ ok: true }) : ctx.json({ error: r.error }, r.status);
  }

  // One open PR's sheet (read-only, panes may ask): `?repo=<path>` must be a repo the board reads.
  const prSheetMatch = BOARD_PR_SHEET.exec(pathname);
  if (prSheetMatch) {
    if (req.method !== "GET") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("read");
    if (denied) return denied;
    const r = await prDetail(ctx.db, new URL(req.url).searchParams.get("repo") ?? "", decodeURIComponent(prSheetMatch[1]!));
    return r.ok ? ctx.json(r.detail) : ctx.json({ error: r.error }, r.status);
  }

  if (pathname === BOARD_LAUNCH_ENGINE_ROUTE && req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    // Not the primary session's composite (a test, a lone 0.9): 0.9, and nothing fell back.
    return ctx.json(ctx.herdr instanceof CompositeMux ? ctx.herdr.launchEngine() : { engine: "herdr09", fallback: false });
  }

  // Pins: the operator's preference, shared by the phone and the PC. Keyed on herdr's agent session,
  // not the pane id — a reboot renumbers panes, the session survives it.
  if (pathname === BOARD_PINS_ROUTE) {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      // A pinned card's dot is its column, read now — never stored on the pin.
      const pins = ctx.db.pins().map((p) => ("cardId" in p ? { ...p, status: ctx.db.getCard(p.cardId)?.status ?? null } : p));
      return ctx.json({ pins });
    }
    if (req.method === "POST") {
      const denied = ctx.guard("write");
      if (denied) return denied;
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return ctx.text("bad body", 400);
      }
      const { session, repoPath, cardId, name, pinned } = (body ?? {}) as Record<string, unknown>;
      // Exactly one target, each a bounded non-blank string; the rest of the body is ignored.
      const given = { session, repoPath, cardId };
      const keys = (Object.keys(given) as (keyof typeof given)[]).filter((k) => given[k] !== undefined);
      const value = keys.length === 1 ? given[keys[0]!] : undefined;
      if (typeof value !== "string" || !value.trim() || value.length > 1024) {
        return ctx.text("exactly one of session, repoPath, cardId required", 400);
      }
      if (typeof pinned !== "boolean") return ctx.text("pinned must be a boolean", 400);
      if (pinned && (typeof name !== "string" || !name.trim() || name.length > 200)) return ctx.text("name required", 400);
      const target = { [keys[0]!]: value } as PinTarget;
      const pins = ctx.db.setPin(target, pinned ? (name as string).trim() : "", pinned);
      ctx.audit.record({ action: "board.pin", session: ctx.session, device: ctx.device, detail: { ...target, pinned } });
      return ctx.json({ pins });
    }
    return ctx.text("method not allowed", 405);
  }

  if (pathname === BOARD_PREFS_ROUTE) {
    // The concurrency limit answers as its EFFECTIVE value (the stored preference, else the env
    // default), so the settings screen shows the number that will actually be enforced.
    const prefs = () => ({
      autoFollowUps: ctx.db.autoFollowUps(),
      followUpCategories: ctx.db.followUpCategories(),
      maxAgents: ctx.db.maxAgents() ?? ctx.cfg.boardMaxAgents,
      autoHandoff: ctx.db.autoHandoff(),
    });
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      return ctx.json(prefs());
    }
    if (req.method === "POST") {
      const denied = ctx.guard("write");
      if (denied) return denied;
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return ctx.text("bad body", 400);
      }
      const { autoFollowUps, followUpCategories, maxAgents, autoHandoff } = (body ?? {}) as {
        autoFollowUps?: unknown;
        followUpCategories?: unknown;
        maxAgents?: unknown;
        autoHandoff?: unknown;
      };
      if (autoFollowUps !== undefined) {
        if (typeof autoFollowUps !== "boolean")
          return ctx.text("autoFollowUps must be a boolean", 400);
        ctx.db.setAutoFollowUps(autoFollowUps);
      }
      // Replaced wholesale, not patched per key: the settings screen always holds the full list, and
      // "the ones I want" is a shorter thing to reason about than five independent flags.
      if (followUpCategories !== undefined) {
        if (
          !Array.isArray(followUpCategories) ||
          !followUpCategories.every((c) => CARD_CATEGORIES.includes(c as CardCategory))
        )
          return ctx.text(`followUpCategories must be a list of: ${CARD_CATEGORIES.join(", ")}`, 400);
        ctx.db.setFollowUpCategories(followUpCategories as CardCategory[]);
      }
      if (maxAgents !== undefined) {
        if (typeof maxAgents !== "number" || !Number.isInteger(maxAgents) || maxAgents < 0 || maxAgents > MAX_AGENTS_CAP)
          return ctx.text(`maxAgents must be a whole number between 0 (no limit) and ${MAX_AGENTS_CAP}`, 400);
        ctx.db.setMaxAgents(maxAgents);
      }
      if (autoHandoff !== undefined) {
        if (typeof autoHandoff !== "boolean") return ctx.text("autoHandoff must be a boolean", 400);
        ctx.db.setAutoHandoff(autoHandoff);
      }
      ctx.audit.record({
        action: "board.prefs",
        session: ctx.session,
        device: ctx.device,
        detail: { autoFollowUps, followUpCategories, maxAgents, autoHandoff },
      });
      return ctx.json(prefs());
    }
    return ctx.text("method not allowed", 405);
  }

  // The backup export. A read, but it hands over every durable byte the plugin owns — push
  // subscription keys and the audit log included — so it takes the WRITE gate: the stronger door is
  // the right one for the single request that can walk off with the lot.
  if (pathname === BACKUP_ROUTE) {
    if (req.method !== "GET") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("write");
    if (denied) return denied;
    const backup = await buildBackup(ctx.db, ctx.cfg.stateDir);
    ctx.audit.record({
      action: "backup.export",
      session: ctx.session,
      device: ctx.device,
      detail: { files: backup.files.length },
    });
    return ctx.json(backup);
  }

  // The other direction. Ordered so that nothing is destroyed without a way back: validate the
  // whole document, THEN export the current state to `backups/`, and only then write. A safety
  // export that fails aborts the import — an import with no net is not one worth having.
  if (pathname === BACKUP_RESTORE_ROUTE) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const parsed = parseBackup(body);
    if (!parsed.ok) return ctx.text(parsed.error, 400);

    let safetyBackup: string;
    try {
      safetyBackup = await writeSafetyBackup(ctx.db, ctx.cfg.stateDir);
    } catch (err) {
      return ctx.json(
        { ok: false, error: `safety backup failed, nothing restored: ${(err as Error).message}` },
        500,
      );
    }

    let result;
    try {
      result = await restoreBackup(ctx.db, ctx.cfg.stateDir, parsed.value);
    } catch (err) {
      // The table half is transactional, so a throw there changed nothing; the file half may be
      // half-written. Either way the operator has `safetyBackup` — name it in the error.
      return ctx.json(
        { ok: false, error: (err as Error).message, safetyBackup },
        422,
      );
    }

    ctx.audit.record({
      action: "backup.restore",
      session: ctx.session,
      device: ctx.device,
      detail: { exportedAt: parsed.value.exportedAt, ...result, safetyBackup },
    });
    // The board reads sqlite per request, so cards are live immediately. Snooze, notify-prefs and
    // the push subscriptions were loaded into memory at boot and would overwrite the restored files
    // on their next save — hence the restart, which the client relays as a herdr action.
    return ctx.json({ ok: true, ...result, safetyBackup, restartRequired: true });
  }

  // A run is RECORDED here and nothing more: the row, and `run_id` on exactly the chosen cards.
  // Starting them is the coordinator's job (Run 4) — this route never calls `startCard`.
  if (pathname === RUNS_ROUTE) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { cardIds, foldInCap, leadAgent, planned, phaseId, name, position, maxParallel, integration } = (body ?? {}) as {
      cardIds?: unknown;
      foldInCap?: unknown;
      leadAgent?: unknown;
      planned?: unknown;
      phaseId?: unknown;
      name?: unknown;
      position?: unknown;
      maxParallel?: unknown;
      integration?: unknown;
    };
    // Without `planned` this IS the launch (ADR 0017's gesture), so it is the operator's: an agent
    // pane can plan a lot but never start one (ADR 0021).
    if (planned !== true && req.headers.get(PANE_HEADER)?.trim())
      return ctx.text("launching is the operator's gesture — an agent pane may only create a planned lot", 403);
    if (planned !== undefined && typeof planned !== "boolean") return ctx.text("planned must be a boolean", 400);
    if (name !== undefined && name !== null && (typeof name !== "string" || name.trim() === "" || name.length > 200))
      return ctx.text("name must be a short string or null", 400);
    if (position !== undefined && (typeof position !== "number" || !Number.isFinite(position)))
      return ctx.text("bad position", 400);
    if (maxParallel !== undefined && maxParallel !== null && !isMaxParallel(maxParallel))
      return ctx.text("maxParallel must be a whole number from 1 to 16, or null", 400);
    if (integration !== undefined && !isIntegration(integration)) return ctx.text('integration must be "card" or "lot"', 400);
    if (!Array.isArray(cardIds) || cardIds.length === 0 || !cardIds.every((c) => typeof c === "string"))
      return ctx.text("cardIds must be a non-empty list of card ids", 400);
    if (new Set(cardIds).size !== cardIds.length) return ctx.text("cardIds has a duplicate", 400);
    if (typeof foldInCap !== "number" || !Number.isInteger(foldInCap) || foldInCap < 0 || foldInCap > MAX_FOLD_IN_CAP)
      return ctx.text(`foldInCap must be a whole number between 0 and ${MAX_FOLD_IN_CAP}`, 400);
    if (leadAgent !== undefined && leadAgent !== null && (typeof leadAgent !== "string" || leadAgent.trim() === ""))
      return ctx.text("leadAgent must be an agent kind or null", 400);
    const cards = (cardIds as string[]).map((id) => ctx.db.getCard(id));
    if (cards.some((c) => !c)) return ctx.text("no such card", 404);
    // The repo is read off the cards, never taken from the body: a run is one repo's (ADR 0017).
    const repoPath = cards[0]!.repoPath;
    if (!repoPath) return ctx.text("a card in a run needs a repo", 400);
    if (cards.some((c) => c!.repoPath !== repoPath)) return ctx.text("a run is one repo's cards", 400);
    // Joining a second run would silently steal the card from the first.
    if (cards.some((c) => c!.runId)) return ctx.text("a card is already in a run", 409);
    // ADR 0056: a claimed objective is a full stop — the orchestrator plans nothing more until the operator answers.
    if (req.headers.get(PANE_HEADER)?.trim() && openGoalOf(ctx.db, repoPath)?.status === "claimed")
      return ctx.text("the objective is claimed reached — no lot is planned until the operator answers", 403);
    if (phaseId !== undefined && phaseId !== null && (typeof phaseId !== "string" || ctx.db.getPhase(phaseId)?.repoPath !== repoPath))
      return ctx.text("phaseId: no such phase in this repo", 400);
    const run = ctx.db.createRun({
      repoPath,
      cardIds: cardIds as string[],
      foldInCap,
      leadAgent: typeof leadAgent === "string" ? leadAgent.trim() : null,
      planned: planned === true,
      phaseId: (phaseId as string | null | undefined) ?? null,
      name: typeof name === "string" ? name.trim() : null,
      position: position as number | undefined,
      maxParallel: (maxParallel as number | null | undefined) ?? null,
      integration: integration as Integration | undefined,
    });
    // A lot created unplanned is launched by createRun, never through /launch: its start reading is taken here.
    if (run.launchedAt !== null) void recordStartGauge(ctx.db, run.id);
    ctx.audit.record({
      action: "run.create",
      session: ctx.session,
      device: ctx.device,
      detail: { runId: run.id, repoPath, cardIds, foldInCap, leadAgent: run.leadAgent, planned: planned === true },
    });
    // Said, never enforced: chaining or `maxParallel: 1` stays the planner's call.
    const overlaps = lotOverlaps(run, cards.map((c) => c!));
    const warning = [overlapWarning(overlaps), phaseStrayWarning(ctx.db.fileLotInPhase(run.id))].filter(Boolean).join(" ") || null;
    return ctx.json({ run, cardIds, overlaps, warning }, 201);
  }

  // The pane is the only identity: a card, when there is one, is derived from its open session and
  // never named by the body (ADR 0010's posture). A pane with no card sends too — the note's
  // retraction is the pane's, not the card's (ADR 0019).
  if (pathname === NOTIFY_ROUTE) {
    if (req.method !== "POST") return ctx.text("method not allowed", 405);
    const denied = ctx.guard("write");
    if (denied) return denied;
    const pane = req.headers.get(PANE_HEADER)?.trim();
    if (!pane) return ctx.text(`${PANE_HEADER} is required`, 400);
    const agent = ctx.engine.current().agents.find((a) => a.paneId === pane);
    if (!agent) return ctx.text("no agent in this pane", 404);
    const session = ctx.db.openSessionByPane(pane);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return ctx.text("bad body", 400);
    }
    const { message, kind = "note", persistent = false } = (body ?? {}) as {
      message?: unknown;
      kind?: unknown;
      persistent?: unknown;
    };
    if (typeof message !== "string" || !message.trim()) return ctx.text("message is required", 400);
    if (typeof kind !== "string" || !NOTE_KINDS.has(kind)) return ctx.text("kind must be note, question or done", 400);
    if (typeof persistent !== "boolean") return ctx.text("persistent must be a boolean", 400);
    // Goal mode (goal-mode.ts): the orchestrator's lot bilan goes to the objective's journal, not the
    // phone; a question it asks is a decision, so it also leaves a grouped checkpoint there.
    const goal = kind === "note" ? null : goalOfOrchestrator(ctx.db, ctx.engine.current(), pane);
    if (goal) {
      const v = goalView(ctx.db, goal, weekPercent(usageTracker.peek()));
      if (kind === "done") {
        ctx.db.recordEvent(null, GOAL_JOURNAL, { goalId: goal.id, repoPath: goal.repoPath, paneId: pane, message: message.trim().slice(0, 2000) });
        return ctx.json({ ok: true, journaled: "goal" }, 202);
      }
      recordCheckpoint(ctx.db, v, "decision", null, message.trim().slice(0, 2000));
    }
    ctx.db.recordEvent(session?.cardId ?? null, "agent.notify", {
      paneId: pane,
      sessionId: session?.id ?? null,
      message: message.trim().slice(0, 500),
      // The board says how a lot ended (ADR 0071): the orchestrator's own `done` goes to the bell.
      kind: kind === "done" && isOrchestratorAgent(agent) ? "note" : kind,
      persistent,
    });
    ctx.audit.record({
      action: "agent.notify",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: session?.cardId ?? null, pane },
    });
    return ctx.json({ ok: true }, 202);
  }

  const match = pathname.match(CARD_ROUTE);
  if (!match) return null;

  const id = match[1] ? decodeURIComponent(match[1]) : undefined;
  const action = match[2];
  const { db, engine, json, text } = ctx;
  // Every card view carries the copilot's in-flight set, including the ones echoed straight back
  // from a POST — a card created from a dictated dump is busy the instant it exists, and the client
  // renders that echo before its next poll.
  // …and the pipeline role a tap would hand it to (ADR 0031) — computed only for a card that has landed.
  const withNext = (v: CardView): CardView => ({ ...v, nextStep: nextStepOf(v, v.session !== null, v.status === "review" ? pipelineOf(db, v) : [], v.status === "review" ? db.listEvents(v.id, 200) : []) });
  const view = (cardId: string) => {
    const v = cardView(db, engine.current(), cardId, ctx.copilot.busy());
    return v && withNext(v);
  };

  // ── collection ───────────────────────────────────────────────────────────
  if (!id) {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      const v = new URL(req.url).searchParams.get("view");
      if (v !== null && v !== "summary") return text("bad view", 400);
      // Polled by every board screen: rebuilt only when the db, the panes or the copilot moved.
      const snap = engine.current();
      const busy = ctx.copilot.busy();
      // `identities`: who is "me" and who can be assigned, per shared repo (ADR 0048 §5) — runtime, hence a dep.
      const identities = db.identities();
      const deps = [db.revision(), snap.agents, snap.shellPanes, [...busy].join(), [...gatesWaiting].join(), [...gatesRunning].join(), JSON.stringify(identities)];
      return json(
        memoOn(db, `cards:${v}`, deps, () => {
          const all = cardViews(db, snap, { copilotBusy: busy }).map(withNext);
          // Unread comments per thread (card id or `repo:<path>`): the tile's, the « Discussion » tab's and the nav's badge.
          const unread = unreadCounts(db.unreadComments(), (repo) => ({ me: db.peerIdentity(repo) ?? null, names: identities[repo]?.names ?? {} }));
          if (v === null) return { cards: all, identities, unread };
          // The list screens' view (audit perf #4): no spec, few finished cards, counts over all of them.
          const open = new Set(db.listPhases().filter((p) => p.closedAt == null).map((p) => p.id));
          return { ...cardsSummary(all, open), identities, unread };
        }),
      );
    }
    if (req.method === "POST") {
      const denied = ctx.guard("write");
      if (denied) return denied;
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return text("bad body", 400);
      }
      const parsed = parseCardBody(body, { requireTitle: true });
      if (!parsed.ok) return text(parsed.error, 400);
      // A card that doesn't exist yet can't be in a cycle, but its links still have to point at
      // something real — hence the empty id, which matches nothing.
      const linkError = checkLinks(db, "", parsed.value);
      if (linkError) return text(linkError, 400);
      // Provenance for a card an AGENT filed on its own — the same question the copilot's "auto"
      // answers, for the other writer that opens cards while nobody is looking (ADR 0010). A pane
      // the board doesn't know still marks the card: knowing an agent wrote it is the part the tile
      // needs, and the link back is a bonus only a board-started session can give.
      const pane = req.headers.get(PANE_HEADER)?.trim();
      const filer = pane ? db.openSessionByPane(pane) : null;
      // createdBy (ADR 0048 §5) needs this pair's identity before the sync's first tick has read it.
      const repo = parsed.value.repoPath;
      if (repo && db.repoShare(repo) && !db.peerIdentity(repo)) db.setPeerIdentity(repo, await gitUserEmail(repo));
      const card = db.createCard({
        ...(await withDefaultBaseRef(parsed.value)),
        title: parsed.value.title!,
        ...(pane ? { origin: "agent" as const, originCardId: filer?.cardId ?? null } : {}),
      });
      // …and the same fact from the session's side, on the card it is working in. Its journal is
      // where "what did this agent do while I was away" gets read, and a card it opened belongs on
      // that list — at the moment it happened, which no link from the new card can say.
      if (filer) {
        db.recordEvent(filer.cardId, "card.filed", {
          sessionId: filer.id,
          cardId: card.id,
          title: card.title,
        });
      }
      // Reformulation is deliberately NOT awaited: creating a card has to be instant on a phone,
      // and this is an agent turn. The card is usable now and improves itself a minute later.
      if (card.rawInput) void ctx.copilot.reformulate(card.id);
      ctx.audit.record({
        action: "card.create",
        session: ctx.session,
        device: ctx.device,
        // The pane, when there was one: a card that wrote itself is exactly the entry an operator
        // reading this trail wants attributed to something other than "the phone".
        detail: { cardId: card.id, title: card.title, ...(pane ? { pane } : {}) },
      });
      // Non-blocking: a card with no brief is legal (a container, a reminder), but an agent started
      // on it gets only its title — said to the caller, who may have meant to send one.
      const warnings = createWarnings(card);
      return json({ ok: true, card: view(card.id), ...(warnings.length ? { warnings } : {}) });
    }
    return text("method not allowed", 405);
  }

  // ── one card ─────────────────────────────────────────────────────────────
  if (!action) {
    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      const detail = view(id);
      if (!detail) return text("card not found", 404);
      // The two links, RESOLVED — the detail page has only this card, so without them it cannot say
      // "waiting on X" or know it is a container, and would have to fetch the whole board to find
      // out. Two queries here, and only on the detail: doing it in `cardViews` would be N+1 on
      // every poll of the list.
      const predecessor = detail.dependsOn ? db.getCard(detail.dependsOn) : null;
      const parent = detail.parentId ? db.getCard(detail.parentId) : null;
      const duplicate = detail.duplicateOf ? db.getCard(detail.duplicateOf) : null;
      const originCard = detail.originCardId ? db.getCard(detail.originCardId) : null;
      const run = detail.runId ? db.getRun(detail.runId) : null;
      return json({
        card: detail,
        predecessor: predecessor ? linkSummary(predecessor) : null,
        parent: parent ? linkSummary(parent) : null,
        // Resolved here for the same reason the other two are: the card screen has only this card,
        // and "you may already have this" is useless without the other one's title.
        duplicate: duplicate ? linkSummary(duplicate) : null,
        // The card this one came out of. A follow-up read on its own has lost the sentence that
        // produced it — this is the way back to it, and a dangling id resolves to null rather than
        // to a broken link.
        originCard: originCard ? linkSummary(originCard) : null,
        children: db.listChildren(id).map(linkSummary),
        sessions: db.listSessions(id),
        reviews: db.listReviews(id).map((r) => ({ ...r, todos: resolveReviewTodos(db, r.todos) })),
        events: db.listEvents(id).map(trimEvent),
        // The timeline reads these, not `events`: the journal above stops at 100, the story must not.
        milestoneEvents: db.listMilestoneEvents(id).map(trimEvent),
        // The « Compte rendu »: every kept bilan and the lead's answers, uncapped like the milestones.
        reportEvents: db.listEventsOf(id, REPORT_TYPES),
        // Its lot, so the screen can say "the lead has this" while the lot runs (null: not in one).
        lot: run ? lotView(db, run) : null,
        // The open question the orchestrator asked the operator about this card (null: none).
        awaiting: detail.repoPath ? awaitingOn(db.getRoadmap(detail.repoPath)?.decisions, id) : null,
        // Same as the list's: a card opened directly must still know who « me » is (ADR 0048 §5).
        identities: db.identities(),
      });
    }
    if (req.method === "PATCH" || req.method === "POST") {
      const denied = ctx.guard("write");
      if (denied) return denied;
      const current = db.getCard(id);
      if (!current) return text("card not found", 404);
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return text("bad body", 400);
      }
      const parsed = parseCardBody(body, { requireTitle: false });
      if (!parsed.ok) return text(parsed.error, 400);
      const envRefusal = parsed.value.environment !== undefined ? environmentChangeRefusal(db, current, parsed.value.environment) : null;
      if (envRefusal) return text(envRefusal, 409);
      const linkError = checkLinks(db, id, parsed.value);
      if (linkError) return text(linkError, 400);
      // A status change goes through setStatus so it lands in the card's journal; everything else
      // is a plain field edit. Moving the card out of the live columns by hand also ends its
      // session — otherwise the next poll reconciles the decision away (see `releaseSession`).
      const { status, ...fields } = parsed.value;
      db.patchCard(id, fields);
      if (status === "done") {
        // The whole sequence — close the session, set the column, ask for the closing report — lives
        // in one place so this route and merge-and-done cannot drift apart on its order.
        fileAsDone(db, ctx.herdr, db.getCard(id)!);
      } else if (status) {
        releaseSession(db, id, status);
        db.setStatus(id, status, "manual");
      }
      // Same on a peer: a card moved out of the live columns by hand lets go of its pane there too —
      // except done/archived, whose agent there is closed once idle (remote-wrapup.ts).
      if (status && current.environment && !isLiveStatus(status) && status !== "done" && status !== "archived") await detachOnPeer(remoteDeps(ctx), current);
      ctx.audit.record({
        action: "card.patch",
        session: ctx.session,
        device: ctx.device,
        detail: { cardId: id, ...parsed.value },
      });
      return json({ ok: true, card: view(id) });
    }
    if (req.method === "DELETE") {
      const denied = ctx.guard("write");
      if (denied) return denied;
      const gone = db.getCard(id);
      if (!gone) return text("card not found", 404);
      db.deleteCard(id);
      await removeCardDeliverables(ctx.cfg.stateDir, id);
      ctx.audit.record({
        action: "card.delete",
        session: ctx.session,
        device: ctx.device,
        // Its repo and title: once deleted, nothing else can say where it was (since.ts).
        detail: { cardId: id, repoPath: gone.repoPath, title: gone.title },
      });
      return json({ ok: true });
    }
    return text("method not allowed", 405);
  }

  // ── sub-resources ────────────────────────────────────────────────────────
  if (action === "sessions" && req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    return json({ sessions: db.listSessions(id) });
  }
  if (action === "events" && req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    return json({ events: db.listEvents(id) });
  }

  // ── start: worktree + workspace + pane + agent + the spec, in one tap ─────
  if (action === "start" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    const toStart = db.getCard(id);
    if (!toStart) return text("card not found", 404);
    // ADR 0048 §7: the orchestrator (any agent pane) never launches another person's card. The operator may.
    const elsewhere = req.headers.get(PANE_HEADER)?.trim() ? assignedElsewhere(db, toStart) : null;
    if (elsewhere) return ctx.json({ ok: false, error: elsewhere, kind: "claimed" }, 403);
    if (toStart.environment) {
      // A peer's environment: its launch route, never `launchAgent` here (remote-launch.ts).
      const r = await startOnPeer(remoteDeps(ctx), toStart);
      ctx.audit.record({
        action: "card.start",
        session: ctx.session,
        device: ctx.device,
        detail: { cardId: id, peer: toStart.environment.peer, environment: toStart.environment.name, ok: r.ok, ...(r.ok ? { paneId: r.session.paneId } : { error: r.error }) },
      });
      if (!r.ok) return ctx.json({ ok: false, error: r.error, kind: r.kind === "peer" ? "peer" : "remote" }, r.kind === "peer" ? 502 : 409);
      return json({ ok: true, card: view(id) });
    }
    const result = await startCard(db, ctx.herdr, ctx.cfg, id, { adapters: ctx.adapters });
    ctx.audit.record({
      action: "card.start",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, ok: result.ok, ...(result.ok ? {} : { error: result.error.message }) },
    });
    if (!result.ok) {
      // 409 for "the board says no" (busy / already running / no repo) vs 502 for a herdr failure —
      // the phone shows the message either way, but the status tells a script which is retryable.
      const status = result.error.kind === "herdr" ? 502 : 409;
      return ctx.json({ ok: false, error: result.error.message, kind: result.error.kind }, status);
    }
    return json({ ok: true, card: view(id) });
  }

  // ── finish-now: the suggestion too small to be a card, done by the agent that is still here ──
  //
  // On the REVIEWED card, not on a card of its own — there isn't one, deliberately (see TinyTodo).
  // The body names which suggestion, and the review it belongs to is checked against this card:
  // everything below prompts this pane with text taken from that review.
  if (action === "finish-now" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return text("bad body", 400);
    }
    const { reviewId, title } = (body ?? {}) as { reviewId?: unknown; title?: unknown };
    if (typeof reviewId !== "string" || typeof title !== "string" || !title.trim()) {
      return text("reviewId and title required", 400);
    }
    const result = await finishNow(db, ctx.herdr, id, { reviewId, title });
    ctx.audit.record({
      action: "card.finish_now",
      ...(result.ok ? { paneId: result.paneId } : {}),
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, title, ok: result.ok, ...(result.ok ? {} : { error: result.error.message }) },
    });
    if (!result.ok) {
      // Same split `start` makes: 409 for "the board says no", 502 for a herdr failure.
      const status = result.error.kind === "herdr" ? 502 : 409;
      return ctx.json({ ok: false, error: result.error.message, kind: result.error.kind }, status);
    }
    return json({ ok: true, card: view(id) });
  }

  // ── request-commit: the agent stopped before `git commit` — ask it to commit ──
  //
  // On the REVIEWED card, to its own agent, in its own worktree. The prompt is fixed
  // (cards.ts `commitRequestPrompt`): `git add -A` (hors `.board/`) then `git commit`, no push,
  // nothing else. Pending commit actions from past reviews are marked sent on success, so the
  // rows that proposed the same ask cannot be sent twice. 404 only for the card in the path —
  // a card with no running agent is a 409, same as `finish-now` and `prompt`.
  if (action === "request-commit" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    const result = await requestCommit(db, ctx.herdr, id);
    ctx.audit.record({
      action: "card.commit_requested",
      ...(result.ok ? { paneId: result.paneId } : {}),
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, ok: result.ok, ...(result.ok ? {} : { error: result.error.message }) },
    });
    if (!result.ok) {
      if (result.error.kind === "not-found") return text("card not found", 404);
      const status = result.error.kind === "herdr" ? 502 : 409;
      return ctx.json({ ok: false, error: result.error.message, kind: result.error.kind }, status);
    }
    return json({ ok: true, card: view(id) });
  }

  // ── to-action: this card is not worth a card — it becomes an action on another one ────────
  //
  // The manual half of the copilot's arbitrage (see `convertToAction`). `id` is the card that goes;
  // the body names the card the action lands on — the one open on screen when the sub-task was
  // converted, or this card's own parent. Deleting is part of it, so it is gated like a delete.
  if (action === "to-action" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return text("bad body", 400);
    }
    const { targetId } = (body ?? {}) as { targetId?: unknown };
    if (typeof targetId !== "string" || !targetId.trim()) return text("targetId required", 400);
    const result = convertToAction(db, id, targetId);
    ctx.audit.record({
      action: "card.to_action",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, targetId, ok: result.ok, ...(result.ok ? {} : { error: result.error.message }) },
    });
    if (!result.ok) {
      // 404 only for the card in the path — a bad target is a board refusal, same 409 `start` uses.
      if (result.error.kind === "not-found") return text("card not found", 404);
      return ctx.json({ ok: false, error: result.error.message, kind: result.error.kind }, 409);
    }
    // The card in the path is gone, so the answer is the card that now holds the action. The review
    // id and title come back with it because the caller may want to DO the action in the same
    // gesture ("Finish it instead"), and `finish-now` names a suggestion by review + exact title.
    return json({ ok: true, card: view(targetId), reviewId: result.reviewId, todoTitle: result.title });
  }

  // ── reformulate: hand the card back to the copilot ───────────────────────
  // Creation runs this automatically, but a card written while the copilot was off (or one whose
  // reformulation you simply didn't like) has no other way back in. Runs in the background: the
  // request returns immediately and the card improves itself on a later poll, same as on create.
  if (action === "reformulate" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    if (!ctx.cfg.boardCopilot) {
      return ctx.json({ ok: false, error: "the copilot is off (COLLIE_BOARD_COPILOT)", kind: "disabled" }, 409);
    }
    // Reformulating needs SOMETHING to work from. The spec is the fallback for a card typed by hand,
    // which never had a raw dump.
    const source = card.rawInput ?? card.spec;
    if (!source?.trim()) {
      return ctx.json({ ok: false, error: "this card has nothing to reformulate", kind: "empty" }, 409);
    }
    void ctx.copilot.reformulate(id, source);
    ctx.audit.record({
      action: "card.reformulate",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id },
    });
    return json({ ok: true, card: view(id) });
  }

  // ── refine: one free-text correction, applied to the card as it stands ────
  //
  // Separate from `reformulate` because the SOURCE differs, and that is the whole point: this one
  // reads the current card, not the original dictation, so "you said the format is unspecified —
  // make it JSON" fixes one sentence instead of redoing the card from the dump.
  if (action === "refine" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    if (!ctx.cfg.boardCopilot) {
      return ctx.json({ ok: false, error: "the copilot is off (COLLIE_BOARD_COPILOT)", kind: "disabled" }, 409);
    }
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return text("bad body", 400);
    }
    const { instruction } = (body ?? {}) as { instruction?: unknown };
    if (typeof instruction !== "string" || !instruction.trim()) {
      return text("instruction required", 400);
    }
    // Capped like every other free text that rides into a prompt — a dictation that ran away would
    // otherwise push the card itself out of the model's attention.
    void ctx.copilot.refine(id, instruction.slice(0, 4000));
    ctx.audit.record({
      action: "card.refine",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id },
    });
    return json({ ok: true, card: view(id) });
  }

  // ── revert: put back the text an edit overwrote ───────────────────────────
  //
  // No version table and no undo stack: `patchCard` already journals every overwrite of the card's
  // written fields with the values it replaced, and the journal is append-only, so it IS the
  // history. This just reads one entry back out.
  //
  // Takes an OPTIONAL event id rather than only undoing the last change — the card view already
  // renders the journal, so "restore this one" on any entry costs nothing extra here and is more
  // honest than a stack, which forces you to undo three things to reach the one you meant.
  if (action === "revert" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    let wanted: number | undefined;
    if (req.headers.get("content-type")?.includes("json")) {
      const body = (await req.json().catch(() => null)) as { eventId?: unknown } | null;
      if (body?.eventId !== undefined) {
        if (typeof body.eventId !== "number") return text("bad eventId", 400);
        wanted = body.eventId;
      }
    }
    // A named entry is fetched BY ID, not searched for in listEvents — that one is capped at 100 for
    // the card view, so scanning it would answer "nothing to restore" for an older entry the user is
    // looking at. With no id, the newest overwrite is what the cap can always reach anyway.
    const event =
      wanted === undefined
        ? db.listEvents(id).find((e) => e.type === "card.edited")
        : (db.getEvent(wanted) ?? undefined);
    // An id from another card must not reach through — the write gate is per-request, not per-card,
    // but the audit trail and the UI both assume an entry belongs to the card it is restored onto.
    if (event && (event.cardId !== id || event.type !== "card.edited")) {
      return text("that journal entry is not an edit of this card", 400);
    }
    const replaced = (event?.payload as { replaced?: Record<string, unknown> } | null)?.replaced;
    if (!event || !replaced) {
      return ctx.json({ ok: false, error: "nothing to restore on this card", kind: "no-history" }, 409);
    }
    // Only the three written fields are ever journalled, so this cannot restore a branch or a
    // status by accident. Reverting is itself an edit, and journals as one — so it can be undone.
    const patch: CardPatch = {};
    if (typeof replaced.title === "string") patch.title = replaced.title;
    if ("spec" in replaced) patch.spec = typeof replaced.spec === "string" ? replaced.spec : null;
    if (Array.isArray(replaced.acceptance)) {
      patch.acceptance = replaced.acceptance.filter((a): a is string => typeof a === "string");
    }
    db.patchCard(id, patch, "revert");
    ctx.audit.record({
      action: "card.revert",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, eventId: event.id },
    });
    return json({ ok: true, card: view(id) });
  }

  // ── diff: what this card has written, scoped by construction ─────────────
  // No path filtering and no per-card bookkeeping: the card owns a branch, herdr gave that branch
  // its own worktree, so the checkout's diff against its fork point IS the card's diff.
  if (action === "diff" && req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    if (card.environment) {
      // The checkout is on the peer: read through its `/api/node/diff`, which knows only the panes it launched.
      const remote = remoteSessionFor(db, id);
      if (!remote) return ctx.json({ ok: false, error: "no session running on a peer", kind: "no-branch" }, 409);
      const q = new URL(req.url).searchParams;
      const mode = q.get("mode");
      if (mode === "read") return ctx.json({ ok: false, error: "reading a file is not offered on a peer's checkout" }, 409);
      const r = await diffOnPeer(remoteDeps(ctx), remote, mode === "file" ? (q.get("path") ?? "") : null, q.get("untracked") === "1");
      // Masked here too: a peer on an older build sends its diff unmasked.
      return r.status === 200 ? json(redactDeep(r.body)) : ctx.json(r.body, r.status);
    }
    if (!card.repoPath || !card.branch) {
      return ctx.json({ ok: false, error: "this card has no branch yet", kind: "no-branch" }, 409);
    }
    const cwd = await worktreePathFor(card.repoPath, card.branch);
    if (!cwd) {
      return ctx.json({ ok: false, error: "no worktree for this branch", kind: "no-worktree" }, 409);
    }
    const url = new URL(req.url);
    // `mode=read` is the same file list seen through the other lens: the file itself, not its patch.
    // It exists for the generated `.md` reports agents leave in the worktree — a report is only ever
    // reached from the diff (it is a file the card wrote), but reading one means reading the DOCUMENT.
    if (url.searchParams.get("mode") === "read") {
      const path = url.searchParams.get("path") ?? "";
      const result = await readWorktreeFile(cwd, path);
      if (!result.ok) return ctx.json({ ok: false, error: result.error }, 400);
      return json({ ok: true, path, text: redactText(result.text), truncated: result.truncated });
    }
    if (url.searchParams.get("mode") === "file") {
      const path = url.searchParams.get("path") ?? "";
      const result = await diffFile(cwd, await baseOf(card), path, {
        untracked: url.searchParams.get("untracked") === "1",
      });
      if (!result.ok) return ctx.json({ ok: false, error: result.error }, 400);
      return json({ ok: true, path, diff: redactText(result.diff), truncated: result.truncated });
    }
    return json({ ok: true, ...(await diffStat(cwd, await baseOf(card))), cwd });
  }

  // ── remote: the card's session on a peer — read once on opening (GET), ended by the operator (DELETE) ──
  if (action === "remote" && (req.method === "GET" || req.method === "DELETE")) {
    const denied = ctx.guard(req.method === "GET" ? "read" : "write");
    if (denied) return denied;
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    if (req.method === "GET") {
      const session = remoteSessionFor(db, id);
      return json({ environment: card.environment, session, state: session ? await remoteStateOf(remoteDeps(ctx), session) : null });
    }
    const r = await endOnPeer(remoteDeps(ctx), card);
    ctx.audit.record({
      action: "card.remote_end",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, ok: r.ok, ...(r.ok ? { peer: r.session.peer, environment: r.session.environment, paneId: r.session.paneId } : { error: r.error }) },
    });
    return r.ok ? json({ ok: true, card: view(id) }) : ctx.json({ ok: false, error: r.error }, 502);
  }

  // ── detach: the operator unties the card from its agent, here and on a peer — the terminal stays ──
  // The way out when the board believes a session the operator knows is not there: Start then launches.
  if (action === "detach" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("detaching a card's agent is the operator's gesture — an agent pane may not", 403);
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    const local = db.openSessionFor(id);
    if (local) db.closeSession(local.id, "abandoned");
    const remote = await detachOnPeer(remoteDeps(ctx), card);
    if (isLiveStatus(card.status)) db.setStatus(id, "backlog", "detached");
    ctx.audit.record({
      action: "card.detach",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, local: local?.paneId ?? null, remote: remote.session ? { peer: remote.session.peer, paneId: remote.session.paneId } : null, ...(remote.peerError ? { peerError: remote.peerError } : {}) },
    });
    return json({ ok: true, card: view(id), ...(remote.peerError ? { warning: remote.peerError } : {}) });
  }

  // ── review: ask the copilot for its verdict again, now ───────────────────
  //
  // The review normally fires on its own when work lands (copilot.ts → update). This is the one
  // case a person has to ask: the review ran against the WRONG BASE REF, reported "nothing
  // changed", and the base has since been corrected. Nothing here re-points the base — that is a
  // plain PATCH, and keeping the two apart means this route is also just "review it again".
  if (action === "review" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    if (!ctx.cfg.boardCopilot) {
      return ctx.json({ ok: false, error: "the copilot is off (COLLIE_BOARD_COPILOT)", kind: "disabled" }, 409);
    }
    // Nothing to read, no review. `cardDiffSummary` answers "(no worktree for this card)" rather than
    // failing, so without this the copilot would dutifully judge that sentence and file a verdict
    // about nothing — on top of the real one. A `done` card whose checkout wrapup's `autoCleanup`
    // removed is NOT that case when its merge or cleanup recorded the stat (`landedStat`): that card —
    // a `partial` for files the agent forgot to commit, committed since — is the one that most needs
    // asking again, and refusing it here is what left its first verdict standing. Guarded on the
    // ROUTE, not on the button, because the card screen's other "review again" (card-diff.tsx) calls
    // the same thing and a future caller would too.
    if (!landedStat(db, id) && !(await cardDiffStat(db, id))) {
      return ctx.json(
        { ok: false, error: "this card has no worktree left to review", kind: "no-worktree" },
        409,
      );
    }
    // Background, like every other copilot call: it is an agent turn behind a one-at-a-time queue,
    // and the verdict lands in the Review section the card screen already polls.
    void ctx.copilot.reviewNow(id, (cardId) => cardDiffSummary(db, cardId));
    ctx.audit.record({
      action: "card.review",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id },
    });
    return json({ ok: true, card: view(id) });
  }

  // ── explain: hand a RAW tool error to the copilot, for a person to read ──
  //
  // Only ever reached for text we relayed from git or herdr. The board's own refusals are already
  // written for a human, and running an agent over them would add noise and spend quota for nothing
  // — the client is what enforces that, since it knows which kind it got.
  if (action === "explain" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    if (!ctx.cfg.boardCopilot) {
      return ctx.json({ ok: false, error: "the copilot is off (COLLIE_BOARD_COPILOT)", kind: "disabled" }, 409);
    }
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return text("bad body", 400);
    }
    const { action: tried, error } = (body ?? {}) as { action?: unknown; error?: unknown };
    if (typeof tried !== "string" || typeof error !== "string" || !error.trim()) {
      return text("action and error required", 400);
    }
    // Background, like every other copilot call: it is an agent turn behind a one-at-a-time queue,
    // and the answer lands in the journal the card screen already polls.
    void ctx.copilot.explain(id, { action: tried.slice(0, 40), error: error.slice(0, 4000) });
    ctx.audit.record({
      action: "card.explain",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, tried },
    });
    return json({ ok: true, card: view(id) });
  }

  // What the card's pull request BECAME — open, merged, or closed without merging.
  //
  // Its own route rather than a field of `integration` because it is the one read in the board that
  // leaves the machine: the card screen renders the section from that GET immediately and asks this
  // one afterwards, so a slow, absent or unauthenticated `gh` never delays anything. Cached for a
  // minute (integrate.ts), never polled, and `null` whenever GitHub cannot be asked — the screen then
  // keeps saying only what the journal knows, which is when the PR was opened.
  if (action === "pr") {
    if (req.method !== "GET") return text("method not allowed", 405);
    const denied = ctx.guard("read");
    if (denied) return denied;
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    // A card of a one-PR lot (ADR 0041) has no PR of its own: it answers with the lot's.
    const pr = await prStatusFor(lotPrCard(card.runId ? db.getRun(card.runId) : null, card));
    notePrOutcome(db, card.id, pr);
    return json({ pr });
  }

  // ── integration: where the branch stands, and the three taps that end it ──
  //
  // One route, three actions, because they share a gate and differ only in which one they ask for.
  // GET is the state the card screen renders; POST is the tap. Never automatic — see integrate.ts.
  if (action === "integration") {
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);

    if (req.method === "GET") {
      const denied = ctx.guard("read");
      if (denied) return denied;
      return json({ integration: await integrationFor(card) });
    }
    if (req.method !== "POST") return text("method not allowed", 405);

    const denied = ctx.guard("write");
    if (denied) return denied;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return text("bad body", 400);
    }
    const what = (body as { action?: unknown }).action;
    if (
      what !== "merge" &&
      what !== "pr" &&
      what !== "cleanup" &&
      what !== "resolve" &&
      what !== "reopen" &&
      what !== "discard"
    ) {
      return text("action must be merge, pr, resolve, reopen, cleanup or discard", 400);
    }
    const andDone = (body as { andDone?: unknown }).andDone === true;
    // Which gesture hit the conflict a resolve settles. An enumeration, never a ref: the base it
    // picks is typed into a terminal.
    const via = (body as { via?: unknown }).via === "pr" ? "pr" : "merge";
    // The merge mode, when the sheet picked one: an enumeration too — it becomes a `gh` flag.
    const rawMode = (body as { mode?: unknown }).mode;
    if (rawMode !== undefined && !(MERGE_MODES as readonly unknown[]).includes(rawMode)) return text("bad merge mode", 400);
    const mode = rawMode as MergeMode | undefined;

    // A worker mid-turn (incident cimaise 08/11): merged now, what it commits next reaches nothing.
    if (what === "merge" || (what === "pr" && andDone)) {
      const paneId = db.openSessionFor(id)?.paneId;
      if (paneId && ctx.engine.current().agents.find((a) => a.paneId === paneId)?.status === "working")
        return ctx.json({ ok: false, error: "the agent is still working — wait for it to stop: what it commits after the merge would not be merged", kind: "refused" }, 409);
    }

    // One gesture at a time per card (integration-lock.ts): a second tap while a push is in flight is refused.
    const held = await exclusive(integrating, id, async () => {
      // Read under the lock, not before the body: a tap that came in while the last one finished acts
      // on the card that one left, not on a snapshot taken before it.
      const now = db.getCard(id) ?? card;
      return what === "merge"
        ? await mergeCard(db, now, undefined, { mode })
        : what === "pr"
          ? await prForCard(db, now)
          : what === "resolve"
            ? await resolveConflict(db, ctx.herdr, now, via)
            : what === "reopen"
              ? await reopenForPr(db, ctx.herdr, ctx.cfg, now)
              : await cleanupCard(db, ctx.herdr, now, { discard: what === "discard" });
    });
    if (held.busy) {
      return ctx.json({ ok: false, error: "an integration is already running on this card", kind: "in-progress" }, 409);
    }
    const result = held.value;

    // INTEGRATE FIRST, FILE SECOND, and only on success. The other order is the one everybody
    // reaches for — mark it done, then merge it — and it is the wrong one: filing a card ends its
    // session, so the agent that could have settled a merge conflict is gone by the time the merge
    // discovers one. A failed integration leaves the card exactly where it was, agent included.
    // "PR & done" is consent to land it (ADR 0035): the card is filed when the PR merges — pr-follow.ts.
    if (result.ok && andDone && what === "pr") db.recordEvent(id, "card.pr_follow", {});
    else if (result.ok && andDone && what === "merge") fileAsDone(db, ctx.herdr, db.getCard(id)!);
    // A gesture moved a PR: the Open PRs screen must not serve its last GitHub read again.
    if (result.ok) forgetPrRead();

    ctx.audit.record({
      action: `card.${what}`,
      session: ctx.session,
      device: ctx.device,
      detail: {
        cardId: id,
        ok: result.ok,
        ...(andDone ? { andDone } : {}),
        ...(result.ok ? {} : { error: result.error.message }),
      },
    });
    if (!result.ok) {
      // 409 for "the situation says no" — a refusal, or a conflict, both of which left the
      // repository exactly as they found it. 502 for a git or herdr failure. The phone shows the
      // message either way; the status is what tells a script which one is worth retrying.
      const status = result.error.kind === "refused" || result.error.kind === "conflict" ? 409 : 502;
      return ctx.json({ ok: false, error: result.error.message, kind: result.error.kind }, status);
    }
    return json({ ok: true, ...result.value, card: view(id) });
  }

  // ── handoff: ask the agent to write its note; the poll loop does the rest ──
  if (action === "handoff" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    const result = await requestHandoff(db, ctx.herdr, id);
    ctx.audit.record({
      action: "card.handoff",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, ok: result.ok, ...(result.ok ? {} : { error: result.error.message }) },
    });
    if (!result.ok) {
      const status = result.error.kind === "herdr" ? 502 : 409;
      return ctx.json({ ok: false, error: result.error.message, kind: result.error.kind }, status);
    }
    return json({ ok: true, card: view(id) });
  }

  // ── migrate-hc: GET says whether « Migrer vers herdr-core » is offered, POST does it (migrate-hc.ts) ──
  if (action === "migrate-hc" && (req.method === "GET" || req.method === "POST")) {
    const denied = ctx.guard(req.method === "GET" ? "read" : "write");
    if (denied) return denied;
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    const session = db.openSessionFor(id);
    const pane = session?.paneId ? ctx.engine.current().agents.find((a) => a.paneId === session.paneId) : undefined;
    // hc itself, never createMux: that builds the bridge's own engine (both engines, once they are read together).
    const hc = ctx.hc ?? new Hc(hcSocketPath(), ctx.cfg.dialMode);
    // The hc probe only once the cheap reasons have passed: a socket dial per card view otherwise.
    const pre = migrateBlock({ pane, adapter: pane && adapterFor(ctx.adapters ?? BUILTIN_ADAPTERS, pane.agent), hcUp: true });
    const block = pre ?? ((await hc.ping()) ? null : "hc-down");
    if (req.method === "GET") return json({ available: block === null, ...(block ? { reason: block } : {}) });
    if (block) return ctx.json({ ok: false, error: `migration impossible: ${block}`, kind: block }, 409);
    const result = await migrateToHc({ db, herdr: ctx.herdr, hc, sessionId: session!.id, pane: pane!, ...migrationIdentity(pane!, card) });
    ctx.audit.record({
      action: "card.migrate-hc",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, ok: result.ok, ...(result.ok ? {} : { kind: result.kind, error: result.message }) },
    });
    if (!result.ok) return ctx.json({ ok: false, error: result.message, kind: result.kind }, 502);
    return json({ ok: true, paneId: result.paneId, card: view(id) });
  }

  // ── resume: answer the offer of an automatic handoff (auto-handoff.ts) ────
  // POST starts a fresh session from the stored note; DELETE declines and leaves the session be.
  if (action === "resume" && (req.method === "POST" || req.method === "DELETE")) {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (!db.getCard(id)) return text("card not found", 404);
    const accept = req.method === "POST";
    const result = await answerAutoHandoff(db, ctx.herdr, ctx.cfg, id, accept);
    ctx.audit.record({
      action: "card.resume",
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, accept, ok: result.ok, ...(result.ok ? {} : { error: result.error.message }) },
    });
    if (!result.ok) {
      return ctx.json(
        { ok: false, error: result.error.message, kind: result.error.kind },
        result.error.kind === "herdr" ? 502 : 409,
      );
    }
    return json({ ok: true, paneId: result.paneId, card: view(id) });
  }

  // ── prompt: a follow-up instruction to the card's running agent ───────────
  // ── next-step: outside a run, hand a landed card to the next role of its pipeline (ADR 0031) ──
  // The tap is the consent a run gives once; the swap itself is the coordinator's (pipeline.ts).
  if (action === "next-step" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    const session = db.openSessionFor(id);
    if (!session?.paneId) return ctx.json({ ok: false, error: NO_AGENT, kind: "no-session" }, 409);
    if (card.runId) return ctx.json({ ok: false, error: "a run chains this card by itself", kind: "in-run" }, 409);
    const status = view(id)?.runtime?.agentStatus;
    if (card.status !== "review" || (status !== "idle" && status !== "done")) {
      return ctx.json({ ok: false, error: "the agent has not finished its step", kind: "not-landed" }, 409);
    }
    const role = nextRole(pipelineOf(db, card), db.listEvents(id, 200));
    if (!role) return ctx.json({ ok: false, error: "this card has no next step", kind: "no-next-step" }, 409);
    try {
      await advancePipeline(db, ctx.herdr, ctx.cfg, card, session, role, await readBilan(card), ctx.adapters);
    } catch (err) {
      return ctx.json({ ok: false, error: (err as Error).message, kind: "herdr" }, 502);
    }
    ctx.audit.record({
      action: "card.next_step",
      paneId: session.paneId,
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, role: role.name },
    });
    return json({ ok: true, card: view(id) });
  }

  // « En main » (ADR 0058): POST takes the card, DELETE gives it back to the lead. The operator's alone.
  if (action === "hold" && (req.method === "POST" || req.method === "DELETE")) {
    const denied = ctx.guard("write");
    if (denied) return denied;
    if (req.headers.get(PANE_HEADER)?.trim()) return ctx.text("« en main » is the operator's — an agent pane may neither take nor release it", 403);
    if (req.method === "DELETE") return json({ ok: true, card: (release(db, id), view(id)) });
    if (!hold(db, id)) return ctx.json({ ok: false, error: NO_AGENT, kind: "no-session" }, 409);
    return json({ ok: true, card: view(id) });
  }

  if (action === "prompt" && req.method === "POST") {
    const denied = ctx.guard("write");
    if (denied) return denied;
    const card = db.getCard(id);
    if (!card) return text("card not found", 404);
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return text("bad body", 400);
    }
    const promptText = (body as { text?: unknown }).text;
    if (typeof promptText !== "string" || promptText.trim() === "") return text("text required", 400);
    const session = db.openSessionFor(id);
    // ADR 0058: an agent never writes to a worker the operator has in hand.
    const fromAgent = writerOf(req.headers) === "agent";
    if (!session?.paneId) {
      // A card running on a peer has no local session: its pane is the peer's, reached through it.
      const remote = remoteSessionFor(db, id);
      if (!remote) return ctx.json({ ok: false, error: NO_AGENT, kind: "no-session" }, 409);
      if (fromAgent && card.held) return ctx.json({ ok: false, error: HELD_ERROR, kind: "held" }, 409);
      const r = await promptOnPeer(remoteDeps(ctx), remote, promptText);
      ctx.audit.record({
        action: "card.prompt",
        session: ctx.session,
        device: ctx.device,
        detail: { cardId: id, text: promptText, peer: remote.peer, paneId: remote.paneId, ok: r.ok, ...(r.ok ? {} : { error: r.error }) },
      });
      if (!r.ok) return ctx.json({ ok: false, error: r.error, kind: "peer" }, 502);
      db.recordEvent(id, "card.prompted", { chars: promptText.length, followUp: true, peer: remote.peer });
      return json({ ok: true, card: view(id) });
    }
    if (fromAgent && db.getCard(id)?.held) return ctx.json({ ok: false, error: HELD_ERROR, kind: "held" }, 409);
    try {
      await promptAndConfirm(ctx.herdr, session.paneId, promptText);
    } catch (err) {
      // A pane whose agent died since the board last looked answers the same as one the board already
      // knew was over — a 409 saying so, not a 502 carrying herdr's `agent_not_found` to the phone.
      if (isAgentGone(err)) return ctx.json({ ok: false, error: NO_AGENT, kind: "no-session" }, 409);
      return ctx.json({ ok: false, error: (err as Error).message, kind: "herdr" }, 502);
    }
    // A bare slash command is the whole instruction, so name it: "Follow-up instruction sent" is
    // useless for finding the review pass you launched two hours ago. Free text stays a char count.
    const command = /^\/[\w-]+$/.test(promptText.trim()) ? promptText.trim() : undefined;
    db.recordEvent(id, "card.prompted", { chars: promptText.length, followUp: true, ...(command ? { command } : {}) });
    // A bare slash command is a gesture, not a direction the lead needs to read.
    if (!command && !fromAgent) recordOperatorSaid(db, session.paneId, promptText);
    if (!command && !fromAgent) hold(db, id);
    ctx.audit.record({
      action: "card.prompt",
      paneId: session.paneId,
      session: ctx.session,
      device: ctx.device,
      detail: { cardId: id, text: promptText },
    });
    return json({ ok: true, card: view(id) });
  }

  return text("method not allowed", 405);
}
