import { describe, expect, test } from "bun:test";

import {
  alarm, haltCause,
  BoardNotifier,
  type BoardAlertSink,
  type BoardNotifySource,
  copilotDown,
  COPILOT_DOWN_AFTER,
  NOTE_TTL_MS,
  tell,
} from "./board-notify.ts";
import { paneReason } from "./cards.ts";
import type { BoardEvent, Card, Run } from "./db.ts";
import { NotifyLog } from "./notify-log.ts";
import { asksNothing, notifyCardId, notifyContent } from "./notify-content.ts";
import type { Alert } from "./notifications.ts";
import type { EngineSnapshot } from "./state-engine.ts";

const event = (id: number, type: string, payload: unknown = null): BoardEvent => ({
  id,
  cardId: "c1",
  type,
  payload,
  ts: 0,
});

/** A journal held in an array, plus the two rows the retraction predicate reads — the tailer never
 *  needs more of a database than a cursor, a range, and how the card stands right now. */
function source(events: BoardEvent[], seed: Partial<Record<string, Row>> = {}) {
  const cards: Record<string, Row> = {
    c1: { title: "Ship the bell", status: "review", repoPath: "/src/collie-board", session: null, handoff: null },
    ...seed,
  };
  return {
    events,
    cards,
    lastEventId: () => events.at(-1)?.id ?? 0,
    eventsAfter: (after: number) => events.filter((e) => e.id > after),
    getCard: (id: string) => {
      const c = cards[id];
      return c ? { id, title: c.title, status: c.status, repoPath: c.repoPath, runId: c.runId ?? null } : null;
    },
    listEvents: (id: string) => events.filter((e) => e.cardId === id).reverse(),
    listOpenRuns(): Run[] {
      const over = new Set(events.filter((e) => e.type === "run.finished").map((e) => (e.payload as { runId: string }).runId));
      const ids = new Set(Object.values(cards).flatMap((c) => (c.runId && !over.has(c.runId) ? [c.runId] : [])));
      return [...ids].map((id) => ({ id, repoPath: Object.values(cards).find((c) => c.runId === id)!.repoPath }) as Run);
    },
    ownsRun: () => true,
    openSessionFor: (id: string) => {
      const c = cards[id];
      return c?.session ? { id: c.session, handoffRequestedAt: c.handoff } : null;
    },
    runMembers: (runId: string) =>
      Object.entries(cards)
        .filter(([, c]) => c.runId === runId)
        .map(([k, c]) => ({ id: k, title: c.title, status: c.status, repoPath: c.repoPath, manualChecks: c.checks ? [{ id: "s", text: "t", expected: "e" }] : [], checkVerdicts: {} }) as unknown as Card),
  } satisfies BoardNotifySource & { events: BoardEvent[]; cards: Record<string, Row> };
}

interface Row {
  title: string;
  status: string;
  repoPath: string | null;
  session: string | null;
  handoff: number | null;
  runId?: string;
  checks?: boolean;
}

/** The coordinator, reduced to what the board drives it through: an opaque key and its two verbs. */
function sink() {
  const armed = new Map<string, Alert>();
  const log: string[] = [];
  return {
    armed,
    log,
    arm: (key: string, alert: Alert) => {
      armed.set(key, alert);
      log.push(`arm ${key}`);
    },
    retract: (key: string) => {
      armed.delete(key);
      log.push(`retract ${key}`);
    },
  } satisfies BoardAlertSink & { armed: Map<string, Alert>; log: string[] };
}

