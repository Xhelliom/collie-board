import { describe, expect, it } from "bun:test";

import { BoardDb, DEFAULT_MAX_ROUNDS as MAX_ROUNDS, isMaxParallel, type Card } from "./db.ts";
import type { GateResult } from "./gate.ts";
import type { GitRunner, PrStatus } from "./git.ts";
import { mergeWhenReady, notePrOutcome } from "./integrate.ts";
import type { CheckDecision, ConflictDecision, TriageDecision } from "./lead.ts";
import { checkPrompt, LeadSilent } from "./lead.ts";
import { currentStep } from "./pipeline.ts";
import { lotView } from "./lot.ts";
import { reconcile } from "./cards.ts";
import { mechanicalHalt } from "./resume.ts";
import { AGENT_GONE_REASON, briefOf, GATE_STUCK_MS, heldHalts, LEAD_SILENT_MS, orphanedHalt, resumeRun, RunCoordinator, runState, type RunPorts } from "./run.ts";
import type { EngineSnapshot } from "./state-engine.ts";

const snap = (panes: Record<string, string> = {}, bridge = "connected"): EngineSnapshot =>
  ({
    agents: Object.entries(panes).map(([paneId, status]) => ({ paneId, status })),
    shellPanes: [],
    workspaces: [],
    tabs: [],
    bridge,
  }) as unknown as EngineSnapshot;

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};

/** A fake world: every port records its call; the lead answers from a queue. */
function world(
  db: BoardDb,
  opts: { slots?: number; reviewing?: boolean; stat?: string; report?: string | null; merge?: object; onLand?: (c: Card) => void; clock?: { now: number }; direct?: boolean } = {},
) {
  const calls: string[] = [];
  const checks: (CheckDecision | Error)[] = [];
  const triages: (TriageDecision | Error)[] = [];
  const rechecks: ConflictDecision[] = [];
  const seen: { workerReport?: string | null }[] = [];
  let pr: Awaited<ReturnType<RunPorts["openPr"]>> = { ok: true };
  let gate: string | null = null;
  let commits: number | null = 1;
  /** Where the worker's branch points. */
  let head = "h1";
  const gates: GateResult[] = [];
  /** What `fold` answers, oldest first; empty = it folded. */
  const folds: Awaited<ReturnType<RunPorts["fold"]>>[] = [];
  /** What GitHub says of a predecessor's PR when the coordinator asks (`refreshPr`). */
  let predPr: PrStatus | null = null;
  /** What `mergeDirect` answers, oldest first; empty = it merged. */
  const merges: Awaited<ReturnType<RunPorts["mergeDirect"]>>[] = [];
  const clock = opts.clock ?? { now: 1_000_000_000_000 };
  const ports: RunPorts = {
    lead: {
      check: async (i) => {
        seen.push(i);
        const d = checks.shift() ?? { decision: "finished", reason: "ok" };
        if (d instanceof Error) throw d;
        return d;
      },
      triage: async () => {
        const d = triages.shift()!;
        if (d instanceof Error) throw d;
        return d;
      },
      recheckConflict: async () => rechecks.shift()!,
    },
    start: async (id) => {
      calls.push(`start ${db.getCard(id)!.title}`);
      db.openSession({ cardId: id, paneId: `p-${db.getCard(id)!.title}` });
      db.setStatus(id, "working", "agent working");
      return { ok: true };
    },
    prepareLot: async (_run, c) => (calls.push(`lot ${c.title}`), { ok: true }),
    fold: async (_run, c) => {
      const r = folds.shift() ?? { ok: true };
      calls.push(`fold ${c.title}${r.ok ? "" : " " + r.error.kind}`);
      return r;
    },
    prompt: async (pane, text) => void calls.push(`prompt ${pane} ${text}`),
    openPr: async (c) => {
      calls.push(`pr ${c.title}`);
      if (pr.ok) db.recordEvent(c.id, "card.pr_opened", {});
      // What `landPr` leaves: GitHub's auto-merge armed, or — refused — the board's `run.merge` answer.
      if (pr.ok && opts.merge) db.recordRunEvent(c.id, "run.merge", { runId: db.getCard(c.id)!.runId!, merged: false, reason: "ci", ...opts.merge });
      else if (pr.ok) db.recordEvent(c.id, "card.automerge_armed", {});
      return pr;
    },
    direct: () => opts.direct ?? false,
    mergeDirect: async (c) => {
      calls.push(`merge ${c.title}`);
      return merges.shift() ?? { ok: true };
    },
    land: async (c) => {
      calls.push(`land ${c.title}`);
      opts.onLand?.(c);
    },
    refreshPr: async (c) => {
      calls.push(`refresh ${c.title}`);
      notePrOutcome(db, c.id, predPr);
    },
    resolveConflict: async (c) => {
      calls.push(`resolve ${c.title}`);
      db.recordEvent(c.id, "card.resolve_requested", {});
      return { ok: true };
    },
    fileAsDone: (c) => {
      calls.push(`done ${c.title}`);
      const open = db.openSessionFor(c.id);
      if (open) db.closeSession(open.id, "done");
      db.setStatus(c.id, "done", "manual");
    },
    gateCommand: () => gate,
    runGate: async (cmd) => {
      calls.push(`gate ${cmd}`);
      return gates.shift() ?? { kind: "pass" };
    },
    brief: async (c) => ({ title: c.title, spec: c.spec, acceptance: c.acceptance, worktree: "/wt", base: "main" }),
    stat: async () => opts.stat ?? "a.ts | 1 +",
    report: async () => opts.report ?? null,
    freeSlots: () => (opts.slots ?? 3) - db.listOpenSessions().length,
    reviewing: () => opts.reviewing ?? false,
    commits: async () => commits,
    head: async () => head,
    lastReply: async () => "bilan du worker",
    advance: async (c, role, report) => {
      calls.push(`advance ${c.title} ${role.key} ${report ?? "-"}`);
      db.closeSession(db.openSessionFor(c.id)!.id, "pipeline");
      db.openSession({ cardId: c.id, paneId: `p-${c.title}-${role.key}` });
      db.recordEvent(c.id, "card.pipeline_step", { templateId: role.id, index: currentStep(db.listEvents(c.id, 200)) + 1 });
      db.setStatus(c.id, "working", "pipeline");
    },
    sendBack: async (c, failure, index) => {
      calls.push(`sendBack ${c.title} ${failure}`);
      db.closeSession(db.openSessionFor(c.id)!.id, "pipeline");
      db.openSession({ cardId: c.id, paneId: `p-${c.title}-first` });
      db.recordEvent(c.id, "card.pipeline_step", { templateId: "first", index });
      db.setStatus(c.id, "working", "pipeline");
    },
  };
  return {
    calls,
    checks,
    seen,
    triages,
    rechecks,
    setPr: (r: typeof pr) => (pr = r),
    setGate: (cmd: string | null) => (gate = cmd),
    setCommits: (n: number | null) => (commits = n),
    setHead: (h: string) => (head = h),
    setPredPr: (p: PrStatus | null) => (predPr = p),
    clock,
    gates,
    folds,
    merges,
    coord: new RunCoordinator(db, ports, () => clock.now),
    ports,
  };
}

const land = (db: BoardDb, card: Card) => db.setStatus(card.id, "review", "agent done");
const events = (db: BoardDb, card: Card, type: string) => db.listEvents(card.id).filter((e) => e.type === type);

