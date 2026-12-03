import { describe, expect, test } from "bun:test";

import { notifyCategory } from "./notify-category.ts";
import type { NotifySubject } from "./notify-content.ts";
import { NotifyLog } from "./notify-log.ts";

const of = (a: Partial<NotifySubject>) => notifyCategory({ status: "done", cwd: "/r", ...a });
const lot = { kind: "lotDone" as const, cards: 2 };

describe("notifyCategory, by source", () => {
  test("something asked of the operator is todo", () => {
    expect(of({ status: "blocked", paneId: "p" })).toBe("todo");
    expect(of({ status: "blocked", fact: { kind: "question" } })).toBe("todo");
    expect(of({ status: "note", fact: { kind: "mention", who: "A" } })).toBe("todo");
    expect(of({ status: "stalled" })).toBe("todo");
    expect(of({ status: "blocked", fact: { ...lot, blocked: [{ cause: "gate", title: "t" }] } })).toBe("todo");
    expect(of({ status: "blocked", fact: { kind: "manualMerge", refused: false } })).toBe("todo");
    expect(of({ cardStatus: "review", cardId: "c" })).toBe("todo");
    expect(of({ fact: { kind: "goal", reason: "claimed" } })).toBe("todo");
  });
  test("finished work is shipped", () => {
    expect(of({ fact: { ...lot, prs: [1], recipes: 3 } })).toBe("shipped");
    expect(of({ fact: { kind: "noteDone" } })).toBe("shipped");
    expect(of({ paneId: "p" })).toBe("shipped");
  });
  test("the rest is info", () => {
    expect(of({ status: "note", fact: { kind: "note" } })).toBe("info");
    expect(of({ status: "note", fact: { kind: "resumed", agents: 1 } })).toBe("info");
    expect(of({ status: "note", fact: { kind: "goal", reason: "half" } })).toBe("info");
    expect(of({ fact: { kind: "released" } })).toBe("info");
  });
  test("the log stamps it on every entry", () => {
    const log = new NotifyLog(() => 0);
    log.add({ cwd: "/r", status: "blocked", pushed: false });
    expect(log.recent()[0]?.category).toBe("todo");
  });
});
