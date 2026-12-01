// The board tells its own story in the bell.
//
// Until now a notification could only ever be about a PANE: an agent went blocked, an agent
// finished. Everything the board itself does — the copilot rendering a review, a cleanup being
// refused, a copilot request quietly failing — happened with nobody watching, and left a trace only
// in a card's journal, which you have to already be on the card to read (NOTIFY_AUDIT.md §6).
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
// {@link alarm} and {@link unblocks} are the PHONE: facts that go through the herd's own
// coordinator, and each is here only because it can say WHEN IT STOPS BEING TRUE (§6.1). A fact with
// no retraction predicate would sit in the herd's slot for ever and the digest would keep announcing
// a three-day-old state as if it were now — so it goes to the bell or nowhere.
//
// AND ONE OF THEM OPENS INSTEAD OF ASKING. Everything else in this file reports something that went
// wrong; {@link unblocks} reports that a predecessor finished and a card may now be started (§6.3,
// B4). It is the same slot and the same digest, but its own marker — `Ready`, never `Needs you` —
// and a preference that ships OFF, because nothing is late because the buzz never came. It starts
// nothing: the gate at `startCard` stays a gate, and you are still the one who opens it.
//
// AND THERE IS NO SECOND CHANNEL. Same `collie:herd` slot, same digest, same snooze, same settings
// screen as an agent going blocked. What the coordinator had to give up for that is the assumption
// that an alert is a pane: it keys on an opaque string, and this module keys `card:<id>` (§6.4).

import { basename } from "node:path";

import { DERIVED_REASON, paneReason } from "./cards.ts";
import type { BoardEvent } from "./db.ts";
import type { NotifyLog, NotifyLogEntry } from "./notify-log.ts";
import type { Alert, NotifiableStatus } from "./notifications.ts";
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
 * Three facts, and each earns its place by the same test — nobody asked for it, nothing else says
 * it, and there is something to decide once you know (§6.3, B2/B7/B10).
 *
 * Exported for the test: it is the whole editorial judgement of this module.
 */
export function tell(e: BoardEvent): Pick<NotifyLogEntry, "status" | "subtitle"> | null {
  // B2 — the copilot has an opinion on a card you have already stopped watching, and it asks for
  // something. The verdict is already in the payload (`complete | partial | drift`), so this costs no
  // read; a `complete` (or no verdict) asks nothing and is not told. A card in a lot is the lead's to
  // judge, not yours: the notifier drops that one where it reads the card ({@link BoardNotifier}).
  if (e.type === "review.created") {
    const verdict = str(e.payload, "verdict");
    return verdict && verdict.trim().toLowerCase() !== "complete" ? { status: "done", subtitle: `Copilot review: ${verdict}` } : null;
  }
  // B7 — the worktree or branch is still on your disk because the automatic cleanup refused to
  // touch it. Nothing else reports this: `autoCleanup` is fired by the wrapup coordinator with no
  // tap behind it, so its refusal has no HTTP response to land in (wrapup.ts, integrate.ts).
  if (e.type === "card.cleanup_failed") {
    const stage = str(e.payload, "stage") ?? "cleanup";
    const error = str(e.payload, "error");
    return { status: "blocked", subtitle: oneLine(error ? `${stage} kept: ${error}` : `${stage} kept`) };
  }
  // B15 — a PR the board opened for a run and GitHub will not merge by itself. Nothing else says so
  // (the refusal is journaled, never an HTTP answer), the PR sits open, and there is something to
  // decide: turn the repo setting on, or merge it. A story, not a state — no predicate, so the bell.
  // NOT when the board merges it itself (`boardMerges`, landPr on a green gate): the operator has
  // nothing to do, and if that merge is refused in turn, the run's halt says so (`run.halted`).
  if (e.type === "card.automerge_refused") {
    if ((e.payload as { boardMerges?: unknown } | null)?.boardMerges === true) return null;
    const error = str(e.payload, "error") ?? "";
    return {
      status: "blocked",
      subtitle: /not allowed for this repository/i.test(error)
        ? "PR open — auto-merge is off for this repo; merge it yourself"
        : oneLine(`PR open — GitHub refused auto-merge${error ? `: ${error}` : ""}`),
    };
  }
  // ADR 0058 — « En main » ran out by itself: the lead has the card again and nobody tapped anything.
  // A story (it happened), so the bell; an operator's own « Rendre au lead » is not told back to them.
  if (e.type === "card.released" && str(e.payload, "why") === "expired") {
    return { status: "done", subtitle: "En main depuis 2 h sans message — rendu au lead" };
  }
  // B10 — a tap that produced nothing. Every copilot request is asynchronous and answers into the
  // card; when it fails there is no answer, and no way to learn that except this.
  if (e.type.startsWith("copilot.") && e.type.endsWith("_failed")) {
    const what = e.type.slice("copilot.".length, -"_failed".length);
    return { status: "blocked", subtitle: `Copilot ${what} failed — ask again` };
  }
  return null;
}