describe("RunCoordinator (ADR 0017)", () => {
  it("does nothing on a disconnected snapshot", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db);
    w.coord.update(snap({}, "disconnected"));
    await flush();
    expect(w.calls).toEqual([]);
  });

  it("never touches a card outside a run", async () => {
    const db = new BoardDb(":memory:");
    const out = db.createCard({ title: "out", repoPath: "/r", status: "ready" });
    const inRun = db.createCard({ title: "in", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [inRun.id], foldInCap: 0 });
    const w = world(db);
    w.coord.update(snap());
    await flush();
    expect(w.calls).toEqual(["start in"]);
    expect(db.getCard(out.id)!.status).toBe("ready");
  });

  it("a member whose pane never had an agent halts the lot once, with the reason; resume restarts it", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.recordEvent(a.id, "card.start_failed", { stage: "no-agent", error: "no agent ever came up" });
    const w = world(db);
    w.coord.update(snap());
    await flush();
    w.coord.update(snap());
    await flush();
    expect(w.calls).toEqual([]);
    expect(events(db, a, "run.halted").map((e) => (e.payload as { reason: string }).reason)).toEqual(["no agent ever came up"]);
    resumeRun(db, db.getRun(run.id)!);
    w.coord.update(snap());
    await flush();
    expect(w.calls).toEqual(["start a"]);
  });

  it("starts in dependency order, no more than the free slots", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready", position: 0 });
    const b = db.createCard({ title: "b", repoPath: "/r", status: "ready", dependsOn: a.id, position: 1 });
    const c = db.createCard({ title: "c", repoPath: "/r", status: "ready", position: 2 });
    const d = db.createCard({ title: "d", repoPath: "/r", status: "ready", position: 3 });
    db.createRun({ repoPath: "/r", cardIds: [a.id, b.id, c.id, d.id], foldInCap: 0 });
    const w = world(db, { slots: 2 });
    w.coord.update(snap());
    w.coord.update(snap()); // a second tick while the starts are in flight starts nothing more
    await flush();
    expect(w.calls).toEqual(["start a", "start c"]);

    // a is filed: b becomes startable and takes the slot a freed.
    w.ports.fileAsDone(db.getCard(a.id)!);
    w.calls.length = 0;
    w.coord.update(snap());
    await flush();
    expect(w.calls).toEqual(["start b"]);
  });

  it("an empty diff with no bilan goes back asking for it, without spending the lead", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db, { stat: "(no changes)" });
    w.coord.update(snap());
    await flush();
    land(db, a);
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(w.seen).toHaveLength(0);
    expect(w.calls.at(-1)).toContain(".board/bilan.md");
    expect(events(db, a, "run.decision")[0]!.payload).toMatchObject({ decision: "prompt", reason: "empty diff and no bilan from the worker" });
  });

  it("an empty diff with a bilan reaches the lead, which can finish without a round", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db, { stat: "(no changes)", report: "déjà sur main: abc123" });
    w.coord.update(snap());
    await flush();
    land(db, a);
    w.checks.push({ decision: "finished", reason: "abc123 is on main" });
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(w.seen[0]!.workerReport).toBe("déjà sur main: abc123");
    expect(events(db, a, "run.decision")[0]!.payload).toMatchObject({ decision: "finished", reason: "abc123 is on main" });
  });

  it("keeps each new bilan on the card, numbered per round, and never the same text twice", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const opts = { report: "Issue : codé\nfirst try" };
    const w = world(db, opts);
    w.coord.update(snap());
    await flush();

    land(db, a);
    w.checks.push({ decision: "prompt", prompt: "commit", reason: "not committed" });
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    // Same bilan at the next landing: not kept twice.
    db.setStatus(a.id, "working", "agent working");
    land(db, a);
    w.checks.push({ decision: "prompt", prompt: "again", reason: "still not" });
    w.coord.update(snap({ "p-a": "done" }));
    await flush();
    expect(events(db, a, "run.report")).toHaveLength(1);

    opts.report = "Issue : déjà présent\nabc123 on main";
    db.setStatus(a.id, "working", "agent working");
    land(db, a);
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    const kept = events(db, a, "run.report").map((e) => e.payload);
    expect(kept).toHaveLength(2);
    expect(kept[0]).toMatchObject({ runId: run.id, round: 2, issue: "present", text: "Issue : déjà présent\nabc123 on main" });
    expect(kept[1]).toMatchObject({ round: 1, issue: "coded" });
  });

  it("check → prompt the worker; check → finished → PR → filed; then the run finishes", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db);
    w.coord.update(snap());
    await flush();

    land(db, a);
    w.checks.push({ decision: "prompt", prompt: "commit", reason: "not committed" });
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(w.calls.at(-1)).toBe("prompt p-a commit");
    // Same landing, already judged: no second question.
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(events(db, a, "run.decision")).toHaveLength(1);

    db.setStatus(a.id, "working", "agent working");
    land(db, a);
    w.coord.update(snap({ "p-a": "done" }));
    await flush();
    expect(events(db, a, "run.decision")[0]!.payload).toMatchObject({ decision: "finished", reason: "ok" });
    w.coord.update(snap({ "p-a": "done" }));
    await flush();
    expect(w.calls.slice(-2)).toEqual(["pr a", "done a"]);

    w.coord.update(snap());
    await flush();
    expect(db.listOpenRuns()).toEqual([]);
    expect(runState(run, [{ card: db.getCard(a.id)!, events: db.listEvents(a.id) }])).toBe("finished");
  });

  it("never answers a blocked worker", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    db.setStatus(a.id, "blocked", "agent blocked");
    const w = world(db);
    w.coord.update(snap({ p: "blocked" }));
    await flush();
    // In review yet the pane shows a prompt: still not ours.
    land(db, a);
    w.coord.update(snap({ p: "blocked" }));
    await flush();
    expect(w.calls).toEqual([]);
    expect(db.listEvents(a.id).some((e) => e.type.startsWith("run."))).toBe(false);
  });

  it("halts at once on the lead's « blocked outside » verdict, with its reason and no round spent", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    land(db, a);
    const w = world(db);
    w.checks.push({ decision: "blocked", reason: "the emulator will not boot: disk 99 %", operator: "free disk space" });
    w.coord.update(snap({ p: "idle" }));
    await flush();
    expect(w.calls.filter((c) => c.startsWith("prompt"))).toEqual([]);
    expect(events(db, a, "run.decision")).toEqual([]);
    expect((events(db, a, "run.halted")[0]!.payload as { reason: string }).reason).toBe(
      "blocked outside the code: the emulator will not boot: disk 99 % — operator: free disk space",
    );
  });

  it(`halts a card after ${MAX_ROUNDS} rounds without finished, and the run reads halted`, async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    const w = world(db);
    for (let i = 0; i < MAX_ROUNDS + 1; i++) {
      db.setStatus(a.id, "working", "agent working");
      land(db, a);
      w.checks.push({ decision: "prompt", prompt: `round ${i}`, reason: "still missing" });
      w.coord.update(snap({ p: "idle" }));
      await flush();
    }
    expect(w.calls.filter((c) => c.startsWith("prompt"))).toHaveLength(MAX_ROUNDS);
    expect(events(db, a, "run.halted")[0]!.payload).toMatchObject({ runId: run.id });
    expect(runState(run, [{ card: db.getCard(a.id)!, events: db.listEvents(a.id) }])).toBe("halted");
    // Halted: the next tick asks nothing.
    w.coord.update(snap({ p: "idle" }));
    await flush();
    expect(w.calls.filter((c) => c.startsWith("prompt"))).toHaveLength(MAX_ROUNDS);
  });

  it("reads the repo's round limit each tick: lowered mid-run, the card in progress stops at it; Resume gives the full count again", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    const w = world(db);
    const round = async (i: number) => {
      db.setStatus(a.id, "working", "agent working");
      land(db, a);
      w.checks.push({ decision: "prompt", prompt: `round ${i}`, reason: "still missing" });
      w.coord.update(snap({ p: "idle" }));
      await flush();
    };
    const prompts = () => w.calls.filter((c) => c.startsWith("prompt")).length;
    await round(0);
    await round(1);
    db.setAutonomy("/r", { ...db.autonomyOf("/r"), maxRounds: 2 });
    await round(2);
    expect(prompts()).toBe(2);
    expect((events(db, a, "run.halted")[0]!.payload as { reason: string }).reason).toBe(
      "2 rounds without the lead finding it finished — change it in Project settings → Rounds before calling me",
    );
    // Resume: the count starts again from the halt — two more send-backs, then the operator again.
    db.setAutonomy("/r", { ...db.autonomyOf("/r"), maxRounds: 3 });
    expect(resumeRun(db, db.getRun(run.id)!)).toBe(1);
    w.checks.length = 0;
    for (let i = 3; i < 7; i++) await round(i);
    expect(prompts()).toBe(5);
    expect(events(db, a, "run.halted")).toHaveLength(2);
  });

  const emptyRound = async (db: BoardDb, a: Card, w: ReturnType<typeof world>, n: number) => {
    for (let i = 0; i < n; i++) {
      db.setStatus(a.id, "working", "agent working");
      land(db, a);
      w.checks.push({ decision: "prompt", prompt: `round ${i}`, reason: "rien n'est commité" });
      w.coord.update(snap({ p: "idle" }));
      await flush();
    }
  };

  it("limit reached on a branch with no commit: halted to the operator with the lead's reason and the worker's reply", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    const w = world(db);
    w.setCommits(0);
    await emptyRound(db, a, w, MAX_ROUNDS + 1);
    const reason = (events(db, a, "run.halted")[0]!.payload as { reason: string }).reason;
    expect(reason).toContain("rien n'est commité");
    expect(reason).toContain("bilan du worker");
    expect(db.getCard(a.id)!.status).not.toBe("done");
  });

  it("a lead that writes no answer halts naming its pane, not a parse error", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    db.setPairId("dell");
    const w = world(db);
    land(db, a);
    w.checks.push(new LeadSilent("lead:1"));
    w.coord.update(snap({ p: "idle" }));
    await flush();
    const p = events(db, a, "run.halted")[0]!.payload as { reason: string; leadSilent?: true; paneId?: string };
    expect(p).toMatchObject({ leadSilent: true, paneId: "lead:1", pair: "dell" });
    expect(p.reason).not.toContain("not an object");
  });

  it("a finished verdict on a branch with no commit halts instead of filing", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    const w = world(db);
    w.setCommits(0);
    land(db, a);
    w.coord.update(snap({ p: "idle" }));
    await flush();
    expect(events(db, a, "run.halted")).toHaveLength(1);
    expect(w.calls).toEqual([]);
  });

  it("an explore card without code is not blocked", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", category: "explore" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    const w = world(db);
    w.setCommits(0);
    land(db, a);
    w.coord.update(snap({ p: "idle" }));
    await flush();
    expect(events(db, a, "run.halted")).toHaveLength(0);
    expect(events(db, a, "run.decision")[0]!.payload).toMatchObject({ decision: "finished" });
  });

  it("an unknown commit count never blocks", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    const w = world(db);
    w.setCommits(null);
    land(db, a);
    w.coord.update(snap({ p: "idle" }));
    await flush();
    expect(events(db, a, "run.halted")).toHaveLength(0);
  });

  it("folds follow-ups up to the cap; past it a follow-up stays out of the run; drop deletes", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 1 });
    const s = db.openSession({ cardId: a.id, paneId: "p" });
    const f = ["f0", "f1", "f2"].map((t) => db.createCard({ title: t, repoPath: "/r", status: "backlog" }));
    db.createReview({ cardId: a.id, sessionId: s.id, verdict: "drift", todos: f.map((c) => ({ title: c.title, cardId: c.id })) });
    land(db, a);
    const w = world(db, { reviewing: true });
    w.coord.update(snap({ p: "idle" })); // check → finished
    await flush();
    w.triages.push({
      verdict: { accept: true, reason: "better path" },
      followUps: [
        { index: 0, action: "fold", reason: "belongs here" },
        { index: 1, action: "fold", reason: "also" },
        { index: 2, action: "drop", reason: "invented" },
      ],
    });
    w.coord.update(snap({ p: "idle" })); // triage
    await flush();
    expect(db.getCard(f[0]!.id)!.runId).toBe(run.id);
    expect(db.getCard(f[1]!.id)!.runId).toBeNull();
    expect(events(db, f[1]!, "run.decision")[0]!.payload).toMatchObject({ decision: "keep" });
    expect(db.getCard(f[2]!.id)).toBeNull();
    expect(events(db, a, "run.triaged")[0]!.payload).toMatchObject({ accept: true, verdict: "drift" });
    w.coord.update(snap({ p: "idle" })); // PR
    await flush();
    expect(w.calls).toContain("pr a");
  });

  it("a triage halted on a malformed answer resumes at the triage: the lead is asked again, the worker is not", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const s = db.openSession({ cardId: a.id, paneId: "p" });
    db.createReview({ cardId: a.id, sessionId: s.id, verdict: "ok", todos: [] });
    land(db, a);
    const w = world(db, { reviewing: true });
    w.coord.update(snap({ p: "idle" })); // check → finished
    await flush();
    w.triages.push(new Error(`the lead's triage answer was malformed 3 times in a row — missing or empty "reason" in the verdict`));
    w.coord.update(snap({ p: "idle" }));
    await flush();
    expect((events(db, a, "run.halted")[0]!.payload as { reason: string }).reason).toContain('missing or empty "reason" in the verdict');
    expect(runState(run, [{ card: db.getCard(a.id)!, events: db.listEvents(a.id) }])).toBe("halted");
    w.coord.update(snap({ p: "idle" })); // held: nothing
    await flush();
    expect(events(db, a, "run.triaged")).toHaveLength(0);

    expect(resumeRun(db, db.getRun(run.id)!)).toBe(1);
    expect(runState(run, [{ card: db.getCard(a.id)!, events: db.listEvents(a.id) }])).toBe("running");
    w.triages.push({ verdict: { accept: true, reason: "fine" }, followUps: [] });
    w.coord.update(snap({ p: "idle" })); // triage again
    await flush();
    expect(events(db, a, "run.triaged")).toHaveLength(1);
    expect(events(db, a, "run.decision")).toHaveLength(1); // the check was not asked again
    expect(w.calls).toEqual([]); // no start, no prompt to the worker
    expect(resumeRun(db, db.getRun(run.id)!)).toBe(0);
  });

  it("a member orphaned by a Collie stop right after the triage opens its PR at the first connected snapshot", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const s = db.openSession({ cardId: a.id, paneId: "p" });
    db.createReview({ cardId: a.id, sessionId: s.id, verdict: "ok", todos: [] });
    land(db, a);
    const w = world(db, { reviewing: true });
    w.coord.update(snap({ p: "idle" })); // check → finished
    await flush();
    w.triages.push({ verdict: { accept: true, reason: "fine" }, followUps: [] });
    w.coord.update(snap({ p: "idle" })); // triage — then Collie stops, the machine with it
    await flush();
    expect(events(db, a, "run.triaged")).toHaveLength(1);

    // Restart: a fresh coordinator; the first connected snapshot has no pane `p` any more.
    const after = world(db, { reviewing: true });
    reconcile(db, snap({}), Date.now() + 86_400_000); // the next day: well past the start grace
    expect(db.getCard(a.id)!.status).toBe("orphaned");
    after.coord.update(snap({}));
    await flush();
    after.coord.update(snap({}));
    await flush();
    expect(after.calls).toEqual(["pr a", "done a"]);
    expect(events(db, a, "run.halted")).toHaveLength(0);
    expect(runState(run, [{ card: db.getCard(a.id)!, events: db.listEvents(a.id) }])).toBe("finished");
  });

  it("a member orphaned before the lead's verdict halts the lot once, with a readable reason", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    land(db, a);
    reconcile(db, snap({}), Date.now() + 86_400_000); // the next day: well past the start grace
    const w = world(db);
    w.coord.update(snap({}));
    await flush();
    w.coord.update(snap({}));
    await flush();
    expect(w.calls).toEqual([]);
    expect(events(db, a, "run.halted").map((e) => (e.payload as { reason: string }).reason)).toEqual([
      "its agent's pane is gone (Herdwise, Herdr or the machine stopped) before the lead judged its work — relaunch the card",
    ]);
    expect(runState(run, [{ card: db.getCard(a.id)!, events: db.listEvents(a.id) }])).toBe("halted");
  });

  it("orphanedHalt: only the steps after the lead's verdict go on without the worker", () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const ev = () => db.listEvents(a.id, 200);
    const why = (reviewing = false) => orphanedHalt(run.id, ev(), { reviewing, next: null });
    expect(why()).toContain("while it was working");
    land(db, a);
    expect(why()).toContain("before the lead judged its work");
    db.recordRunEvent(a.id, "run.decision", { runId: run.id, decision: "prompt", prompt: "x", reason: "x" });
    expect(why()).toContain("send-back");
    db.recordRunEvent(a.id, "run.decision", { runId: run.id, decision: "finished", reason: "ok" });
    expect(why()).toBeNull();
    expect(why(true)).toContain("before the lead triaged the review");
    db.recordRunEvent(a.id, "run.triaged", { runId: run.id, verdict: null, accept: true, reason: "ok" });
    expect(why(true)).toBeNull();
    db.recordEvent(a.id, "card.resolve_requested", {});
    expect(why()).toContain("conflict");
  });

  it("a conflict goes to the worker, and its next landing is a re-check", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    land(db, a);
    const w = world(db);
    w.coord.update(snap({ p: "idle" }));
    await flush();
    w.setPr({ ok: false, error: { kind: "conflict", message: "x" } });
    db.recordEvent(a.id, "card.pr_failed", { stage: "conflict", files: ["a.ts"] });
    w.coord.update(snap({ p: "idle" }));
    await flush();
    expect(w.calls.slice(-2)).toEqual(["pr a", "resolve a"]);

    w.setPr({ ok: true });
    db.setStatus(a.id, "working", "agent working");
    land(db, a);
    w.rechecks.push({ decision: "resolved", reason: "clean" });
    w.coord.update(snap({ p: "idle" }));
    await flush();
    w.coord.update(snap({ p: "idle" }));
    await flush();
    expect(w.calls.slice(-2)).toEqual(["pr a", "done a"]);
  });

  describe("a card's pipeline (ADR 0031)", () => {
  it("a finished step hands the branch to the next role before the PR; the last role's landing goes on to the PR", async () => {
    const db = new BoardDb(":memory:");
    const roles = db.listTemplates();
    const id = (key: string) => roles.find((t) => t.key === key)!.id;
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.patchCard(a.id, { pipelineId: db.createFlow({ name: "F", steps: [id("implementer"), id("reviewer")] }).id });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db, { report: "tests added" });
    w.coord.update(snap());
    await flush();

    land(db, a);
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(w.calls.filter((c) => c.startsWith("advance"))).toEqual(["advance a reviewer tests added"]);
    expect(w.calls.some((c) => c.startsWith("pr "))).toBe(false);

    // The reviewer lands: judged afresh, and with nothing after it the card goes to the PR.
    land(db, a);
    w.coord.update(snap({ "p-a-reviewer": "idle" }));
    await flush();
    w.coord.update(snap({ "p-a-reviewer": "idle" }));
    await flush();
    expect(w.calls.slice(-2)).toEqual(["pr a", "done a"]);
    expect(w.calls.filter((c) => c.startsWith("advance"))).toHaveLength(1);
  });

  it("a red gate after the reviewer took over goes back to the FIRST role, which is then reviewed again", async () => {
    const db = new BoardDb(":memory:");
    const roles = db.listTemplates();
    const id = (key: string) => roles.find((t) => t.key === key)!.id;
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.patchCard(a.id, { pipelineId: db.createFlow({ name: "F", steps: [id("implementer"), id("reviewer")] }).id });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db);
    w.setGate("gate");
    const tick = async (pane: string) => {
      for (let i = 0; i < 3; i++) {
        w.coord.update(snap({ [pane]: "idle" }));
        await flush();
      }
    };
    w.coord.update(snap());
    await flush();

    land(db, a);
    await tick("p-a"); // gate green, finished → the reviewer takes the branch
    expect(w.calls.filter((c) => c.startsWith("advance"))).toHaveLength(1);

    w.gates.push({ kind: "fail", exit: 1, summary: "red" });
    land(db, a);
    await tick("p-a-reviewer"); // red: back to the first role, not to the reviewer
    expect(w.calls.some((c) => c.startsWith("sendBack a"))).toBe(true);
    expect(w.calls.some((c) => c.startsWith("prompt p-a-reviewer"))).toBe(false);

    land(db, a);
    await tick("p-a-first"); // fixed: judged afresh and handed to the reviewer again
    expect(w.calls.filter((c) => c.startsWith("advance"))).toHaveLength(2);
  });

  it("the lead's correction after the reviewer took over goes to the FIRST role too", async () => {
    const db = new BoardDb(":memory:");
    const roles = db.listTemplates();
    const id = (key: string) => roles.find((t) => t.key === key)!.id;
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.patchCard(a.id, { pipelineId: db.createFlow({ name: "F", steps: [id("implementer"), id("reviewer")] }).id });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db);
    const tick = async (pane: string) => {
      for (let i = 0; i < 3; i++) {
        w.coord.update(snap({ [pane]: "idle" }));
        await flush();
      }
    };
    w.coord.update(snap());
    await flush();
    land(db, a);
    await tick("p-a"); // finished → the reviewer takes the branch
    w.checks.push({ decision: "prompt", prompt: "fix the race in eat", reason: "the review found a defect" });
    land(db, a);
    await tick("p-a-reviewer");
    expect(w.calls.some((c) => c === "sendBack a fix the race in eat")).toBe(true);
    expect(w.calls.some((c) => c.startsWith("prompt p-a-reviewer"))).toBe(false);
  });

  it("with a non-worker first role, a send-back goes to the worker, not to the first step", async () => {
    const db = new BoardDb(":memory:");
    const roles = db.listTemplates();
    const id = (key: string) => roles.find((t) => t.key === key)!.id;
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.patchCard(a.id, { pipelineId: db.createFlow({ name: "F", steps: [id("explore"), id("implementer"), id("reviewer")] }).id });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db);
    const tick = async (pane: string) => {
      for (let i = 0; i < 3; i++) {
        w.coord.update(snap({ [pane]: "idle" }));
        await flush();
      }
    };
    w.coord.update(snap());
    await flush();
    land(db, a);
    await tick("p-a"); // explore finished → implementer
    land(db, a);
    await tick("p-a-implementer"); // implementer finished → reviewer
    w.checks.push({ decision: "prompt", prompt: "fix it", reason: "the review found a defect" });
    land(db, a);
    await tick("p-a-reviewer");
    const back = db.listEvents(a.id).find((e) => e.type === "card.pipeline_step")!;
    expect(w.calls).toContain("sendBack a fix it");
    expect((back.payload as { index: number }).index).toBe(1); // the implementer, step 1 — not the explorer, step 0
  });

  it("a red gate on the first role still goes to its own session", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db);
    w.setGate("gate");
    w.gates.push({ kind: "fail", exit: 1, summary: "red" });
    w.coord.update(snap());
    await flush();
    land(db, a);
    for (let i = 0; i < 2; i++) {
      w.coord.update(snap({ "p-a": "idle" }));
      await flush();
    }
    expect(w.calls.some((c) => c.startsWith("prompt p-a "))).toBe(true);
    expect(w.calls.some((c) => c.startsWith("sendBack"))).toBe(false);
  });

  it("a card with no pipeline never advances", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db);
    w.coord.update(snap());
    await flush();
    land(db, a);
    for (let i = 0; i < 2; i++) {
      w.coord.update(snap({ "p-a": "idle" }));
      await flush();
    }
    expect(w.calls.some((c) => c.startsWith("advance"))).toBe(false);
  });
});

