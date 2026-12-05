// `@agent` in a card's thread wakes the card's agent with a short notice — never the comment's text:
// it reads the thread itself and answers there. Only the pair running the card's session tells it
// (the journal brings the comment from any pair). Never takes the card in hand; a card in hand waits
// for it to be given back; no agent running → the notice rides the next start's brief.
// What was told is read from the journal (`card.mention_told {upTo, agentOnly}`), so a restart neither
// repeats nor loses one. Hung off engine.onUpdate, throttled here: no timer of its own.

import type { BoardDb } from "./db.ts";
import type { Mux } from "./mux/mux.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { COMMENT_EVENT, threadOf, type Comment } from "./comments.ts";
import type { PersonName } from "./people.ts";
import { promptAndConfirm } from "./cards.ts";
import { PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import { findOrchestrator } from "./orchestrator.ts";

export const MENTION_TOLD_EVENT = "card.mention_told";
/** `@orchestrateur` in a project's thread: same marker, under `repo:<path>` — never journaled (no card behind the key). */
export const PROJECT_MENTION_TOLD_EVENT = "project.mention_told";
const SCAN_MS = 5_000;

/**
 * Cards whose start (or pipeline step) has not typed its first prompt yet: the session is open before
 * the agent is, so an `idle` there must not get the notice as its first prompt. In memory — a bridge
 * restart ends an in-flight start too. Cleared whatever the outcome: a failed prompt leaves the notice owed.
 */
const launching = new Set<string>();

export async function whileLaunching<T>(cardId: string, run: () => Promise<T>): Promise<T> {
  launching.add(cardId);
  try {
    return await run();
  } finally {
    launching.delete(cardId);
  }
}

export function isLaunching(cardId: string): boolean {
  return launching.has(cardId);
}

export interface MentionTold {
  /** The newest comment id the notice covered. */
  upTo: number;
  /** Every `@agent` it covered came from an agent — the loop guard's memory. */
  agentOnly: boolean;
}
export interface MentionDue extends MentionTold {
  from: string;
}

/** A person, for the loop guard: written from the app. A POST with no `Origin` (curl, a script, an agent that forgot `x-herdwise-pane`) is not. */
const byPerson = (c: Comment) => c.as === "person" && !c.scripted;

/** Who wrote it, as the notice says: a person by profile name, else the orchestrator or the card's agent. */
export function authorLabel(c: Comment, names: Record<string, PersonName> = {}): string {
  if (c.as === "orchestrator") return "l'orchestrateur";
  if (c.as === "agent") return c.agentTitle ? `l'agent de « ${c.agentTitle} »` : "un agent";
  return c.by ? (names[c.by]?.name ?? c.by) : "quelqu'un";
}

/**
 * The notice owed, or null. Anti-loop: an agent wakes an agent only by an explicit `@agent`, and two
 * agent-only notices in a row on one card need a person's comment between them — so two agents
 * mentioning each other stop after one round trip. Its own author is never woken: the orchestrator
 * by its `@orchestrateur`, the card's agent (`self`) by its `@agent`. Pure.
 */
export function mentionDue(comments: Comment[], told: MentionTold | null, handle = "agent", names: Record<string, PersonName> = {}, self?: string): MentionDue | null {
  const fresh = comments.filter((c) => c.id > (told?.upTo ?? 0));
  const ownAuthor = (c: Comment) => (handle === "orchestrateur" ? c.as === "orchestrator" : !!self && c.as === "agent" && c.agentCard === self);
  const calls = fresh.filter((c) => !ownAuthor(c) && c.mentions.some((m) => m.toLowerCase() === handle));
  if (!calls.length) return null;
  const agentOnly = calls.every((c) => !byPerson(c));
  if (agentOnly && told?.agentOnly && !fresh.some(byPerson)) return null;
  const last = calls.reduce((a, b) => (b.id > a.id ? b : a));
  return { upTo: Math.max(...fresh.map((c) => c.id)), agentOnly, from: authorLabel(last, names) };
}

/**
 * Where a due notice goes: typed now, held back, or left for the next start's brief. At most one per
 * agent turn: it is typed only to an agent at rest, and the turn it starts must end first. Pure.
 */
export function mentionDelivery(where: { open: boolean; held: boolean; status?: string }): "send" | "wait" | "brief" {
  if (!where.open) return "brief";
  if (where.held) return "wait";
  return where.status === "idle" || where.status === "done" ? "send" : "wait";
}

export function mentionNotice(cardId: string, from: string): string {
  // The header is what marks the answer `agent` — without it the loop guard would read a person.
  return `[fil] ${from} t'a mentionné — lis le fil : GET /api/cards/${cardId}/comments · réponds-y : POST /api/cards/${cardId}/comments -H "x-herdwise-pane: \${HERDR_PANE_ID:-\$HC_TERMINAL_ID}" {"text":"…"}`;
}

type Db = Pick<BoardDb, "listEventsOf" | "recordEvent" | "getCard" | "identities">;
const namesOf = (db: Db, repo: string | null | undefined) => (repo && db.identities()[repo]?.names) || {};

/** The card's thread and its last notice, out of the journal. */
export function mentionOwed(db: Db, cardId: string): MentionDue | null {
  const events = db.listEventsOf(cardId, [COMMENT_EVENT, MENTION_TOLD_EVENT]);
  const told = events.filter((e) => e.type === MENTION_TOLD_EVENT).at(-1)?.payload as MentionTold | undefined;
  return mentionDue(threadOf(events.filter((e) => e.type === COMMENT_EVENT)), told ?? null, "agent", namesOf(db, db.getCard(cardId)?.repoPath), cardId);
}

export function recordMentionTold(db: Db, cardId: string, due: MentionDue): void {
  db.recordEvent(cardId, MENTION_TOLD_EVENT, { upTo: due.upTo, agentOnly: due.agentOnly } satisfies MentionTold);
}

export function projectMentionNotice(repoPath: string, from: string): string {
  const url = `/api/project/comments?repo=${encodeURIComponent(repoPath)}`;
  return `[fil projet] ${from} t'a mentionné — lis le fil : GET ${url} · réponds-y : POST ${url} -H "x-herdwise-pane: \${HERDR_PANE_ID:-\$HC_TERMINAL_ID}" {"text":"…"}`;
}

/** `@orchestrateur` owed in the repo's project thread, out of the journal. */
export function projectMentionOwed(db: Db, repoPath: string): MentionDue | null {
  const key = projectThreadKey(repoPath);
  const events = db.listEventsOf(key, [PROJECT_COMMENT_EVENT, PROJECT_MENTION_TOLD_EVENT]);
  const told = events.filter((e) => e.type === PROJECT_MENTION_TOLD_EVENT).at(-1)?.payload as MentionTold | undefined;
  return mentionDue(threadOf(events.filter((e) => e.type === PROJECT_COMMENT_EVENT)), told ?? null, "orchestrateur", namesOf(db, repoPath));
}

export function recordProjectMentionTold(db: Db, repoPath: string, due: MentionDue): void {
  db.recordEvent(projectThreadKey(repoPath), PROJECT_MENTION_TOLD_EVENT, { upTo: due.upTo, agentOnly: due.agentOnly } satisfies MentionTold);
}

export class MentionWaker {
  private lastScan = -Infinity;
  /** Cards whose notice is being typed: a slow confirmation is not sent twice. */
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly db: BoardDb,
    private readonly herdr: Mux,
    private readonly now: () => number = Date.now,
    private readonly confirm: (herdr: Mux, paneId: string, text: string) => Promise<boolean> = promptAndConfirm,
  ) {}

  update(snap: EngineSnapshot): void {
    if (snap.bridge === "disconnected") return;
    const now = this.now();
    if (now - this.lastScan < SCAN_MS) return;
    this.lastScan = now;
    for (const session of this.db.listOpenSessions()) {
      const { cardId, paneId } = session;
      if (!paneId || this.inFlight.has(cardId) || launching.has(cardId)) continue;
      const due = mentionOwed(this.db, cardId);
      if (!due) continue;
      const status = snap.agents.find((a) => a.paneId === paneId)?.status;
      if (mentionDelivery({ open: true, held: !!this.db.getCard(cardId)?.held, status }) !== "send") continue;
      this.inFlight.add(cardId);
      void this.confirm(this.herdr, paneId, mentionNotice(cardId, due.from))
        .then((ok) => ok && recordMentionTold(this.db, cardId, due))
        .catch((err) => console.warn(`[board] mention notice failed: ${(err as Error).message}`))
        .finally(() => this.inFlight.delete(cardId));
    }
    // `@orchestrateur`: told to this machine's live orchestrator of the repo, at rest; none → its next start's prompt (orchestrator.ts).
    for (const repoPath of this.db.projectThreads()) {
      const key = projectThreadKey(repoPath);
      const paneId = findOrchestrator(snap, repoPath);
      if (!paneId || this.inFlight.has(key) || launching.has(key)) continue;
      const due = projectMentionOwed(this.db, repoPath);
      if (!due) continue;
      const status = snap.agents.find((a) => a.paneId === paneId)?.status;
      if (mentionDelivery({ open: true, held: false, status }) !== "send") continue;
      this.inFlight.add(key);
      void this.confirm(this.herdr, paneId, projectMentionNotice(repoPath, due.from))
        .then((ok) => ok && recordProjectMentionTold(this.db, repoPath, due))
        .catch((err) => console.warn(`[board] project mention notice failed: ${(err as Error).message}`))
        .finally(() => this.inFlight.delete(key));
    }
  }
}
