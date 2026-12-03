// The board's client surface: the card shapes the bridge serves, the REST calls, and the two path
// helpers. Everything the FORK adds to the frontend data layer lives here, so the diff against
// upstream Collie stays a handful of files rather than a scatter.
//
// The board is bound to the PRIMARY herdr session (see bridge/server.ts), so — unlike every path
// in lib/nav.ts — none of these carry `?s=`.

import { t } from "@/i18n";
import { apiRequest, conditionalGet, GET_TIMEOUT_MS, INTEGRATION_TIMEOUT_MS, withTimeout } from "./api";
import { publishIdentities, type RepoIdentities } from "./identities";
import { publishCardRepos } from "./card-repos";
import { publishUnread } from "./unread";

export { conditionalGet };
import type { AgentStatus } from "./types";

export type CardStatus =
  | "backlog"
  | "ready"
  | "starting"
  | "working"
  | "blocked"
  | "review"
  | "done"
  | "orphaned"
  | "archived";

/**
 * Mirrors the bridge's `CARD_CATEGORIES` — the closed vocabulary an automatic card is filed under.
 * A value, not just a type, because the settings screen renders one switch per entry and the board
 * has to agree with the bridge on both the list and its order.
 */
export const CARD_CATEGORIES = ["test", "feature", "bug", "docs", "chore", "explore"] as const;

/** `business` is declared at creation, never a triage verdict — so it has no follow-up switch. */
export type CardCategory = (typeof CARD_CATEGORIES)[number] | "business";

export interface CardSession {
  id: string;
  cardId: string;
  paneId: string | null;
  agentSessionId: string | null;
  agentKind: string | null;
  ctxTokens: number | null;
  ctxPct: number | null;
  handoffMd: string | null;
  outcome: "handoff" | "done" | "abandoned" | "lost" | "pipeline" | null;
  /** Set while a handoff has been asked for but the agent hasn't written its note yet. */
  handoffRequestedAt: number | null;
  /** The automatic handoff (bridge/auto-handoff.ts): asked for while `handoffMd` is null, then when
   *  the stored note landed. Null when nothing is outstanding. */
  autoHandoffAt: number | null;
  startedAt: number;
  endedAt: number | null;
}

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

/**
 * TOO SMALL FOR A CARD — a follow-up the review suggested and deliberately did NOT file.
 *
 * "Note in NOTIFY_AUDIT.md that step 1 landed" is one line; a card for it is a card you triage,
 * filter, drag and eventually delete. So it stays here, on the review of the card whose agent would
 * do it, where one tap sends it. The criterion is the bridge's (`isTinyFollowUp`, copilot.ts).
 */
export interface TinyTodo {
  /** What the tap would send — and what is left to read when there is no agent to send it to. */
  spec: string | null;
  acceptance: string[];
  /** When it was handed over, or null while it is still on offer. */
  doneAt: number | null;
}

/** A follow-up the review suggested, resolved to the card it became — the bridge nulls `card` once
 *  that card is deleted, so the title survives even after the link doesn't. */
export interface ReviewTodo {
  title: string;
  card: CardLink | null;
  /** Set exactly when this one was never filed because it was too small — see {@link TinyTodo}. */
  tiny?: TinyTodo;
}

export interface Review {
  id: string;
  cardId: string;
  sessionId: string | null;
  verdict: string | null;
  notes: string | null;
  todos: ReviewTodo[];
  createdAt: number;
}

export interface BoardEvent {
  id: number;
  cardId: string | null;
  type: string;
  payload: unknown;
  ts: number;
}

export interface CardView {
  id: string;
  title: string;
  spec: string | null;
  rawInput: string | null;
  acceptance: string[];
  status: CardStatus;
  repoPath: string | null;
  baseRef: string | null;
  branch: string | null;
  workspaceId: string | null;
  agentKind: string | null;
  /** The card this was split out of. A card WITH children is a container — not startable. */
  parentId: string | null;
  /** A card the copilot judged this one to be a repeat of. A note, never a refusal. */
  duplicateOf: string | null;
  /** The card that must finish first, or null. A gate on starting, never an auto-trigger. */
  dependsOn: string | null;
  /** The run this card was handed over in (ADR 0017), or null. Optional: older fixtures omit it. */
  runId?: string | null;
  /** The phase this card belongs to (ADR 0021), or null. Optional: older fixtures omit it. */
  phaseId?: string | null;
  /** The agent template it starts with (ADR 0026), or null. Optional: older fixtures omit it. */
  templateId?: string | null;
  /** The flow it goes through in a run (ADR 0032), or null. Optional: older fixtures omit it. */
  pipelineId?: string | null;
  /** The peer environment it launches in (ADR 0046 §4), or null for this machine. */
  environment?: CardEnvironment | null;
  /** « En main » (ADR 0058): the operator is talking to its worker, so the lead stays out. Optional: older fixtures omit it. */
  held?: { by: "operator"; at: number; lastTouch: number } | null;
  /** Shared board only (ADR 0048 §5): the git identity of the pair that created it — derived by the bridge. */
  createdBy?: string | null;
  /** Since when (epoch ms) the card is in its status — derived by the bridge from the journal. Optional: older fixtures omit it. */
  statusSince?: number;
  /** Shared board only: who it is meant for, as a git identity. */
  assignee?: string | null;
  /** Shared board only (ADR 0048 §7): the pair that last claimed it by launching it, its identity and when. */
  claim?: { pair: string; by: string; at: number } | null;
  /** The pipeline role a tap would hand this card to next (ADR 0031): a landed card, outside a run. */
  nextStep?: { templateId: string; name: string } | null;
  /**
   * Who wrote a card that appeared without anyone asking: `"copilot"` for the follow-ups a review
   * files while you are elsewhere, `"agent"` for one a working session opened mid-turn (ADR 0010).
   * `null` means a person wrote it, which is nearly every card. Immutable: the bridge sets it at
   * creation and no PATCH can reach it.
   */
  origin: "copilot" | "agent" | null;
  /**
   * The card this one came OUT of — the reviewed card a follow-up was filed against, or the card
   * whose session filed an `"agent"` one. Not {@link parentId}: that one makes the other card a
   * container, this one only says where this came from. Immutable, and it may dangle (deleted
   * source) — resolve it, don't assume it exists.
   */
  originCardId: string | null;
  /**
   * WHY an automatic card exists, on a different axis from {@link tag} (which says where the work
   * lives). Always null when {@link origin} is null — a person's card is not classified. Immutable,
   * like `origin`.
   */
  category: CardCategory | null;
  /** One tag, or none — most cards have none, and that is a normal card. Colour: {@link tagHue}. */
  tag: string | null;
  position: number;
  createdAt: number;
  updatedAt: number;
  session: CardSession | null;
  runtime: CardRuntime | null;
  sessionCount: number;
  /**
   * The copilot is rewriting or reviewing this card right now. Runtime state, so it is false after a
   * bridge restart — which is correct: the restart cancelled the work.
   */
  copilotBusy: boolean;
  /** Its gate waits for another card's to finish (one at a time per machine). Absent on an older bridge. */
  gateWaiting?: boolean;
  /** When its gate started running (or joined the queue, with `gateWaiting`); null/absent without one. */
  gateSince?: number | null;
  /** While its gate waits: the title of the card whose gate holds the queue. */
  gateBehind?: string | null;
  /** The agent is still writing its closing report — cleaning up the worktree now would lose it. */
  wrapupPending: boolean;
  /** The card's PR url, from its journal. On one card's GET only; absent on the list and an older bridge. */
  prUrl?: string | null;
  /** Off by default. When on, the worktree is never cleaned up automatically once wrapup settles. */
  keepWorktree: boolean;
  /** This card's answer to the automatic handoff: forced `on`, refused `off`, or null = the board pref. */
  autoHandoff: "on" | "off" | null;
  /** Set only by the summary view ({@link fetchCardsSummary}): the spec's first line, which stands in for it. */
  specLine?: string | null;
  /** Set only by the summary view: how many criteria, `acceptance` being left out. Read it with {@link criteriaCount}. */
  acceptanceCount?: number;
}

/** How many acceptance criteria a card has — from either view of the list. */
export const criteriaCount = (c: CardView): number => c.acceptanceCount ?? c.acceptance.length;

/** The summary view's counts over EVERY finished card, kept in its list or not (bridge/cards-summary.ts). */
export interface CardCounts {
  /** Done in the last 7 days — the home KPI. */
  delivered: number;
  /** Done steps (containers excluded) per repo; `""` for a card with none. */
  doneByRepo: Record<string, number>;
  /** Done steps per phase id. */
  doneByPhase: Record<string, number>;
}

/** Just enough of a linked card to name it on screen — the bridge resolves these on the detail. */
export interface CardLink {
  id: string;
  title: string;
  status: CardStatus;
}

export interface CardDetail {
  card: CardView;
  /**
   * The card this one declares it follows, resolved — present even once it is finished, because
   * "after X" is context worth keeping, not only a reason to refuse. Whether it still HOLDS is
   * `dependencyMet()`, which mirrors the bridge.
   */
  predecessor: CardLink | null;
  /** The container this was split out of — the card holding the dictation it came from. */
  parent: CardLink | null;
  /** The card this one was filed against, resolved — a follow-up's whole context, in one line. */
  originCard: CardLink | null;
  /**
   * A card the copilot thinks this one repeats, resolved. A SUGGESTION: it links, it does not merge,
   * and dismissing it is one tap.
   */
  duplicate: CardLink | null;
  /** The sub-tasks this card was split into. Non-empty makes it a container: not startable. */
  children: CardLink[];
  sessions: CardSession[];
  reviews: Review[];
  events: BoardEvent[];
  /** The events the timeline derives from — uncapped, unlike `events`. Absent on an older bridge. */
  milestoneEvents?: BoardEvent[];
  /** The « Compte rendu »'s events (run.report / run.decision / run.halted), uncapped. Absent on an older bridge. */
  reportEvents?: BoardEvent[];
  /** The lot this card is in, or null. Absent on an older bridge. */
  lot?: Lot | null;
  /** The open question the orchestrator asked about this card, or null. Absent on an older bridge. */
  awaiting?: Awaiting | null;
}