describe("a landing the lead never judges (lot « Sessions hc rangées par dépôt », 12/11)", () => {
  /** hc kept the worker's terminal across the reboot; its agent did not survive: a bare shell, still `t4s`. */
  const hcShell = (paneId: string): EngineSnapshot =>
    ({ agents: [], shellPanes: [{ paneId, status: "unknown", kind: "shell" }], workspaces: [], tabs: [], bridge: "connected" }) as unknown as EngineSnapshot;
  const hcCard = (db: BoardDb) => {
    const a = db.createCard({ title: "a", repoPath: "/r" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "t4s" });
    land(db, a);
    return { a, run };
  };

  it("an hc worker that finished is judged by the lead, and its PR opened", async () => {
    const db = new BoardDb(":memory:");
    const { a } = hcCard(db);
    const w = world(db);
    w.coord.update(snap({ t4s: "done" }));
    await flush();
    expect(w.seen).toHaveLength(1);
    w.coord.update(snap({ t4s: "idle" }));
    await flush();
    expect(w.calls).toContain("pr a");
    expect(events(db, a, "run.halted")).toEqual([]);
  });

  it("its agent gone, the lead still judges the checkout and the card goes on to its PR", async () => {
    const db = new BoardDb(":memory:");
    hcCard(db);
    const w = world(db);
    w.coord.update(hcShell("t4s"));
    await flush();
    expect(w.seen).toHaveLength(1);
    w.coord.update(hcShell("t4s"));
    await flush();
    expect(w.calls).toContain("pr a");
  });

  it("its agent gone, a send-back halts the lot instead of typing into a shell", async () => {
    const db = new BoardDb(":memory:");
    const { a } = hcCard(db);
    const w = world(db);
    w.checks.push({ decision: "prompt", prompt: "add a test", reason: "no test" });
    w.coord.update(hcShell("t4s"));
    await flush();
    expect(w.calls.filter((c) => c.startsWith("prompt"))).toEqual([]);
    expect(events(db, a, "run.halted").map((e) => (e.payload as { reason: string }).reason)).toEqual([AGENT_GONE_REASON]);
  });

  it("no verdict past the delay halts the lot as « lead silencieux », which the orchestrator may lift", async () => {
    const db = new BoardDb(":memory:");
    const { a, run } = hcCard(db);
    const clock = { now: Date.now() };
    const w = world(db, { clock });
    // A pane that reports nothing the coordinator waits on: nothing asked, nothing halted — for now.
    w.coord.update(snap({ t4s: "unknown" }));
    await flush();
    expect(w.seen).toEqual([]);
    expect(events(db, a, "run.halted")).toEqual([]);
    clock.now += LEAD_SILENT_MS;
    w.coord.update(snap({ t4s: "unknown" }));
    await flush();
    const halts = heldHalts(db, db.getRun(run.id)!);
    expect(halts).toHaveLength(1);
    expect(halts[0]!.payload).toMatchObject({ leadSilent: true });
    expect(mechanicalHalt(halts[0]!.payload as { reason?: unknown; leadSilent?: unknown })).toBe(true);
    // Halted once, not every tick.
    w.coord.update(snap({ t4s: "unknown" }));
    await flush();
    expect(events(db, a, "run.halted")).toHaveLength(1);
    // The orchestrator resumes: the delay counts again from the resume, it does not re-halt at once.
    expect(resumeRun(db, db.getRun(run.id)!, true)).toBe(1);
    w.coord.update(snap({ t4s: "unknown" }));
    await flush();
    expect(events(db, a, "run.halted")).toHaveLength(1);
    expect(runState(db.getRun(run.id)!, [{ card: db.getCard(a.id)!, events: db.listEvents(a.id) }])).toBe("running");
  });
});

