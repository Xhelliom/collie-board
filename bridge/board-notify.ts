// The board tells its own story in the bell.
//
// Until now a notification could only ever be about a PANE: an agent went blocked, an agent
// finished. Everything the board itself does — the copilot rendering a review, a cleanup being
// refused, a copilot request quietly failing — happened with nobody watching, and left a trace only
// in a card's journal, which you have to already be on the card to read (docs/dev/NOTIFY_AUDIT.md §6).
//
// The trigger is not a new loop and not a diff of snapshots: it is the JOURNAL. `event` (db.ts) is
// append-only with an autoincrement primary key, every one of these facts is already written to it
// by the code that does them, and so tailing it with `WHERE id > ?` cannot miss a fact between two
// polls the way a state diff can — the journal is written by the ACTION, not derived from a state.
// This rides `engine.onUpdate` alongside `reconcile()` (index.ts), and its per-tick cost is one
// range scan on the primary key that returns zero rows in the normal case (§6.2).
//
// THE CURSOR IS IN MEMORY, initialised to the newest id at construction — so a bridge restart
// resumes from now and never replays the past into the bell. Same posture as `NotifyLog` itself and
// as `CopilotCoordinator.busyCards`: runtime state is never persisted (CLAUDE.md §The board).
//
// IT WRITES TO TWO PLACES, AND THE DIFFERENCE IS THE RETRACTION. {@link tell} is the bell: a story,
// told once, never taken back — `NotifyLog.add()` in the clear, no push, no debounce (§6.6 step 1).
// {@link alarm} is the PHONE: facts that go through the herd's own
// coordinator, and each is here only because it can say WHEN IT STOPS BEING TRUE (§6.1). A fact with
// no retraction predicate would sit in the herd's slot for ever and the digest would keep announcing
// a three-day-old state as if it were now — so it goes to the bell or nowhere.
//
// AND THERE IS NO SECOND CHANNEL. Same `collie:herd` slot, same digest, same snooze, same settings
// screen as an agent going blocked. What the coordinator had to give up for that is the assumption
// that an alert is a pane: it keys on an opaque string, and this module keys `card:<id>` (§6.4).

import type { BoardEvent, Card, Run } from "./db.ts";
import type { NotifyLog, NotifyLogEntry } from "./notify-log.ts";
import { EXTERNAL_BLOCK } from "./lead.ts";
import type { HaltCause, NotifyFact } from "./notify-content.ts";
import type { Alert, NotifiableStatus } from "./notifications.ts";
import { recetteState } from "./recette.ts";
import { runState } from "./run.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { RESUMED_EVENT } from "./resume-lost.ts";
import { COMMENT_EVENT, lastReadOf, mentionedBy } from "./comments.ts";
import { PROJECT_COMMENT_EVENT } from "./db.ts";
import type { PersonName } from "./people.ts";

/** How long an agent's note stays on the phone at most. ponytail: one fixed value — the bell keeps
 *  the note after it, so this is only how long it may occupy the herd's slot (ADR 0019). */
export const NOTE_TTL_MS = 10 * 60_000;

/** A push body has room for one short line, not a stack trace. Same cap as notify-subtitle.ts's. */
const oneLine = (s: string): string => {
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length > 140 ? `${clean.slice(0, 139)}…` : clean;
};

const str = (payload: unknown, key: string): string | null => {
  const v = (payload as Record<string, unknown> | null)?.[key];
  return typeof v === "string" && v.trim() ? v : null;
};

/**
 * What a journal entry is worth saying in the bell, or null for the thirty-odd types that are worth
 * nothing there. THE FILTER IS THE FACT, NOT THE TRIGGER: the tailer hands everything to this, and
 * a `card.merged` being dropped here is the design working, not a gap.
 *
 * Each earns its place by the same test — nobody asked for it, nothing else says it, and there is
 * something to decide once you know (§6.3, B7/B15). The raw error stays in the card's journal.
 *
 * Exported for the test: it is the whole editorial judgement of this module.
 */