/**
 * Human column names, in board order. `archived` never renders as a column. Getters, not values: the
 * names follow the language when it changes, and every existing `CARD_STATUS_LABEL[status]` read keeps
 * working.
 */
export const CARD_STATUS_LABEL = {} as Record<CardStatus, string>;
for (const s of ["blocked", "review", "working", "starting", "orphaned", "ready", "backlog", "done", "archived"] as const) {
  Object.defineProperty(CARD_STATUS_LABEL, s, { enumerable: true, get: () => t(`status.${s}`) });
}

/**
 * Column order, urgency first — the same triage principle as Collie's home screen: what needs a
 * human tops the list, settled work sinks. `archived` is absent by design.
 */
export const BOARD_COLUMNS: CardStatus[] = [
  "blocked",
  "review",
  "working",
  "starting",
  "orphaned",
  "ready",
  "backlog",
  "done",
];

/**
 * The eight columns folded into the four stages of a card's real life, for the wide-screen board.
 *
 * Transposing the eight as-is would need 8 × 280px ≈ 2240px and bring back the horizontal pan the
 * phone layout exists to avoid — with a mouse instead of a thumb, which is not an improvement.
 * Four lanes fit any laptop at ~320px each, and nothing is lost: each lane keeps its columns as
 * labelled sub-sections inside it, so `starting` is still distinguishable from `working`.
 *
 * Every BOARD_COLUMNS status must appear exactly once — pinned by board.test.ts, because a status
 * that falls out of every lane would silently vanish from the wide-screen board only.
 */
export type LaneKey = "todo" | "doing" | "review" | "done";
/** `key` is the lane's identity (maps, anchors); `label` is only what is read, and follows the language. */
const lane = (key: LaneKey, statuses: CardStatus[]) => ({
  key,
  get label() {
    return t(`lane.${key}`);
  },
  statuses,
});
export const BOARD_LANES: { key: LaneKey; readonly label: string; statuses: CardStatus[] }[] = [
  // LEFT TO RIGHT IS THE FLOW, not the urgency. That is the opposite of BOARD_COLUMNS, and both are
  // right for where they are used: a phone shows one column, so what needs you has to be at the top
  // or you scroll past it; a wide board shows all four at once, so nothing is buried and the axis is
  // free to carry the thing a board is actually for — where the work is in its life. The phone
  // stacks these same four and re-sorts them in CSS alone (board.tsx, LANE_PHONE_ORDER) so the live
  // lanes lead there — so neither reading loses.
  lane("todo", ["ready", "backlog"]),
  // `blocked` leads: inside a column, urgency still wins. It reads as "in progress, and it is
  // waiting on you", which is what it is — the agent is running, it just can't continue alone.
  lane("doing", ["blocked", "working", "starting", "orphaned"]),
  lane("review", ["review"]),
  lane("done", ["done"]),
];

/**
 * Columns a human moves a card into by hand. The rest are driven by the herd — the bridge
 * reconciles them against the pane every poll — so a manual write to one of them is undone a second
 * later. Shared by the card page's "Move to" and by the board's drag-and-drop.
 */
export const MANUAL_STATUSES: CardStatus[] = ["backlog", "ready", "done", "archived"];

/**
 * Whether a card sitting in `from` may be dropped on `to`.
 *
 * BOTH ends have to be manual, and that is the whole safety argument, so it is worth stating:
 *
 * - A manual SOURCE means the card has no open session (`releaseSession` closes one the moment a
 *   card leaves the live columns). So a drop can never send a working agent away — which is the one
 *   real hazard of filing a card, and the reason the card page hides "Done" while a branch still
 *   holds commits. No agent, no hazard, no need for that guard here.
 * - A manual TARGET means the poll won't undo it. Dropping onto "In progress" would write a status
 *   the next reconcile overwrites, i.e. a card that snaps back — worse than a refused drop.
 *
 * Everything else stays where it already is: the card page, one tap, with its own guards.
 * `archived` is manual but has no column on the board, so it can never be a target.
 *
 * `from === to` IS allowed — that is a reorder, and it is the same two conditions: a column you own,
 * holding a card no agent is in.
 */
export function canDropCard(from: CardStatus, to: CardStatus): boolean {
  return to !== "archived" && MANUAL_STATUSES.includes(from) && MANUAL_STATUSES.includes(to);
}

/**
 * The `position` a card needs to land at slot `index` of a column, given its neighbours' positions
 * IN ORDER and WITHOUT the dragged card itself.
 *
 * Halfway between the two it lands between — a fractional rank. The column is `position INTEGER` in
 * SQLite, which sounds like it forbids this and does not: SQLite's INTEGER affinity stores a REAL
 * that can't be represented exactly as an integer AS a real, and `ORDER BY position` sorts it
 * correctly (verified against bun:sqlite, not assumed). So one PATCH on one card is the whole
 * operation — no renumbering the neighbours, no batch endpoint, no migration.
 *
 * The known ceiling is float precision: halving the same gap ~50 times exhausts a double's mantissa
 * and two cards collide, at which point `ORDER BY position, created_at` still gives a stable order,
 * just not the asked-for one. Reaching it by hand is not plausible; if it ever matters, the fix is a
 * renumber pass over one column, not a schema change.
 */
export function positionFor(neighbours: number[], index: number): number {
  const before = index > 0 ? neighbours[index - 1] : undefined;
  const after = index < neighbours.length ? neighbours[index] : undefined;
  if (before === undefined) return after === undefined ? 0 : after - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}

/** The pill every board chip wears — shell only, the colours come from the maps below. */
export const CHIP_SHELL =
  "shrink-0 rounded-sm border px-2 py-0.5 text-xs font-medium";

/** Tailwind chip classes per column, reusing the status palette the agent badges already use. */
export const CARD_STATUS_CHIP: Record<CardStatus, string> = {
  blocked: "border-status-blocked/30 bg-status-blocked/15 text-status-blocked",
  review: "border-status-review/30 bg-status-review/15 text-status-review",
  working: "border-status-working/30 bg-status-working/15 text-status-working",
  starting: "border-status-working/30 bg-status-working/10 text-status-working",
  orphaned: "border-status-unknown/30 bg-status-unknown/15 text-status-unknown",
  ready: "border-status-idle/30 bg-status-idle/10 text-status-idle",
  backlog: "border-border bg-muted text-muted-foreground",
  done: "border-status-done/30 bg-status-done/15 text-status-done",
  archived: "border-border bg-muted text-muted-foreground",
};

/**
 * The review verdict as a chip, on the SAME three colours the columns use — green reads "landed",
 * orange "needs a look", red "stop and look". A verdict is the one line of a review you read before
 * deciding whether to read the rest, and set in the body text it was indistinguishable from it.
 *
 * Matched on the exact word the prompt asks for, lowercased: anything else — a model that answered
 * "partially complete", or a verdict from a future prompt — lands on the neutral pill rather than
 * being colour-coded by a substring guess. `complete` is a substring of `not complete`, and a review
 * painted green for saying the opposite is worse than one painted grey.
 */
const REVIEW_VERDICT_CHIP: Record<string, string> = {
  complete: "border-status-done/30 bg-status-done/15 text-status-done",
  partial: "border-status-blocked/30 bg-status-blocked/15 text-status-blocked",
  drift: "border-destructive/30 bg-destructive/15 text-destructive",
};

export function verdictChip(verdict: string | null): string {
  return (
    REVIEW_VERDICT_CHIP[verdict?.trim().toLowerCase() ?? ""] ??
    "border-border bg-muted text-muted-foreground"
  );
}

// ── tags ─────────────────────────────────────────────────────────────────────

/**
 * How many distinct hues a tag can land on. Twelve 30° bands, not 360 free degrees: two tags a few
 * degrees apart are two colours nobody can tell apart, which is worse than two tags sharing one —
 * a shared colour reads as "same family", a near-miss reads as "these differ, squint harder".
 *
 * ponytail: twelve bands means two tags DO sometimes collide (birthday problem — it is visible from
 * about five tags). Accepted: the alternative is assigning colours in inventory order, which makes a
 * tag's colour depend on what else exists and breaks the one property this whole design is for.
 */
const TAG_HUES = 12;

/**
 * The hue for a tag name, in degrees. THE definition of a tag's colour — nothing stores one, so a
 * tag is the same colour on the tile, in the picker and anywhere else it ever renders, on any
 * device, and still the same after the database is deleted and rebuilt.
 *
 * FNV-1a rather than the usual `h * 31 + c`: over short lowercase words (which is what tags are)
 * that one clumps badly — measured, it put `bug`, `infra` and `ui` on the same band and left a third
 * of the wheel unused.
 *
 * Only the hue varies. Lightness and chroma are fixed per theme in `.tag-chip` (index.css), so a tag
 * has the same weight and the same contrast whatever hue it drew.
 */
export function tagHue(tag: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < tag.length; i++) {
    h ^= tag.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const band = 360 / TAG_HUES;
  // Centred in its band, which also keeps every hue clear of 0° — pure red is the blocked colour.
  return (h % TAG_HUES) * band + band / 2;
}

/** Mirrors the bridge's own cap. A longer tag is a sentence, and the chip has no room for one. */
export const TAG_MAX_CHARS = 24;

/**
 * Fold a typed tag to its canonical form, or null when there isn't one. The SAME rule as the
 * bridge's `normalizeTag` — lowercase, collapsed whitespace, clipped — and deliberately duplicated
 * rather than shared: the bridge is the authority (it re-normalises every write, including the
 * copilot's), this copy exists so the field can tell you, before you tap Add, that what you typed
 * IS the `bug` already on the board. Without it `Bug ` looks like a new tag right up until it
 * silently isn't.
 *
 * Applied on SUBMIT and for matching, never per keystroke: collapsing whitespace as you type makes
 * the space bar swallow itself, so `front end` becomes unspellable.
 */
export function normalizeTag(value: string): string | null {
  return value.trim().toLowerCase().replace(/\s+/g, " ").slice(0, TAG_MAX_CHARS).trim() || null;
}

