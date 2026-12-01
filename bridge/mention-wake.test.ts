import { describe, expect, test } from "bun:test";
import type { Comment } from "./comments.ts";
import { COMMENT_EVENT } from "./comments.ts";
import { BoardDb } from "./db.ts";
import { MentionWaker, isLaunching, mentionDelivery, mentionDue, mentionNotice, mentionOwed, whileLaunching } from "./mention-wake.ts";

const c = (id: number, as: Comment["as"], text: string, by: string | null = "alice@x.io"): Comment => ({
  id,
  ts: id,
  by,
  as,
  text,
  mentions: text.includes("@agent") ? ["agent"] : [],
});

describe("mentionDue", () => {
  test("@agent from a person is owed once, covering the newest comment", () => {
    const thread = [c(1, "person", "hello"), c(2, "person", "@agent regarde"), c(3, "person", "merci")];
    expect(mentionDue(thread, null)).toEqual({ upTo: 3, agentOnly: false, from: "alice@x.io" });
    expect(mentionDue(thread, { upTo: 3, agentOnly: false })).toBeNull();
  });

  test("no @agent, nothing owed", () => {
    expect(mentionDue([c(1, "person", "hello @bob")], null)).toBeNull();
  });

  test("two agents mentioning each other stop after one round trip", () => {
    const first = [c(1, "agent", "@agent à toi", null)];
    expect(mentionDue(first, null)?.agentOnly).toBe(true);
    const again = [...first, c(2, "agent", "@agent encore", null)];
    expect(mentionDue(again, { upTo: 1, agentOnly: true })).toBeNull();
  });

  test("a person's comment between them lets the agent's @agent through", () => {
    const thread = [c(1, "agent", "@agent", null), c(2, "person", "ok"), c(3, "agent", "@agent", null)];
    expect(mentionDue(thread, { upTo: 1, agentOnly: true })?.upTo).toBe(3);
  });
});

test("an agent that answered without its header (scripted) does not rearm the guard", () => {
  const thread = [c(1, "agent", "@agent", null), { ...c(2, "person", "@agent à toi"), scripted: true as const }];
  expect(mentionDue(thread, { upTo: 1, agentOnly: true })).toBeNull();
});

describe("mentionDelivery", () => {
  test("an agent at rest is told now", () => {
    expect(mentionDelivery({ open: true, held: false, status: "idle" })).toBe("send");
    expect(mentionDelivery({ open: true, held: false, status: "done" })).toBe("send");
  });
  test("a card in hand waits for it to be given back", () => {
    expect(mentionDelivery({ open: true, held: true, status: "idle" })).toBe("wait");
  });
  test("one notice per turn: a working agent waits for its turn to end", () => {
    expect(mentionDelivery({ open: true, held: false, status: "working" })).toBe("wait");
    expect(mentionDelivery({ open: true, held: false })).toBe("wait");
  });
  test("no agent running: the next start's brief", () => {
    expect(mentionDelivery({ open: false, held: false })).toBe("brief");
  });
});

test("the notice points at the thread, never quotes it, and gives the header that marks the answer agent", () => {
  const notice = mentionNotice("abc", "bob");
  expect(notice).toContain("GET /api/cards/abc/comments");
  expect(notice).toContain('-H "x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}"');
});

describe("MentionWaker", () => {
  const setup = () => {
    let t = 1_000;
    const db = new BoardDb(":memory:", () => t++);
    const card = db.createCard({ title: "c" });
    db.openSession({ cardId: card.id, paneId: "p1" });
    db.recordEvent(card.id, COMMENT_EVENT, { by: "bob", as: "person", text: "@agent", mentions: ["agent"] });
    const sent: string[] = [];
    let now = 0;
    const waker = new MentionWaker(db, {} as never, () => (now += 10_000), async (_h, pane, text) => (sent.push(`${pane}:${text}`), true));
    const snap = (status: string) => ({ bridge: "connected", agents: [{ paneId: "p1", status }] }) as never;
    return { db, card, sent, waker, snap };
  };

  test("keeps out of a card whose start has not typed its first prompt, then tells it once", async () => {
    const { db, card, sent, waker, snap } = setup();
    let release!: () => void;
    const start = whileLaunching(card.id, () => new Promise<void>((r) => (release = r)));
    waker.update(snap("idle"));
    expect(sent).toEqual([]);
    release();
    await start;
    expect(isLaunching(card.id)).toBe(false);
    waker.update(snap("idle"));
    await Bun.sleep(0);
    expect(sent).toHaveLength(1);
    expect(mentionOwed(db, card.id)).toBeNull();
    waker.update(snap("idle"));
    expect(sent).toHaveLength(1);
  });

  test("does not write to a working agent or a card in hand", () => {
    const { db, card, sent, waker, snap } = setup();
    waker.update(snap("working"));
    db.setHeld(card.id, { by: "operator", at: 0, lastTouch: 0 });
    waker.update(snap("idle"));
    expect(sent).toEqual([]);
  });
});