export function tell(e: BoardEvent): Pick<NotifyLogEntry, "status" | "fact"> | null {
  // B7 — the worktree or branch is still on your disk because the automatic cleanup refused to
  // touch it. Nothing else reports this: `autoCleanup` is fired by the wrapup coordinator with no
  // tap behind it, so its refusal has no HTTP response to land in (wrapup.ts, integrate.ts).
  if (e.type === "card.cleanup_failed") return { status: "blocked", fact: { kind: "cleanupRefused" } };
  // B15 — a PR the board opened for a run and GitHub will not merge by itself. A story, not a state —
  // no predicate, so the bell. NOT when the board merges it itself (`boardMerges`, landPr on a green
  // gate): the operator has nothing to do, and if that merge is refused in turn, the run's halt says
  // so (`run.halted`).
  if (e.type === "card.automerge_refused") {
    if ((e.payload as { boardMerges?: unknown } | null)?.boardMerges === true) return null;
    const refused = !/not allowed for this repository/i.test(str(e.payload, "error") ?? "");
    return { status: "blocked", fact: { kind: "manualMerge", refused } };
  }
  // ADR 0058 — « En main » ran out by itself: the lead has the card again and nobody tapped anything.
  // A story (it happened), so the bell; an operator's own « Rendre au lead » is not told back to them.
  if (e.type === "card.released" && str(e.payload, "why") === "expired") {
    return { status: "done", fact: { kind: "released" } };
  }
  return null;
}

/** A run's halt reason (run.ts) read for the one thing the operator needs: which gesture. The reason
 *  itself — often raw git output — stays on the card. Pure. */
export function haltCause(reason: string): HaltCause {
  if (reason.startsWith(EXTERNAL_BLOCK)) return "blocked";
  if (/uncommitted|not clean|dirty|local changes/i.test(reason)) return "dirty";
  if (/conflict/i.test(reason)) return "conflict";
  if (/^gate\b/i.test(reason)) return "gate";
  if (/rounds without/i.test(reason)) return "rounds";
  if (/verdict from the lead/i.test(reason)) return "lead";
  if (/^(lot )?PR\b|^the check /i.test(reason)) return "pr";
  return "other";
}

/**
 * What a journal entry is worth WAKING A PHONE for ABOUT ITS OWN CARD, or null — which is all but
 * a few of the thirty-odd types. The bar is higher than {@link tell}'s by exactly one condition: §6.1
 * lets a board fact into the herd's slot only if there is a readable predicate for when it stops
 * being true, and {@link fingerprint} below is that predicate for all of them.
 *
 * THE STATUS IS THE ALERT'S, NOT THE CARD'S COLUMN: it is decided here, per fact, and never derived
 * from whatever column the card happens to be sitting in when the alert fires.
 *
 * Exported for the test, like `tell` — together they are the whole editorial judgement here.
 */
export function alarm(e: BoardEvent): { status: NotifiableStatus; fact?: NotifyFact } | null {
  // B1 — the card's pane is gone from the snapshot. No pane transition can report this: the pane is
  // what disappeared. `reconcile()` writes it (cards.ts), and a restarted herdr writes it for the
  // whole board in one tick — which the herd's coalescing slot absorbs into one notification.
  if (e.type === "card.status" && str(e.payload, "to") === "orphaned") return { status: "stalled" };
  // B5 — the handoff never landed, so the card keeps a session whose agent is out of context and
  // has no successor. Same gesture as B1: relaunch.
  if (e.type === "handoff.expired" || e.type === "handoff.failed") return { status: "stalled" };
  // ADR 0017, *How a run ends* — the coordinator gave up on a member and hands it to the operator.
  // Test 3 holds: a halt is the LEAD's verdict, never a pane's state. A worker gone `blocked` halts
  // nothing (run.ts leaves a question to the operator, as today) — its pane already says it.
  if (e.type === "run.halted") return { status: "blocked", fact: { kind: "lotHalted", cause: haltCause(str(e.payload, "reason") ?? "") } };
  return null;
}

/** Reviews in a row that must fail before the board calls the copilot down. ponytail: fixed — three
 *  five-minute deadlines is a quarter of an hour of a lot waiting; make it a setting if that's wrong. */
export const COPILOT_DOWN_AFTER = 3;

/**
 * Whether the copilot has stopped answering: {@link COPILOT_DOWN_AFTER} reviews in a row failed, as
 * `CopilotCoordinator.reviewFailures()` counts them. Not the journal: it keeps one `review_failed` per
 * series, so a lone card's retries never added up. The retraction predicate is the same call — one
 * review that lands resets the count. Seen live on a pane stuck on a modal dialog: every review
 * timed out for an hour and only the log said so.
 */