/**
 * The tags in use, most recently touched first — derived from the cards the screen already has, so
 * it costs no request and cannot disagree with what is on screen. The bridge derives the same list
 * the same way (`BoardDb.listTags`) for the consumers that have no card list to hand.
 */
export function tagsOf(cards: readonly CardView[]): string[] {
  const seen = new Map<string, number>();
  for (const card of cards) {
    if (!card.tag) continue;
    seen.set(card.tag, Math.max(seen.get(card.tag) ?? 0, card.updatedAt));
  }
  return [...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
}

/**
 * The board's fine filters, as one predicate: what kind of work (`tag`) and who wrote the card
 * (`autoOnly`). They COMPOSE — asking for the copilot's cards inside a tag is a legitimate question,
 * and two axes that can't be crossed would be two filters pretending to be one.
 *
 * The repo scope is applied before this rather than through it: it is the coarser, remembered axis
 * (ADR 0006), and the tag/source strips are derived FROM the scoped list so they never offer a
 * combination that comes back empty.
 */
export function matchesFilters(
  card: CardView,
  filters: { tag: string | null; autoOnly: boolean; phase?: string | null; statuses?: string[] | null },
): boolean {
  if (filters.tag && card.tag !== filters.tag) return false;
  // `none`: the cards no phase has taken — the project page's « outside a phase » line.
  if (filters.phase && card.phaseId !== (filters.phase === "none" ? null : filters.phase)) return false;
  if (filters.statuses && !filters.statuses.includes(card.status)) return false;
  // Any origin, not just the copilot's: the strip asks "what appeared without me?", and a filter
  // that answered it for one of the two writers would be a gauge that is quietly wrong.
  return !filters.autoOnly || card.origin !== null;
}

// ── repo scope ───────────────────────────────────────────────────────────────

/** A repo the board can be scoped to: the stored path, and what a chip shows for it. */
export interface RepoScope {
  path: string;
  name: string;
}

/**
 * The last segment of a repo path — what the picker already shows (`RepoChoice.name`). Cuts on `/`
 * AND `\`: on a Windows host the repo path is `C:\Users\…\repo`.
 */
export function repoName(path: string): string {
  return path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

/**
 * The repos in play, most recently touched first — derived from the cards on screen exactly like
 * {@link tagsOf}, for the same reason: no request, and it cannot disagree with what is rendered.
 *
 * ponytail: two repos with the same last segment (`~/work/collie` and `~/perso/collie`) get two
 * chips reading the same word. They still scope to different paths, so nothing is wrong beyond the
 * label; disambiguate by parent directory if that ever actually happens to someone.
 */
export function reposOf(cards: readonly Pick<CardView, "repoPath" | "updatedAt">[]): RepoScope[] {
  const seen = new Map<string, number>();
  for (const card of cards) {
    if (!card.repoPath) continue;
    seen.set(card.repoPath, Math.max(seen.get(card.repoPath) ?? 0, card.updatedAt));
  }
  return [...seen]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([path]) => ({ path, name: repoName(path) }));
}

/**
 * The repos in play, then the ones the operator listed by hand that no card names yet — appended, so
 * a repo can be picked and become a project before it has a card.
 */
export function withListedRepos(inUse: readonly RepoScope[], listed: readonly string[]): RepoScope[] {
  const have = new Set(inUse.map((r) => r.path));
  return [...inUse, ...listed.filter((p) => !have.has(p)).map((path) => ({ path, name: repoName(path) }))];
}

/**
 * The repo scope is REMEMBERED, unlike the tag filter — see
 * [ADR 0006](../../../.adr/0006-the-board-scopes-by-repo-and-remembers-it.md). "All repos" is a
 * remembered choice too, stored as the empty string, so picking it means the board opens global
 * from then on rather than seeding itself again from the repo before it.
 */
const REPO_SCOPE_KEY = "collie:board-repo";

export function loadRepoScope(): string | null {
  try {
    return localStorage.getItem(REPO_SCOPE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveRepoScope(path: string | null): void {
  try {
    localStorage.setItem(REPO_SCOPE_KEY, path ?? "");
  } catch {
    // Private-mode Safari and friends. A scope that doesn't survive a reload is a small loss.
  }
}

/**
 * Code or business — the two sorts of work a card can be. Business is declared (category
 * `business`: writing, marketing, an offer); everything else, an undeclared card included, is code.
 */
export type CardSort = "code" | "business";

export const sortOf = (card: { category?: string | null }): CardSort => (card.category === "business" ? "business" : "code");

/** The sort filter is remembered per device, like the repo scope — and shared by the board and the recette. */
const SORT_KEY = "collie:card-sort";

export function loadSort(): CardSort | null {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return v === "code" || v === "business" ? v : null;
  } catch {
    return null;
  }
}

export function saveSort(sort: CardSort | null): void {
  try {
    if (sort) localStorage.setItem(SORT_KEY, sort);
    else localStorage.removeItem(SORT_KEY);
  } catch {
    // private mode: the choice lasts the visit
  }
}

// ── paths ────────────────────────────────────────────────────────────────────

export function boardPath(): string {
  return "/board";
}

export function projectPath(repo?: string | null): string {
  return repo ? `/board/project?repo=${encodeURIComponent(repo)}` : "/board/project";
}

/** The id of the autonomy block on the repo's Settings tab (components/autonomy-settings.tsx). */
export const AUTONOMY_SECTION = "project-autonomy";

/** The repo's Settings tab (routes/repo-settings.tsx). */
export function settingsPath(repo?: string | null): string {
  return repo ? `/board/settings?repo=${encodeURIComponent(repo)}` : "/board/settings";
}

/** The Settings tab scrolled to its autonomy block, once that block is rendered. */
export function autonomyPath(repo: string): string {
  return `${settingsPath(repo)}#${AUTONOMY_SECTION}`;
}

/** The project's view with its orchestrator's conversation open (`chat=1`, read once by the project route). */
export function orchestratorPath(repo: string, draft?: string): string {
  return `${projectPath(repo)}&chat=1${draft ? `&draft=${encodeURIComponent(draft)}` : ""}`;
}

export function prsPath(): string {
  return "/board/prs";
}

export function cardPath(cardId: string): string {
  return `/card/${encodeURIComponent(cardId)}`;
}

/**
 * The card, as one line you can paste into an agent. Asking an agent about a card meant reading the
 * id off the screen, retyping it, and remembering the command — this is that, copied in one tap.
 * `collie-board` is the skill that already knows how to read a card over the local API, so the
 * pasted line needs nothing but the id after it.
 */
export function cardPrompt(cardId: string): string {
  return `/collie-board card ${cardId}`;
}

// ── api ──────────────────────────────────────────────────────────────────────

// No invalidation hook, deliberately: the ETag is computed from the bridge's CURRENT data, so after
// a mutation the next poll sends a stale If-None-Match, the server computes a different tag, and we
// get the fresh body. A cache that self-corrects needs no cache-busting.

export async function fetchCards(signal?: AbortSignal): Promise<{ cards: CardView[] }> {
  const r = await conditionalGet<{ cards: CardView[]; identities?: Record<string, RepoIdentities>; unread?: Record<string, number> }>("/api/cards", signal);
  publishCardRepos(reposOf(r.cards));
  publishIdentities(r.identities);
  publishUnread(r.unread);
  return r;
}

/**
 * The list screens' cards (audit perf #4): no spec, no criteria, no raw input, and only the finished
 * cards still on screen — `counts` covers the rest. The text fields come back empty so the screens
 * keep one card type; ponytail: they are not the card's — read the detail (`fetchCard`) for those.
 */
export async function fetchCardsSummary(signal?: AbortSignal): Promise<{ cards: CardView[]; counts: CardCounts }> {
  const r = await conditionalGet<{
    cards: Omit<CardView, "spec" | "acceptance" | "rawInput">[];
    counts: CardCounts;
    identities?: Record<string, RepoIdentities>;
    unread?: Record<string, number>;
  }>("/api/cards?view=summary", signal);
  publishCardRepos(reposOf(r.cards)); // the summary keeps cards of every repo (bridge/cards-summary.ts)
  publishIdentities(r.identities);
  publishUnread(r.unread);
  return { cards: r.cards.map((c) => ({ ...c, spec: null, acceptance: [], rawInput: null })), counts: r.counts };
}

export async function fetchCard(id: string, signal?: AbortSignal): Promise<CardDetail> {
  const r = await conditionalGet<CardDetail & { identities?: Record<string, RepoIdentities> }>(`/api/cards/${encodeURIComponent(id)}`, signal);
  publishIdentities(r.identities);
  return r;
}

/** Fields a create/patch accepts. The bridge validates them again — this is convenience, not a gate. */
export interface CardInput {
  title?: string;
  spec?: string | null;
  rawInput?: string | null;
  acceptance?: string[];
  status?: CardStatus;
  repoPath?: string | null;
  baseRef?: string | null;
  branch?: string | null;
  agentKind?: string | null;
  /** Card ids. The bridge validates that they exist and that neither closes a loop. */
  parentId?: string | null;
  dependsOn?: string | null;
  /** The phase this card belongs to (ADR 0021), or `null` to take it out. */
  phaseId?: string | null;
  /** The agent template it starts with (ADR 0026), or `null` for none. */
  templateId?: string | null;
  /** The flow it goes through in a run (ADR 0032), or `null` for none. */
  pipelineId?: string | null;
  /** A paired peer's environment, or `null` for this machine. */
  environment?: CardEnvironment | null;
  /** A git identity (ADR 0048 §5), or `null` for nobody. */
  assignee?: string | null;
  /** Set by the copilot; the client only ever clears it — "not a duplicate" is one tap. */
  duplicateOf?: string | null;
  /** One tag, or `null` to clear it. The bridge normalises it — send what was typed. */
  tag?: string | null;
  position?: number;
  keepWorktree?: boolean;
  autoHandoff?: "on" | "off" | null;
  /** Create-only: what the card IS — see the bridge's `DECLARABLE_CATEGORIES`. */
  category?: "explore" | "business";
}

export function createCard(input: CardInput): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>("/api/cards", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function patchCard(id: string, input: CardInput): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** A named environment on a paired peer: the peer resolves the path, never this machine. */
export interface CardEnvironment {
  peer: string;
  name: string;
}

/** The paired peers' environments whose origin is this repo's; read when the picker opens, never polled. */
export function fetchRepoEnvironments(repo: string): Promise<{
  remote: string | null;
  environments: (CardEnvironment & { agent: string })[];
  /** Same repo, but the peer has not granted this machine a launch there: shown greyed. Absent on an older bridge. */
  denied?: (CardEnvironment & { agent: string })[];
  /** A reached peer with nothing usable for this repo, and why — said before a start, not by its refusal. */
  blocked?: { peer: string; reason: "no-environment" | "origin-mismatch" | "launch-not-granted" }[];
  unreachable: { peer: string; error: string }[];
}> {
  return apiRequest(`/api/repos/environments?repo=${encodeURIComponent(repo)}`);
}

export interface CardRemote {
  environment: CardEnvironment | null;
  session: { peer: string; environment: string; paneId: string; branch: string } | null;
  /** What the peer said when the card was opened: never written back here. */
  state: { reachable: boolean; error?: string; pane: { status: string; agent: string | null } | null } | null;
}

export const fetchCardRemote = (id: string) => apiRequest<CardRemote>(`/api/cards/${encodeURIComponent(id)}/remote`);
export const endCardRemote = (id: string) => apiRequest<{ ok: true }>(`/api/cards/${encodeURIComponent(id)}/remote`, { method: "DELETE" });
/** The operator's « Détacher l'agent »: the session ends here and on the peer, the terminal stays. `warning`: what the peer said. */
export const detachCardAgent = (id: string) =>
  apiRequest<{ ok: true; warning?: string }>(`/api/cards/${encodeURIComponent(id)}/detach`, { method: "POST" });

export function deleteCard(id: string): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(`/api/cards/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/**
 * Start (or relaunch) a card: worktree → agent → the spec, in one call.
 *
 * The bridge answers 409 for a refusal it decided itself (no repo path, semaphore full, already
 * running) and 502 for a herdr failure — both carry a human `error` string. `apiRequest` throws on
 * any non-2xx, so callers catch and surface `err.message`, which already contains the body.
 */
export function startCard(id: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/start`, {
    method: "POST",
  });
}

/** « Reprendre la main » (ADR 0048 §7): claim a shared card over another pair's claim. Pushed before it answers. */
export function takeOverCard(id: string): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>(`/api/cards/${encodeURIComponent(id)}/claim`, { method: "POST" });
}

/**
 * Put back the text an edit overwrote. With an event id it restores that entry; without one, the
 * most recent overwrite. Reverting is journalled as an edit itself, so it can be reverted in turn.
 */
/** One file published on a card (ADR 0045) — `GET /api/cards/<id>/deliverables`. */
export interface Deliverable {
  name: string;
  size: number;
  mime: string;
  publishedAt: number;
  by: "agent" | "operator" | null;
}

export const deliverableUrl = (cardId: string, name: string): string =>
  `/api/cards/${encodeURIComponent(cardId)}/deliverables/${encodeURIComponent(name)}`;
export const fetchDeliverables = (cardId: string, signal?: AbortSignal): Promise<{ deliverables: Deliverable[] }> =>
  apiRequest(`/api/cards/${encodeURIComponent(cardId)}/deliverables`, { signal });
export const deleteDeliverable = (cardId: string, name: string): Promise<{ ok: true }> =>
  apiRequest(deliverableUrl(cardId, name), { method: "DELETE" });

/** One line of a card's thread — `GET /api/cards/<id>/comments`. `by` is a git identity, `as` who wrote it. */
export interface CardComment {
  id: number;
  ts: number;
  by: string | null;
  as: "person" | "agent" | "orchestrator";
  text: string;
  mentions: string[];
}
/** A thread's route: a card's, or a project's (`GET|POST /api/project/comments?repo=`). */
export const cardThread = (cardId: string): string => `/api/cards/${encodeURIComponent(cardId)}/comments`;
export const projectThread = (repo: string): string => `/api/project/comments?repo=${encodeURIComponent(repo)}`;
/** A shared repo's thread on its way to the remote (ADR 0048) — absent when the repo is not shared. */
export interface ThreadSync {
  /** When a fetch or a push last got through (epoch ms), null before the first. */
  syncedAt: number | null;
  /** The last git operation failed: the next sync tries again. */
  retrying: boolean;
  /** The `ts` of the lines not pushed yet. */
  pending: number[];
}
export const fetchComments = (thread: string, signal?: AbortSignal): Promise<{ comments: CardComment[]; sync?: ThreadSync }> => apiRequest(thread, { signal });
export const postComment = (thread: string, text: string): Promise<{ comment: CardComment | null; sync?: ThreadSync }> =>
  apiRequest(thread, { method: "POST", body: JSON.stringify({ text }) });

/** How a deliverable opens, by extension — the bridge's own rule (bridge/deliverables.ts `servedAs`). Pure. */
export function deliverableKind(name: string): "image" | "markdown" | "html" | "pdf" | "file" {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return "image";
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "html" || ext === "htm") return "html";
  return ext === "pdf" ? "pdf" : "file";
}

export function revertCard(id: string, eventId?: number): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/revert`, {
    method: "POST",
    body: JSON.stringify(eventId === undefined ? {} : { eventId }),
  });
}

/**
 * Do a {@link TinyTodo} now: its spec goes to THIS card's own agent — the one that just did the work
 * the suggestion came out of, still at its prompt in the right worktree — and the suggestion is
 * marked sent.
 *
 * `id` is the reviewed card, because that is the only card involved: the suggestion never became
 * one. Refuses (409) on a second tap, and when that agent is gone — the suggestion stays on the
 * review either way, spec and all.
 */
export function finishCardNow(id: string, reviewId: string, title: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/finish-now`, {
    method: "POST",
    body: JSON.stringify({ reviewId, title }),
  });
}