describe("the PR's checks (ADR 0029)", () => {
    const setup = (merge: object | undefined, onLand?: (db: BoardDb, c: Card) => void) => {
      const db = new BoardDb(":memory:");
      const a = db.createCard({ title: "a", repoPath: "/r" });
      db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
      db.openSession({ cardId: a.id, paneId: "p" });
      land(db, a);
      return { db, a, w: world(db, { merge, onLand: onLand && ((c) => onLand(db, c)) }) };
    };
    const tick = async (w: ReturnType<typeof world>) => {
      w.coord.update(snap({ p: "idle" }));
      await flush();
    };

    it("running checks: the card is not filed, and the next ticks ask the PR again", async () => {
      const { w } = setup({ wait: true });
      await tick(w);
      await tick(w);
      await tick(w);
      expect(w.calls).toEqual(["pr a", "land a"]);
    });

    it("a red check goes back to the worker with its name and log, as a round", async () => {
      const { db, a, w } = setup({ ci: { name: "typecheck", log: "TS2554 boom" } });
      await tick(w);
      await tick(w);
      expect(w.calls).toHaveLength(2);
      expect(w.calls[1]).toMatch(/^prompt p .*typecheck.*TS2554 boom/s);
      expect(w.calls).not.toContain("done a");
      expect(events(db, a, "run.decision")[0]!.payload).toMatchObject({ decision: "prompt" });
    });

    it("GitHub's auto-merge armed: filed — GitHub merges on green (ADR 0017 step 7)", async () => {
      const { w } = setup(undefined);
      await tick(w);
      await tick(w);
      expect(w.calls).toEqual(["pr a", "done a"]);
    });

    it("GitHub has not worked mergeability out: a wait, the card stays open, and is filed once the next ask merges", async () => {
      const { db, a, w } = setup({ wait: true, reason: "GitHub has not worked out mergeability yet — waiting" }, (db, c) => {
        db.recordRunEvent(c.id, "run.merge", { runId: c.runId!, merged: true, reason: "green" });
        db.recordEvent(c.id, "card.pr_merged", {});
      });
      await tick(w); // the lead's verdict
      await tick(w); // the PR
      expect(w.calls).toEqual(["pr a"]);
      expect(db.getCard(a.id)!.status).toBe("review");
      await tick(w);
      expect(w.calls).toEqual(["pr a", "land a", "done a"]);
    });

    it("a land refused by the integration lock is no answer: no halt, nothing filed, asked again on the next tick", async () => {
      const { db, a, w } = setup({ wait: true }, (db, c) => {
        db.recordRunEvent(c.id, "run.merge", { runId: c.runId!, merged: true, reason: "green" });
        db.recordEvent(c.id, "card.pr_merged", {});
      });
      await tick(w); // the lead's verdict
      await tick(w); // the PR: a wait
      const real = w.ports.land;
      w.ports.land = async (c) => (w.calls.push(`busy ${c.title}`), "busy");
      await tick(w);
      expect(w.calls).toEqual(["pr a", "busy a"]);
      expect(events(db, a, "run.halted")).toHaveLength(0);
      w.ports.land = real;
      await tick(w); // no clock moved: a refused ask does not count against the 30 s pace
      expect(w.calls).toEqual(["pr a", "busy a", "land a", "done a"]);
    });

    it("a refusal that is not a wait halts the card for the operator — never filed with its PR open (ADR 0035)", async () => {
      // GitHub unreadable is a wait until MAX_UNREADABLE asks in a row (ADR 0036); this is what is left after.
      const { db, a, w } = setup({ reason: "could not read the PR's state from GitHub 5 times in a row — not merging" });
      await tick(w);
      await tick(w);
      expect(w.calls).toEqual(["pr a"]);
      expect(db.getCard(a.id)!.status).toBe("review");
      expect(events(db, a, "run.halted")[0]!.payload).toMatchObject({ reason: expect.stringContaining("could not read the PR") });
    });

    it("through the real mergeWhenReady: GitHub unreadable once, then readable — a wait, no halt, the card is filed", async () => {
      const { db, a, w } = setup(undefined);
      let readable = false;
      const gh: GitRunner = async (args) => {
        const ok = (stdout = "") => ({ ok: true, stdout, stderr: "" });
        if (args[0] === "pr" && args[1] === "merge") return ok();
        if (args.includes("statusCheckRollup")) return ok(JSON.stringify({ statusCheckRollup: [{ __typename: "CheckRun", name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }] }));
        if (!readable) return { ok: false, stdout: "", stderr: "error connecting to api.github.com" };
        return ok(JSON.stringify({ state: "OPEN", url: "https://gh/o/r/pull/1", mergedAt: null, mergeable: "MERGEABLE", createdAt: "2020-01-01T00:00:00Z" }));
      };
      // What `prForCard` + `landPr` do once GitHub's auto-merge is refused: open the PR, then ask to merge.
      w.ports.openPr = async (c, gate) => {
        w.calls.push(`pr ${c.title}`);
        db.recordEvent(c.id, "card.pr_opened", { base: "main" });
        db.recordEvent(c.id, "card.automerge_refused", {});
        await mergeWhenReady(db, c.id, "/r", "board/a", gate, gh);
        return { ok: true };
      };
      w.ports.land = async (c, gate) => {
        w.calls.push(`land ${c.title}`);
        await mergeWhenReady(db, c.id, "/r", "board/a", gate, gh);
      };
      await tick(w); // the lead's verdict
      await tick(w); // the PR: GitHub unreadable — a wait
      expect(events(db, a, "run.merge")[0]!.payload).toMatchObject({ merged: false, wait: true });
      expect(events(db, a, "run.halted")).toHaveLength(0);
      readable = true;
      w.clock.now += 30_000;
      await tick(w);
      expect(w.calls).toEqual(["pr a", "land a", "done a"]);
      expect(events(db, a, "run.halted")).toHaveLength(0);
      expect(events(db, a, "card.pr_merged")).toHaveLength(1);
    });

    it("a conflict GitHub found after the PR opened goes to the worker's agent, not to done", async () => {
      const { db, a, w } = setup({ conflict: true, reason: "the PR has a conflict — not merging" });
      await tick(w);
      await tick(w);
      expect(w.calls).toEqual(["pr a", "resolve a"]);
      expect(db.getCard(a.id)!.status).toBe("review");
    });
  });

  it("a restarted bridge resumes from the cards' state", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    db.openSession({ cardId: a.id, paneId: "p" });
    land(db, a);
    world(db).coord.update(snap({ p: "idle" })); // judged finished, then the bridge dies
    await flush();
    const after = world(db); // a fresh coordinator, same database
    after.coord.update(snap({ p: "idle" }));
    await flush();
    expect(after.calls).toEqual(["pr a", "done a"]);
  });

  it("tells the lead an explore card is one, so its check is the explore check", () => {
    const db = new BoardDb(":memory:");
    const card = db.createCard({ title: "x", repoPath: "/r", category: "explore" });
    const brief = briefOf(card, "/wt", "main");
    expect(brief.category).toBe("explore");
    expect(checkPrompt({ ...brief, statSummary: "", outPath: "o.json" })).not.toBe(
      checkPrompt({ ...brief, category: null, statSummary: "", outPath: "o.json" }),
    );
  });
});