export function copilotDown(failuresInARow: number): boolean {
  return failuresInARow >= COPILOT_DOWN_AFTER;
}

/** The corner of `BoardDb` this needs — enough to keep the test from standing up a database. */
export interface BoardNotifySource {
  lastEventId(): number;
  eventsAfter(after: number): BoardEvent[];
  getCard(id: string): { id: string; title: string; status: string; repoPath: string | null } | null;
  /** The card's live session, for {@link fingerprint} — two indexed reads per armed alert per tick,
   *  of which there are normally none. */
  openSessionFor(id: string): { id: string; handoffRequestedAt: number | null } | null;
  /** A run's cards, for `run.finished` — read on the finish and per tick while its alert is armed. */
  runMembers(runId: string): Card[];
  /** A card's journal, newest first: what a finished lot's notification is composed from. */
  listEvents(cardId: string, limit?: number): BoardEvent[];
  /** The launched, unfinished runs, and whether this pair drives one: is a lot still running on the repo? */
  listOpenRuns(): Run[];
  ownsRun(run: Run): boolean;
  /** An objective, for its checkpoint's retraction predicate (goal-mode.ts). */
  getGoal?(id: string): { status: string; updatedAt: number; budget?: unknown } | null;
  /** Who is who on each shared repo, for a comment's mention of this pair (comments.ts). */
  identities?(): Record<string, { me: string | null; names: Record<string, PersonName> }>;
}

/** The corner of `NotificationCoordinator` this drives: an opaque key, and its two verbs. */
export interface BoardAlertSink {
  arm(key: string, alert: Alert): void;
  retract(key: string): void;
}

/** The coordinator's key for a card. A herdr pane id never looks like this, which is the whole
 *  reason a prefix is enough to share one map with pane alerts (§6.4). */
const keyFor = (cardId: string): string => `card:${cardId}`;
/** A lot's end — about a set, not one card, so it holds its own place in the slot. A grouped point takes
 *  the key of its last lot. */
const runKey = (runId: string): string => `run:${runId}`;
/** An agent's note — one per pane, so a newer note replaces the older in the slot. */
const noteKey = (paneId: string): string => `note:${paneId}`;
/** The copilot is one for the whole board, so is its alert. */
const COPILOT_KEY = "copilot";
/** A note's `kind` → the alert status. */
const NOTE_STATUS: Record<string, NotifiableStatus> = { note: "note", question: "blocked", done: "done" };
const NOTE_FACT = { note: "note", blocked: "question", done: "noteDone", stalled: "note" } as const;

/**
 * How the card reads RIGHT NOW, as one comparable string — and the retraction predicate of the card
 * facts above. Deliberately ONE predicate rather than one per fact: §6.1 asks each fact to say when
 * it stops being true, and they all answer the same way. **The alert holds while the card still reads
 * exactly as the fact left it** — same column, same session, same handoff state.
 *
 *   • B1 retracts when the card leaves `orphaned`: relaunched, archived, or moved by hand.
 *   • B5 retracts when the card gets a new session (the handoff landed after all, or the operator
 *     restarted it), when a fresh handoff is requested, or when the card leaves the live columns.
 *
 * Null once the card is gone, which retracts too — there is no longer anything to open.
 */
function fingerprint(db: BoardNotifySource, cardId: string): string | null {
  const card = db.getCard(cardId);
  if (!card) return null;
  const session = db.openSessionFor(cardId);
  return `${card.status}|${session?.id ?? ""}|${session?.handoffRequestedAt ?? ""}`;
}

/**
 * A lot's end's retraction predicate: every member's column, as one string. The alert holds while the
 * cards stay exactly as filed; the operator archiving one (they looked), reopening one, or deleting one
 * retracts it. Null once the lots have no card left.
 */
function runFingerprint(db: BoardNotifySource, runIds: string[]): string | null {
  const members = runIds.flatMap((id) => db.runMembers(id));
  return members.length ? members.map((c) => `${c.id}:${c.status}`).join(",") : null;
}

/** The repo's notification for these finished lots (ADR 0071), read from the journal: merged PRs, cards
 *  left blocked and why, manual tests to run. Null once they have no card left.
 *  shortcut: a PR merged by hand that the board never saw is not counted — read GitHub if that misleads. */