describe("tell", () => {
  test("keeps a refused cleanup and an expired hold, with what happened in the subtitle", () => {
    expect(tell(event(1, "card.cleanup_failed", { stage: "worktree", error: "has uncommitted changes" }))).toEqual({
      status: "blocked",
      fact: { kind: "cleanupRefused" },
    });
    expect(tell(event(2, "card.released", { why: "expired" }))?.status).toBe("done");
  });

  test("a copilot review or a failed copilot request says nothing: the card and the stalled-copilot alert do", () => {
    expect(tell(event(1, "review.created", { verdict: "partial" }))).toBeNull();
    expect(tell(event(2, "review.created", { verdict: "drift" }))).toBeNull();
    expect(tell(event(3, "copilot.refine_failed", { instruction: "shorter" }))).toBeNull();
  });

  test("drops everything else — the filter is the fact, not the trigger", () => {
    for (const type of ["card.merged", "card.status", "session.opened", "wrapup.expired", "copilot.explained"]) {
      expect(tell(event(1, type))).toBeNull();
    }
  });

  test("survives a payload that isn't the shape it expects", () => {
    expect(tell(event(1, "card.cleanup_failed", { stage: 7 }))?.fact).toEqual({ kind: "cleanupRefused" });
  });
});

describe("BoardNotifier", () => {
  test("a restart replays nothing: the cursor starts at the newest id", () => {
    const log = new NotifyLog(() => 0);
    const db = source([event(1, "card.cleanup_failed", { stage: "branch", error: "not merged" })]);
    new BoardNotifier(db, log).update();
    expect(log.recent()).toHaveLength(0);
  });

  test("tails what lands after it, once, and reads the card as it stands now", () => {
    const log = new NotifyLog(() => 0);
    const db = source([event(1, "card.merged")]);
    const notifier = new BoardNotifier(db, log);

    db.events.push(event(2, "card.cleanup_failed", { stage: "branch", error: "not merged" }), event(3, "card.merged"));
    notifier.update();
    notifier.update();

    const entries = log.recent();
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    // No pane: that absence is what routes the bell's tap to the card (notification-bell.tsx).
    expect(entry?.paneId).toBeUndefined();
    expect(entry?.cardId).toBe("c1");
    // …and the bell renders it through the same composition a pane alert goes through.
    expect(notifyContent(entry!, null, "fr")).toEqual({
      title: "collie-board · nettoyage refusé",
      body: "Vérifier la carte « Ship the bell »",
    });
  });

  test("a fact it can't render still advances the cursor", () => {
    const log = new NotifyLog(() => 0);
    const db = source([]);
    const notifier = new BoardNotifier(db, log);

    // A card deleted since: nothing to say, and it must not be looked at again on the next tick.
    db.events.push({ ...event(1, "card.cleanup_failed", { stage: "branch", error: "not merged" }), cardId: "gone" });
    notifier.update();
    db.events.push(event(2, "card.cleanup_failed", { stage: "branch", error: "not merged" }));
    notifier.update();

    expect(log.recent()).toHaveLength(1);
    expect(log.recent()[0]?.fact).toEqual({ kind: "cleanupRefused" });
  });
});

describe("alarm", () => {
  test("keeps the facts nothing else reports, and says what to do about them", () => {
    expect(alarm(event(1, "card.status", { to: "orphaned" }))).toEqual({ status: "stalled" });
    expect(alarm(event(2, "handoff.expired", { sessionId: "s1" }))).toEqual({ status: "stalled" });
    // The raw error stays on the card.
    expect(alarm(event(3, "handoff.failed", { error: "card has no workspace" }))).toEqual({ status: "stalled" });
  });

  test("a halt is read for its gesture, never relayed as git output", () => {
    expect(haltCause("blocked outside the code: no key — operator: add it")).toBe("blocked");
    expect(haltCause("merge direct: the checkout has uncommitted changes")).toBe("dirty");
    expect(haltCause("lot merge: CONFLICT (content) in a.ts")).toBe("conflict");
    expect(haltCause("gate stuck for 20 min")).toBe("gate");
    expect(haltCause("5 rounds without the lead finding it finished")).toBe("rounds");
    expect(haltCause("no verdict from the lead 31 min after the worker landed")).toBe("lead");
    expect(haltCause("PR not merged: checks failed")).toBe("pr");
    expect(haltCause("fatal: whatever")).toBe("other");
  });

  test("a card moved to `review` by hand raises nothing: the operator made the gesture", () => {
    expect(alarm(event(1, "card.status", { to: "review", reason: "manual" }))).toBeNull();
    expect(alarm(event(2, "card.status", { to: "review", reason: paneReason("done") }))).toBeNull();
  });

  test("drops every other column move, and everything the bell already tells", () => {
    expect(alarm(event(1, "card.status", { to: "done", reason: "manual" }))).toBeNull();
    expect(alarm(event(2, "card.status", null))).toBeNull();
    expect(alarm(event(3, "handoff.completed", { to: "s2" }))).toBeNull();
    expect(alarm(event(4, "review.created", { verdict: "drift" }))).toBeNull();
    expect(alarm(event(5, "card.cleanup_failed", { stage: "worktree" }))).toBeNull();
  });
});