/**
 * Ask THIS card's own agent to commit what it left uncommitted — the agent stopped before
 * `git commit`, and the fix is one prompt in the branch it is still sitting in, not a backlog
 * card with a worktree and an agent of its own.
 *
 * The prompt is fixed bridge-side (`git add -A` hors `.board/` puis `git commit`, no push), so
 * the tap cannot drift into a new assignment. Refuses (409) when that agent is gone — relaunch
 * the card to commit. Pending commit actions from past reviews are marked sent on success.
 */
export function requestCardCommit(id: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/request-commit`, {
    method: "POST",
  });
}

/**
 * Turn a card into an ACTION on `targetId` — the manual half of the arbitrage the copilot makes on
 * its own follow-ups: work too small to be worth a card, a worktree and an agent of its own.
 *
 * Its spec and acceptance become a {@link TinyTodo} on the target's screen, exactly like a copilot
 * suggestion, and the card itself is deleted — a card AND an action saying the same thing is the
 * chore the conversion exists to remove. Answers with the card that now holds the action, because
 * `id` no longer resolves to anything, and with the review the action landed in AND the title it
 * landed under — everything {@link finishCardNow} needs to hand it straight to the agent, which is
 * the whole gesture in one tap. The title is answered rather than assumed: `finish-now` matches a
 * suggestion by exact title, and it is the converted card's, not the row's that offered it.
 */
export function convertCardToAction(
  id: string,
  targetId: string,
): Promise<{ ok: true; card: CardView; reviewId: string; todoTitle: string }> {
  return apiRequest<{ ok: true; card: CardView; reviewId: string; todoTitle: string }>(`/api/cards/${encodeURIComponent(id)}/to-action`, {
    method: "POST",
    body: JSON.stringify({ targetId }),
  });
}

/** Send a follow-up instruction to the card's running agent (`agent.prompt`, text + submit). */
export function promptCard(id: string, text: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/prompt`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

/** « En main » (ADR 0058): take the card's worker… */
export function holdCard(id: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/hold`, { method: "POST" });
}

/** …and give it back to the lead. */
export function releaseCard(id: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/hold`, { method: "DELETE" });
}

/** Hand a landed card to the next role of its flow — the tap a run gives once (ADR 0031). */
export function nextStepCard(id: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/next-step`, { method: "POST" });
}

// ── diff ─────────────────────────────────────────────────────────────────────
//
// Scoped by construction: the card owns a branch, herdr gave that branch its own worktree, so the
// bridge diffs that checkout against its fork point. Nothing here passes a scope — there is none to
// get wrong.

export interface DiffFile {
  path: string;
  added: number;
  removed: number;
  /** `binary` carries no line counts; `untracked` never reached the index (a brand-new file). */
  kind: "text" | "binary" | "untracked";
}

export interface DiffStat {
  ok: true;
  /** The commit the diff is measured from. */
  base: string;
  cwd: string;
  files: DiffFile[];
  added: number;
  removed: number;
}

/** A 409 from the diff route: the card has no branch, or its worktree is gone. */
export interface DiffUnavailable {
  ok: false;
  error: string;
  kind?: string;
}

export function fetchDiffStat(id: string, signal?: AbortSignal): Promise<DiffStat> {
  return apiRequest<DiffStat>(`/api/cards/${encodeURIComponent(id)}/diff`, { signal });
}

export function fetchDiffFile(
  id: string,
  path: string,
  untracked: boolean,
  signal?: AbortSignal,
): Promise<{ ok: true; path: string; diff: string; truncated: boolean }> {
  const q = new URLSearchParams({ mode: "file", path });
  if (untracked) q.set("untracked", "1");
  return apiRequest(`/api/cards/${encodeURIComponent(id)}/diff?${q}`, { signal });
}

/**
 * The worktree's copy of one file, verbatim — what the Markdown reader renders. Same route and same
 * path guard as {@link fetchDiffFile}, one lens over: a patch shows what moved, this shows the file.
 */
export function fetchWorktreeFile(
  id: string,
  path: string,
  signal?: AbortSignal,
): Promise<{ ok: true; path: string; text: string; truncated: boolean }> {
  const q = new URLSearchParams({ mode: "read", path });
  return apiRequest(`/api/cards/${encodeURIComponent(id)}/diff?${q}`, { signal });
}

/**
 * Ask the card's agent to write its handoff note. Returns as soon as the prompt is delivered — the
 * bridge finishes the swap (read the note, replace the pane, re-prompt) off its own poll loop, so
 * the card simply moves on its own a minute later. Never automatic: this is always a tap.
 */
export function handoffCard(id: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/handoff`, {
    method: "POST",
  });
}