function lotAlert(db: BoardNotifySource, runIds: string[]): Alert | null {
  const members = runIds.flatMap((runId) => db.runMembers(runId).map((card) => ({ runId, card, events: db.listEvents(card.id, 200) })));
  if (!members.length) return null;
  const prs = new Set<number>();
  const blocked: { card: Card; cause: HaltCause; title: string }[] = [];
  let merged = 0;
  let recipes = 0;
  for (const { runId, card, events } of members) {
    for (const e of events) {
      const n = e.type === "card.pr_merged" ? str(e.payload, "url")?.match(/\/pull\/(\d+)/)?.[1] : undefined;
      if (n) prs.add(Number(n));
    }
    const landed = events.some((e) => e.type === "card.pr_merged" || e.type === "card.merged" || e.type === "card.lot_merged");
    if (landed) merged++;
    if (card.manualChecks.length && recetteState(card) === "todo") recipes++;
    // The newest word on a halt of this lot: still a halt, and nothing landed — the card was left blocked.
    const word = events.find((e) => (e.type === "run.halted" || e.type === "run.resumed") && str(e.payload, "runId") === runId);
    if (!landed && word?.type === "run.halted") blocked.push({ card, cause: haltCause(str(word.payload, "reason") ?? ""), title: card.title });
  }
  const subject = blocked[0]?.card ?? members[0]!.card;
  return {
    cwd: subject.repoPath ?? "",
    status: blocked.length ? "blocked" : "done",
    cardId: subject.id,
    cardTitle: subject.title,
    cardStatus: subject.status,
    fact: { kind: "lotDone", cards: members.length, prs: [...prs].sort((a, b) => a - b), merged, blocked: blocked.map(({ cause, title }) => ({ cause, title })), recipes },
  };
}

export class BoardNotifier {
  private cursor: number;
  /** coordinator key → the fingerprint its alert was armed against, and how to read it again. The
   *  alert lives exactly as long as it keeps reading that way; {@link sweep} decides, every tick.
   *
   *  ponytail: written even when the coordinator refused the alert (the `board` preference is off),
   *  because `arm` does not report back — so a disabled preference still costs this two indexed
   *  reads per tick per card until that card moves. Bounded and self-clearing; give `arm` a return
   *  value if a board ever sits on dozens of stalled cards with the preference off. */
  /** The latest snapshot, for the notes' predicate — {@link update} is its only writer. */
  private snap: EngineSnapshot | null = null;
  private readonly armed = new Map<string, { mark: string; read: () => string | null }>();
  /** repo → finished lots with nothing blocked, waiting for the repo to go idle (ADR 0071).
   *  shortcut: memory only — a restart drops the pending point; the bell already has those lots. */
  private readonly waiting = new Map<string, string[]>();
  /** repo → its point while armed: taken back into `waiting` if another lot lands before it fired. */
  private readonly points = new Map<string, { key: string; runIds: string[]; fired: () => boolean }>();

  constructor(
    private readonly db: BoardNotifySource,
    private readonly log: NotifyLog,
    /** The herd's coordinator. Omitted (in a test, or if the push half is ever backed out) leaves
     *  this a bell-only tailer, exactly as it shipped in 0.129.0. */
    private readonly alerts?: BoardAlertSink,
    private readonly now: () => number = Date.now,
    /** `CopilotCoordinator.reviewFailures` — omitted, the copilot is never called down. */
    private readonly reviewFailures: () => number = () => 0,
  ) {
    this.cursor = db.lastEventId();
  }