describe("BoardNotifier — the board's own alerts", () => {
  const orphan = (id: number) => ({ ...event(id, "card.status", { to: "orphaned" }), cardId: "c1" });

  test("an orphaned card arms a stalled alert about the CARD, not a pane", () => {
    const db = source([], { c1: { title: "Ship it", status: "orphaned", repoPath: "/src/collie-board", session: null, handoff: null } });
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);

    db.events.push(orphan(1));
    notifier.update();

    const alert = alerts.armed.get("card:c1");
    expect(alert).toBeDefined();
    // No pane — and that absence is what sends every surface's tap to the card.
    expect(alert?.paneId).toBeUndefined();
    expect(notifyCardId(alert!)).toBe("c1");
    expect(notifyContent(alert!, null, "en")).toEqual({
      title: "collie-board · card stopped",
      body: "Relaunch “Ship it”",
    });
  });

  test("it retracts the moment the card stops reading the way the fact left it", () => {
    const db = source([], { c1: { title: "Ship it", status: "orphaned", repoPath: null, session: null, handoff: null } });
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);

    db.events.push(orphan(1));
    notifier.update();
    // Still orphaned on the next tick: the alert holds, and nothing is re-sent.
    notifier.update();
    expect(alerts.log).toEqual(["arm card:c1"]);

    // Relaunched — it left `orphaned`, which is this fact's whole retraction rule.
    db.cards.c1!.status = "working";
    db.cards.c1!.session = "s2";
    notifier.update();
    expect(alerts.log).toEqual(["arm card:c1", "retract card:c1"]);
    // …and once retracted it is not swept again.
    notifier.update();
    expect(alerts.log).toHaveLength(2);
  });

  test("a failed handoff holds until a new one is asked for", () => {
    const db = source([], { c1: { title: "Long one", status: "working", repoPath: null, session: "s1", handoff: null } });
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);

    db.events.push({ ...event(1, "handoff.expired", { sessionId: "s1" }), cardId: "c1" });
    notifier.update();
    expect(alerts.armed.get("card:c1")?.status).toBe("stalled");

    // The agent keeps working in the same pane: nobody has dealt with it, so the alert stands.
    notifier.update();
    expect(alerts.armed.has("card:c1")).toBe(true);

    // A fresh handoff request IS dealing with it.
    db.cards.c1!.handoff = 1_700_000_000_000;
    notifier.update();
    expect(alerts.armed.has("card:c1")).toBe(false);
  });

  test("a card deleted since the fact retracts too — there is nothing left to open", () => {
    const db = source([], { c1: { title: "Gone", status: "orphaned", repoPath: null, session: null, handoff: null } });
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);

    db.events.push(orphan(1));
    notifier.update();
    delete db.cards.c1;
    notifier.update();
    expect(alerts.log).toEqual(["arm card:c1", "retract card:c1"]);
  });

  test("a restarted herdr orphans the whole board in one tick — one alert per card, one slot", () => {
    const cards: Record<string, Row> = {};
    for (const id of ["c1", "c2", "c3", "c4"]) {
      cards[id] = { title: id, status: "orphaned", repoPath: null, session: null, handoff: null };
    }
    const db = source([], cards);
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);

    // What `reconcile()` writes when every pane vanishes at once.
    db.events.push(
      ...["c1", "c2", "c3", "c4"].map((cardId, i) => ({ ...event(i + 1, "card.status", { to: "orphaned" }), cardId })),
    );
    notifier.update();

    // Four alerts, four keys, and every one of them keyed by CARD — the coordinator collapses them
    // into one digest and one `collie:herd` slot (notifications.ts), which is the point of not
    // opening a second channel for the board.
    expect([...alerts.armed.keys()]).toEqual(["card:c1", "card:c2", "card:c3", "card:c4"]);
    expect(new Set([...alerts.armed.values()].map((a) => a.status))).toEqual(new Set(["stalled"]));
  });

  test("without a coordinator it stays the bell-only tailer it shipped as", () => {
    const db = source([], { c1: { title: "Ship it", status: "orphaned", repoPath: null, session: null, handoff: null } });
    const log = new NotifyLog(() => 0);
    const notifier = new BoardNotifier(db, log);

    db.events.push(orphan(1), event(2, "card.cleanup_failed", { stage: "branch", error: "not merged" }));
    notifier.update();

    // The orphan produced nothing — an alarm with nowhere to go is not silently turned into a bell
    // entry, because a bell entry cannot be retracted and this fact needs to be.
    expect(log.recent()).toHaveLength(1);
    expect(log.recent()[0]?.fact).toEqual({ kind: "cleanupRefused" });
  });
});