export type BoardAgentRole = "lead" | "copilot";

/** Close the board's lead or copilot; the board relaunches it at its next request (bridge/board-agents.ts). */
export function restartBoardAgent(role: BoardAgentRole): Promise<{ ok: true }> {
  return apiRequest("/api/board/agents/restart", { method: "POST", body: JSON.stringify({ role }) });
}

/** Where a new launch on this machine goes: hc, or herdr 0.9 — `fallback` when hc is not answering. */
export function fetchLaunchEngine(): Promise<{ engine: "herdr09" | "hc"; fallback: boolean }> {
  return apiRequest("/api/board/launch-engine", {}, GET_TIMEOUT_MS);
}

/** Whether « Migrer vers herdr-core » is offered for this pane, and why not (bridge/migrate-hc-routes.ts). */
export function migrateHcAvailability(paneId: string, signal?: AbortSignal): Promise<{ available: boolean; reason?: string }> {
  return apiRequest(`/api/panes/migrate-hc?pane=${encodeURIComponent(paneId)}`, { signal }, GET_TIMEOUT_MS);
}

/**
 * Close a Claude pane under herdr 0.9 and resume its conversation under hc. Two agent launches in the
 * worst case (hc, then 0.9 again), hence the long timeout. Rejects with the bridge's message when it
 * refused (the reason, in the operator's words) or when hc did — the agent is then back under 0.9.
 */
export function migratePaneToHc(paneId: string): Promise<{ ok: true; paneId: string }> {
  return apiRequest(`/api/panes/migrate-hc?pane=${encodeURIComponent(paneId)}`, { method: "POST" }, INTEGRATION_TIMEOUT_MS);
}

/**
 * Answer the offer of an automatic handoff: `accept` replaces the pane with a fresh agent opened on
 * the stored note and returns its pane; declining drops the offer and leaves the session as it is.
 */
export function answerHandoffOffer(id: string, accept: boolean): Promise<{ ok: true; paneId: string | null }> {
  return apiRequest(`/api/cards/${encodeURIComponent(id)}/resume`, { method: accept ? "POST" : "DELETE" });
}

// ── repo picker ──────────────────────────────────────────────────────────────

export interface RepoChoice {
  path: string;
  name: string;
  /** Where the bridge learned about it: a previous card, the live herd, or a configured scan root. */
  source: "card" | "herd" | "scan";
  lastUsedAt?: number;
  /** Pre-fills the card's base ref, so that field doesn't have to be typed either. Only when fetched with `branches`. */
  defaultBranch?: string;
  /** The operator hid it. Only ever present when the list was fetched with `all`. */
  hidden?: boolean;
  /** The repo's gate command (ADR 0020), when the operator set one. */
  gate?: string;
  /** The repo's default flow id (ADR 0032), when the operator set one. */
  flowId?: string;
  /** The operator added it to the project lists by hand. */
  listed?: boolean;
}

/**
 * The repositories a card can be started in. Fetched when the new-card sheet opens, not on the poll:
 * the bridge shells out to git per distinct pane cwd to build it.
 */
export function fetchRepos(
  opts: { all?: boolean; branches?: boolean } = {},
  signal?: AbortSignal,
): Promise<{ repos: RepoChoice[]; hiddenCount: number }> {
  // `branches`: fill `defaultBranch` — ≈ 80 git spawned on the bridge, so only the sheet that pre-fills a base ref asks.
  const q = new URLSearchParams({ ...(opts.all ? { all: "1" } : {}), ...(opts.branches ? { branches: "1" } : {}) }).toString();
  return apiRequest<{ repos: RepoChoice[]; hiddenCount: number }>(`/api/repos${q ? `?${q}` : ""}`, { signal });
}

/**
 * Hide a repo from the picker, or bring it back.
 *
 * The only thing the board stores ABOUT a repo. The list itself is derived from cards, the live herd
 * and a directory scan — all facts, all recomputed. This is a decision, it has no other source, and
 * a directory scan that turns up 27 repos when you card 3 is exactly why it needs one.
 */
export function setRepoHidden(path: string, hidden: boolean): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>("/api/repos/hide", {
    method: "POST",
    body: JSON.stringify({ path, hidden }),
  });
}

/** Set a repo's gate command, or remove it with null (ADR 0020). */
export function setRepoGate(path: string, gate: string | null): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>("/api/repos/gate", { method: "POST", body: JSON.stringify({ path, gate }) });
}

/** Set a repo's default flow (ADR 0032), or remove it with null. */
/** How a run lands a repo's cards (ADR 0043): a PR (default) or a merge straight into the base. */
export type RepoIntegration = "pr" | "direct";
export const fetchRepoIntegration = (repo: string, signal?: AbortSignal): Promise<{ integration: RepoIntegration }> =>
  apiRequest(`/api/repos/integration?repo=${encodeURIComponent(repo)}`, { signal });
export const setRepoIntegration = (path: string, integration: RepoIntegration): Promise<{ ok: true; integration: RepoIntegration }> =>
  apiRequest("/api/repos/integration", { method: "POST", body: JSON.stringify({ path, integration }) });

/** Whether a lot's end opens the « docs(plan) » PR for this repo. On by default. */
export const fetchPlanExport = (repo: string, signal?: AbortSignal): Promise<{ enabled: boolean }> =>
  apiRequest(`/api/repos/plan-export?repo=${encodeURIComponent(repo)}`, { signal });
export const setPlanExport = (path: string, enabled: boolean): Promise<{ ok: true; enabled: boolean }> =>
  apiRequest("/api/repos/plan-export", { method: "POST", body: JSON.stringify({ path, enabled }) });

/** The MCP servers / plugins a board agent of this repo keeps beside collie-board; `available` = the names it could keep. */
export interface KeptMcp {
  kept: string[];
  available: { mcp: string[]; plugins: string[] };
}
export const fetchKeptMcp = (repo: string, signal?: AbortSignal): Promise<KeptMcp> =>
  apiRequest(`/api/repos/kept-mcp?repo=${encodeURIComponent(repo)}`, { signal });
export const setKeptMcp = (path: string, kept: string[]): Promise<{ ok: true; kept: string[] }> =>
  apiRequest("/api/repos/kept-mcp", { method: "POST", body: JSON.stringify({ path, kept }) });

/** A repo's default for one harness's launches whose template names no model. Null fields: the CLI's own default. */
export interface RepoModel {
  provider: string | null;
  model: string | null;
  effort: string | null;
}
/** What the settings offer, read by the bridge from the harness's own files when they open. */
export interface ModelChoice {
  id: string;
  name?: string;
  efforts: string[];
}
export interface ProviderChoice {
  id: string;
  name?: string;
  models: ModelChoice[];
}
export interface HarnessModel {
  kind: string;
  /** The harness takes a provider (OpenCode `provider/model#variant`); Claude does not. */
  provider: boolean;
  providers: ProviderChoice[];
  value: RepoModel | null;
}
export const fetchRepoModels = (repo: string, signal?: AbortSignal): Promise<{ harnesses: HarnessModel[] }> =>
  apiRequest(`/api/repos/model?repo=${encodeURIComponent(repo)}`, { signal });
export const setRepoModel = (path: string, kind: string, m: RepoModel): Promise<{ kind: string; value: RepoModel | null }> =>
  apiRequest("/api/repos/model", { method: "POST", body: JSON.stringify({ path, kind, ...m }) });

/** A repo's shared board (ADR 0048 §1): off (`share: null`) until the operator's gesture. */
export interface RepoShare {
  share: string | null;
  remotes: string[];
  /** The remote `branch` was asked of: the shared one, else `origin`, else the first. */
  remote: string | null;
  /** Whether `remote` already has a shared board — signalled only; null when it could not be asked. */
  branch: boolean | null;
  /** This clone was shared before: re-activating loses what was edited meanwhile (§ 6). */
  wasShared: boolean;
  identity: string;
  /** `rewritten`: the remote branch was force-pushed to an older state; sends wait for {@link resendJournal}. */
  sync: { unsent: number; readOnly: string | null; offline: boolean; rewritten: boolean; error: string | null } | null;
}
export const fetchRepoShare = (repo: string, remote?: string, signal?: AbortSignal): Promise<RepoShare> =>
  apiRequest(`/api/repos/share?repo=${encodeURIComponent(repo)}${remote ? `&remote=${encodeURIComponent(remote)}` : ""}`, { signal });
/** Share on `remote`, or stop with null. The bridge refuses it to an agent pane. */
export const setRepoShare = (path: string, remote: string | null): Promise<{ ok: true; dropped?: number; error?: string | null }> =>
  apiRequest("/api/repos/share", { method: "POST", body: JSON.stringify({ path, remote }) });
/** « Renvoyer mon journal »: every line this pair wrote, pushed again — idempotent. Refused to an agent pane. */
export const resendJournal = (path: string): Promise<{ ok: true; lines: number }> =>
  apiRequest("/api/repos/share/resend", { method: "POST", body: JSON.stringify({ path }) });

export function setRepoFlow(path: string, flowId: string | null): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>("/api/repos/flow", { method: "POST", body: JSON.stringify({ path, flowId }) });
}

/** What the copilot proposes for a repo's gate. Never saved by the bridge — the operator saves it. */
export interface GateSuggestion {
  command: string;
  reason: string;
  needsScript: boolean;
  scriptSuggestion: string | null;
}

export function suggestRepoGate(path: string): Promise<{ ok: true; suggestion: GateSuggestion }> {
  return apiRequest("/api/repos/gate/suggest", { method: "POST", body: JSON.stringify({ path }) });
}