describe("a predecessor filed on GitHub's auto-merge armed (ADR 0036)", () => {
  const setup = () => {
    // The journal and the coordinator share one clock: `askEvery` reads the wait's journaled `ts`.
    const clock = { now: 1_000_000_000_000 };
    const db = new BoardDb(":memory:", () => clock.now);
    const a = db.createCard({ title: "a", repoPath: "/r", baseRef: "main" });
    const b = db.createCard({ title: "b", repoPath: "/r", baseRef: "main", status: "ready", dependsOn: a.id });
    db.createRun({ repoPath: "/r", cardIds: [a.id, b.id], foldInCap: 0 });
    db.patchCard(a.id, { branch: "board/a" });
    db.recordEvent(a.id, "card.pr_opened", { base: "main" });
    db.recordEvent(a.id, "card.automerge_armed", {});
    db.setStatus(a.id, "done", "auto-merge armed");
    const w = world(db, { clock });
    const tick = async () => {
      w.coord.update(snap());
      await flush();
    };
    const open = (state: PrStatus["state"]): PrStatus => ({ state, url: "u", mergedAt: null, conflicting: false, mergeable: false, createdAt: null });
    return { db, a, b, w, tick, open };
  };

  it("the dependent waits — said once — until the board has seen the merge, then starts from its base", async () => {
    const { db, a, b, w, tick, open } = setup();
    w.setPredPr(open("open"));
    await tick();
    await tick(); // throttled: GitHub is not asked again within 30 s
    expect(w.calls).toEqual(["refresh a"]);
    expect(events(db, b, "run.decision")[0]!.payload).toMatchObject({ decision: "wait", reason: expect.stringContaining("“a”") });
    w.clock.now += 30_000;
    await tick();
    expect(events(db, b, "run.decision")).toHaveLength(1);

    w.setPredPr(open("merged"));
    w.clock.now += 30_000;
    await tick(); // the merge is journaled on the predecessor…
    expect(events(db, a, "card.pr_merged")).toHaveLength(1);
    await tick(); // …and the dependent starts — `hasLanded` makes it fork from its base (ADR 0034)
    expect(w.calls.at(-1)).toBe("start b");
  });

  it("a predecessor that stays unmerged is asked slower and slower (askEvery), never every 30 s for hours", async () => {
    const { w, tick, open } = setup();
    w.setPredPr(open("open"));
    await tick(); // the wait is said, now
    const refreshes = () => w.calls.filter((c) => c === "refresh a").length;
    const step = async (min: number) => {
      w.clock.now += min * 60_000;
      await tick();
      return refreshes();
    };
    expect(await step(40)).toBe(2); // waited 40 min: one ask per 10 min
    expect(await step(5)).toBe(2); // waited 45: one per 11¼ — 5 min since the last ask, not asked
    expect(await step(7)).toBe(2); // waited 52: one per 13 — 12 min, still not
    expect(await step(2)).toBe(3); // waited 54: one per 13½ — 14 min, asked
    expect(await step(600)).toBe(4); // waited 10 h: capped at one per 30 min
    expect(await step(29)).toBe(4);
    expect(await step(1)).toBe(5);
  });

  it("a predecessor's PR closed unmerged halts the dependent for the operator", async () => {
    const { db, b, w, tick, open } = setup();
    w.setPredPr(open("closed"));
    await tick();
    expect(w.calls).toEqual(["refresh a"]);
    expect(events(db, b, "run.halted")[0]!.payload).toMatchObject({ reason: expect.stringContaining("closed without merging") });
    await tick();
    expect(w.calls).toEqual(["refresh a"]);
  });

  it("a predecessor whose merge is already journaled starts the dependent at once", async () => {
    const { db, a, w, tick } = setup();
    db.recordEvent(a.id, "card.pr_merged", {});
    await tick();
    expect(w.calls).toEqual(["start b"]);
  });
});