describe("BoardNotifier — the removed alerts", () => {
  test("a finished predecessor, a manual review, a held reminder and a copilot verdict raise nothing anywhere", () => {
    const db = source([], { c1: { title: "Done one", status: "done", repoPath: "/r", session: null, handoff: null } });
    const alerts = sink();
    const log = new NotifyLog(() => 0);
    const notifier = new BoardNotifier(db, log, alerts);
    db.events.push(
      event(1, "card.status", { to: "done" }),
      event(2, "card.status", { to: "review", reason: "manual" }),
      event(3, "card.held_reminder", { lastTouch: 1 }),
      event(4, "review.created", { verdict: "drift" }),
      event(5, "copilot.refine_failed", {}),
    );
    notifier.update();
    expect(alerts.log).toEqual([]);
    expect(log.recent()).toEqual([]);
  });
});

describe("BoardNotifier — how a run ends (ADR 0017)", () => {
  const halted = (id: number) => event(id, "run.halted", { runId: "r1", reason: "5 rounds without the lead finding it finished" });
  const done = (id: number) => ({ ...event(id, "run.finished", { runId: "r1" }), cardId: null });
  const run = () =>
    source([], {
      c1: { title: "First", status: "done", repoPath: "/src/collie-board", session: null, handoff: null, runId: "r1" },
      c2: { title: "Second", status: "done", repoPath: "/src/collie-board", session: null, handoff: null, runId: "r1" },
    });

  test("a halt asks for the operator about the card, and retracts when they act on it", () => {
    const db = run();
    db.cards.c1!.status = "review";
    db.cards.c1!.session = "s1";
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);

    db.events.push(halted(1));
    notifier.update();
    const alert = alerts.armed.get("card:c1")!;
    expect(alert.status).toBe("blocked");
    expect(alert.fact).toEqual({ kind: "lotHalted", cause: "rounds" });
    notifier.update();
    expect(alerts.log).toEqual(["arm card:c1"]);

    // The operator prompts the worker: it goes back to work, the card leaves `review`.
    db.cards.c1!.status = "working";
    notifier.update();
    expect(alerts.log).toEqual(["arm card:c1", "retract card:c1"]);
  });

  test("a finished run is one `Done` in the herd's slot, retracted once a member moves", () => {
    const db = run();
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);

    db.events.push(done(1));
    notifier.update();
    const alert = alerts.armed.get("run:r1")!;
    expect(alert.status).toBe("done");
    expect(notifyCardId(alert)).toBe("c1");
    expect(alert.fact).toEqual({ kind: "lotDone", cards: 2, prs: [], merged: 0, blocked: [], recipes: 0 });
    notifier.update();
    expect(alerts.log).toEqual(["arm run:r1"]);

    // Archived — the operator has seen it.
    db.cards.c2!.status = "archived";
    notifier.update();
    expect(alerts.log).toEqual(["arm run:r1", "retract run:r1"]);
  });

  const merged = (id: number, cardId: string, n: number) => ({ ...event(id, "card.pr_merged", { url: `https://github.com/o/r/pull/${n}` }), cardId });
  const finish = (id: number, runId: string) => ({ ...event(id, "run.finished", { runId }), cardId: null });
  const row = (title: string, runId: string, extra: Partial<Row> = {}): Row => ({ title, status: "done", repoPath: "/src/collie-board", session: null, handoff: null, runId, ...extra });

  test("the lot's notification says the merged PRs and the manual tests to run", () => {
    const db = source([], { c1: row("First", "r1", { checks: true }), c2: row("Second", "r1") });
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);
    db.events.push(merged(1, "c1", 596), merged(2, "c2", 598), done(3));
    notifier.update();
    const alert = alerts.armed.get("run:r1")!;
    expect(notifyContent(alert, null, "fr")).toEqual({ title: "collie-board · 2 PR mergées", body: "#596, #598 — 1 recette à tester" });
    expect(asksNothing(alert)).toBe(true);
  });

  test("a blocked card rings at once, with its cause, even while another lot runs", () => {
    const db = source([], { c1: row("First", "r1"), c2: row("Second", "r1", { status: "archived" }), c3: row("Other", "r2", { status: "working" }) });
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);
    db.events.push(merged(1, "c1", 596), { ...event(2, "run.halted", { runId: "r1", reason: "merge conflict in a.ts" }), cardId: "c2" }, done(3));
    notifier.update();
    const alert = alerts.armed.get("run:r1")!;
    expect(alert.status).toBe("blocked");
    expect(alert.cardId).toBe("c2");
    expect(asksNothing(alert)).toBe(false);
    expect(notifyContent(alert, null, "fr")).toEqual({ title: "collie-board · PR #596 mergée", body: "1 carte bloquée : conflit de merge « Second »" });
  });

  test("with another lot running, a finished lot only reaches the bell; one point once the repo is idle", () => {
    const db = source([], { c1: row("First", "r1"), c2: row("Second", "r2", { status: "working" }) });
    const alerts = sink();
    const log = new NotifyLog(() => 0);
    const notifier = new BoardNotifier(db, log, alerts);
    db.events.push(merged(1, "c1", 596), done(2));
    notifier.update();
    expect(alerts.log).toEqual([]);
    expect(log.recent()).toMatchObject([{ cwd: "/src/collie-board", pushed: false, fact: { kind: "lotDone", prs: [596] } }]);

    db.cards.c2!.status = "done";
    db.events.push(merged(3, "c2", 598), finish(4, "r2"));
    notifier.update();
    expect(alerts.log).toEqual(["arm run:r2"]);
    expect(alerts.armed.get("run:r2")!.fact).toMatchObject({ cards: 2, prs: [596, 598] });
  });

  test("a lot halted is not running: the point goes; a lot starting before it fires takes it back", () => {
    const db = source([], { c1: row("First", "r1"), c2: row("Second", "r2", { status: "working" }) });
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);
    db.events.push(done(1));
    notifier.update();
    db.events.push({ ...event(2, "run.halted", { runId: "r2", reason: "gate failed" }), cardId: "c2" });
    notifier.update();
    expect(alerts.armed.has("run:r1")).toBe(true);
    db.events.push({ ...event(3, "run.resumed", { runId: "r2" }), cardId: "c2" });
    notifier.update();
    expect(alerts.armed.has("run:r1")).toBe(false);
    db.cards.c2!.status = "done";
    db.events.push(finish(4, "r2"));
    notifier.update();
    expect(alerts.armed.get("run:r2")!.fact).toMatchObject({ cards: 2, blocked: [] });
  });

  test("a worker gone blocked raises no run alert — its pane already says it", () => {
    const db = run();
    db.cards.c1!.status = "blocked";
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);
    db.events.push(event(1, "card.status", { to: "blocked", reason: paneReason("blocked") }));
    notifier.update();
    expect(alerts.log).toEqual([]);
  });
});