/** The board's switches. Bridge-side, so the choice is the board's, not this device's. */
export interface BoardPrefs {
  /** Turn a review's follow-up suggestions into backlog cards. Default off — opt in. */
  autoFollowUps: boolean;
  /** Which kinds of follow-up may be filed, once `autoFollowUps` is on. Defaults to all of them;
   *  the global switch stays the coarse cut, and off means none of these are consulted. A category
   *  left out here produces NO card — nothing is created and then hidden. */
  followUpCategories: CardCategory[];
  /** How many cards may run an agent at once. Reads as the effective limit: the number set here,
   *  or the bridge's `COLLIE_BOARD_MAX_AGENTS` default while none has been. */
  maxAgents: number;
  /** Ask an idle Claude card session for its handoff note just before its prompt cache expires, and
   *  offer a fresh session from it on return (bridge/auto-handoff.ts). Default off — opt in. */
  autoHandoff: boolean;
}

/** The ceiling the bridge enforces on `maxAgents` (mirrors `MAX_AGENTS_CAP`). */
export const MAX_AGENTS_CAP = 32;

export function fetchBoardPrefs(signal?: AbortSignal): Promise<BoardPrefs> {
  return apiRequest<BoardPrefs>("/api/board/prefs", { signal });
}

/**
 * A run's start order, as waves: each wave's cards depend on nothing still waiting in the set, so
 * a wave can run side by side. A `dependsOn` outside the set is not the run's to order — ignored
 * here; the coordinator's start gate still honours it.
 */
export function runWaves(cards: CardView[]): CardView[][] {
  const waves: CardView[][] = [];
  let left = cards;
  while (left.length > 0) {
    const waiting = new Set(left.map((c) => c.id));
    const wave = left.filter((c) => !c.dependsOn || !waiting.has(c.dependsOn));
    // ponytail: the bridge refuses dependency loops, so an empty wave can't happen — the guard only
    // keeps a corrupt set from spinning forever.
    if (wave.length === 0) return [...waves, left];
    waves.push(wave);
    left = left.filter((c) => !wave.includes(c));
  }
  return waves;
}

/** Record a run (ADR 0017). Starts nothing — the coordinator does. */
export function createRun(input: {
  cardIds: string[];
  foldInCap: number;
  leadAgent: string | null;
  /** A PLANNED lot (ADR 0021): holds its cards and drives nothing until launched from the project view. */
  planned?: boolean;
  phaseId?: string | null;
  name?: string;
  /** Cards of the lot that may run at once; 1 is sequential, null follows the board's cap. */
  maxParallel?: number | null;
}): Promise<{ run: { id: string }; cardIds: string[] }> {
  return apiRequest("/api/runs", { method: "POST", body: JSON.stringify(input) });
}

/** Only the keys you send change — the bridge treats this POST as a patch. */
export function setBoardPrefs(patch: Partial<BoardPrefs>): Promise<BoardPrefs> {
  return apiRequest<BoardPrefs>("/api/board/prefs", {
    method: "POST",
    body: JSON.stringify(patch),
  });
}

/**
 * The bridge's own sentence, out of an `apiRequest` failure.
 *
 * `apiRequest` builds `"<path> → <status> <body>"`, which is right for a log and wrong for a phone:
 * the useful half is the `error` field at the very end, so on a narrow screen the user reads a url
 * and a status code and never reaches the reason. Reported exactly that way against a merge refusal.
 *
 * Pure + exported: every board refusal now arrives through here.
 */
export function boardErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const brace = raw.indexOf("{");
  if (brace !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(brace)) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error;
    } catch {
      // Not JSON after all — fall through to stripping the prefix.
    }
  }
  return raw.replace(/^\S+\s→\s\d+\s*/, "").trim() || t("error.generic");
}

/**
 * Ask the copilot what a RAW tool error means and what to do about it.
 *
 * Only for text relayed from git or herdr — the board's own refusals are already written for a
 * person. Returns immediately; the answer lands in the card's journal a minute later, like every
 * other copilot call.
 */