  /** One range scan plus one fingerprint per armed alert. Hung off `engine.onUpdate`; the snapshot
   *  is read by the notes' predicate alone. */
  update(snap?: EngineSnapshot): void {
    // A socket blip is not "every pane vanished": skip the tick, the journal waits for the next one.
    if (snap?.bridge === "disconnected") return;
    this.snap = snap ?? null;
    for (const e of this.db.eventsAfter(this.cursor)) {
      // Advanced per row and BEFORE the work, so a fact this can't render is still consumed.
      this.cursor = e.id;
      if (e.type === "agent.notify") {
        this.note(e);
        continue;
      }
      if (e.type === "goal.checkpoint") {
        if (this.alerts) this.checkpoint(e);
        continue;
      }
      // Agents resumed after their terminal was lost (resume-lost.ts): nothing to do, so bell only.
      if (e.type === RESUMED_EVENT) {
        const agents = (e.payload as { resume?: unknown[] } | null)?.resume?.length ?? 0;
        if (agents) this.log.add({ cwd: "", status: "note", fact: { kind: "resumed", agents }, pushed: false });
        continue;
      }
      if (e.type === COMMENT_EVENT) {
        if (this.alerts && e.cardId) this.mention(e.cardId, e.payload);
        continue;
      }
      if (e.type === PROJECT_COMMENT_EVENT) {
        if (this.alerts && e.cardId?.startsWith("repo:")) this.projectMention(e.cardId, e.payload);
        continue;
      }
      const said = tell(e);
      const alarmed = this.alerts ? alarm(e) : null;
      // The one fact here about no card: the coordinator journals it with a null card id (run.ts).
      if (this.alerts && e.type === "run.finished") {
        const runId = str(e.payload, "runId");
        if (runId) this.finished(runId);
        continue;
      }
      // The card is read only for a fact worth something — the other thirty types cost no query.
      if ((!said && !alarmed) || !e.cardId) continue;
      // The card as it reads NOW, not as the event left it: both surfaces compose their sentence
      // from the same `cardTitle`/`cardStatus` a pane alert carries (notify-content.ts), and a card
      // deleted since simply has no story left to tell.
      const card = this.db.getCard(e.cardId);
      if (!card) continue;
      if (said) {
        this.log.add({
          ...said,
          cwd: card.repoPath ?? "",
          cardId: card.id,
          cardTitle: card.title,
          cardStatus: card.status,
          pushed: false, // bell-only fact: no coordinator behind it
        });
      }
      // The bell entry for an alarm is not written here: it comes from the coordinator's `onFire`
      // hook 30 seconds later (index.ts), so a fact that retracted inside the debounce — you
      // relaunched the card at your desk — leaves no trace on either surface.
      if (alarmed) this.raise(card, alarmed.status, alarmed.fact);
    }
    if (this.alerts) {
      this.flushPoints();
      this.copilotStalled();
    }
    this.sweep();
  }

  /**
   * An agent's note (`POST /api/board/notify`). A plain `note` asks nothing: bell only, never rings,
   * whatever `persistent` says. A `question` or a `done` takes the herd's slot: test 3 holds — no pane
   * state says "look at this" while the agent is still working — but the card's fingerprint is not its
   * predicate: an agent reporting as it goes never moves its card (ADR 0019). Either retracts once its
   * pane is gone or its bell entry was read or dismissed. A TEMPORARY note (the default) also retracts
   * after {@link NOTE_TTL_MS}. A pane changing status retracts nothing: an agent that ends its turn inside
   * the debounce would lose its own note (ADR 0071).
   *
   * PANELESS on purpose, although it comes from a pane: an alert with a `paneId` gets its subtitle
   * rewritten from the transcript before it fires (index.ts's `beforeFire`), and the note IS the
   * subtitle. The tap goes to the card when there is one, home otherwise.
   */
  private note(e: BoardEvent): void {
    const paneId = str(e.payload, "paneId");
    const message = str(e.payload, "message");
    const pane = paneId ? this.snap?.agents.find((a) => a.paneId === paneId) : undefined;
    if (!paneId || !message || !pane) return;
    const card = e.cardId ? this.db.getCard(e.cardId) : null;
    const persistent = (e.payload as { persistent?: unknown } | null)?.persistent === true;
    const status = NOTE_STATUS[str(e.payload, "kind") ?? "note"] ?? "note";
    const cwd = card?.repoPath ?? pane.cwd;
    const subtitle = oneLine(message);
    const alert: Alert = {
      cwd,
      workspaceLabel: pane.workspaceLabel,
      status,
      fact: { kind: NOTE_FACT[status] },
      ...(card ? { cardId: card.id, cardTitle: card.title, cardStatus: card.status } : {}),
      subtitle,
    };
    if (status === "note") {
      this.log.add({ ...alert, pushed: false });
      return;
    }
    if (!this.alerts) return;
    const since = this.now();
    const expires = since + NOTE_TTL_MS;
    // The bell entry the fire will write, found by what it says: the note keeps its subtitle, since
    // it carries no pane for notify-subtitle.ts to rewrite it from. ponytail: matched on content —
    // two identical notes from two panes of one repo in the same window share an entry.
    const entry = () => this.log.recent().find((l) => l.ts >= since && l.cwd === cwd && l.subtitle === subtitle);
    let logged = false;
    const read = () => {
      const alive = this.snap?.agents.find((a) => a.paneId === paneId);
      if (!alive) return null;
      const found = entry();
      if (found) logged = true;
      if (found?.read || (logged && !found)) return null;
      return persistent || this.now() <= expires ? "up" : null;
    };
    this.armed.set(noteKey(paneId), { mark: "up", read });
    this.alerts.arm(noteKey(paneId), alert);
  }