describe("BoardNotifier — an agent's note (POST /api/board/notify, ADR 0019)", () => {
  const pane = (status: string) =>
    ({
      agents: [{ paneId: "p1", status, cwd: "/src/app", workspaceLabel: "app", agent: "claude" }],
      bridge: "connected",
    }) as unknown as EngineSnapshot;
  const note = (id: number, cardId: string | null, message = "Tests pass, starting the migration") => ({
    ...event(id, "agent.notify", { paneId: "p1", sessionId: null, message, kind: "question" }),
    cardId,
  });

  test("a card's agent reports as it goes: its words, under the card, the card never moving", () => {
    const db = source([], {
      c1: { title: "Fix login", status: "working", repoPath: "/src/app", session: "s1", handoff: null },
    });
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);
    db.events.push(note(1, "c1", "Need the prod\n API key"));
    notifier.update(pane("working"));
    const alert = alerts.armed.get("note:p1")!;
    expect(alert.paneId).toBeUndefined();
    expect(alert.cardTitle).toBe("Fix login");
    expect(alert.subtitle).toBe("Need the prod API key");
    notifier.update(pane("working"));
    expect(alerts.log).toEqual(["arm note:p1"]);
    // It goes `done` (the orchestrator ending its turn inside the debounce): the note is not lost.
    notifier.update(pane("done"));
    expect(alerts.log).toEqual(["arm note:p1"]);
  });

  test("a pane with no card sends too, and the note times out while it keeps working", () => {
    let now = 0;
    const alerts = sink();
    const db = source([], {});
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts, () => now);
    db.events.push(note(1, null));
    notifier.update(pane("working"));
    expect(alerts.armed.get("note:p1")!.cwd).toBe("/src/app");
    now = NOTE_TTL_MS + 1;
    notifier.update(pane("working"));
    expect(alerts.log).toEqual(["arm note:p1", "retract note:p1"]);
  });

  test("the agent picks the marker", () => {
    const db = source([], {});
    const alerts = sink();
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);
    db.events.push(note(1, null));
    notifier.update(pane("working"));
    expect(alerts.armed.get("note:p1")!.fact).toEqual({ kind: "question" });
    db.events.push({ ...note(2, null), payload: { paneId: "p1", message: "Shipped", kind: "done" } });
    notifier.update(pane("working"));
    expect(alerts.armed.get("note:p1")!.fact).toEqual({ kind: "noteDone" });
  });

  test("a plain note asks nothing: bell only, nothing rings, even persistent", () => {
    const db = source([], {});
    const alerts = sink();
    const log = new NotifyLog(() => 0);
    const notifier = new BoardNotifier(db, log, alerts);
    db.events.push(
      { ...note(1, null), payload: { paneId: "p1", message: "Starting the migration", kind: "note" } },
      { ...note(2, null), payload: { paneId: "p1", message: "Halfway", persistent: true } },
    );
    notifier.update(pane("working"));
    expect(alerts.log).toEqual([]);
    expect(log.recent().map((e) => [e.status, e.subtitle, e.cwd, e.pushed]).sort()).toEqual([
      ["note", "Halfway", "/src/app", false],
      ["note", "Starting the migration", "/src/app", false],
    ]);
  });

  test("a persistent note outlives the timeout and a status change, and retracts once read in the bell", () => {
    let now = 0;
    const log = new NotifyLog(() => now);
    const alerts = sink();
    const db = source([], {});
    const notifier = new BoardNotifier(db, log, alerts, () => now);
    db.events.push({ ...note(1, null), payload: { paneId: "p1", message: "Deployed: check it", kind: "done", persistent: true } });
    notifier.update(pane("working"));
    // What the coordinator's onFire writes, 30 s later.
    now = 30_000;
    log.add({ ...alerts.armed.get("note:p1")!, cwd: "/src/app", pushed: true });
    now = NOTE_TTL_MS * 3;
    notifier.update(pane("done"));
    expect(alerts.log).toEqual(["arm note:p1"]);
    log.markRead(log.recent()[0]!.id);
    notifier.update(pane("done"));
    expect(alerts.log).toEqual(["arm note:p1", "retract note:p1"]);
  });

  test("a vanished pane retracts, a disconnected snapshot does not", () => {
    const alerts = sink();
    const db = source([], {});
    const notifier = new BoardNotifier(db, new NotifyLog(() => 0), alerts);
    db.events.push(note(1, null));
    notifier.update(pane("working"));
    notifier.update({ agents: [], bridge: "disconnected" } as unknown as EngineSnapshot);
    expect(alerts.log).toEqual(["arm note:p1"]);
    notifier.update({ agents: [], bridge: "connected" } as unknown as EngineSnapshot);
    expect(alerts.log).toEqual(["arm note:p1", "retract note:p1"]);
  });
});