describe("a lot's parallelism ceiling", () => {
  it("maxParallel 1 starts one card, then the next only when the first is filed", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready", position: 0 });
    const b = db.createCard({ title: "b", repoPath: "/r", status: "ready", position: 1 });
    db.createRun({ repoPath: "/r", cardIds: [a.id, b.id], foldInCap: 0, maxParallel: 1 });
    const w = world(db, { slots: 5 });
    w.coord.update(snap());
    w.coord.update(snap());
    await flush();
    expect(w.calls).toEqual(["start a"]);
    w.coord.update(snap({ "p-a": "working" }));
    await flush();
    expect(w.calls).toEqual(["start a"]);
    w.ports.fileAsDone(db.getCard(a.id)!);
    w.coord.update(snap());
    await flush();
    expect(w.calls.at(-1)).toBe("start b");
  });

  it("no ceiling: the board's own slots decide, as before", async () => {
    const db = new BoardDb(":memory:");
    const ids = ["a", "b", "c"].map((t, i) => db.createCard({ title: t, repoPath: "/r", status: "ready", position: i }).id);
    db.createRun({ repoPath: "/r", cardIds: ids, foldInCap: 0 });
    const w = world(db, { slots: 5 });
    w.coord.update(snap());
    await flush();
    expect(w.calls).toEqual(["start a", "start b", "start c"]);
  });

  it("refuses a ceiling out of range", () => {
    const db = new BoardDb(":memory:");
    expect(isMaxParallel(1)).toBe(true);
    expect(isMaxParallel(0)).toBe(false);
    expect(isMaxParallel(17)).toBe(false);
    expect(isMaxParallel(2.5)).toBe(false);
    db.close();
  });
});

describe("the repo's gate (ADR 0020)", () => {
  async function landed(gate: string | null = "tools/ovg gate") {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db);
    w.setGate(gate);
    w.coord.update(snap());
    await flush();
    land(db, a);
    return { db, a, w };
  }

  it("red: the worker is sent back with the report, and the lead is never asked", async () => {
    const { db, a, w } = await landed();
    w.gates.push({ kind: "fail", exit: 2, summary: "error: x" });
    w.checks.push({ decision: "finished", reason: "should not be asked" });
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(w.calls.filter((c) => c.startsWith("prompt"))).toHaveLength(1);
    expect(w.calls.at(-1)).toContain("error: x");
    expect(events(db, a, "run.gate")[0]!.payload).toMatchObject({ ok: false });
    expect(events(db, a, "run.decision")[0]!.payload).toMatchObject({ decision: "prompt", reason: "the gate failed (exit 2)" });
    // Same landing: nothing more until the worker lands again.
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(w.calls.filter((c) => c.startsWith("gate"))).toHaveLength(1);
    expect(w.checks).toHaveLength(1);
  });

  it("green: the lead is asked, once, and the gate is not run twice on the same landing", async () => {
    const { db, a, w } = await landed();
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(w.calls.filter((c) => c.startsWith("gate"))).toHaveLength(1);
    expect(events(db, a, "run.gate")[0]!.payload).toMatchObject({ ok: true });
    expect(events(db, a, "run.decision")[0]!.payload).toMatchObject({ decision: "finished" });
  });

  it("a gate that cannot run halts the card instead of blaming the worker", async () => {
    const { db, a, w } = await landed();
    w.gates.push({ kind: "error", message: "ENOENT" });
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(events(db, a, "run.halted")[0]!.payload).toMatchObject({ reason: "gate could not run: ENOENT" });
    expect(w.calls.some((c) => c.startsWith("prompt"))).toBe(false);
  });

  it("red rounds count: the card goes to the operator after MAX_ROUNDS", async () => {
    const { db, a, w } = await landed();
    for (let i = 0; i < MAX_ROUNDS; i++) {
      w.gates.push({ kind: "fail", exit: 1, summary: "no" });
      w.coord.update(snap({ "p-a": "idle" }));
      await flush();
      db.setStatus(a.id, "working", "agent working");
      land(db, a);
    }
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(events(db, a, "run.halted")).toHaveLength(1);
  });

  it("a slow gate that ends green: the lead's net counts from the green, not the landing (23/11)", async () => {
    const { db, a, w } = await landed();
    let pass!: (r: GateResult) => void;
    w.ports.runGate = () => new Promise((r) => (pass = r));
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    // The gate held the card 40 min: the landing is that old by the time it is green.
    const raw = (db as unknown as { db: import("bun:sqlite").Database }).db;
    raw.query("UPDATE event SET ts = ts - ? WHERE card_id = ?").run(40 * 60_000, a.id);
    w.clock.now = Date.now();
    pass({ kind: "pass" });
    await flush();
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(events(db, a, "run.halted")).toEqual([]);
    expect(w.seen).toHaveLength(1);
  });

  it("a gate in flight past its own timeout halts the lot once, saying where it waits", async () => {
    const { db, a, w } = await landed();
    let pass!: (r: GateResult) => void;
    w.ports.runGate = () => new Promise((r) => (pass = r));
    w.ports.gateQueuedBehind = () => "b";
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    w.clock.now += GATE_STUCK_MS - 1;
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(events(db, a, "run.halted")).toEqual([]);
    w.clock.now += 1;
    w.coord.update(snap({ "p-a": "idle" }));
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(events(db, a, "run.halted").map((e) => (e.payload as { reason: string }).reason)).toEqual(["gate queued behind “b” for 35 min"]);
    // Its late verdict is dropped: the halt is the operator's, the lead is not asked.
    pass({ kind: "pass" });
    await flush();
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(events(db, a, "run.gate")).toEqual([]);
    expect(w.seen).toEqual([]);
    expect(events(db, a, "run.halted")).toHaveLength(1);
  });

  it("a running gate past its timeout halts as stuck", async () => {
    const { db, a, w } = await landed();
    w.ports.runGate = () => new Promise(() => {});
    w.ports.gateQueuedBehind = () => null;
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    w.clock.now += GATE_STUCK_MS;
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect((events(db, a, "run.halted")[0]!.payload as { reason: string }).reason).toBe("gate stuck for 35 min");
  });

  describe("a gate added after the lead's verdict (boarding-pass, 05/12)", () => {
    /** Lead said finished and the PR is open, waiting on GitHub — then the operator sets a gate. */
    async function gatedLate() {
      const db = new BoardDb(":memory:");
      const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
      const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
      const w = world(db, { merge: { wait: true } });
      const tick = async (panes: Record<string, string> = { "p-a": "idle" }) => (w.coord.update(snap(panes)), await flush());
      await tick({});
      land(db, a);
      await tick();
      await tick();
      expect(w.calls.at(-1)).toBe("pr a");
      w.setGate("gate");
      w.clock.now += 60 * 60_000;
      return { db, a, run, w, tick };
    }

    it("runs it before merging; green merges without asking the lead again", async () => {
      const { w, tick } = await gatedLate();
      await tick();
      expect(w.calls.at(-1)).toBe("gate gate");
      await tick();
      expect(w.calls.at(-1)).toBe("land a");
      expect(w.seen).toHaveLength(1);
    });

    it("a lot halted on « the gate never ran » is freed by a resume", async () => {
      const { db, a, run, w, tick } = await gatedLate();
      db.recordRunEvent(a.id, "run.halted", { runId: run.id, reason: "PR not merged: the gate never ran — not merging" });
      await tick();
      expect(w.calls.at(-1)).toBe("pr a");
      resumeRun(db, run);
      await tick();
      expect(w.calls.at(-1)).toBe("gate gate");
    });

    it("red: back to the worker with the report", async () => {
      const { w, tick } = await gatedLate();
      w.gates.push({ kind: "fail", exit: 1, summary: "error: late" });
      await tick();
      await tick();
      expect(w.calls.at(-1)).toStartWith("prompt p-a");
      expect(w.calls.at(-1)).toContain("error: late");
      expect(w.calls.filter((c) => c.startsWith("gate"))).toHaveLength(1);
    });

    for (const kind of ["pass", "fail"] as const) {
      it(`the worker's pane gone: the gate still runs (${kind})`, async () => {
        const { db, a, w, tick } = await gatedLate();
        db.closeSession(db.openSessionFor(a.id)!.id, "lost");
        db.setStatus(a.id, "orphaned", "pane gone");
        w.gates.push(kind === "pass" ? { kind } : { kind, exit: 1, summary: "red" });
        await tick({});
        await tick({});
        expect(w.calls).toContain("gate gate");
        if (kind === "pass") expect(w.calls.at(-1)).toBe("land a");
        else expect((events(db, a, "run.halted")[0]!.payload as { reason: string }).reason).toContain("relaunch the card");
        expect(w.calls.some((c) => c.startsWith("prompt"))).toBe(false);
      });
    }

    it("under an infra halt: green merges, red is said to the worker once", async () => {
      for (const kind of ["pass", "fail"] as const) {
        const { db, a, run, w, tick } = await gatedLate();
        db.recordRunEvent(a.id, "run.halted", { runId: run.id, reason: "ci infra", infra: true });
        w.clock.now = Date.now() + 24 * 60 * 60_000;
        w.gates.push(kind === "pass" ? { kind } : { kind, exit: 1, summary: "red" });
        await tick();
        await tick();
        expect(w.calls.filter((c) => c.startsWith("gate"))).toHaveLength(1);
        expect(w.calls.filter((c) => c.startsWith("prompt"))).toHaveLength(kind === "pass" ? 0 : 1);
        expect(w.calls.includes("land a")).toBe(kind === "pass");
      }
    });
  });

  it("no gate configured: the lead is asked straight away, as before", async () => {
    const { a, db, w } = await landed(null);
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    expect(w.calls.some((c) => c.startsWith("gate"))).toBe(false);
    expect(events(db, a, "run.decision")).toHaveLength(1);
  });
});


