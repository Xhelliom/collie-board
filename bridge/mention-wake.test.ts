import { describe, expect, test } from "bun:test";
import type { Comment } from "./comments.ts";
import { mentionDelivery, mentionDue, mentionNotice } from "./mention-wake.ts";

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

test("the notice points at the thread, never quotes it", () => {
  expect(mentionNotice("abc", "bob")).toContain("GET /api/cards/abc/comments");
});