  /**
   * The copilot stopped answering reviews ({@link copilotDown}). One alert for the board, armed once
   * per streak; it retracts the moment a review lands. Test 3 holds — the copilot's pane is the
   * board's own, behind no card, and stuck on a dialog it signals nothing anyone watches. Read every
   * tick, not on a journal entry: a lone card's retries journal nothing after the first.
   */
  private copilotStalled(): void {
    const read = () => (copilotDown(this.reviewFailures()) ? "down" : null);
    if (this.armed.has(COPILOT_KEY) || !read()) return;
    this.armed.set(COPILOT_KEY, { mark: "down", read });
    this.alerts!.arm(COPILOT_KEY, {
      cwd: "",
      status: "stalled",
      fact: { kind: "copilotDown" },
    });
  }

  /**
   * An open objective's checkpoint (goal-mode.ts): ONE grouped point in the herd's slot, keyed on the
   * objective so a newer one replaces it. Test 3 holds — no pane says "half the budget is gone". It
   * retracts when the operator acts on the objective (edit, pause, resume, validate, abandon): its
   * status and `updatedAt` are the predicate. A `decision` is not raised here: the orchestrator's
   * question already rings as its own note — the checkpoint only stays in the journal.
   */
  private checkpoint(e: BoardEvent): void {
    const goalId = str(e.payload, "goalId");
    const reason = str(e.payload, "reason");
    if (!goalId || !reason || reason === "decision" || !this.db.getGoal) return;
    // `spent` must survive the pause the bridge itself writes right after: only the operator ends it
    // (a new budget, validate, abandon).
    const read = () => {
      const g = this.db.getGoal!(goalId);
      if (!g) return null;
      if (reason !== "spent") return `${g.status}|${g.updatedAt}`;
      return g.status === "active" || g.status === "paused" ? JSON.stringify(g.budget) : null;
    };
    const mark = read();
    if (mark === null) return;
    this.armed.set(`goal:${goalId}`, { mark, read });
    this.alerts!.arm(`goal:${goalId}`, {
      cwd: str(e.payload, "repoPath") ?? "",
      status: reason === "half" ? "note" : reason === "claimed" ? "done" : "blocked",
      fact: { kind: "goal", reason: reason as "half" | "spent" | "claimed" | "paused", recipes: Number((e.payload as { recipes?: unknown }).recipes) || 0 },
    });
  }

  /**
   * A colleague's comment names this pair (`@prénom`, comments.ts) — locally or as a synced line of
   * the shared journal. Test 3 holds — no pane says "Alice wrote to you". Its own key per card, so a
   * newer mention replaces it and it never displaces the card's other alert. It retracts when a person
   * opens the card (its thread is read: `lastReadOf`), or the card is gone.
   */
  private mention(cardId: string, payload: unknown): void {
    const card = this.db.getCard(cardId);
    if (!card?.repoPath) return;
    const who = mentionedBy(payload, this.db.identities?.()[card.repoPath]);
    if (!who) return;
    const since = Date.now(); // the clock `lastReadOf` is stamped with
    const read = () => (this.db.getCard(cardId) && lastReadOf(cardId) < since ? "unread" : null);
    this.armed.set(`mention:${cardId}`, { mark: "unread", read });
    this.alerts!.arm(`mention:${cardId}`, {
      cwd: card.repoPath,
      status: "note",
      cardId: card.id,
      cardTitle: card.title,
      cardStatus: card.status,
      fact: { kind: "mention", who },
    });
  }