/**
 * What a journal entry is worth WAKING A PHONE for ABOUT ITS OWN CARD, or null — which is all but
 * three of the thirty-odd types ({@link unblocks} carries the fourth fact, which is about another
 * card). The bar is higher than {@link tell}'s by exactly one condition: §6.1 lets a
 * board fact into the herd's slot only if there is a readable predicate for when it stops being
 * true, and {@link fingerprint} below is that predicate for all four.
 *
 * THE STATUS IS THE ALERT'S, NOT THE CARD'S COLUMN. It is what the marker and the digest count by
 * (notify-content.ts, notifications.ts), so it is decided here, per fact, and never derived from
 * whatever column the card happens to be sitting in when the alert fires.
 *
 * Exported for the test, like `tell` — together they are the whole editorial judgement here.
 */
export function alarm(e: BoardEvent): { status: NotifiableStatus; subtitle: string } | null {
  // B1 — the card's pane is gone from the snapshot. No pane transition can report this: the pane is
  // what disappeared. `reconcile()` writes it (cards.ts), and a restarted herdr writes it for the
  // whole board in one tick — which the herd's coalescing slot absorbs into one notification.
  if (e.type === "card.status" && str(e.payload, "to") === "orphaned") {
    return { status: "stalled", subtitle: "its agent's pane is gone — relaunch from the last handoff" };
  }
  // B12 — the card entered `review` and NO PANE said so: a status posted by hand, a review asked for
  // again. The exact complement of N4, which is §4.3's last open case: same `Review` marker, same tap
  // to the card, other trigger — which is why the status here is `done` and not `stalled`. It rides
  // the `done` preference a finished pane rides, because the operator's question is "do I want to be
  // told there is something to read", not "which code path told me" (notify-prefs.ts).
  //
  // AND TEST 3 OF §6.1 IS THE WHOLE SUBTLETY: a fact a pane already tells must not tell it twice. The
  // reason `reconcile()` stamps is that provenance (cards.ts) — `agent done` IS the transition N4
  // notified, and a container deriving `review` from a child would make two alerts out of one landing
  // (§4.3 again). A payload with no reason at all stays silent too: "can't tell" has to fall on the
  // side of not buzzing twice.
  if (e.type === "card.status" && str(e.payload, "to") === "review") {
    const reason = str(e.payload, "reason");
    if (!reason || reason === paneReason("done") || reason === DERIVED_REASON) return null;
    return { status: "done", subtitle: "moved to review — no session finished it" };
  }
  // B5 — the handoff never landed, so the card keeps a session whose agent is out of context and
  // has no successor. THE ONE FAILURE OF THE BOARD NOTHING ELSE REPORTS TODAY: the handoff runs off
  // the poll (handoff.ts), so its failure has no HTTP response to surface in and no pane to signal.
  if (e.type === "handoff.expired") {
    return { status: "stalled", subtitle: "handoff never landed — the agent wrote no note" };
  }
  if (e.type === "handoff.failed") {
    const error = str(e.payload, "error");
    return { status: "stalled", subtitle: oneLine(error ? `handoff failed: ${error}` : "handoff failed") };
  }
  // ADR 0017, *How a run ends* — the coordinator gave up on a member and hands it to the operator.
  // Test 3 holds: a halt is the LEAD's verdict, never a pane's state. A worker gone `blocked` halts
  // nothing (run.ts leaves a question to the operator, as today) — its pane already says it.
  if (e.type === "run.halted") {
    const reason = str(e.payload, "reason");
    return { status: "blocked", subtitle: oneLine(reason ? `run halted: ${reason}` : "run halted") };
  }
  return null;
}

