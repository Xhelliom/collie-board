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
import { promptAndConfirm } from "./cards.ts";

export const MENTION_TOLD_EVENT = "card.mention_told";
const SCAN_MS = 5_000;

export interface MentionTold {
  /** The newest comment id the notice covered. */
  upTo: number;
  /** Every `@agent` it covered came from an agent — the loop guard's memory. */
  agentOnly: boolean;
}
export interface MentionDue extends MentionTold {
  from: string;
}

/**
 * The notice owed, or null. Anti-loop: an agent wakes an agent only by an explicit `@agent`, and two
 * agent-only notices in a row on one card need a person's comment between them — so two agents
 * mentioning each other stop after one round trip. Pure.
 */
export function mentionDue(comments: Comment[], told: MentionTold | null): MentionDue | null {
  const fresh = comments.filter((c) => c.id > (told?.upTo ?? 0));
  const calls = fresh.filter((c) => c.mentions.some((m) => m.toLowerCase() === "agent"));
  if (!calls.length) return null;
  const agentOnly = calls.every((c) => c.as !== "person");
  if (agentOnly && told?.agentOnly && !fresh.some((c) => c.as === "person")) return null;
  const last = calls.reduce((a, b) => (b.id > a.id ? b : a));
  return { upTo: Math.max(...fresh.map((c) => c.id)), agentOnly, from: last.by ?? (last.as === "person" ? "quelqu'un" : last.as) };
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
  return `[fil] ${from} t'a mentionné — lis le fil : GET /api/cards/${cardId}/comments · réponds-y : POST /api/cards/${cardId}/comments {"text":"…"}`;
}

type Db = Pick<BoardDb, "listEventsOf" | "recordEvent">;

/** The card's thread and its last notice, out of the journal. */
export function mentionOwed(db: Db, cardId: string): MentionDue | null {
  const events = db.listEventsOf(cardId, [COMMENT_EVENT, MENTION_TOLD_EVENT]);
  const told = events.filter((e) => e.type === MENTION_TOLD_EVENT).at(-1)?.payload as MentionTold | undefined;
  return mentionDue(threadOf(events.filter((e) => e.type === COMMENT_EVENT)), told ?? null);
}

export function recordMentionTold(db: Db, cardId: string, due: MentionDue): void {
  db.recordEvent(cardId, MENTION_TOLD_EVENT, { upTo: due.upTo, agentOnly: due.agentOnly } satisfies MentionTold);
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
      if (!paneId || this.inFlight.has(cardId)) continue;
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
  }
}