  /** {@link mention}, on a project's thread (`repo:<path>`): it retracts when a person opens that thread. */
  private projectMention(key: string, payload: unknown): void {
    const repo = key.slice("repo:".length);
    const who = mentionedBy(payload, this.db.identities?.()[repo]);
    if (!who) return;
    const since = Date.now();
    this.armed.set(`mention:${key}`, { mark: "unread", read: () => (lastReadOf(key) < since ? "unread" : null) });
    this.alerts!.arm(`mention:${key}`, { cwd: repo, status: "note", fact: { kind: "mention", who, thread: true } });
  }

  /**
   * `run.finished` (ADR 0071): the board says how the lot ended, one bell entry per lot. A card left
   * blocked rings at once. Otherwise the lot waits for {@link flushPoints}; while another lot still runs on
   * the repo, it reaches the bell alone.
   */
  private finished(runId: string): void {
    const alert = lotAlert(this.db, [runId]);
    if (!alert) return;
    if (alert.status === "blocked") return void this.armLot([runId], alert);
    const repo = alert.cwd;
    // A point not yet on the phone absorbs this lot: ONE point, not two.
    const point = this.points.get(repo);
    if (point && !point.fired() && this.armed.delete(point.key)) {
      this.alerts!.retract(point.key);
      this.waiting.set(repo, point.runIds);
    }
    this.points.delete(repo);
    this.waiting.set(repo, [...(this.waiting.get(repo) ?? []), runId]);
    if (this.running(repo)) this.log.add({ ...alert, pushed: false });
  }

  /** The grouped point of every repo that has lots waiting and none running any more. */
  private flushPoints(): void {
    for (const [repo, runIds] of [...this.waiting]) {
      if (this.running(repo)) continue;
      this.waiting.delete(repo);
      const alert = lotAlert(this.db, runIds);
      if (alert) this.armLot(runIds, alert, repo);
    }
  }

  /** Whether a lot of this pair still works on the repo. A halted one does not: it waits on the operator. */
  private running(repo: string): boolean {
    return this.db.listOpenRuns().some(
      (r) =>
        r.repoPath === repo &&
        this.db.ownsRun(r) &&
        runState(r, this.db.runMembers(r.id).map((card) => ({ card, events: this.db.listEvents(card.id, 200) }))) !== "halted",
    );
  }

  /** A lot's end in the herd's slot, retracted once a member moves. `point`: a repo's grouped point,
   *  which also goes back to waiting if a lot runs again before it fired. */
  private armLot(runIds: string[], alert: Alert, point?: string): void {
    const marked = runFingerprint(this.db, runIds);
    if (marked === null) return;
    const key = runKey(runIds.at(-1)!);
    const since = this.now();
    // Fired = the bell entry the coordinator's `onFire` writes is there.
    let seen = false;
    const fired = () => (seen ||= this.log.recent().some((l) => l.ts >= since && l.cardId === alert.cardId && l.fact?.kind === "lotDone"));
    const read = () => {
      if (point !== undefined && !fired() && this.running(point)) {
        this.points.delete(point);
        this.waiting.set(point, [...runIds, ...(this.waiting.get(point) ?? [])]);
        return null;
      }
      return runFingerprint(this.db, runIds);
    };
    if (point !== undefined) this.points.set(point, { key, runIds, fired });
    this.armed.set(key, { mark: marked, read });
    this.alerts!.arm(key, alert);
  }

  private raise(
    card: { id: string; title: string; status: string; repoPath: string | null },
    status: Alert["status"],
    fact?: NotifyFact,
  ): void {
    const read = () => fingerprint(this.db, card.id);
    const mark = read();
    if (mark === null) return;
    this.armed.set(keyFor(card.id), { mark, read });
    this.alerts?.arm(keyFor(card.id), {
      // No `paneId`: this alert is about a card and there is no terminal behind it, which is what
      // sends every surface's tap to the card (notify-content.ts's `notifyCardId`).
      cwd: card.repoPath ?? "",
      status,
      cardId: card.id,
      cardTitle: card.title,
      // The column as it stands NOW, as for a pane alert (notify-content.ts).
      cardStatus: card.status,
      ...(fact ? { fact } : {}),
    });
  }

  /** Retract every alert whose card or run has moved on — see {@link fingerprint}, {@link runFingerprint}. */
  private sweep(): void {
    for (const [key, { mark, read }] of [...this.armed]) {
      if (read() === mark) continue;
      this.armed.delete(key);
      this.alerts?.retract(key);
    }
  }
}
