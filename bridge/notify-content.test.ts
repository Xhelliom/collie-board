import { describe, expect, test } from "bun:test";

import { asksNothing, notifyCardId, notifyContent, repoOf, summaryContent, updateContent, type NotifySubject } from "./notify-content.ts";

// The push's whole sentence (docs/dev/notifications-refonte-2026-12.md §5): « project · what
// happened » over the gesture expected, or nothing — in the app's two languages.

const CWD = "/home/you/.herdr/worktrees/collie-board/board/ship-it";
const CARD = { status: "done", paneId: "p1", cwd: CWD, cardId: "c1", cardTitle: "Ship 0.86" } as const;
const HAND = { status: "done", paneId: "p2", cwd: "/home/you/git/elber" } as const;
const fr = (a: NotifySubject, subtitle: string | null = null) => notifyContent(a, subtitle, "fr");
const en = (a: NotifySubject, subtitle: string | null = null) => notifyContent(a, subtitle, "en");

describe("repoOf", () => {
  test("takes the segment under `worktrees`, else the last one", () => {
    expect(repoOf(CWD)).toBe("collie-board");
    expect(repoOf("/home/you/git/elber/")).toBe("elber");
  });
});

describe("notifyContent: project · fact, then the gesture", () => {
  test("a blocked agent", () => {
    expect(fr({ ...CARD, status: "blocked" })).toEqual({ title: "collie-board · agent bloqué", body: "Répondre « Ship 0.86 »" });
    expect(en({ ...CARD, status: "blocked" })).toEqual({ title: "collie-board · agent blocked", body: "Reply “Ship 0.86”" });
    expect(fr({ ...HAND, status: "blocked" }).body).toBe("Répondre à l'agent");
    // The copilot's rephrase of the question, then the card.
    expect(fr({ ...CARD, status: "blocked" }, "Quelle clé d'API ?").body).toBe("Quelle clé d'API ? · Ship 0.86");
  });

  test("a finished agent names its card, or says nothing", () => {
    expect(fr({ ...CARD, cardStatus: "review" })).toEqual({ title: "collie-board · carte prête à relire", body: "Ship 0.86" });
    expect(en(HAND)).toEqual({ title: "elber · agent finished", body: "" });
  });

  test("the board's facts", () => {
    const board = { status: "stalled", cwd: "/src/app", cardId: "c1", cardTitle: "Ship it" } as const;
    expect(fr(board)).toEqual({ title: "app · carte arrêtée", body: "Relancer « Ship it »" });
    expect(fr({ ...board, status: "blocked", fact: { kind: "lotHalted", cause: "dirty" } })).toEqual({
      title: "app · lot arrêté",
      body: "Modifications non commitées : commiter puis Reprendre « Ship it »",
    });
    expect(fr({ ...board, status: "done", fact: { kind: "lotDone", cards: 3 } })).toEqual({ title: "app · lot terminé : 3 cartes", body: "" });
    expect(fr({ status: "stalled", cwd: "", fact: { kind: "copilotDown" } })).toEqual({ title: "Copilote · ne répond plus", body: "Ouvrir son terminal" });
    expect(fr({ status: "blocked", cwd: "/src/app", fact: { kind: "goal", reason: "spent", recipes: 50 } })).toEqual({
      title: "app · budget de l'objectif atteint",
      body: "Valider ou rallonger — 50 recettes à tester",
    });
    expect(fr({ ...board, status: "note", fact: { kind: "mention", who: "Alice" } })).toEqual({ title: "app · Alice t'a mentionné", body: "Ship it" });
    expect(fr({ ...board, status: "blocked", fact: { kind: "question" } }, "On garde l'API v1 ?")).toEqual({ title: "app · question", body: "On garde l'API v1 ?" });
    expect(en({ ...board, status: "blocked", fact: { kind: "peerBlocked", peer: "pc" } })).toEqual({ title: "app · agent blocked on pc", body: "Ship it" });
    expect(fr({ status: "note", cwd: "", fact: { kind: "resumed", agents: 2 } }).title).toBe("Herdwise · 2 agents repris");
  });

  test("the subject is never empty, even with no project", () => {
    expect(en({ status: "note", cwd: "" }).title).toBe("Herdwise · note");
  });

  test("a non-primary session opens the body", () => {
    expect(en({ ...CARD, session: "side" }).body).toBe("side · Ship 0.86");
  });

  test("an update asks nothing from the lock screen", () => {
    expect(updateContent("1.2.3", "fr")).toEqual({ title: "Herdwise · version 1.2.3 disponible", body: "" });
  });
});

describe("summaryContent", () => {
  test("counts what is waiting and lists one line per alert, most urgent first", () => {
    const alerts: NotifySubject[] = [
      { status: "done", cwd: "/src/collie-board", fact: { kind: "lotDone", cards: 3 } },
      { status: "blocked", cwd: "/src/CrewDesign", fact: { kind: "question" } },
    ];
    expect(summaryContent(alerts, "fr")).toEqual({ title: "2 choses à faire", body: "CrewDesign : question\ncollie-board : lot terminé : 3 cartes" });
    expect(summaryContent(alerts, "en").title).toBe("2 things to do");
  });

  test("a long list ends on how many more", () => {
    const body = summaryContent(Array.from({ length: 11 }, () => HAND), "en").body.split("\n");
    expect(body).toHaveLength(9);
    expect(body.at(-1)).toBe("+3");
  });
});

test("asksNothing: reports leave the slot, demands stay", () => {
  expect(asksNothing(HAND)).toBe(true);
  expect(asksNothing({ ...CARD, status: "note" })).toBe(true);
  expect(asksNothing({ ...CARD, fact: { kind: "lotDone", cards: 1 } })).toBe(true);
  expect(asksNothing({ ...CARD, cardStatus: "review" })).toBe(false);
  expect(asksNothing({ ...CARD, status: "blocked" })).toBe(false);
  expect(asksNothing({ ...CARD, status: "note", fact: { kind: "mention", who: "A" } })).toBe(false);
  expect(asksNothing({ ...CARD, fact: { kind: "goal", reason: "claimed" } })).toBe(false);
});

// N9's whole point: the three surfaces share ONE composition. They can't share an import — the web
// app builds from its own source tree — so they share a byte-identical copy, and this is what keeps
// the copy honest. If it fails: edit one file, `cp` it over the other.
test("the web mirror is byte-identical to this one", async () => {
  const here = await Bun.file(new URL("./notify-content.ts", import.meta.url)).text();
  const there = await Bun.file(new URL("../web/src/lib/notify-content.ts", import.meta.url)).text();
  expect(there).toBe(here);
});

test("the tap goes to the card for a card to read, or when there is no pane", () => {
  expect(notifyCardId({ ...CARD, cardStatus: "review" })).toBe("c1");
  expect(notifyCardId({ ...CARD, cardStatus: "done" })).toBeUndefined();
  expect(notifyCardId({ status: "stalled", cwd: CWD, cardId: "c1" })).toBe("c1");
});