/**
 * B4 — whether this entry FREED somebody: a card reaching `done` or `archived` lifts the gate on
 * whatever was waiting for it (`dependsOn`, the gate at cards.ts's `startCard`).
 *
 * Alone of everything in this file it does not describe the card the event is about, so it cannot
 * return a subtitle the way {@link alarm} does: the fact belongs to the SUCCESSORS, which only a
 * query knows ({@link BoardNotifySource.dependentsOf}). That query is the only cost this fact adds
 * over the tailer, and it is paid on a `done`/`archived` and nowhere else (§6.3).
 *
 * AND IT STILL STARTS NOTHING. The gate stays a gate; this is the notification that you may now
 * open it yourself — which is why its marker is `Ready` and its preference ships off (§6.3, note
 * de priorité sur B4).
 */
export function unblocks(e: BoardEvent): boolean {
  if (e.type !== "card.status") return false;
  const to = str(e.payload, "to");
  return to === "done" || to === "archived";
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

/** The columns a card can sit in and still be waiting to be started — the successors this says
 *  anything about, and the exact set its retraction predicate watches it leave. */
const UNSTARTED = new Set(["backlog", "ready"]);

/** The corner of `BoardDb` this needs — enough to keep the test from standing up a database. */
export interface BoardNotifySource {
  lastEventId(): number;
  eventsAfter(after: number): BoardEvent[];
  getCard(id: string): { id: string; title: string; status: string; repoPath: string | null; runId?: string | null; held?: { lastTouch: number } | null } | null;
  /** The cards waiting on this one, for B4 ({@link unblocks}) — one unindexed scan, on a `done`. */
  dependentsOf(id: string): { id: string; title: string; status: string; repoPath: string | null; runId?: string | null }[];
  /** For B4: a successor in a launched, unfinished lot is the lot's to start, not the operator's. */
  getRun(id: string): { launchedAt: number | null } | null;
  runFinished(id: string): boolean;
  /** The card's live session, for {@link fingerprint} — two indexed reads per armed alert per tick,
   *  of which there are normally none. */
  openSessionFor(id: string): { id: string; handoffRequestedAt: number | null } | null;
  /** A run's cards, for `run.finished` — read on the finish and per tick while its alert is armed. */
  runMembers(runId: string): { id: string; title: string; status: string; repoPath: string | null }[];
  /** An objective, for its checkpoint's retraction predicate (goal-mode.ts). */
  getGoal?(id: string): { status: string; updatedAt: number } | null;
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
/** A run's key — `run.finished` is about the set, not one card, so it holds its own place in the slot. */
const runKey = (runId: string): string => `run:${runId}`;
/** An agent's note — one per pane, so a newer note replaces the older in the slot. */
const noteKey = (paneId: string): string => `note:${paneId}`;
/** The copilot is one for the whole board, so is its alert. */
const COPILOT_KEY = "copilot";
/** The lost-terminals recap — one for the whole herd. */
const RESUMED_KEY = "resumed";
/** A checkpoint's reason, as the push says it. */
const GOAL_LABEL: Record<string, string> = {
  half: "Objectif : moitié du budget",
  spent: "Objectif : budget atteint, à toi",
  claimed: "Objectif déclaré atteint, à valider",
};
/** A note's `kind` → the alert status, hence its marker: `Note`, `Needs you`, `Done`/`Review`. */
const NOTE_STATUS: Record<string, NotifiableStatus> = { note: "note", question: "blocked", done: "done" };

/**
 * How the card reads RIGHT NOW, as one comparable string — and the retraction predicate of all four
 * facts above. Deliberately ONE predicate rather than one per fact: §6.1 asks each fact to say when
 * it stops being true, and all four answer the same way. **The alert holds while the card still reads
 * exactly as the fact left it** — same column, same session, same handoff state.
 *
 *   • B1 retracts when the card leaves `orphaned`: relaunched, archived, or moved by hand.
 *   • B5 retracts when the card gets a new session (the handoff landed after all, or the operator
 *     restarted it), when a fresh handoff is requested, or when the card leaves the live columns.
 *   • B12 retracts when the card leaves `review` — read and filed, restarted, or moved back by hand.
 *   • B4 retracts when the card STARTS — a start moves its column and opens a session, so either
 *     half of this catches it — and when it leaves `backlog`/`ready` any other way. Being dragged
 *     `backlog` → `ready` by hand retracts too, and that is the right answer rather than a near
 *     miss: somebody had the card in front of them.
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
 * `run.finished`'s retraction predicate: every member's column, as one string. The run is finished
 * while its cards stay exactly as filed; the operator archiving one (they looked), reopening one, or
 * deleting one retracts it. Null once the run has no card left.
 */
function runFingerprint(db: BoardNotifySource, runId: string): string | null {
  const members = db.runMembers(runId);
  return members.length ? members.map((c) => `${c.id}:${c.status}`).join(",") : null;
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
        if (this.alerts) this.note(e);
        continue;
      }
      if (e.type === "goal.checkpoint") {
        if (this.alerts) this.checkpoint(e);
        continue;
      }
      if (e.type === RESUMED_EVENT) {
        if (this.alerts) this.resumed(e);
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
      if (e.type === "card.held_reminder") {
        if (this.alerts && e.cardId) this.heldReminder(e.cardId, e.payload);
        continue;
      }
      const said = tell(e);
      const alarmed = this.alerts ? alarm(e) : null;
      const freed = this.alerts ? unblocks(e) : false;
      // The one fact here about no card: the coordinator journals it with a null card id (run.ts).
      if (this.alerts && e.type === "run.finished") {
        const runId = str(e.payload, "runId");
        if (runId) this.finished(runId);
        continue;
      }
      // The card is read only for a fact worth something — the other thirty types cost no query.
      if ((!said && !alarmed && !freed) || !e.cardId) continue;
      // The card as it reads NOW, not as the event left it: both surfaces compose their sentence
      // from the same `cardTitle`/`cardStatus` a pane alert carries (notify-content.ts), and a card
      // deleted since simply has no story left to tell.
      const card = this.db.getCard(e.cardId);
      if (!card) continue;
      // B2 on a lot's card: the lead judges it, the copilot's opinion is not the operator's (§6.3).
      if (said && !(e.type === "review.created" && card.runId)) {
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
      if (alarmed) this.raise(card, alarmed.status, alarmed.subtitle);
      // B4, and the only fact here whose alert is NOT about the card the event names: the event is
      // the predecessor finishing, the news belongs to whoever it was blocking. A successor already
      // past `backlog`/`ready` is a card somebody started by hand before its gate lifted — nothing
      // opened for it, so it is not told.
      if (freed) {
        for (const next of this.db.dependentsOf(card.id)) {
          if (!UNSTARTED.has(next.status) || this.lotStarts(next.runId)) continue;
          this.raise(next, "ready", oneLine(`“${card.title}” is ${card.status} — this one can start`));
        }
      }
    }
    if (this.alerts) this.copilotStalled();
    this.sweep();
  }

  /**
   * An agent's note (`POST /api/board/notify`). Test 3 holds — no pane state says "look at this"
   * while the agent is still working — but the card's fingerprint is not its predicate: an agent
   * reporting as it goes never moves its card (ADR 0019). Either kind retracts once its pane is
   * gone or its bell entry was read or dismissed. A TEMPORARY note (the default) also retracts when
   * the pane changes status or after {@link NOTE_TTL_MS}; a PERSISTENT one waits for the first two.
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
      if (persistent) return "persistent";
      return this.now() > expires ? null : alive.status;
    };
    this.armed.set(noteKey(paneId), { mark: persistent ? "persistent" : pane.status, read });
    this.alerts!.arm(noteKey(paneId), {
      cwd,
      workspaceLabel: pane.workspaceLabel,
      status,
      ...(card ? { cardId: card.id, cardTitle: card.title, cardStatus: card.status } : {}),
      subtitle,
    });
  }

  /**
   * Lost terminals classified after a restart (resume-lost.ts): ONE recap in the herd's slot, keyed
   * so a later pass replaces it. Test 3 holds — a lost terminal is a shell, it signals nothing. It
   * retracts by itself after {@link NOTE_TTL_MS}: a story of what the board did, true only for a while.
   */
  private resumed(e: BoardEvent): void {
    const line = str(e.payload, "line");
    if (!line) return;
    const expires = this.now() + NOTE_TTL_MS;
    const read = () => (this.now() > expires ? null : "recap");
    this.armed.set(RESUMED_KEY, { mark: "recap", read });
    this.alerts!.arm(RESUMED_KEY, { cwd: "", status: "note", subtitle: oneLine(line) });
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
      subtitle: `copilot not answering — ${COPILOT_DOWN_AFTER} reviews in a row timed out; check its pane`,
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
    const summary = str(e.payload, "summary") ?? "";
    if (!goalId || !reason || reason === "decision" || !this.db.getGoal) return;
    const read = () => {
      const g = this.db.getGoal!(goalId);
      return g ? `${g.status}|${g.updatedAt}` : null;
    };
    const mark = read();
    if (mark === null) return;
    this.armed.set(`goal:${goalId}`, { mark, read });
    this.alerts!.arm(`goal:${goalId}`, {
      cwd: str(e.payload, "repoPath") ?? "",
      status: reason === "half" ? "note" : reason === "spent" ? "blocked" : "done",
      subtitle: oneLine(`${GOAL_LABEL[reason] ?? "Objectif"} — ${summary}`),
    });
  }

  /**
   * ADR 0058: a card « en main » for an hour with no message from the operator. Test 3 holds — no pane
   * says "you took this and left". Its own key, so it never displaces the card's other alert. It retracts
   * when the card is given back (or expires: `held` absent) or the operator writes again (`lastTouch` moved).
   */
  private heldReminder(cardId: string, payload: unknown): void {
    const read = () => {
      const held = this.db.getCard(cardId)?.held;
      return held ? String(held.lastTouch) : null;
    };
    const mark = read();
    const card = this.db.getCard(cardId);
    if (!card || mark === null || mark !== String((payload as { lastTouch?: unknown } | null)?.lastTouch)) return;
    this.armed.set(`held:${cardId}`, { mark, read });
    this.alerts!.arm(`held:${cardId}`, {
      cwd: card.repoPath ?? "",
      status: "note",
      cardId: card.id,
      cardTitle: card.title,
      cardStatus: card.status,
      subtitle: "En main depuis 1 h, rendu au lead dans 1 h",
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
      subtitle: oneLine(`${who} t'a mentionné sur « ${card.title} »`),
    });
  }

  /** {@link mention}, on a project's thread (`repo:<path>`): it retracts when a person opens that thread. */
  private projectMention(key: string, payload: unknown): void {
    const repo = key.slice("repo:".length);
    const who = mentionedBy(payload, this.db.identities?.()[repo]);
    if (!who) return;
    const since = Date.now();
    this.armed.set(`mention:${key}`, { mark: "unread", read: () => (lastReadOf(key) < since ? "unread" : null) });
    this.alerts!.arm(`mention:${key}`, { cwd: repo, status: "note", subtitle: oneLine(`${who} t'a mentionné dans la discussion du projet ${basename(repo)}`) });
  }

  /** Whether a launched lot still running will start this card itself — then B4 has nobody to tell. */
  private lotStarts(runId: string | null | undefined): boolean {
    return !!runId && !!this.db.getRun(runId)?.launchedAt && !this.db.runFinished(runId);
  }

  /** `run.finished`: a `Done` in the herd's slot, keyed on the run, tapping to its first card. */
  private finished(runId: string): void {
    const read = () => runFingerprint(this.db, runId);
    const mark = read();
    const [first] = this.db.runMembers(runId);
    if (mark === null || !first) return;
    this.armed.set(runKey(runId), { mark, read });
    this.alerts?.arm(runKey(runId), {
      cwd: first.repoPath ?? "",
      status: "done",
      cardId: first.id,
      cardTitle: first.title,
      cardStatus: first.status,
      subtitle: `run finished — all ${mark.split(",").length} cards filed`,
    });
  }

  private raise(
    card: { id: string; title: string; status: string; repoPath: string | null },
    status: Alert["status"],
    subtitle: string,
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
      // The column as it stands NOW — `review` is what turns the marker into `Review` and the tap
      // into a card deep-link, exactly as it does for a pane alert (notify-content.ts).
      cardStatus: card.status,
      subtitle,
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