export function explainError(id: string, input: { action: string; error: string }): Promise<{ ok: true }> {
  return apiRequest(`/api/cards/${encodeURIComponent(id)}/explain`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Where a card's branch stands against the branch it forked from. */
export interface Integration {
  branch: string;
  base: string;
  /** Commits on the branch the base doesn't have. 0 means there is nothing left to integrate. */
  ahead: number;
  behind: number;
  /** The main checkout has uncommitted changes — a merge is refused. */
  baseDirty: boolean;
  /** The CARD's checkout has uncommitted work — merging would leave it behind. */
  branchDirty: boolean;
  baseCheckedOut: boolean;
  /**
   * Every commit is on the branch's upstream too. This is where the PR path leaves the work — not
   * in the base, but not only here either — and the difference between "nowhere else" and "on the
   * remote" is the whole reason `cleanup` accepts a branch `ahead` still calls unmerged.
   */
  pushed: boolean;
}

/** What a card's branch looks like right now. Null when the card has no branch. */
export function fetchIntegration(id: string): Promise<{ integration: Integration | null }> {
  return apiRequest<{ integration: Integration | null }>(
    `/api/cards/${encodeURIComponent(id)}/integration`,
  );
}

/** What a card's pull request became, as GitHub sees it right now. */
export interface PrStatus {
  state: "open" | "merged" | "closed";
  url: string;
  /** Epoch ms, null unless it was merged. */
  mergedAt: number | null;
  /** Open and GitHub says it conflicts with its base. False while GitHub hasn't computed it. */
  conflicting: boolean;
  /** Open and GitHub says it merges. Neither this nor `conflicting`: GitHub hasn't worked it out. */
  mergeable: boolean;
}

/**
 * Ask GitHub what the card's PR became — the one call behind a card that leaves the machine.
 *
 * Kept OFF `fetchIntegration` on purpose: that one renders the section, this one only sharpens a
 * sentence in it, so it is asked afterwards and the screen never waits on it. `null` whenever GitHub
 * cannot be asked (no `gh`, not logged in, no GitHub remote, no PR, offline) — the caller then keeps
 * showing what the journal knows rather than inventing a state. Cached a minute bridge-side.
 */
export function fetchPrStatus(id: string): Promise<{ pr: PrStatus | null }> {
  return apiRequest<{ pr: PrStatus | null }>(`/api/cards/${encodeURIComponent(id)}/pr`);
}

/** A card whose PR is still open, as far as its journal knows — see bridge/prs.ts. */
export interface OpenPr {
  card: Pick<CardView, "id" | "title" | "status" | "repoPath" | "branch">;
  url: string | null;
  openedAt: number;
  /** Only after a check: what GitHub said, null when it could not be asked. */
  pr?: PrStatus | null;
  autoMerge?: "armed" | "refused";
  /** Only after a check: the row as GitHub lists it open. */
  github?: GhPr;
}

/** What a PR's checks say. `none`: the repo runs no CI. */
export type GhChecks = { state: "none" | "pending" | "green" } | { state: "red"; name: string; detailsUrl: string };

/** One pull request as GitHub lists it (bridge/git.ts `GhPr`). */
export interface GhPr {
  number: number;
  title: string;
  url: string;
  branch: string;
  createdAt: number | null;
  mergedAt?: number | null;
  conflicting: boolean;
  mergeable: boolean;
  checks: GhChecks | null;
  review: "changes" | "required" | null;
  draft: boolean;
}

/** What `/api/board/prs` answers; everything past `prs` only after a check (bridge/prs.ts). */
export interface PrsReading {
  prs: OpenPr[];
  /** Open on GitHub, on no card. `plan`: the board's own lot-end export. */
  others?: (GhPr & { repoPath: string; origin: "plan" | "other"; replacedBy?: number })[];
  merged?: (GhPr & { repoPath: string; cardId: string | null })[];
  checkedAt?: number;
}

/** The open PRs, from the journal. `check` reads GitHub — the screen's open and its Re-read tap, never a poll. */
export function fetchOpenPrs(check = false): Promise<PrsReading> {
  return apiRequest<PrsReading>(`/api/board/prs${check ? "?check=1" : ""}`, undefined, check ? INTEGRATION_TIMEOUT_MS : undefined);
}

/** One open PR's sheet (bridge/pr-detail.ts). */
export interface PrCheck {
  name: string;
  state: "success" | "failure" | "pending" | "skipped" | "cancelled";
  startedAt: number | null;
  completedAt: number | null;
  url: string;
  runId: string | null;
}

export type MergeMode = "squash" | "merge" | "rebase";

export interface PrDetail {
  number: number;
  title: string;
  body: string;
  author: string;
  createdAt: number | null;
  updatedAt: number | null;
  base: string;
  head: string;
  state: "open" | "merged" | "closed";
  mergeable: boolean;
  conflicting: boolean;
  isDraft: boolean;
  url: string;
  card: { id: string; title: string; status: CardStatus } | null;
  /** The merge modes the repo allows, the preselected one first; empty: no choice to offer. */
  modes: MergeMode[];
  /** Behind its base with no conflict: the branch can be updated. */
  behind: boolean;
  /** Why Merge would fail now; null when it can pass. */
  blocker: "draft" | "conflict" | "red" | "pending" | "review" | null;
  files: { path: string; additions: number; deletions: number }[];
  checks: PrCheck[];
  diff: string;
  diffTruncated: boolean;
}

export function prPath(repo: string, number: number): string {
  return `/board/prs/${number}?repo=${encodeURIComponent(repo)}`;
}

export function fetchPrDetail(repo: string, number: string, signal?: AbortSignal): Promise<PrDetail> {
  return apiRequest<PrDetail>(`/api/board/prs/${encodeURIComponent(number)}?repo=${encodeURIComponent(repo)}`, { signal }, INTEGRATION_TIMEOUT_MS);
}

/** Re-run the failed jobs of one run — the operator's tap. */
export function rerunPrChecks(repo: string, number: number, runId: string): Promise<{ ok: true }> {
  return apiRequest(`/api/board/prs/${number}/rerun`, { method: "POST", body: JSON.stringify({ repo, runId }) }, INTEGRATION_TIMEOUT_MS);
}

/** Bring a PR's branch up to its base (merge, or rebase) — the operator's tap. */
export function updatePrBranch(repo: string, number: number, mode?: "rebase"): Promise<{ ok: true }> {
  return apiRequest(`/api/board/prs/${number}/update-branch`, { method: "POST", body: JSON.stringify({ repo, mode }) }, INTEGRATION_TIMEOUT_MS);
}

/** Hand a conflicted PR to an agent: its card's own, or a card filed on the PR's branch — the operator's tap. */
export function resolvePrConflict(repo: string, number: number): Promise<{ ok: true; card: { id: string; title: string } }> {
  return apiRequest(`/api/board/prs/${number}/resolve`, { method: "POST", body: JSON.stringify({ repo }) }, INTEGRATION_TIMEOUT_MS);
}

/** Merge or close a PR by number — the operator's tap; a card's PR merges through `integrateCard`. */
export function prGesture(repo: string, number: number, what: "merge" | "close", mode?: MergeMode): Promise<{ ok: true }> {
  return apiRequest(`/api/board/prs/${what}`, { method: "POST", body: JSON.stringify({ repo, number, mode }) }, INTEGRATION_TIMEOUT_MS);
}

/**
 * The four gestures that end a branch's life. All refuse before they act, so a rejection arrives as
 * a sentence to show rather than as a repository left in a state nobody asked for.
 *
 * `merge` is local and pushes nothing; `pr` pushes the branch and never touches the base; `resolve`
 * hands a conflict to the card's own agent, to settle on its own branch; `cleanup` removes the
 * worktree and deletes the branch, and is refused unless the work is merged or at least pushed.
 */
export function integrateCard(
  id: string,
  action: "merge" | "pr" | "resolve" | "reopen" | "cleanup" | "discard",
  /**
   * File the card as done in the same breath — only on success, and only for merge/pr.
   *
   * The two belong together because the tempting order is the broken one: filing a card first ends
   * its session, so the agent that could settle a merge conflict is already gone when the merge
   * finds one. This way a failed integration leaves the card untouched, agent included.
   */
  andDone = false,
  /** `resolve` only: the gesture that hit the conflict — a PR's is settled against origin's base. */
  via?: "merge" | "pr",
  /** `merge` only: the repo-allowed mode picked on a PR's sheet; omitted, the squash. */
  mode?: MergeMode,
): Promise<{ ok: true; url?: string | null; base?: string; discarded?: number; card: CardView }> {
  return apiRequest(
    `/api/cards/${encodeURIComponent(id)}/integration`,
    { method: "POST", body: JSON.stringify({ action, andDone, via, mode }) },
    // Only the gestures that run git for real get the long budget; the rest keep the mutation one.
    action === "merge" || action === "pr" || action === "resolve" ? INTEGRATION_TIMEOUT_MS : undefined,
  );
}

/**
 * Hand the card back to the copilot for a fresh title / spec / acceptance criteria.
 *
 * Creation does this automatically, so this is for the two cases it can't cover: a card written
 * while the copilot was off, and a reformulation you didn't like. Returns immediately — the card
 * rewrites itself on a later poll, exactly as on create.
 */
export function reformulateCard(id: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(
    `/api/cards/${encodeURIComponent(id)}/reformulate`,
    { method: "POST" },
  );
}

/**
 * Ask the copilot for its verdict on this card again, now.
 *
 * The review normally fires on its own when the work lands. This is for the case where it judged
 * the card against the wrong base ref and reported "nothing changed": re-point the base with
 * `patchCard`, then call this. Returns immediately — the verdict lands on a later poll.
 */
export function reviewCard(id: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/review`, {
    method: "POST",
  });
}

/**
 * Hand the card back to the copilot WITH a correction to apply — "you said the format isn't
 * specified, say it will be JSON".
 *
 * Not `reformulateCard` with an extra argument, because the input is different: this one works from
 * the card as it stands, so it fixes the one thing that came out wrong instead of redoing the card
 * from the original dictation. Returns immediately, same as every copilot call.
 */
export function refineCard(id: string, instruction: string): Promise<{ ok: true; card: CardView }> {
  return apiRequest<{ ok: true; card: CardView }>(`/api/cards/${encodeURIComponent(id)}/refine`, {
    method: "POST",
    body: JSON.stringify({ instruction }),
  });
}

/** One Claude Code limit line, as `/usage` prints it (bridge/usage.ts). */
export interface UsageLimit {
  label: string;
  /** Percentage of that limit already USED — the gauge shows 100 − this. */
  percent: number;
  resetsAt: string | null;
}

export interface ClaudeUsage {
  limits: UsageLimit[];
  /** When the bridge took this reading (epoch ms). */
  checkedAt: number;
}

/**
 * How much Claude Code quota is left. `null` when the bridge has no reading to give (no `claude` on
 * the host, an unrecognised panel) — the caller shows nothing rather than a made-up number.
 *
 * The bridge caches it for 15 minutes, so calling this on every visit to the dashboard is cheap;
 * `refresh` skips that cache and is what the gauge's refresh button sends.
 */
/** One provider's quota reading — Claude today, any other once the bridge can read it. */
export interface ProviderUsage extends ClaudeUsage {
  id: string;
  label: string;
}

export function fetchUsage(
  refresh = false,
  signal?: AbortSignal,
): Promise<{ usage: ClaudeUsage | null; providers?: ProviderUsage[] }> {
  return apiRequest<{ usage: ClaudeUsage | null; providers?: ProviderUsage[] }>(`/api/board/usage${refresh ? "?refresh=1" : ""}`, {
    signal: withTimeout(signal, GET_TIMEOUT_MS),
  });
}

/** How to plug the MCP server into a client (bridge/mcp-setup.ts). */
export interface McpSetup {
  command: string;
  deviceCommand: string | null;
  tools: { name: string; readOnly: boolean }[];
}

export function fetchMcpSetup(signal?: AbortSignal): Promise<McpSetup> {
  return apiRequest<McpSetup>("/api/board/mcp", { signal: withTimeout(signal, GET_TIMEOUT_MS) });
}

// ── projects: phases, lots, roadmap (ADR 0021) ────────────────────────────────

export interface Phase {
  id: string;
  repoPath: string;
  name: string;
  goal: string;
  position: number;
  roadmapItemId: string | null;
  /** When the operator validated it (ADR 0025): a milestone. Null/absent: the work in progress. */
  closedAt?: number | null;
  closedNote?: string;
  /** The template its cards start with unless they carry their own (ADR 0026). */
  templateId?: string | null;
  /** The flow (named pipeline of roles) its cards go through in a run (ADR 0032), or null. */
  pipelineId?: string | null;
}

/** A lot is a run: PLANNED while `launchedAt` is null (it drives nothing), launched by the operator's tap. */
export interface Lot {
  id: string;
  repoPath: string;
  phaseId: string | null;
  name: string | null;
  position: number;
  launchedAt: number | null;
  maxParallel?: number | null;
  cardIds: string[];
  /** ADR 0041: `lot` folds its cards into one branch and opens ONE PR. Absent on an older bridge. */
  integration?: "card" | "lot";
  /** Launched and journaled `run.finished`: its cards are back to their own display. */
  finished?: boolean;
  /** Planned, and every card done without it: finished, never launched. Absent on an older bridge. */
  doneOutside?: boolean;
  /** That `run.finished`'s ts, else null. Absent on an older bridge. */
  finishedAt?: number | null;
  /** Members done / blocked or orphaned, counted on the bridge. Absent on an older bridge. */
  done?: number;
  blocked?: number;
  /** One PR for the lot, while it runs: that PR's url once opened (journaled on its last card). */
  prUrl?: string | null;
  /** Launched and halted: why (the newest halt still holding). Null while it runs. Absent on an older bridge. */
  halted?: string | null;
  /** Card pairs that may run together and cite the same file in their spec — a warning, never a block. Absent on an older bridge. */
  overlaps?: { cardIds: [string, string]; files: string[] }[];
  /** Shared board only (ADR 0048 §7): who created it and on which pair — only that pair launches and resumes it. */
  createdBy?: string | null;
  createdPair?: string | null;
}

/** `later`: a far horizon, a direction not yet a step in order. */
export type RoadmapStatus = "planned" | "active" | "done" | "dropped" | "later";
export interface RoadmapItem {
  id: string;
  name: string;
  goal: string;
  status: RoadmapStatus;
  /** The phase's long form, Markdown: objective, end-of-phase demo, risk, why here (ADR 0023). */
  detail?: string;
  /** What it waits on before it can start (« la sortie de herdr 0.9 »). */
  condition?: string;
  /** A `later` idea's broad direction, what the roadmap groups them by. */
  direction?: string;
}
/** ✅ decided · 🟡 leaning · ❓ open — the three statuses of the decision journal (ADR 0023). */
export type DecisionStatus = "decided" | "leaning" | "open";
export interface Decision {
  id: string;
  text: string;
  status: DecisionStatus;
  itemId: string | null;
  /** The card it is about: open, that card says "the orchestrator waits on your decision". */
  cardId?: string;
  /** product or technical; absent is technical. */
  domain?: "product" | "technical";
}
/** An open decision as a card carries it (bridge `awaitingOn`): gone once leaning or decided (ADR 0011). */
export interface Awaiting {
  id: string;
  text: string;
}
export interface Roadmap {
  repoPath: string;
  vision: string;
  items: RoadmapItem[];
  decisions?: Decision[];
  revision: number;
}

/** No repo: every repo's phases in one request. */
export const fetchPhases = (repo: string | undefined, signal?: AbortSignal): Promise<{ phases: Phase[] }> =>
  conditionalGet(repo ? `/api/phases?repo=${encodeURIComponent(repo)}` : "/api/phases", signal);
/** No repo: every repo's lots in one request. */
export const fetchLots = (repo: string | undefined, signal?: AbortSignal): Promise<{ runs: Lot[] }> =>
  conditionalGet(repo ? `/api/runs?repo=${encodeURIComponent(repo)}` : "/api/runs", signal);
/** Null `roadmap`: nothing written yet for this repo. */
export const fetchRoadmap = (repo: string, signal?: AbortSignal): Promise<{ roadmap: Roadmap | null }> =>
  apiRequest(`/api/roadmap?repo=${encodeURIComponent(repo)}`, { signal });
/** The repo's planning orchestrator (ADR 0021): `paneId` null until the operator starts it. */
export interface OrchestratorState {
  paneId: string | null;
  running: boolean;
  /** The agent is mid-turn (not merely present): the pane's Stop shows then. */
  working?: boolean;
  /** The pane's context occupancy, 0-100; null when unknown (ADR 0023). */
  ctxPct?: number | null;
  /** The pane's model (short label) and effort; each absent when unknown. */
  model?: string;
  effort?: string;
  /** When it last wrote its memory note, or null. */
  memoryUpdatedAt?: number | null;
  /** The roadmap's revision, or null when none is written. */
  roadmapRevision?: number | null;
}
/** How far the orchestrator may go without the operator (ADR 0030). `maxChain` null: unlimited. */
export interface Autonomy {
  enabled: boolean;
  maxChain: number | null;
  stopOnRed: boolean;
  chained: number;
  armed: boolean;
  /** ADR 0047: it may also start a planned lot when none of the repo's lots is running. */
  startWhenIdle: boolean;
  /** How many times the lead may send a worker back before the card comes to the operator (1–15). */
  maxRounds: number;
  /** ADR 0063: how many of the repo's lots the orchestrator may keep open at once (≥ 1). */
  maxLots: number;
}
export const fetchAutonomy = (repo: string, signal?: AbortSignal): Promise<{ autonomy: Autonomy }> =>
  apiRequest(`/api/orchestrator/autonomy?repo=${encodeURIComponent(repo)}`, { signal });
export const saveAutonomy = (repoPath: string, patch: Partial<Pick<Autonomy, "enabled" | "maxChain" | "stopOnRed" | "startWhenIdle" | "maxRounds" | "maxLots">>): Promise<{ autonomy: Autonomy }> =>
  apiRequest("/api/orchestrator/autonomy", { method: "PUT", body: JSON.stringify({ repoPath, ...patch }) });
/** A repo's objective (ADR 0056); `spent` is derived by the bridge. */
/** `queued`: the next objective, prepared while one is open — started when the operator validates it. */
export type GoalStatus = "queued" | "active" | "paused" | "claimed" | "achieved" | "abandoned";
export interface GoalBudget {
  maxLots: number;
  quotaPct: number;
  deadline: number | null;
}
export interface Goal {
  id: string;
  repoPath: string;
  text: string;
  criteria: string[];
  budget: GoalBudget;
  status: GoalStatus;
  /** `agent`: written by the orchestrator on the operator's spoken yes (ADR 0057). Absent from an older bridge. */
  origin?: "agent" | null;
  createdAt: number;
  endedAt: number | null;
  spent: { lots: number; lotIds: string[]; cardIds: string[]; phaseIds?: string[]; quotaPct: number | null };
  /** Absent from a bridge older than goal mode. */
  progress?: { lotsDone: number; cardsDone: number; cardsBlocked: number; recettes: number };
  /** Newest first: the orchestrator's lot bilans and the bridge's checkpoints. */
  journal?: { ts: number; type: "goal.journal" | "goal.checkpoint"; reason: "half" | "spent" | "claimed" | "decision" | "paused" | null; message: string }[];
  /** The orchestrator's newest claim: one proof per criterion, in their order. */
  claim?: { ts: number; proofs: string[] } | null;
}
export type GoalMove = "pause" | "resume" | "achieve" | "abandon" | "activate";
/** No repo: every repo's objectives, in one request. */
export const fetchGoals = (repo?: string, signal?: AbortSignal): Promise<{ goals: Goal[] }> =>
  apiRequest(repo === undefined ? "/api/goals" : `/api/goals?repo=${encodeURIComponent(repo)}`, { signal });
/** `next`: queue it behind the open objective instead of opening it. */
export const createGoal = (repoPath: string, g: { text: string; criteria: string[]; budget: GoalBudget }, next = false): Promise<{ goal: Goal }> =>
  apiRequest("/api/goals", { method: "POST", body: JSON.stringify({ repoPath, ...g, ...(next ? { next } : {}) }) });
/** Only a next objective still waiting may be deleted. */
export const deleteGoal = (id: string): Promise<void> => apiRequest(`/api/goals/${encodeURIComponent(id)}`, { method: "DELETE" });
export const editGoal = (id: string, g: { text: string; criteria: string[]; budget: GoalBudget }): Promise<{ goal: Goal }> =>
  apiRequest(`/api/goals/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(g) });
/** `comment`: why a claimed objective is refused — required by the bridge for that resume. */
export const moveGoal = (id: string, move: GoalMove, comment?: string): Promise<{ goal: Goal }> =>
  apiRequest(`/api/goals/${encodeURIComponent(id)}/${move}`, { method: "POST", ...(comment ? { body: JSON.stringify({ comment }) } : {}) });
/** The note the orchestrator leaves its next self — shown read-only, the board stays the truth. */
export interface OrchestratorMemory {
  note: string;
  updatedAt: number;
}
export const fetchOrchestratorMemory = (repo: string, signal?: AbortSignal): Promise<{ memory: OrchestratorMemory | null }> =>
  apiRequest(`/api/orchestrator/memory?repo=${encodeURIComponent(repo)}`, { signal });
/** The operator's two taps of a hand-over: ask for the note, then start fresh (ADR 0023). Never automatic. */
export const renewOrchestrator = (repoPath: string, step: "ask" | "restart"): Promise<{ ok: true; paneId: string }> =>
  apiRequest("/api/orchestrator/renew", { method: "POST", body: JSON.stringify({ repoPath, step }) });
export const fetchOrchestrator = (repo: string, signal?: AbortSignal): Promise<OrchestratorState> =>
  apiRequest(`/api/orchestrator?repo=${encodeURIComponent(repo)}`, { signal });
/** The « Aide » agent (ADR 0066): whether it lives, and its start — the operator's tap, it spends their quota. */
export const fetchHelp = (signal?: AbortSignal): Promise<OrchestratorState> => apiRequest("/api/help", { signal });
export const startHelp = (): Promise<{ ok: true; paneId: string; started: boolean }> => apiRequest("/api/help", { method: "POST", body: "{}" });
/** Spends the operator's quota — only ever from their tap. */
export const startOrchestrator = (repoPath: string): Promise<{ ok: true; paneId: string; started: boolean }> =>
  apiRequest("/api/orchestrator", { method: "POST", body: JSON.stringify({ repoPath }) });

/** Validate a phase: its open steps go to `moveOpenTo` (an open phase, or null = none). The operator's gesture (ADR 0025). */
export const closePhase = (id: string, input: { moveOpenTo: string | null; note?: string }): Promise<{ phase: Phase }> =>
  apiRequest(`/api/phases/${encodeURIComponent(id)}/close`, { method: "POST", body: JSON.stringify(input) });
/** Only an empty phase (no card, no lot) — the bridge answers 409 otherwise. */
export const deletePhase = (id: string): Promise<{ ok: true }> =>
  apiRequest(`/api/phases/${encodeURIComponent(id)}`, { method: "DELETE" });
export const reopenPhase = (id: string): Promise<{ phase: Phase }> =>
  apiRequest(`/api/phases/${encodeURIComponent(id)}/reopen`, { method: "POST", body: "{}" });
/** An old project with no phases: file its finished, phase-less steps under one validated phase. */
export const sealPhase = (input: { repoPath: string; name: string; note?: string; cardIds?: string[] }): Promise<{ phase: Phase; moved: number }> =>
  apiRequest("/api/phases/seal", { method: "POST", body: JSON.stringify(input) });
export const launchLot = (id: string): Promise<{ run: Lot }> =>
  apiRequest(`/api/runs/${encodeURIComponent(id)}/launch`, { method: "POST" });
/** The operator resumes a halted lot: each halted card picks up at the step it stopped on. */
export const resumeLot = (id: string): Promise<{ resumed: number }> =>
  apiRequest(`/api/runs/${encodeURIComponent(id)}/resume`, { method: "POST" });
/** Drop a PLANNED lot, releasing its cards (the bridge refuses a launched one). */
export const deleteLot = (id: string): Promise<{ ok: true }> =>
  apiRequest(`/api/runs/${encodeURIComponent(id)}`, { method: "DELETE" });
/** Upsert one decision (`id` present: change it, e.g. settle an open question). */
export const saveDecision = (repoPath: string, d: Omit<Decision, "id"> & { id?: string }): Promise<{ decision: Decision; revision: number }> =>
  apiRequest("/api/roadmap/decision", { method: "POST", body: JSON.stringify({ repoPath, ...d }) });
export const saveRoadmap = (
  r: { repoPath: string; vision: string; items: RoadmapItem[]; decisions?: Decision[]; revision: number },
): Promise<{ roadmap: Roadmap }> => apiRequest("/api/roadmap", { method: "PUT", body: JSON.stringify(r) });

/** What a card consumed in tokens — `GET /api/cards/<id>/cost` (bridge/cost.ts). `known:false` is "unknown", never 0. */
export interface CardCost {
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number };
  byModel: { model: string; label: string; tokens: CardCost["tokens"] }[];
  sessions: number;
  counted: number;
  known: boolean;
  partial: boolean;
}
export const fetchCardCost = (cardId: string, signal?: AbortSignal): Promise<CardCost> =>
  apiRequest(`/api/cards/${encodeURIComponent(cardId)}/cost`, { signal });

/** What a lot, a phase or a project consumed — `GET /api/cost` (bridge/cost-routes.ts). `unknownCards`: cards with no figure, counted apart, never as 0. */
export interface ScopeCostData {
  known: boolean;
  tokens: CardCost["tokens"] | null;
  byModel: CardCost["byModel"];
  cards: number;
  unknownCards: number;
  /** Project only: the orchestrator's own share, already in `tokens`. */
  orchestrator: { known: boolean; tokens: CardCost["tokens"] } | null;
  /** Project only: its live calls, in seconds and estimated dollars (bridge/voice-calls.ts). */
  voice: { activeSeconds: number; pausedSeconds: number; usd: number } | null;
  period: "week" | "all";
}
export const fetchScopeCost = (scope: { repo: string; runId?: string; phaseId?: string; period: "week" | "all" }, signal?: AbortSignal): Promise<ScopeCostData> =>
  apiRequest(`/api/cost?${new URLSearchParams(Object.entries(scope) as [string, string][])}`, { signal });
