import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";

import { handleBoardRoute } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { parseBudget, DEFAULT_BUDGET, recordStartGauge, weekPercent } from "./goal-routes.ts";
import { usageTracker } from "./usage.ts";

// The tracker is module-wide: another file of the run may have read this machine's real quota into it.
let peek: ReturnType<typeof spyOn>;
beforeAll(() => void (peek = spyOn(usageTracker, "peek").mockReturnValue(null)));
afterAll(() => peek.mockRestore());

const ctx = (db: BoardDb) =>
  ({
    db,
    audit: { record: () => {} },
    session: "default",
    guard: () => null,
    device: null,
    json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status }),
    text: (body: string, status: number) => new Response(body, { status }),
  }) as never;

const PROOFS = { proofs: ["CI #42 green", "README §Usage"] };
const call = async (db: BoardDb, method: string, path: string, body?: unknown, pane?: string) => {
  const res = await handleBoardRoute(
    path.split("?")[0]!,
    new Request(`http://x${path}`, { method, headers: pane ? { "x-herdwise-pane": pane } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
    ctx(db),
  );
  const text = await res!.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // plain text
  }
  // biome-ignore lint: test helper
  return { status: res!.status, body: parsed as any };
};

const NEW = { repoPath: "/r", text: "Ship v1", criteria: ["CI green", "docs written"] };

describe("a repo's objective (ADR 0056)", () => {
  it("the operator creates one with criteria and the default budget", async () => {
    const db = new BoardDb(":memory:");
    const r = await call(db, "POST", "/api/goals", NEW);
    expect(r.status).toBe(201);
    expect(r.body.goal).toMatchObject({ repoPath: "/r", text: "Ship v1", criteria: ["CI green", "docs written"], status: "active", budget: DEFAULT_BUDGET });
    expect(r.body.goal.spent).toEqual({ lots: 0, lotIds: [], cardIds: [], phaseIds: [], quotaPct: null });
  });

  it("refuses an agent pane on edit of the operator's, pause, abandon and validate — but lets it claim", async () => {
    const db = new BoardDb(":memory:");
    const id = (await call(db, "POST", "/api/goals", NEW)).body.goal.id;
    expect((await call(db, "PATCH", `/api/goals/${id}`, { text: "x" }, "p1")).status).toBe(403);
    for (const m of ["pause", "abandon", "achieve", "resume"]) expect((await call(db, "POST", `/api/goals/${id}/${m}`, undefined, "p1")).status).toBe(403);
    expect((await call(db, "POST", `/api/goals/${id}/claim`, undefined, "p1")).status).toBe(400); // no proof
    expect((await call(db, "POST", `/api/goals/${id}/claim`, { proofs: ["CI #42 green"] }, "p1")).status).toBe(400); // one per criterion
    expect((await call(db, "POST", `/api/goals/${id}/claim`, { proofs: ["CI #42 green", " "] }, "p1")).status).toBe(400);
    const claimed = await call(db, "POST", `/api/goals/${id}/claim`, PROOFS, "p1");
    expect(claimed.body.goal.status).toBe("claimed");
    expect(claimed.body.goal.claim).toMatchObject({ proofs: PROOFS.proofs });
    expect((await call(db, "POST", `/api/goals/${id}/achieve`, undefined, "p1")).status).toBe(403);
    const done = await call(db, "POST", `/api/goals/${id}/achieve`);
    expect(done.body.goal.status).toBe("achieved");
    expect(done.body.goal.endedAt).not.toBeNull();
  });

  it("keeps one open objective per repo, and frees the slot once it is closed", async () => {
    const db = new BoardDb(":memory:");
    const id = (await call(db, "POST", "/api/goals", NEW)).body.goal.id;
    expect((await call(db, "POST", "/api/goals", NEW)).status).toBe(409);
    expect((await call(db, "POST", "/api/goals", { ...NEW, repoPath: "/other" })).status).toBe(201);
    await call(db, "POST", `/api/goals/${id}/pause`);
    expect((await call(db, "POST", "/api/goals", NEW)).status).toBe(409); // paused is still open
    await call(db, "POST", `/api/goals/${id}/abandon`);
    expect((await call(db, "POST", "/api/goals", NEW)).status).toBe(201);
    expect((await call(db, "GET", "/api/goals?repo=/r")).body.goals.map((g: { status: string }) => g.status)).toEqual(["active", "abandoned"]);
    expect((await call(db, "PATCH", `/api/goals/${id}`, { text: "late" })).status).toBe(409); // closed: frozen
  });

  it("moves only along its transitions", async () => {
    const db = new BoardDb(":memory:");
    const id = (await call(db, "POST", "/api/goals", NEW)).body.goal.id;
    expect((await call(db, "POST", `/api/goals/${id}/resume`)).status).toBe(409);
    await call(db, "POST", `/api/goals/${id}/pause`);
    expect((await call(db, "POST", `/api/goals/${id}/claim`, PROOFS, "p1")).status).toBe(409);
    expect((await call(db, "POST", `/api/goals/${id}/resume`)).body.goal.status).toBe("active");
  });

  it("edits text, criteria and budget, validating each", async () => {
    const db = new BoardDb(":memory:");
    const id = (await call(db, "POST", "/api/goals", NEW)).body.goal.id;
    const r = await call(db, "PATCH", `/api/goals/${id}`, { criteria: ["one"], budget: { maxLots: 3, deadline: 1_800_000_000_000 } });
    expect(r.body.goal).toMatchObject({ text: "Ship v1", criteria: ["one"], budget: { maxLots: 3, quotaPct: 80, deadline: 1_800_000_000_000 } });
    expect((await call(db, "PATCH", `/api/goals/${id}`, { criteria: [] })).status).toBe(400);
    expect((await call(db, "POST", "/api/goals", { ...NEW, repoPath: "/x", criteria: [""] })).status).toBe(400);
  });

  it("queues one next objective behind the open one; validating it starts the next, and wakes the orchestrator", async () => {
    let now = 1_000;
    const db = new BoardDb(":memory:", () => now);
    const NEXT = { ...NEW, text: "Ship v2", next: true };
    expect((await call(db, "POST", "/api/goals", NEXT)).status).toBe(409); // nothing open to queue behind
    const id = (await call(db, "POST", "/api/goals", NEW)).body.goal.id;
    const q = await call(db, "POST", "/api/goals", NEXT);
    expect(q.status).toBe(201);
    expect(q.body.goal.status).toBe("queued");
    expect((await call(db, "POST", "/api/goals", NEXT)).status).toBe(409); // one next at most
    const qid = q.body.goal.id;
    expect((await call(db, "PATCH", `/api/goals/${qid}`, { text: "Ship v2.1" })).body.goal.text).toBe("Ship v2.1");
    expect((await call(db, "POST", `/api/goals/${qid}/activate`)).status).toBe(409); // one open already
    expect((await call(db, "POST", `/api/goals/${qid}/activate`, undefined, "p1")).status).toBe(403);
    expect((await call(db, "DELETE", `/api/goals/${qid}`, undefined, "p1")).status).toBe(403);
    expect((await call(db, "DELETE", `/api/goals/${id}`)).status).toBe(409); // only a waiting one
    now = 5_000;
    const seen = db.eventsAfter(0).length;
    await call(db, "POST", `/api/goals/${id}/achieve`);
    const next = (await call(db, "GET", `/api/goals/${qid}`)).body.goal;
    expect(next).toMatchObject({ status: "active", createdAt: 5_000 }); // its lots count from now
    expect(db.eventsAfter(0).slice(seen).map((e) => [e.type, (e.payload as { goalId?: string }).goalId])).toContainEqual(["goal.created", qid]);
    expect((await call(db, "DELETE", `/api/goals/${qid}`)).status).toBe(409); // started: no longer deletable
  });

  it("an agent pane writes the objective — active, then next — and edits only what a pane wrote (ADR 0057)", async () => {
    const db = new BoardDb(":memory:");
    // `origin` in the body is ignored: provenance comes from the header alone.
    expect((await call(db, "POST", "/api/goals", { ...NEW, origin: "agent" })).body.goal.origin).toBeNull();
    const db2 = new BoardDb(":memory:");
    const a = await call(db2, "POST", "/api/goals", NEW, "p1");
    expect(a.status).toBe(201);
    expect(a.body.goal).toMatchObject({ status: "active", origin: "agent" });
    expect(db2.eventsAfter(0).map((e) => e.type)).toContain("goal.created"); // wakes the orchestrator as the operator's would
    const q = await call(db2, "POST", "/api/goals", { ...NEW, text: "Ship v2" }, "p1"); // one open: queued, no `next` asked
    expect(q.body.goal).toMatchObject({ status: "queued", origin: "agent" });
    expect((await call(db2, "POST", "/api/goals", { ...NEW, text: "Ship v3" }, "p1")).status).toBe(409); // one next at most
    const [id, qid] = [a.body.goal.id, q.body.goal.id];
    expect((await call(db2, "PATCH", `/api/goals/${id}`, { text: "Ship v1.1", budget: { maxLots: 3 } }, "p2")).body.goal).toMatchObject({ text: "Ship v1.1", budget: { maxLots: 3 } });
    expect((await call(db2, "PATCH", `/api/goals/${qid}`, { criteria: ["one"] }, "p1")).body.goal.criteria).toEqual(["one"]);
    for (const m of ["pause", "resume", "achieve", "abandon"]) expect((await call(db2, "POST", `/api/goals/${id}/${m}`, undefined, "p1")).status).toBe(403);
    expect((await call(db2, "POST", `/api/goals/${qid}/activate`, undefined, "p1")).status).toBe(403);
    expect((await call(db2, "DELETE", `/api/goals/${qid}`, undefined, "p1")).status).toBe(403);
    await call(db2, "POST", `/api/goals/${id}/pause`);
    expect((await call(db2, "PATCH", `/api/goals/${id}`, { text: "x" }, "p1")).status).toBe(403); // paused: the operator's hand is on it
  });

  it("deletes a waiting next objective, and starts an orphaned one by hand", async () => {
    const db = new BoardDb(":memory:");
    const id = (await call(db, "POST", "/api/goals", NEW)).body.goal.id;
    const qid = (await call(db, "POST", "/api/goals", { ...NEW, next: true })).body.goal.id;
    expect((await call(db, "DELETE", `/api/goals/${qid}`)).status).toBe(204);
    expect((await call(db, "GET", `/api/goals/${qid}`)).status).toBe(404);
    const q2 = (await call(db, "POST", "/api/goals", { ...NEW, next: true })).body.goal.id;
    await call(db, "POST", `/api/goals/${id}/abandon`); // abandoning does not start it
    expect((await call(db, "GET", `/api/goals/${q2}`)).body.goal.status).toBe("queued");
    expect((await call(db, "POST", `/api/goals/${q2}/activate`)).body.goal.status).toBe("active");
  });

  it("counts as its lots the repo's lots launched while it was open", async () => {
    let now = 1_000;
    const db = new BoardDb(":memory:", () => now);
    const before = db.createRun({ repoPath: "/r", cardIds: [], foldInCap: 1, planned: true });
    db.launchRun(before.id);
    now = 2_000;
    const id = (await call(db, "POST", "/api/goals", NEW)).body.goal.id;
    const card = db.createCard({ title: "step", repoPath: "/r" });
    now = 3_000;
    const lot = db.createRun({ repoPath: "/r", cardIds: [card.id], foldInCap: 1, planned: true });
    db.launchRun(lot.id);
    const planned = db.createRun({ repoPath: "/r", cardIds: [], foldInCap: 1, planned: true }); // attached, not spent
    const g = (await call(db, "GET", `/api/goals/${id}`)).body.goal;
    expect(g.spent).toMatchObject({ lots: 1, lotIds: [lot.id, planned.id], cardIds: [card.id] });
  });
});

describe("goal budget and quota", () => {
  it("reads the week's all-models limit", () => {
    const limits = [
      { label: "Current session", percent: 90, resetsAt: null },
      { label: "Current week (Opus)", percent: 50, resetsAt: null },
      { label: "Current week (all models)", percent: 42, resetsAt: null },
    ];
    expect(weekPercent({ limits, checkedAt: 0 })).toBe(42);
    expect(weekPercent(null)).toBeNull();
  });

  it("rejects an out-of-range budget", () => {
    expect(parseBudget({ quotaPct: 0 }, DEFAULT_BUDGET)).toBeTypeOf("string");
    expect(parseBudget({ maxLots: 1.5 }, DEFAULT_BUDGET)).toBeTypeOf("string");
    expect(parseBudget({ deadline: "tomorrow" }, DEFAULT_BUDGET)).toBeTypeOf("string");
    expect(parseBudget({ maxLots: 2 }, DEFAULT_BUDGET)).toEqual({ ...DEFAULT_BUDGET, maxLots: 2 });
  });
});

describe("the start gauge of a lot", () => {
  const usage = { checkedAt: Date.now(), limits: [{ label: "Current week (all models)", percent: 37 }] } as never;
  it("is journaled by the helper; a failed read gives null", async () => {
    const db = new BoardDb(":memory:");
    const run = db.createRun({ repoPath: "/r", cardIds: [], foldInCap: 1, planned: false });
    await recordStartGauge(db, run.id, async () => usage);
    expect(db.runQuota(run.id).start).toBe(37);
    const run2 = db.createRun({ repoPath: "/r", cardIds: [], foldInCap: 1, planned: false });
    await recordStartGauge(db, run2.id, async () => { throw new Error("cli"); });
    expect(db.runQuota(run2.id).start).toBeNull();
  });
  it("a lot created unplanned via POST /api/runs has a start reading", async () => {
    const orig = usageTracker.get;
    usageTracker.get = (async () => usage) as never;
    try {
      const db = new BoardDb(":memory:");
      const card = db.createCard({ title: "c", repoPath: "/r" });
      const r = await call(db, "POST", "/api/runs", { cardIds: [card.id], foldInCap: 1 });
      expect(r.status).toBe(201);
      await new Promise((res) => setTimeout(res, 0));
      expect(db.runQuota(r.body.run.id).start).toBe(37);
    } finally {
      usageTracker.get = orig;
    }
  });
});