describe("one PR for the lot (ADR 0041)", () => {
  const titles = ["a", "b", "c"];
  async function lotOf(integration: "card" | "lot", opts: Parameters<typeof world>[1] = {}) {
    const db = new BoardDb(":memory:");
    const cards = titles.map((t, i) => db.createCard({ title: t, repoPath: "/r", status: "ready", position: i }));
    const run = db.createRun({ repoPath: "/r", cardIds: cards.map((c) => c.id), foldInCap: 0, integration });
    const w = world(db, opts);
    w.coord.update(snap());
    await flush();
    cards.forEach((c) => land(db, c));
    return { db, cards, run, w };
  }
  const panes = Object.fromEntries(titles.map((t) => [`p-${t}`, "idle"]));
  /** Ticks until the world is quiet. A card's landing is the worker's; the rest is the coordinator's. */
  const settle = async (w: Awaited<ReturnType<typeof lotOf>>["w"], n = 14) => {
    for (let i = 0; i < n; i++) {
      w.coord.update(snap(panes));
      await flush();
    }
  };

  it("3 cards: each starts from the lot, folds into it, and exactly ONE PR is opened", async () => {
    const { db, cards, run, w } = await lotOf("lot");
    expect(db.getRun(run.id)!.integration).toBe("lot");
    expect(w.calls.filter((c) => c.startsWith("lot "))).toEqual(["lot a", "lot b", "lot c"]);
    // the lot is prepared before the card starts
    expect(w.calls.indexOf("lot a")).toBeLessThan(w.calls.indexOf("start a"));
    await settle(w);
    expect(w.calls.filter((c) => c.startsWith("fold "))).toEqual(["fold a", "fold b", "fold c"]);
    expect(w.calls.filter((c) => c.startsWith("pr "))).toHaveLength(1);
    expect(w.calls.filter((c) => c.startsWith("land "))).toHaveLength(0); // armed: nothing to ask
    // the PR is opened only after every card is in the lot, and by the last one to land
    expect(w.calls.indexOf("pr c")).toBeGreaterThan(w.calls.indexOf("fold c"));
    // a, b are filed as soon as they are in the lot; c — the PR's anchor — once the PR is armed
    expect(w.calls.filter((c) => c.startsWith("done "))).toEqual(["done a", "done b", "done c"]);
    expect(w.calls.indexOf("done c")).toBeGreaterThan(w.calls.indexOf("pr c"));
    expect(cards.map((c) => db.getCard(c.id)!.status)).toEqual(["done", "done", "done"]);
    expect(db.listEvents(cards[0]!.id, 50).some((e) => e.type === "card.lot_merged")).toBe(true);
  });

  it("a lot cut from an older lot's branch never opens its PR there: it halts instead of reading as merged", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0, integration: "lot" });
    db.setLotBranch(run.id, "board/lot-new-1", "board/lot-old-3");
    const w = world(db);
    w.coord.update(snap());
    await flush();
    land(db, a);
    for (let i = 0; i < 8; i++) (w.coord.update(snap({ "p-a": "idle" })), await flush());
    expect(w.calls.some((c) => c.startsWith("pr ") || c.startsWith("done "))).toBe(false);
    expect((db.listEvents(a.id, 200).find((e) => e.type === "run.halted")!.payload as { reason: string }).reason).toContain("board/lot-old-3");
    expect(db.getCard(a.id)!.status).toBe("review");
  });

  it("a card set on a peer: started there without the lot branch, the lot's PR left to the local cards, filed at its own PR's merge", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready", position: 0 });
    const r = db.createCard({ title: "r", repoPath: "/r", status: "ready", position: 1, environment: { peer: "dell", name: "collie-board" } });
    const run = db.createRun({ repoPath: "/r", cardIds: [a.id, r.id], foldInCap: 0, integration: "lot" });
    const w = world(db);
    const local = w.ports.start;
    // What `startOnPeer` leaves: the launch journaled, no session row here.
    w.ports.start = async (id) => {
      if (!db.getCard(id)!.environment) return local(id);
      w.calls.push(`peer ${db.getCard(id)!.title}`);
      db.recordEvent(id, "card.remote_launched", { peer: "dell", environment: "collie-board", paneId: "dell-1", branch: "b/r" });
      db.setStatus(id, "working", "launched on dell");
      return { ok: true };
    };
    w.coord.update(snap());
    await flush();
    expect(w.calls.sort()).toEqual(["lot a", "peer r", "start a"]); // no lot branch for r

    land(db, a);
    for (let i = 0; i < 8; i++) (w.coord.update(snap({ "p-a": "idle" })), await flush());
    // a is the last LOCAL card: it opens the lot's PR without waiting on r.
    expect(w.calls.filter((c) => /^(fold|pr|done) /.test(c))).toEqual(["fold a", "pr a", "done a"]);
    expect(runState(run, [a, r].map((c) => ({ card: db.getCard(c.id)!, events: db.listEvents(c.id, 200) })))).toBe("running");

    // Stopped on the peer without a PR: the lot halts, once.
    db.recordEvent(r.id, "card.remote_idle", { peer: "dell" });
    for (let i = 0; i < 3; i++) (w.coord.update(snap()), await flush());
    expect(lotView(db, db.getRun(run.id)!).halted).toContain("stopped on dell without a PR");
    expect(events(db, r, "run.halted")).toHaveLength(1);

    // Its PR merged (the follower files it): the lot is finished.
    db.setStatus(r.id, "done", "merged");
    expect(runState(run, [a, r].map((c) => ({ card: db.getCard(c.id)!, events: db.listEvents(c.id, 200) })))).toBe("finished");
  });

  it("a lot halted on its PR, every card folded, resumes at the PR: opened, no worker relaunched", async () => {
    const { db, cards, run, w } = await lotOf("lot");
    w.setPr({ ok: false, error: { kind: "git", message: "push rejected" } });
    await settle(w);
    expect(w.calls.filter((c) => c.startsWith("fold "))).toEqual(["fold a", "fold b", "fold c"]);
    const view = lotView(db, db.getRun(run.id)!);
    expect(view.halted).toBe("PR: push rejected");
    expect(db.getCard(cards[2]!.id)!.status).toBe("review");

    w.calls.length = 0;
    w.setPr({ ok: true });
    expect(resumeRun(db, db.getRun(run.id)!)).toBe(1);
    expect(lotView(db, db.getRun(run.id)!).halted).toBeNull();
    await settle(w);
    expect(w.calls).toEqual(["pr c", "done c"]); // no start, no fold again, no prompt
  });

  it("a red check the folded closer finds nothing to fix in: an infra halt, never « no commit », and the PR merges once green", async () => {
    let green = false;
    const { db, cards, run, w } = await lotOf("lot", {
      merge: { ci: { name: "DB Migrations", log: "port 5432 already in use" } },
      onLand: (c) => {
        if (green) db.recordEvent(c.id, "card.pr_merged", {});
        else db.recordRunEvent(c.id, "run.merge", { runId: run.id, merged: false, reason: "red", ci: { name: "DB Migrations", log: "" } });
      },
    });
    await settle(w);
    const c = cards[2]!;
    expect(w.calls.some((x) => x.startsWith("prompt p-c The GitHub check `DB Migrations`"))).toBe(true);
    // The worker finds nothing to fix and lands again: nothing new over the lot it is folded into.
    w.setCommits(0);
    db.setStatus(c.id, "working", "agent working");
    land(db, c);
    w.calls.length = 0;
    await settle(w);
    const halts = events(db, c, "run.halted");
    expect(halts).toHaveLength(1);
    expect(halts[0]!.payload).toMatchObject({ infra: true });
    expect(String((halts[0]!.payload as { reason: string }).reason)).not.toMatch(/no commit/);
    expect(lotView(db, db.getRun(run.id)!).halted).toMatch(/infrastructure/);
    // Still red: asked again, nobody prompted, the card stays where it is.
    w.clock.now += 60_000;
    await settle(w);
    expect(w.calls.filter((x) => x === "land c").length).toBeGreaterThan(0);
    expect(w.calls.some((x) => x.startsWith("prompt"))).toBe(false);
    expect(db.getCard(c.id)!.status).toBe("review");
    // The runner is fixed, the check goes green: merged, filed, the lot finishes — no « Reprendre » needed.
    green = true;
    w.clock.now += 60 * 60_000;
    await settle(w);
    expect(db.getCard(c.id)!.status).toBe("done");
    expect(runState(db.getRun(run.id)!, cards.map((k) => ({ card: db.getCard(k.id)!, events: db.listEvents(k.id, 200) })))).toBe("finished");
  });

  it("a folded card is never halted for « no commit »: measured against the lot it can only look empty", async () => {
    const { db, cards, w } = await lotOf("lot", { merge: { ci: { name: "lint", log: "" } } });
    await settle(w);
    const c = cards[2]!;
    // Sent back for red CI, the worker lands again with nothing new; the lead calls it finished.
    // The CI word is gone (the operator resumed after an older board halted it): the empty guard alone is left.
    db.recordRunEvent(c.id, "run.decision", { runId: c.runId!, decision: "prompt", prompt: "x", reason: "the lead's" });
    w.setCommits(0);
    db.setStatus(c.id, "working", "agent working");
    land(db, c);
    await settle(w, 2);
    expect(events(db, c, "run.halted").some((e) => /no commit/.test(String((e.payload as { reason: string }).reason)))).toBe(false);
  });

  it("without the setting a lot behaves as before: one PR per card, nothing folded", async () => {
    const { w } = await lotOf("card");
    await settle(w);
    expect(w.calls.filter((c) => c.startsWith("pr "))).toEqual(["pr a", "pr b", "pr c"]);
    expect(w.calls.some((c) => c.startsWith("fold ") || c.startsWith("lot "))).toBe(false);
  });

  it("a card that conflicts with the lot is handed back to its agent, then folds on its next landing", async () => {
    const { db, cards, w } = await lotOf("lot");
    w.folds.push({ ok: true }, { ok: false, error: { kind: "conflict", message: "same.txt" } });
    await settle(w, 4);
    expect(w.calls).toContain("fold b conflict");
    expect(w.calls).toContain("resolve b");
    expect(w.calls.filter((c) => c.startsWith("pr "))).toHaveLength(0);
    // b settles on its branch and lands again
    const b = cards[1]!;
    db.setStatus(b.id, "working", "agent working");
    land(db, b);
    w.rechecks.push({ decision: "resolved", reason: "settled" });
    await settle(w);
    expect(w.calls.filter((c) => c === "fold b")).toHaveLength(1);
    expect(w.calls.filter((c) => c.startsWith("pr "))).toHaveLength(1);
  });
});