describe("tell: a refused auto-merge (B15)", () => {
  test("says what to do, in the bell", () => {
    const e = { id: 1, cardId: "c", type: "card.automerge_refused", payload: { error: "GraphQL: Auto merge is not allowed for this repository (enablePullRequestAutoMerge)" }, ts: 1 };
    expect(tell(e)).toEqual({ status: "blocked", fact: { kind: "manualMerge", refused: false } });
    expect(tell({ ...e, payload: { error: "boom" } })!.fact).toEqual({ kind: "manualMerge", refused: true });
  });
  test("stays silent when the board merges the PR itself — nothing for the operator to do", () => {
    const e = { id: 1, cardId: "c", type: "card.automerge_refused", payload: { error: "Auto merge is not allowed for this repository", boardMerges: true }, ts: 1 };
    expect(tell(e)).toBeNull();
  });
});

describe("copilotDown", () => {
  test("needs N failures in a row", () => {
    expect(copilotDown(COPILOT_DOWN_AFTER)).toBe(true);
    expect(copilotDown(COPILOT_DOWN_AFTER - 1)).toBe(false);
    expect(copilotDown(0)).toBe(false);
  });
});

describe("copilot stalled", () => {
  test("one alert once the series reaches N failures — no journal entry needed — retracted when a review lands", () => {
    const alerts = sink();
    let fails = 0;
    const n = new BoardNotifier(source([]), new NotifyLog(), alerts, Date.now, () => fails);
    for (fails = 1; fails <= 4; fails++) n.update();
    expect(alerts.log.filter((l) => l === "arm copilot")).toHaveLength(1);
    expect(alerts.armed.get("copilot")?.status).toBe("stalled");
    fails = 0;
    n.update();
    expect(alerts.armed.has("copilot")).toBe(false);
  });
});

describe("lost terminals' recap (resume-lost.ts)", () => {
  test("bell only: nothing in the herd's slot, so nothing rings", () => {
    const alerts = sink();
    const db = source([]);
    const bell = new NotifyLog(() => 0);
    const notifier = new BoardNotifier(db, bell, alerts);
    db.events.push({ ...event(1, "herd.resumed", { resume: ["a", "b"] }), cardId: null });
    notifier.update();
    expect(alerts.log).toEqual([]);
    expect(bell.recent()).toMatchObject([{ status: "note", fact: { kind: "resumed", agents: 2 }, pushed: false }]);
  });
});