describe("a repo set to merge direct (ADR 0043)", () => {
  /** One card through start → lead "finished" → integration, in a world merged direct. */
  const toIntegration = async (db: BoardDb, a: Card, w: ReturnType<typeof world>) => {
    w.coord.update(snap());
    await flush();
    land(db, a);
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
    w.coord.update(snap({ "p-a": "idle" }));
    await flush();
  };

  it("the lead's finished merges the card into the base and files it — no PR", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db, { direct: true });
    await toIntegration(db, a, w);
    expect(w.calls.slice(-2)).toEqual(["merge a", "done a"]);
    expect(w.calls.some((c) => c.startsWith("pr "))).toBe(false);
  });

  it("a refused merge (dirty checkout, not on main…) halts with its reason; the card stays in review", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db, { direct: true });
    w.merges.push({ ok: false, error: { kind: "refused", message: "the checkout of main has uncommitted changes" } });
    await toIntegration(db, a, w);
    expect(w.calls.at(-1)).toBe("merge a");
    expect(db.getCard(a.id)!.status).toBe("review");
    expect((events(db, a, "run.halted")[0]!.payload as { reason: string }).reason).toContain("uncommitted changes");
  });

  it("a branch that moved after the lead's verdict is not merged: it is judged again, then merged", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db, { direct: true });
    // The worker commits while the lead judges: the verdict is on h1, the branch is at h2.
    const check = w.ports.lead.check;
    w.ports.lead.check = async (i) => (w.setHead("h2"), (w.ports.lead.check = check), check(i));
    await toIntegration(db, a, w);
    expect(w.calls.some((c) => c.startsWith("merge "))).toBe(false);
    expect(events(db, a, "run.moved")[0]!.payload).toMatchObject({ from: "h1", to: "h2" });
    for (let i = 0; i < 2; i++) (w.coord.update(snap({ "p-a": "idle" })), await flush());
    expect(w.seen).toHaveLength(2);
    expect(w.calls.slice(-2)).toEqual(["merge a", "done a"]);
  });

  it("a green gate buried under 150 copilot failures still merges — the gate is read by type, not a window", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0 });
    const w = world(db, { direct: true });
    w.setGate("tools/gate");
    const check = w.ports.lead.check;
    w.ports.lead.check = async (i) => {
      for (let n = 0; n < 150; n++) db.recordEvent(a.id, "copilot.review_failed", { sessionId: null });
      return check(i);
    };
    await toIntegration(db, a, w);
    for (let i = 0; i < 2; i++) (w.coord.update(snap({ "p-a": "idle" })), await flush());
    expect(db.listEventsOf(a.id, ["run.gate"])[0]!.payload).toMatchObject({ ok: true });
    expect(w.calls.slice(-2)).toEqual(["merge a", "done a"]);
  });

  it("a lot merged direct lands each card on its own: no lot branch, no fold", async () => {
    const db = new BoardDb(":memory:");
    const a = db.createCard({ title: "a", repoPath: "/r", status: "ready" });
    db.createRun({ repoPath: "/r", cardIds: [a.id], foldInCap: 0, integration: "lot" });
    const w = world(db, { direct: true });
    await toIntegration(db, a, w);
    expect(w.calls.slice(-2)).toEqual(["merge a", "done a"]);
    expect(w.calls.some((c) => c.startsWith("lot ") || c.startsWith("fold "))).toBe(false);
  });
});
