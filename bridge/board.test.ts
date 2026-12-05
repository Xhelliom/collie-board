import { describe, expect, it, spyOn } from "bun:test";
import { COMMENT_EVENT } from "./comments.ts";
import { isLaunching, mentionOwed } from "./mention-wake.ts";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitFreeEnv } from "../scripts/test-env.ts";

import { HC_NO_NOTIFY_HINT } from "./mux/hc.ts";
import {
  agentNameFor,
  commitRequestPrompt,
  isAgentGone,
  isCommitFollowUp,
  isTransientHerdrError,
  promptAndConfirm,
  branchFromTitle,
  cardView,
  cardViews,
  deriveParentStatus,
  CONVERTED_VERDICT,
  convertToAction,
  finishNow,
  finishNowPrompt,
  initialPrompt,
  PUBLISH_HINT,
  promptLanded,
  reconcile,
  reconcileOne,
  NO_AGENT_MS,
  NO_AGENT_REASON,
  releaseSession,
  requestCommit,
  startCard,
  withCardFields,
  wouldCycle,
  RESUME_PROMPT,
} from "./cards.ts";
import type { Config } from "./config.ts";
import { handleBoardRoute, PANE_HEADER, parseCardBody } from "./board-routes.ts";
import { BoardNotifier, COPILOT_DOWN_AFTER } from "./board-notify.ts";
import { NotifyLog } from "./notify-log.ts";
import { BoardDb, pinId, type Card, type CardSession } from "./db.ts";
import {
  adapterFor,
  BUILTIN_ADAPTERS,
  loadAdapters,
  mergeAdapters,
} from "./adapters.ts";
import { contextPercent } from "./context.ts";
import {
  Copilot,
  CopilotCoordinator,
  REVIEW_RETRY_MS,
  dropReasonFor,
  explainPrompt,
  toExplanation,
  isBranchCleanupTodo,
  isEmptyStat,
  isTinyFollowUp,
  normalizeTitle,
  parseJsonish,
  pickCategory,
  pickTag,
  refinePrompt,
  toSubtaskEdits,
  reformulatePrompt,
  reviewPrompt,
  slugBranch,
  toReformulation,
  toReviewResult,
  toSplit,
} from "./copilot.ts";
import {
  backfillBaseRefs,
  baseOf,
  defaultBranchOf,
  isSafeDiffPath,
  mergeConflicts,
  parseNumstat,
  parseUntracked,
  parseWorktreeList,
  type GitRunner,
} from "./git.ts";
import {
  continuationPrompt,
  HandoffCoordinator,
  HANDOFF_REL_PATH,
  handoffPrompt,
  requestHandoff,
} from "./handoff.ts";
import {
  basename,
  withDefaultBaseRef,
  listRepos,
  withDefaultBranches,
  mergeRepoChoices,
  repoRootOf,
  scanRootsFor,
} from "./repos.ts";
import { parseEtime, parseStartTicks, processStartedAt } from "./proc.ts";
import { normalizePath } from "./paths.ts";
import { latestModel, latestUsage } from "./transcript.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import type { AgentStatus, AgentView } from "./types.ts";

// The board's whole point is that a card outlives the pane that worked on it, so these tests are
// mostly about the two directions of that: a pane that disappears must orphan (not lose) its card,
// and a live pane must drive its card's column without any extra plumbing.

function db(): BoardDb {
  return new BoardDb(":memory:");
}

function pane(paneId: string, status: AgentStatus, extra: Partial<AgentView> = {}): AgentView {
  return {
    paneId,
    workspaceId: "w1",
    workspaceLabel: "demo",
    workspaceNumber: 1,
    tabId: "w1:t1",
    agent: "claude",
    status,
    cwd: "/repo",
    focused: false,
    kind: "agent",
    ...extra,
  };
}

function snapshot(panes: AgentView[], bridge: EngineSnapshot["bridge"] = "connected"): EngineSnapshot {
  return { agents: panes, shellPanes: [], workspaces: [], tabs: [], bridge };
}

describe("BoardDb", () => {
  it("round-trips a card, including its JSON acceptance list", () => {
    const store = db();
    const card = store.createCard({
      title: "add the diff view",
      spec: "# spec",
      acceptance: ["renders --stat", "taps into a file diff"],
      repoPath: "/repo",
      baseRef: "main",
    });
    const back = store.getCard(card.id)!;
    expect(back.title).toBe("add the diff view");
    expect(back.acceptance).toEqual(["renders --stat", "taps into a file diff"]);
    expect(back.status).toBe("backlog");
    expect(back.repoPath).toBe("/repo");
  });

  it("keepWorktree defaults to off, and patchCard flips it either way", () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    expect(card.keepWorktree).toBe(false);

    store.patchCard(card.id, { keepWorktree: true });
    expect(store.getCard(card.id)!.keepWorktree).toBe(true);

    store.patchCard(card.id, { keepWorktree: false });
    expect(store.getCard(card.id)!.keepWorktree).toBe(false);
  });

  it("keeps archived cards out of the board list but not out of the database", () => {
    const store = db();
    const a = store.createCard({ title: "live" });
    const b = store.createCard({ title: "gone", status: "archived" });
    expect(store.listCards().map((c) => c.id)).toEqual([a.id]);
    expect(store.listCards({ includeArchived: true }).length).toBe(2);
    expect(store.getCard(b.id)).not.toBeNull();
  });

  it("journals every status change with its reason", () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    store.setStatus(card.id, "working", "agent working");
    const types = store.listEvents(card.id).map((e) => e.type);
    expect(types).toContain("card.status");
    const evt = store.listEvents(card.id).find((e) => e.type === "card.status")!;
    expect(evt.payload).toEqual({ from: "backlog", to: "working", reason: "agent working" });
  });

  it("setStatus to the current status is a no-op — no duplicate journal entries", () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    store.setStatus(card.id, "working", "agent working");
    expect(store.listEvents(card.id).filter((e) => e.type === "card.status")).toHaveLength(0);
  });

  it("keeps at most one open session per card and chains them oldest-first", () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    const first = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    store.closeSession(first.id, "handoff");
    const second = store.openSession({ cardId: card.id, paneId: "w1:p2" });
    expect(store.openSessionFor(card.id)!.id).toBe(second.id);
    expect(store.listSessions(card.id).map((s) => s.paneId)).toEqual(["w1:p1", "w1:p2"]);
    expect(store.listOpenSessions().map((s) => s.id)).toEqual([second.id]);
  });

  it("closing an already-closed session does not rewrite its outcome", () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    store.closeSession(s.id, "handoff");
    store.closeSession(s.id, "lost");
    expect(store.getSession(s.id)!.outcome).toBe("handoff");
  });

  it("round-trips one tag per card, normalised, and no tag at all", () => {
    const store = db();
    const tagged = store.createCard({ title: "a", tag: "  Infra Work  " });
    expect(tagged.tag).toBe("infra work");
    expect(store.getCard(tagged.id)!.tag).toBe("infra work");

    // The absence of a tag is a normal card, not a hole: nothing backfills it, nothing rejects it.
    const bare = store.createCard({ title: "b" });
    expect(bare.tag).toBeNull();

    // A patch is the second writer, and it normalises the same way — otherwise `BUG` and `bug`
    // become two tags with two colours.
    expect(store.patchCard(bare.id, { tag: "BUG" })!.tag).toBe("bug");
    expect(store.patchCard(bare.id, { tag: "   " })!.tag).toBeNull();
    expect(store.patchCard(bare.id, { tag: null })!.tag).toBeNull();
  });

  it("listTags is the inventory: every tag in use, deduped, no card without one", () => {
    const store = db();
    store.createCard({ title: "a", tag: "bug" });
    store.createCard({ title: "b", tag: "Bug" });
    store.createCard({ title: "c" });
    store.createCard({ title: "d", tag: "infra", status: "archived" });
    // Archived counts — filing a card away doesn't unlearn the word.
    expect(store.listTags().sort()).toEqual(["bug", "infra"]);
  });

  it("deleteCard takes its sessions, reviews and journal with it", () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    store.createReview({ cardId: card.id, sessionId: s.id, verdict: "complete" });
    store.deleteCard(card.id);
    expect(store.getCard(card.id)).toBeNull();
    expect(store.listSessions(card.id)).toEqual([]);
    expect(store.listReviews(card.id)).toEqual([]);
    expect(store.listEvents(card.id)).toEqual([]);
  });

});

describe("reconcileOne", () => {
  const card = (status: Card["status"]): Card => ({
    id: "c1",
    title: "x",
    spec: null,
    rawInput: null,
    acceptance: [],
    status,
    repoPath: null,
    baseRef: null,
    branch: null,
    workspaceId: null,
    agentKind: null,
    parentId: null,
    duplicateOf: null,
    dependsOn: null,
    origin: null,
    originCardId: null,
    category: null,
    tag: null,
    position: 0,
    createdAt: 0,
    updatedAt: 0,
    keepWorktree: false,
    autoHandoff: null,
    runId: null,
    phaseId: null,
    templateId: null,
    pipelineId: null,
    environment: null,
    createdBy: null,
    assignee: null,
    claim: null,
    manualChecks: [],
    capability: null,
    usageGroup: null,
    checkVerdicts: {}, checkAside: null,
    held: null,
  });
  const session = (startedAt: number, paneId: string | null = "w1:p1"): CardSession => ({
    id: "s1",
    cardId: "c1",
    paneId,
    agentSessionId: null,
    agentKind: null,
    ctxTokens: null,
    ctxPct: null,
    handoffMd: null,
    outcome: null,
    handoffRequestedAt: null,
    autoHandoffAt: null,
    startedAt,
    endedAt: null,
  });

  it("holds off orphaning inside the grace window — the pane may just not be in the snapshot yet", () => {
    expect(reconcileOne(card("starting"), session(1_000), undefined, 5_000)).toBeNull();
  });

  it("a bare shell never moves a starting card, and stops it after NO_AGENT_MS", () => {
    const shell = pane("w1:p1", "idle", { agent: "shell", kind: "shell" });
    expect(reconcileOne(card("starting"), session(0), shell, NO_AGENT_MS - 1)).toBeNull();
    expect(reconcileOne(card("starting"), session(0), shell, NO_AGENT_MS)).toEqual({ kind: "no-agent" });
    expect(reconcileOne(card("blocked"), session(0), shell, NO_AGENT_MS)).toBeNull();
  });

  it("reconcile closes a no-agent session and puts the card back to ready, journaled", () => {
    const store = db();
    const c = store.createCard({ title: "x", repoPath: "/r", status: "starting" });
    const s = store.openSession({ cardId: c.id, paneId: "w1:p1", agentKind: "claude" });
    const snap = { ...snapshot([]), shellPanes: [pane("w1:p1", "idle", { agent: "shell", kind: "shell" })] };
    reconcile(store, snap, s.startedAt + NO_AGENT_MS);
    expect(store.openSessionFor(c.id)).toBeNull();
    expect(store.getCard(c.id)!.status).toBe("ready");
    expect(store.listEvents(c.id, 10).find((e) => e.type === "card.start_failed")!.payload).toMatchObject({ stage: "no-agent", error: NO_AGENT_REASON });
  });

  it("orphans once the grace window has passed", () => {
    expect(reconcileOne(card("working"), session(0), undefined, 60_000)).toEqual({ kind: "orphan" });
  });

  it("never re-orphans an already-orphaned card", () => {
    expect(reconcileOne(card("orphaned"), session(0), undefined, 60_000)).toBeNull();
  });

  it("never orphans a session that has no pane id yet", () => {
    expect(reconcileOne(card("starting"), session(0, null), undefined, 60_000)).toBeNull();
  });

  it("maps agent status onto the column: working/idle → working, blocked → blocked, done → review", () => {
    expect(reconcileOne(card("starting"), session(0), pane("w1:p1", "working"), 60_000))
      .toEqual({ kind: "column", status: "working" });
    expect(reconcileOne(card("blocked"), session(0), pane("w1:p1", "idle"), 60_000))
      .toEqual({ kind: "column", status: "working" });
    expect(reconcileOne(card("working"), session(0), pane("w1:p1", "blocked"), 60_000))
      .toEqual({ kind: "column", status: "blocked" });
    expect(reconcileOne(card("working"), session(0), pane("w1:p1", "done"), 60_000))
      .toEqual({ kind: "column", status: "review" });
  });

  it("leaves the column alone on an unknown agent status", () => {
    expect(reconcileOne(card("working"), session(0), pane("w1:p1", "unknown"), 60_000)).toBeNull();
  });

  it("KEEPS a reviewing card in review while its agent sits idle — the copilot only reviews what is in review", () => {
    // Herdr reports `done` for an instant and `idle` for as long as the agent waits at its prompt.
    // Mirroring that idle bounced cards in and out of review several times a minute (seen live), and
    // the copilot's review only fires on a card that IS in review at the tick it looks.
    expect(reconcileOne(card("review"), session(0), pane("w1:p1", "idle"), 60_000)).toBeNull();
  });

  it("still takes a reviewing card back out when the agent actually resumes, or asks a question", () => {
    expect(reconcileOne(card("review"), session(0), pane("w1:p1", "working"), 60_000))
      .toEqual({ kind: "column", status: "working" });
    expect(reconcileOne(card("review"), session(0), pane("w1:p1", "blocked"), 60_000))
      .toEqual({ kind: "column", status: "blocked" });
  });
});

describe("releaseSession", () => {
  it("closes the open session when the operator moves a card out of the live columns", () => {
    for (const [status, outcome] of [
      ["done", "done"],
      ["archived", "abandoned"],
      ["backlog", "abandoned"],
      ["ready", "abandoned"],
    ] as const) {
      const store = db();
      const card = store.createCard({ title: "x", status: "working" });
      const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
      releaseSession(store, card.id, status);
      expect(store.getSession(s.id)!.outcome).toBe(outcome);
      expect(store.openSessionFor(card.id)).toBeNull();
    }
  });

  it("leaves the session alone when the card moves BETWEEN live columns", () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    releaseSession(store, card.id, "review");
    expect(store.getSession(s.id)!.outcome).toBeNull();
  });

  it("makes a manual Done STICK — without it the next poll reconciles the decision away", () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    store.openSession({ cardId: card.id, paneId: "w1:p1" });

    releaseSession(store, card.id, "done");
    store.setStatus(card.id, "done", "manual");

    // The agent is still sitting in its pane, exactly as it would be in real life.
    reconcile(store, snapshot([pane("w1:p1", "idle")]));
    expect(store.getCard(card.id)!.status).toBe("done");
  });
});

describe("reconcile", () => {
  it("orphans a card whose pane vanished, and marks its session lost", () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    reconcile(store, snapshot([]), s.startedAt + 60_000);
    expect(store.getCard(card.id)!.status).toBe("orphaned");
    expect(store.getSession(s.id)!.outcome).toBe("lost");
    expect(store.openSessionFor(card.id)).toBeNull();
  });

  it("IGNORES a disconnected snapshot — a socket blip must not orphan the whole board", () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    reconcile(store, snapshot([], "disconnected"), s.startedAt + 60_000);
    expect(store.getCard(card.id)!.status).toBe("working");
    expect(store.getSession(s.id)!.outcome).toBeNull();
  });

  it("moves a card into its pane's column without being asked", () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "starting" });
    store.openSession({ cardId: card.id, paneId: "w1:p1" });
    reconcile(store, snapshot([pane("w1:p1", "blocked")]));
    expect(store.getCard(card.id)!.status).toBe("blocked");
  });

  it("copies the agent's own session id onto the card session so the transcript stays findable", () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    reconcile(store, snapshot([pane("w1:p1", "working", { agentSessionId: "uuid-1" })]));
    expect(store.getSession(s.id)!.agentSessionId).toBe("uuid-1");
  });
});

describe("cardViews", () => {
  it("merges live pane state into the card, and reports null runtime when there is no pane", () => {
    const store = db();
    const live = store.createCard({ title: "live", status: "working" });
    store.openSession({ cardId: live.id, paneId: "w1:p1" });
    const idle = store.createCard({ title: "backlog" });

    const views = cardViews(store, snapshot([pane("w1:p1", "blocked")]));
    const liveView = views.find((v) => v.id === live.id)!;
    const idleView = views.find((v) => v.id === idle.id)!;

    expect(liveView.runtime).toEqual({
      paneId: "w1:p1",
      agent: "claude",
      agentStatus: "blocked",
      cwd: "/repo",
      workspaceId: "w1",
      workspaceLabel: "demo",
    });
    expect(liveView.sessionCount).toBe(1);
    expect(idleView.runtime).toBeNull();
    expect(idleView.session).toBeNull();
  });

  // `session` is already null on a filed card (see ADR 0002) — `wrapupPending` is what lets the
  // screen know a closing report is still in flight when there is otherwise nothing to show for it.
  it("flags a card whose closing report is still in flight, from its last session even though it is closed", () => {
    const store = db();
    const waiting = store.createCard({ title: "waiting", status: "done" });
    const waitingSession = store.openSession({ cardId: waiting.id, paneId: "w1:p1" });
    store.closeSession(waitingSession.id, "done");
    store.patchSession(waitingSession.id, { handoffRequestedAt: 1 });

    const collected = store.createCard({ title: "collected", status: "done" });
    const collectedSession = store.openSession({ cardId: collected.id, paneId: "w2:p1" });
    store.closeSession(collectedSession.id, "done");
    store.patchSession(collectedSession.id, { handoffMd: "here is what I did" });

    const never = store.createCard({ title: "never started" });

    const views = cardViews(store, snapshot([]));
    expect(views.find((v) => v.id === waiting.id)!.wrapupPending).toBe(true);
    expect(views.find((v) => v.id === collected.id)!.wrapupPending).toBe(false);
    expect(views.find((v) => v.id === never.id)!.wrapupPending).toBe(false);
  });

  it("says since when a card is in its status: the last status change, else its creation — in one query", () => {
    let t = 1000;
    const store = new BoardDb(":memory:", () => t);
    const moved = store.createCard({ title: "moved" });
    const still = store.createCard({ title: "still" });
    t = 2000;
    store.setStatus(moved.id, "ready", "test");
    t = 3000;
    store.setStatus(moved.id, "working", "test");
    store.setStatus(moved.id, "working", "same status: no event"); // must not reset the clock
    t = 4000;
    store.recordEvent(moved.id, "card.edited", {}); // another event: not a status change

    let calls = 0;
    const real = store.statusSince.bind(store);
    store.statusSince = (id?: string) => (calls++, real(id));
    const views = cardViews(store, snapshot([]));
    expect(calls).toBe(1);
    expect(views.find((v) => v.id === moved.id)!.statusSince).toBe(3000);
    expect(views.find((v) => v.id === still.id)!.statusSince).toBe(1000);
    expect(cardView(store, snapshot([]), moved.id)!.statusSince).toBe(3000);
    expect(cardView(store, snapshot([]), still.id)!.statusSince).toBe(1000);
  });
});

describe("withCardFields", () => {
  it("overlays the branch onto the pane backing an open session", () => {
    const store = db();
    const card = store.createCard({ title: "x", branch: "board/x" });
    const session = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    store.patchSession(session.id, { ctxTokens: 42_000, ctxPct: 55 });

    const enriched = withCardFields([pane("w1:p1", "working")], store.listOpenSessions(), store)[0]!;
    expect(enriched.branch).toBe("board/x");
    expect(enriched.cardId).toBe(card.id);
    expect(enriched.cardTitle).toBe("x");
    // Context comes from ContextTracker.enrich() now, for EVERY agent pane rather than only the
    // card-backed ones (UI_AUDIT.md G3) — so the card session's stored figure must not leak in here
    // as a second, staler source.
    expect(enriched.ctxPct).toBeUndefined();
    expect(enriched.ctxTokens).toBeUndefined();
  });

  it("leaves a pane with no open session untouched, even while OTHER sessions are open", () => {
    const store = db();
    // A second, unrelated card WITH an open session — proves the join is keyed by paneId, not just
    // "any session exists" (the early return on an empty session list is a different code path).
    const other = store.createCard({ title: "other", branch: "board/other" });
    store.openSession({ cardId: other.id, paneId: "w1:p2" });

    const original = pane("w1:p1", "working");
    const [unchanged] = withCardFields([original], store.listOpenSessions(), store);
    expect(unchanged).toEqual(original);
  });
});

describe("parseCardBody", () => {
  it("requires a non-blank title on create", () => {
    expect(parseCardBody({}, { requireTitle: true })).toEqual({ ok: false, error: "title required" });
    expect(parseCardBody({ title: "   " }, { requireTitle: true })).toEqual({
      ok: false,
      error: "title required",
    });
  });

  it("lets a create declare business — a card whose deliverable is a document", () => {
    expect(parseCardBody({ title: "Offre", category: "business" }, { requireTitle: true })).toEqual({
      ok: true,
      value: { title: "Offre", category: "business" },
    });
    const db = new BoardDb(":memory:");
    const c = db.createCard({ title: "Offre", repoPath: "/repo", category: "business" });
    expect(db.getCard(c.id)!.category).toBe("business");
    db.setRepoGate("/repo", "bun test");
    expect(db.cardGate(db.getCard(c.id)!)).toBeNull();
    expect(db.cardGate({ repoPath: "/repo", category: null })).toBe("bun test");
  });

  it("lets a create declare explore or business, nothing else, and never on a patch", () => {
    expect(parseCardBody({ title: "Why?", category: "explore" }, { requireTitle: true })).toEqual({
      ok: true,
      value: { title: "Why?", category: "explore" },
    });
    expect(parseCardBody({ title: "x", category: "bug" }, { requireTitle: true })).toEqual({
      ok: false,
      error: "category must be explore or business",
    });
    expect(parseCardBody({ category: "explore" }, { requireTitle: false })).toEqual({
      ok: false,
      error: "category is set at creation",
    });
    // Provenance is still not declarable alongside it (ADR 0010): refused outright, not dropped.
    const withOrigin = parseCardBody(
      { title: "x", category: "explore", origin: "copilot", originCardId: "c1" },
      { requireTitle: true },
    );
    expect(withOrigin.ok).toBe(false);
    expect(!withOrigin.ok && withOrigin.error).toContain('"origin" — it is derived by the bridge');
  });

  it("accepts an empty patch", () => {
    expect(parseCardBody({}, { requireTitle: false })).toEqual({ ok: true, value: {} });
  });

  it("rejects an unknown status rather than writing it", () => {
    expect(parseCardBody({ status: "in-progress" }, { requireTitle: false })).toEqual({
      ok: false,
      error: "bad status",
    });
  });

  it("rejects a non-string acceptance entry", () => {
    expect(parseCardBody({ acceptance: ["ok", 3] }, { requireTitle: false })).toEqual({
      ok: false,
      error: "bad acceptance",
    });
  });

  it("normalises blank optional strings to null and trims the rest", () => {
    const parsed = parseCardBody({ title: " ship ", spec: "  ", repoPath: " /repo " }, { requireTitle: true });
    expect(parsed).toEqual({ ok: true, value: { title: "ship", spec: null, repoPath: "/repo" } });
  });

  // The one that fails silently if it regresses: an unlisted key is DROPPED, so the card would be
  // written without complaint and simply arrive with no tag.
  it("carries the tag through, and takes a null as a clear", () => {
    expect(parseCardBody({ tag: " Infra " }, { requireTitle: false })).toEqual({
      ok: true,
      value: { tag: "Infra" },
    });
    expect(parseCardBody({ tag: null }, { requireTitle: false })).toEqual({ ok: true, value: { tag: null } });
    expect(parseCardBody({ tag: 3 }, { requireTitle: false })).toEqual({ ok: false, error: "bad tag" });
  });

  it("refuses unknown keys instead of dropping them", () => {
    expect(parseCardBody({ title: "x", paneId: "w1:p1" }, { requireTitle: true }).ok).toBe(false);
  });

  it("accepts keepWorktree as a plain boolean and rejects anything else", () => {
    expect(parseCardBody({ keepWorktree: true }, { requireTitle: false })).toEqual({
      ok: true,
      value: { keepWorktree: true },
    });
    expect(parseCardBody({ keepWorktree: "yes" }, { requireTitle: false })).toEqual({
      ok: false,
      error: "bad keepWorktree",
    });
  });
});

describe("branchFromTitle", () => {
  it("slugs a dictated title into something git will accept", () => {
    expect(branchFromTitle("Add a diff view, scoped to the branch")).toBe(
      "board/add-a-diff-view-scoped-to-the-branch",
    );
  });

  it("folds accents rather than dropping the letters", () => {
    expect(branchFromTitle("Réécrire la télémétrie")).toBe("board/reecrire-la-telemetrie");
  });

  it("strips every character git rejects in a ref name", () => {
    // ~ ^ : ? * [ \ .. and spaces are all illegal in a ref; none may survive.
    const branch = branchFromTitle("fix~this^that:now?maybe*[x]\\ok..done");
    expect(branch).toBe("board/fix-this-that-now-maybe-x-ok-done");
    expect(branch).not.toMatch(/[~^:?*[\]\\ ]|\.\./);
  });

  it("never emits a trailing or doubled separator", () => {
    expect(branchFromTitle("  spaces   everywhere  ")).toBe("board/spaces-everywhere");
    expect(branchFromTitle("trailing punctuation!!!")).toBe("board/trailing-punctuation");
  });

  it("falls back to a usable name when the title slugs to nothing", () => {
    expect(branchFromTitle("!!! ???")).toBe("board/card");
  });

  it("clips long titles without leaving a dangling dash", () => {
    const branch = branchFromTitle("a".repeat(20) + " " + "b".repeat(60));
    expect(branch.startsWith("board/")).toBe(true);
    expect(branch.endsWith("-")).toBe(false);
    expect(branch.length).toBeLessThanOrEqual("board/".length + 48);
  });

  it("honours a custom prefix", () => {
    expect(branchFromTitle("ship it", "wip/")).toBe("wip/ship-it");
  });
});

describe("initialPrompt", () => {
  const base = {
    id: "c1",
    title: "ship it",
    rawInput: null,
    status: "ready" as const,
    repoPath: null,
    baseRef: null,
    branch: null,
    workspaceId: null,
    agentKind: null,
    parentId: null,
    duplicateOf: null,
    dependsOn: null,
    origin: null,
    originCardId: null,
    category: null,
    tag: null,
    position: 0,
    createdAt: 0,
    updatedAt: 0,
    keepWorktree: false,
    autoHandoff: null,
    runId: null,
    phaseId: null,
    templateId: null,
    pipelineId: null,
    environment: null,
    createdBy: null,
    assignee: null,
    claim: null,
    manualChecks: [],
    capability: null,
    usageGroup: null,
    checkVerdicts: {}, checkAside: null,
    held: null,
  };

  it("uses the spec, with the acceptance criteria spelled out as a checklist", () => {
    const text = initialPrompt({ ...base, spec: "Rewrite the parser.", acceptance: ["tests pass", "no new deps"] });
    expect(text).toContain("Rewrite the parser.");
    expect(text).toContain("- tests pass");
    expect(text).toContain("- no new deps");
  });

  it("falls back to the title when there is no spec", () => {
    expect(initialPrompt({ ...base, spec: null, acceptance: [] })).toBe(`ship it\n\n${PUBLISH_HINT}`);
  });
});

// A fake herdr that records what it was asked to do. `fail` makes the named method throw, which is
// how the start sequence's partial-failure branches get exercised without a live server.
function fakeHerdr(fail: Set<string> = new Set(), readyAfter?: number) {
  const calls: string[] = [];
  const client = {
    async createWorktree(opts: { branch: string }) {
      calls.push("createWorktree");
      if (fail.has("createWorktree")) throw new Error("existe déjà");
      return {
        checkoutPath: `/wt/${opts.branch}`,
        branch: opts.branch,
        workspaceId: "wZ",
        workspaceLabel: opts.branch,
        tabId: "wZ:t1",
        paneId: "wZ:p1",
        alreadyOpen: false,
      };
    },
    async openWorktree(opts: { branch: string }) {
      calls.push("openWorktree");
      if (fail.has("openWorktree")) throw new Error("no such worktree");
      return {
        checkoutPath: `/wt/${opts.branch}`,
        branch: opts.branch,
        workspaceId: "wZ",
        workspaceLabel: opts.branch,
        tabId: "wZ:t1",
        paneId: "wZ:p1",
        alreadyOpen: true,
      };
    },
    async sendPaneKeys() {
      calls.push("sendPaneKeys");
    },
    // `pane.get` on the start path: "is an agent already sitting in this worktree?". Absent from the
    // reply unless the fixture says otherwise, which is the ordinary "empty shell" case.
    async getPane() {
      calls.push("getPane");
      return fail.has("agentPresent") ? { agent: "claude" } : {};
    },
    async getAgent() {
      calls.push("getAgent");
      // Ready only once the caller has polled at least once — mirrors herdr, where agent.start
      // returns long before `interactive_ready` flips.
      const polls = calls.filter((c) => c === "getAgent").length;
      if (fail.has("neverReady")) return { interactive_ready: false };
      // `promptSwallowed` reproduces herdr's real behaviour: the prompt lands in the input box but
      // is never submitted, so the agent stays idle and needs an Enter.
      const agent_status = fail.has("promptSwallowed") ? "idle" : "working";
      return { interactive_ready: polls >= (readyAfter ?? 1), agent_status };
    },
    async startAgent() {
      calls.push("startAgent");
      if (fail.has("startAgent")) throw new Error("agent never became ready");
      // "busy:N" makes the first N attempts fail the way a still-booting shell does.
      const busy = [...fail].find((f) => f.startsWith("busy:"));
      if (busy && calls.filter((c) => c === "startAgent").length <= Number(busy.slice(5))) {
        throw new Error("herdr agent.start: agent_pane_busy: pane is not an available shell");
      }
    },
    async promptAgent() {
      calls.push("promptAgent");
      if (fail.has("promptAgent")) throw new Error("prompt rejected");
      // "notready:N" makes the first N prompts fail the way herdr does while the agent registers.
      const nr = [...fail].find((f) => f.startsWith("notready:"));
      if (nr && calls.filter((c) => c === "promptAgent").length <= Number(nr.slice(9))) {
        throw new Error("herdr agent.prompt: agent_not_ready: not an active named agent");
      }
    },
  };
  return { client, calls };
}

const startCfg = { boardAgentKind: "claude", boardMaxAgents: 2, boardBranchPrefix: "board/" } as Config;

describe("startCard: an @agent left while no agent ran", () => {
  const owed = async (fail: Set<string>) => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo", baseRef: "main", status: "ready" });
    store.recordEvent(card.id, COMMENT_EVENT, { by: "bob@x.io", as: "person", text: "@agent regarde", mentions: ["agent"] });
    const { client } = fakeHerdr(fail);
    let text = "";
    let launchingAtPrompt = false;
    const promptAgent = client.promptAgent;
    (client as { promptAgent: (o: { text: string }) => Promise<void> }).promptAgent = async (o) => ((text = o.text), (launchingAtPrompt = isLaunching(card.id)), promptAgent());
    await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });
    return { text, launchingAtPrompt, stillLaunching: isLaunching(card.id), owed: mentionOwed(store, card.id) };
  };

  it("rides the brief and is journaled once the prompt landed; the waker is kept out meanwhile", async () => {
    const got = await owed(new Set());
    expect(got.text).toContain("[fil] bob@x.io t'a mentionné");
    expect(got.launchingAtPrompt).toBe(true);
    expect(got.stillLaunching).toBe(false);
    expect(got.owed).toBeNull();
  });

  it("stays owed when the prompt did not take — the waker tells it later", async () => {
    const got = await owed(new Set(["promptSwallowed"]));
    expect(got.text).toContain("[fil]");
    expect(got.stillLaunching).toBe(false);
    expect(got.owed?.from).toBe("bob@x.io");
  });
});

describe("startCard", () => {
  it("creates the worktree, launches the agent, sends the spec, and opens a session", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo", baseRef: "main", status: "ready" });
    const { client, calls } = fakeHerdr();
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(true);
    // The getAgent around promptAgent is promptAndConfirm reading the turn, then checking the prompt actually got submitted.
    expect(calls).toEqual(["createWorktree", "getPane", "startAgent", "getAgent", "getAgent", "promptAgent", "getAgent"]);
    const after = store.getCard(card.id)!;
    expect(after.status).toBe("starting");
    expect(after.branch).toBe("board/ship-it");
    expect(after.workspaceId).toBe("wZ");
    expect(store.openSessionFor(card.id)!.paneId).toBe("wZ:p1");
  });

  it("asks an agent launched under hc to start its helpers with --no-notify, and only under hc", async () => {
    const sent = async (workspaceId: string) => {
      const store = db();
      const card = store.createCard({ title: "ship it", repoPath: "/repo", baseRef: "main", status: "ready" });
      const { client } = fakeHerdr();
      const createWorktree = client.createWorktree;
      client.createWorktree = async (o: { branch: string }) => ({ ...(await createWorktree(o)), workspaceId });
      let text = "";
      const promptAgent = client.promptAgent;
      (client as { promptAgent: (o: { text: string }) => Promise<void> }).promptAgent = async (o) => ((text = o.text), promptAgent());
      expect((await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} })).ok).toBe(true);
      return text;
    };
    expect(await sent("hc")).toContain(HC_NO_NOTIFY_HINT);
    expect(await sent("wZ")).not.toContain("--no-notify");
  });

  it("pre-trusts a Claude checkout before the agent starts — the dialog defaults to « No, exit »", async () => {
    const store = db();
    const card = store.createCard({ title: "never opened", repoPath: "/repo", baseRef: "main", status: "ready" });
    const { client } = fakeHerdr();
    const file = join(process.env.CLAUDE_CONFIG_DIR!, ".claude.json");
    let trustedAtStart: unknown;
    const startAgent = client.startAgent;
    client.startAgent = async () => {
      trustedAtStart = JSON.parse(readFileSync(file, "utf8")).projects["/wt/board/never-opened"]?.hasTrustDialogAccepted;
      return startAgent();
    };
    expect((await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} })).ok).toBe(true);
    expect(trustedAtStart).toBe(true);
  });

  it("falls back to opening the worktree when the checkout already exists (the relaunch path)", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo", branch: "board/ship-it" });
    const { client, calls } = fakeHerdr(new Set(["createWorktree"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(true);
    expect(calls).toEqual([
      "createWorktree",
      "openWorktree",
      "getPane",
      "startAgent",
      "getAgent",
      "getAgent",
      "promptAgent",
      "getAgent",
    ]);
  });

  it("refuses a card with no repo path instead of guessing one", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it" });
    const { client, calls } = fakeHerdr();
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res).toMatchObject({ ok: false, error: { kind: "no-repo" } });
    expect(calls).toEqual([]);
  });

  it("refuses to start a card that is already running", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    store.openSession({ cardId: card.id, paneId: "wZ:p1" });
    const { client } = fakeHerdr(new Set(["agentPresent"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });
    expect(res).toMatchObject({ ok: false, error: { kind: "already-running" } });
  });

  it("relaunches a card whose session is left on a bare shell (a reboot), in the same worktree", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo", branch: "board/ship-it", status: "working" });
    const old = store.openSession({ cardId: card.id, paneId: "wZ:p1" });
    const { client, calls } = fakeHerdr(new Set(["createWorktree"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });
    expect(res.ok).toBe(true);
    expect(store.listSessions(card.id).find((s) => s.id === old.id)!.outcome).toBe("lost");
    expect(calls).toContain("openWorktree");
    expect(store.getCard(card.id)!.branch).toBe("board/ship-it");
  });

  it("never restarts a card still starting, even on a shell", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo", status: "starting" });
    store.openSession({ cardId: card.id, paneId: "wZ:p1" });
    const res = await startCard(store, fakeHerdr().client as never, startCfg, card.id, { sleep: async () => {} });
    expect(res).toMatchObject({ ok: false, error: { kind: "already-running" } });
  });

  it("resumes the last agent's conversation when its transcript is on disk, without re-sending the spec", async () => {
    const root = mkdtempSync(join(tmpdir(), "resume-"));
    const id = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    mkdirSync(join(root, "-wt-board-ship-it"));
    writeFileSync(join(root, "-wt-board-ship-it", `${id}.jsonl`), "");
    const store = db();
    const card = store.createCard({ title: "ship it", spec: "the spec", repoPath: "/repo", branch: "board/ship-it", status: "orphaned" });
    const s = store.openSession({ cardId: card.id, paneId: "wZ:p0", agentSessionId: id });
    store.closeSession(s.id, "lost");
    const { client } = fakeHerdr(new Set(["createWorktree"]));
    let args: unknown;
    let text = "";
    const startAgent = client.startAgent;
    (client as { startAgent: (o: { args?: string[] }) => Promise<void> }).startAgent = async (o) => ((args = o.args), startAgent());
    const promptAgent = client.promptAgent;
    (client as { promptAgent: (o: { text: string }) => Promise<void> }).promptAgent = async (o) => ((text = o.text), promptAgent());
    const res = await startCard(store, client as never, { ...startCfg, transcriptRoot: root }, card.id, { sleep: async () => {} });
    expect(res.ok).toBe(true);
    expect(args).toEqual(["--resume", id]);
    expect(text).toBe(RESUME_PROMPT);
    expect(store.openSessionFor(card.id)!.agentSessionId).toBe(id);
  });

  it("starts afresh when the last conversation's transcript is gone", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo", branch: "board/ship-it", status: "orphaned" });
    const s = store.openSession({ cardId: card.id, paneId: "wZ:p0", agentSessionId: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" });
    store.closeSession(s.id, "lost");
    const { client } = fakeHerdr(new Set(["createWorktree"]));
    let args: unknown = "unset";
    const startAgent = client.startAgent;
    (client as { startAgent: (o: { args?: string[] }) => Promise<void> }).startAgent = async (o) => ((args = o.args), startAgent());
    const res = await startCard(store, client as never, { ...startCfg, transcriptRoot: mkdtempSync(join(tmpdir(), "none-")) }, card.id, { sleep: async () => {} });
    expect(res.ok).toBe(true);
    expect(args).toBeUndefined();
  });

  it("enforces the concurrency semaphore from the DATABASE, so a restart doesn't forget", async () => {
    const store = db();
    for (let i = 0; i < 2; i++) {
      const busy = store.createCard({ title: `busy ${i}`, repoPath: "/repo" });
      store.openSession({ cardId: busy.id, paneId: `wZ:p${i}` });
    }
    const card = store.createCard({ title: "third", repoPath: "/repo" });
    const { client, calls } = fakeHerdr();
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res).toMatchObject({ ok: false, error: { kind: "busy" } });
    expect(calls).toEqual([]);
  });

  it("lets the settings screen's limit override the env default, in both directions", async () => {
    const store = db();
    const busy = store.createCard({ title: "busy", repoPath: "/repo" });
    store.openSession({ cardId: busy.id, paneId: "wZ:p0" });
    const card = store.createCard({ title: "second", repoPath: "/repo" });

    // One running, env default 2 — allowed until the operator says one at a time.
    store.setMaxAgents(1);
    const refused = await startCard(store, fakeHerdr().client as never, startCfg, card.id, {
      sleep: async () => {},
    });
    expect(refused).toMatchObject({ ok: false, error: { kind: "busy" } });
    expect((refused as { error: { message: string } }).error.message).toContain("1 agents");

    // And raising it takes effect on the next tap, without a bridge restart.
    store.setMaxAgents(4);
    const { client, calls } = fakeHerdr();
    const ok = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });
    expect(ok.ok).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
  });

  it("remembers the worktree even when agent.start fails, so a retry doesn't re-create it", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client } = fakeHerdr(new Set(["startAgent"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(false);
    const after = store.getCard(card.id)!;
    expect(after.workspaceId).toBe("wZ");
    expect(after.branch).toBe("board/ship-it");
    expect(store.listEvents(card.id).some((e) => e.type === "card.start_failed")).toBe(true);
  });

  it("a failed agent.start leaves the card RETRYABLE — it must not wedge on a live shell pane", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const failing = fakeHerdr(new Set(["startAgent"]));
    await startCard(store, failing.client as never, startCfg, card.id, { sleep: async () => {} });

    // The session is closed and the card is startable again — the pane is a bare shell, so
    // reconciliation would never orphan it and "already running" would be permanent.
    expect(store.openSessionFor(card.id)).toBeNull();
    expect(store.getCard(card.id)!.status).toBe("ready");

    const retry = fakeHerdr(new Set(["createWorktree"]));
    const res = await startCard(store, retry.client as never, startCfg, card.id, { sleep: async () => {} });
    expect(res.ok).toBe(true);
    expect(retry.calls).toContain("openWorktree");
  });

  it("keeps the session when only the prompt fails — the agent is up and drivable by hand", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client } = fakeHerdr(new Set(["promptAgent"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(false);
    expect(store.openSessionFor(card.id)).not.toBeNull();
  });

  it("reports the CREATE error, not the open error, when both fail", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client } = fakeHerdr(new Set(["createWorktree", "openWorktree"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });
    expect(res).toMatchObject({ ok: false, error: { kind: "herdr", message: "existe déjà" } });
  });
});

// Real git, a real `origin`, and a second clone standing in for GitHub merging PRs: the bug is
// entirely where the refs stand when the branch is cut.
describe("startCard — forks from the more complete of the local base and origin's", () => {
  const env = { ...gitFreeEnv, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  function sh(cwd: string, ...args: string[]): string {
    const r = Bun.spawnSync(["git", "-c", "commit.gpgsign=false", ...args], { cwd, env });
    if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
    return r.stdout.toString().trim();
  }
  function commit(cwd: string, file: string, text: string, msg: string): string {
    writeFileSync(join(cwd, file), text);
    sh(cwd, "add", file);
    sh(cwd, "commit", "-qm", msg);
    return sh(cwd, "rev-parse", "HEAD");
  }
  function world() {
    const root = mkdtempSync(join(tmpdir(), "collie-base-"));
    const [repo, origin, github] = [join(root, "repo"), join(root, "origin.git"), join(root, "github")];
    sh(root, "init", "-q", "-b", "main", repo);
    commit(repo, "README", "x\n", "init");
    sh(root, "clone", "-q", "--bare", repo, origin);
    sh(repo, "remote", "add", "origin", origin);
    sh(repo, "fetch", "-q", "origin");
    sh(root, "clone", "-q", origin, github);
    return { repo, github };
  }
  /** fakeHerdr, except `worktree.create` really cuts the branch, from the base it is handed. */
  function herdrOn(repo: string) {
    const { client, calls } = fakeHerdr();
    const createWorktree = async (opts: { branch: string; base?: string | null }) => {
      calls.push("createWorktree");
      const checkoutPath = `${repo}-${opts.branch.replace(/\//g, "-")}`;
      sh(repo, "worktree", "add", "-q", "-b", opts.branch, checkoutPath, ...(opts.base ? [opts.base] : []));
      return { checkoutPath, branch: opts.branch, workspaceId: "wZ", workspaceLabel: opts.branch, tabId: "wZ:t1", paneId: "wZ:p1", alreadyOpen: false };
    };
    return { client: { ...client, createWorktree }, calls };
  }
  const start = (store: BoardDb, repo: string, title: string) => {
    const card = store.createCard({ title, repoPath: repo, baseRef: "main", status: "ready" });
    return startCard(store, herdrOn(repo).client as never, startCfg, card.id, { sleep: async () => {} });
  };

  it("a card started after a PR landed on origin has its merge, and does not conflict with it", async () => {
    const { repo, github } = world();
    const store = db();
    const first = await start(store, repo, "first");
    expect(first.ok).toBe(true);
    commit(`${repo}-board-first`, "shared.txt", "first\n", "first card");
    sh(`${repo}-board-first`, "push", "-q", "origin", "board/first");
    // GitHub merges the PR. Nobody touches the local main.
    sh(github, "pull", "-q", "--no-rebase", "--no-ff", "origin", "board/first");
    sh(github, "push", "-q", "origin", "main");
    const merged = sh(github, "rev-parse", "HEAD");
    if (first.ok) store.closeSession(first.value.session.id, "done");

    expect((await start(store, repo, "second")).ok).toBe(true);
    sh(repo, "merge-base", "--is-ancestor", merged, "board/second");
    commit(`${repo}-board-second`, "shared.txt", "first\nsecond\n", "second card");
    // What the PR gesture asks before pushing (ADR 0014). Cut from the stale main, this is add/add.
    expect(await mergeConflicts(repo, "origin/main", "board/second")).toEqual({ ok: true, files: [] });
  });

  it("a card started after a local-only integration has it — origin does not win over the local base", async () => {
    const { repo } = world();
    const local = commit(repo, "local.txt", "x\n", "merged through the board, never pushed");
    expect((await start(db(), repo, "next")).ok).toBe(true);
    sh(repo, "merge-base", "--is-ancestor", local, "board/next");
  });

  it("moves a base that is checked out nowhere, by its ref alone", async () => {
    const { repo, github } = world();
    sh(repo, "switch", "-q", "-c", "side");
    const remote = commit(github, "remote.txt", "x\n", "landed on origin");
    sh(github, "push", "-q", "origin", "main");
    expect((await start(db(), repo, "next")).ok).toBe(true);
    sh(repo, "merge-base", "--is-ancestor", remote, "board/next");
    expect(sh(repo, "rev-parse", "main")).toBe(remote);
  });

  it("refuses when both sides have their own commits, and cuts nothing", async () => {
    const { repo, github } = world();
    commit(repo, "local.txt", "x\n", "local only");
    commit(github, "remote.txt", "x\n", "origin only");
    sh(github, "push", "-q", "origin", "main");
    const store = db();
    const card = store.createCard({ title: "next", repoPath: repo, baseRef: "main", status: "ready" });
    const { client, calls } = herdrOn(repo);
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res).toMatchObject({ ok: false, error: { kind: "stale-base" } });
    expect((res as { error: { message: string } }).error.message).toContain("1 commit(s) only here, 1 only on origin");
    expect(calls).toEqual([]);
    expect(store.getCard(card.id)!.status).toBe("ready");
  });
});

describe("agentNameFor", () => {
  it("drops the branch prefix — herdr rejects a name containing '/'", () => {
    expect(agentNameFor("board/add-a-diff-view")).toBe("add-a-diff-view");
  });

  it("forces a leading lowercase letter", () => {
    expect(agentNameFor("board/2fa-login")).toBe("fa-login");
    expect(agentNameFor("board/-leading-dash")).toBe("leading-dash");
  });

  it("clips to herdr's 32-character ceiling without a trailing separator", () => {
    const name = agentNameFor(`board/${"ab-".repeat(20)}`);
    expect(name.length).toBeLessThanOrEqual(32);
    expect(name).toMatch(/^[a-z][a-z0-9_-]*$/);
    expect(name.endsWith("-")).toBe(false);
  });

  it("always returns something herdr will accept, even from an unusable branch", () => {
    expect(agentNameFor("board/123")).toBe("card");
    expect(agentNameFor("")).toBe("card");
  });
});

describe("startCard — the pane isn't a shell yet", () => {
  it("retries agent.start while herdr says agent_pane_busy (a shell still sourcing its rc)", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client, calls } = fakeHerdr(new Set(["busy:2"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(true);
    expect(calls.filter((c) => c === "startAgent")).toHaveLength(3);
  });

  it("gives up after the attempt budget rather than retrying forever", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client, calls } = fakeHerdr(new Set(["busy:99"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res).toMatchObject({ ok: false, error: { kind: "herdr" } });
    expect(calls.filter((c) => c === "startAgent")).toHaveLength(6);
  });

  it("does NOT retry a real failure — only agent_pane_busy is transient", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client, calls } = fakeHerdr(new Set(["startAgent"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(false);
    expect(calls.filter((c) => c === "startAgent")).toHaveLength(1);
  });
});

describe("isTransientHerdrError", () => {
  it("recognises the two 'not yet' codes and nothing else", () => {
    expect(isTransientHerdrError(new Error("herdr agent.start: agent_pane_busy: …"))).toBe(true);
    expect(isTransientHerdrError(new Error("herdr agent.prompt: agent_not_ready: …"))).toBe(true);
    expect(isTransientHerdrError(new Error("herdr agent.start: invalid_agent_name: …"))).toBe(false);
    expect(isTransientHerdrError(new Error("timed out after 5000ms"))).toBe(false);
    expect(isTransientHerdrError("agent_not_ready")).toBe(false);
  });
});

describe("isAgentGone", () => {
  it("tells 'not any more' apart from 'not yet' and from a real failure", () => {
    // The real message, from a card filed after a restart: its pane was still there, the agent in it
    // was not. Every caller turns this into "start the card again" rather than showing the code.
    expect(isAgentGone(new Error("herdr agent.prompt: agent_not_found: agent target w44:p1 not found"))).toBe(true);
    expect(isAgentGone(new Error("herdr agent.prompt: agent_not_ready: …"))).toBe(false);
    expect(isAgentGone(new Error("herdr agent.prompt: pane_not_found: …"))).toBe(false);
    expect(isAgentGone("agent_not_found")).toBe(false);
  });
});

describe("startCard — the agent isn't a prompt target yet", () => {
  it("retries agent.prompt while herdr says agent_not_ready", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client, calls } = fakeHerdr(new Set(["notready:2"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(true);
    expect(calls.filter((c) => c === "promptAgent")).toHaveLength(3);
  });
});

describe("waitForAgentReady (through startCard)", () => {
  it("polls agent.get until interactive_ready before prompting — agent.start does not wait", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client, calls } = fakeHerdr(new Set(), 3);
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(true);
    // 3 readiness polls, then the prompt, then promptAndConfirm's own check.
    expect(calls).toEqual([
      "createWorktree",
      "getPane",
      "startAgent",
      "getAgent",
      "getAgent",
      "getAgent",
      "getAgent",
      "promptAgent",
      "getAgent",
    ]);
  });

  it("fails the start when the agent never becomes ready, instead of prompting into the void", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client, calls } = fakeHerdr(new Set(["neverReady"]));
    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res).toMatchObject({ ok: false, error: { kind: "herdr" } });
    expect(calls).not.toContain("promptAgent");
    // And the card is left retryable, not wedged (same rule as a failed agent.start).
    expect(store.openSessionFor(card.id)).toBeNull();
    expect(store.getCard(card.id)!.status).toBe("ready");
  });
});

describe("git — worktree resolution and diff parsing", () => {
  it("parses `git worktree list --porcelain` into (path, branch) pairs", () => {
    const out = [
      "worktree /home/me/repo",
      "HEAD abc123",
      "branch refs/heads/main",
      "",
      "worktree /home/me/.herdr/worktrees/repo/board-x",
      "HEAD def456",
      "branch refs/heads/board/x",
      "",
    ].join("\n");
    // POSIX fixtures, parsed as POSIX: the win32 spelling has its own case just below.
    expect(parseWorktreeList(out, "linux")).toEqual([
      { path: "/home/me/repo", branch: "main" },
      { path: "/home/me/.herdr/worktrees/repo/board-x", branch: "board/x" },
    ]);
  });

  it("spells a Git for Windows worktree path the way Node and herdr do", () => {
    expect(parseWorktreeList("worktree C:/Users/me/repo\nbranch refs/heads/main\n", "win32")).toEqual([
      { path: "C:\\Users\\me\\repo", branch: "main" },
    ]);
  });

  it("reports a detached worktree with a null branch rather than dropping it", () => {
    const out = ["worktree /tmp/det", "HEAD abc123", "detached", ""].join("\n");
    expect(parseWorktreeList(out, "linux")).toEqual([{ path: "/tmp/det", branch: null }]);
  });

  it("parses numstat, treating a binary file's '-' counts as zero", () => {
    const out = "12\t3\tsrc/a.ts\n-\t-\tassets/logo.png\n";
    expect(parseNumstat(out)).toEqual([
      { path: "src/a.ts", added: 12, removed: 3, kind: "text" },
      { path: "assets/logo.png", added: 0, removed: 0, kind: "binary" },
    ]);
  });

  it("keeps a path containing a tab intact", () => {
    expect(parseNumstat("1\t0\tweird\tname.ts\n")[0]!.path).toBe("weird\tname.ts");
  });

  it("picks untracked files out of status --porcelain and ignores tracked changes", () => {
    const out = " M src/a.ts\n?? src/new.ts\n?? docs/\nA  src/added.ts\n";
    expect(parseUntracked(out)).toEqual(["src/new.ts", "docs/"]);
  });
});

describe("isSafeDiffPath", () => {
  it("accepts a path inside the checkout", () => {
    expect(isSafeDiffPath("/wt/card", "src/a.ts")).toBe(true);
  });

  it("rejects traversal out of the checkout", () => {
    expect(isSafeDiffPath("/wt/card", "../../etc/passwd")).toBe(false);
    expect(isSafeDiffPath("/wt/card", "/etc/passwd")).toBe(false);
  });

  it("rejects an option-looking argument even though call sites also use `--`", () => {
    expect(isSafeDiffPath("/wt/card", "--output=/tmp/x")).toBe(false);
    expect(isSafeDiffPath("/wt/card", "-p")).toBe(false);
  });

  it("rejects an empty path and an embedded NUL", () => {
    expect(isSafeDiffPath("/wt/card", "")).toBe(false);
    expect(isSafeDiffPath("/wt/card", "a\0b")).toBe(false);
  });

  it("on win32, accepts a checkout spelled with / or \\ in any case, and keeps every refusal", () => {
    for (const cwd of ["C:/Users/me/wt", "C:\\Users\\me\\wt", "c:\\users\\ME\\wt"]) {
      expect(isSafeDiffPath(cwd, "README.md", "win32")).toBe(true);
      expect(isSafeDiffPath(cwd, "src\\a.ts", "win32")).toBe(true);
      expect(isSafeDiffPath(cwd, "..\\..\\etc", "win32")).toBe(false);
      expect(isSafeDiffPath(cwd, "../wt-other/x", "win32")).toBe(false);
      expect(isSafeDiffPath(cwd, "D:\\x", "win32")).toBe(false);
      expect(isSafeDiffPath(cwd, "-p", "win32")).toBe(false);
      expect(isSafeDiffPath(cwd, "", "win32")).toBe(false);
    }
  });

  it("does not let a sibling directory that shares the prefix through", () => {
    expect(isSafeDiffPath("/wt/card", "../card-evil/x")).toBe(false);
  });
});

describe("latestUsage", () => {
  const row = (o: Record<string, unknown>) => JSON.stringify(o);

  it("sums input + cache_creation + cache_read on the newest assistant turn", () => {
    const log = [
      row({ type: "assistant", message: { usage: { input_tokens: 1, cache_read_input_tokens: 10 } } }),
      row({
        type: "assistant",
        message: {
          usage: {
            input_tokens: 2,
            cache_creation_input_tokens: 1458,
            cache_read_input_tokens: 397568,
            output_tokens: 1054,
          },
        },
      }),
    ].join("\n");
    expect(latestUsage(log)).toEqual({ tokens: 399_028, outputTokens: 1054 });
  });

  it("SKIPS sidechains — a subagent's small window would read as a nearly-empty session", () => {
    const log = [
      row({ type: "assistant", message: { usage: { cache_read_input_tokens: 180_000 } } }),
      row({
        type: "assistant",
        isSidechain: true,
        message: { usage: { cache_read_input_tokens: 4_000 } },
      }),
    ].join("\n");
    expect(latestUsage(log)!.tokens).toBe(180_000);
  });

  it("takes the NEWEST turn, not the largest — /compact really does shrink the window", () => {
    const log = [
      row({ type: "assistant", message: { usage: { cache_read_input_tokens: 190_000 } } }),
      row({ type: "assistant", message: { usage: { cache_read_input_tokens: 12_000 } } }),
    ].join("\n");
    expect(latestUsage(log)!.tokens).toBe(12_000);
  });

  it("returns null for a log with no assistant usage at all (level 3)", () => {
    expect(latestUsage("")).toBeNull();
    expect(latestUsage(row({ type: "user", message: { content: "hi" } }))).toBeNull();
  });

  it("survives the clipped first line of a tail read and other junk", () => {
    const log = [
      '{"type":"assistant","message":{"usage":{"cache_re',
      row({ type: "assistant", message: { usage: { cache_read_input_tokens: 5 } } }),
    ].join("\n");
    expect(latestUsage(log)!.tokens).toBe(5);
  });

  it("ignores a usage block that sums to zero rather than reporting 0 %", () => {
    const log = [
      row({ type: "assistant", message: { usage: { cache_read_input_tokens: 900 } } }),
      row({ type: "assistant", message: { usage: { output_tokens: 40 } } }),
    ].join("\n");
    expect(latestUsage(log)!.tokens).toBe(900);
  });
});

describe("latestModel", () => {
  const row = (o: Record<string, unknown>) => JSON.stringify(o);

  it("reads message.model off the newest non-sidechain assistant turn", () => {
    const log = [
      row({ type: "assistant", message: { model: "claude-sonnet-4-5" } }),
      row({ type: "assistant", message: { model: "claude-opus-5" } }),
    ].join("\n");
    expect(latestModel(log)).toBe("claude-opus-5");
  });

  it("skips sidechains and rows with no model, like latestUsage does", () => {
    const log = [
      row({ type: "assistant", message: { model: "claude-opus-5" } }),
      row({ type: "assistant", isSidechain: true, message: { model: "claude-haiku-4-5" } }),
      row({ type: "assistant", message: { usage: { input_tokens: 3 } } }),
      row({ type: "user", message: { content: "hi" } }),
    ].join("\n");
    expect(latestModel(log)).toBe("claude-opus-5");
  });

  it("returns null when no assistant turn names a model", () => {
    expect(latestModel("")).toBeNull();
    expect(latestModel(row({ type: "assistant", message: { usage: { input_tokens: 3 } } }))).toBeNull();
  });
});

describe("contextPercent", () => {
  it("rounds to a whole percent", () => {
    expect(contextPercent(100_000, 200_000)).toBe(50);
    expect(contextPercent(399_028, 1_000_000)).toBe(40);
  });

  it("clamps above the window rather than showing 130 %", () => {
    expect(contextPercent(260_000, 200_000)).toBe(100);
  });

  it("returns null for nonsense inputs instead of NaN", () => {
    expect(contextPercent(0, 200_000)).toBeNull();
    expect(contextPercent(1000, 0)).toBeNull();
  });
});

describe("handoff prompts", () => {
  const card: Card = {
    id: "c1",
    title: "rewrite the parser",
    spec: "Rewrite the parser to be streaming.",
    rawInput: null,
    acceptance: ["handles a 2GB file", "no new deps"],
    status: "working",
    repoPath: "/repo",
    baseRef: "main",
    branch: "board/rewrite",
    workspaceId: "wZ",
    agentKind: "claude",
    parentId: null,
    duplicateOf: null,
    dependsOn: null,
    origin: null,
    originCardId: null,
    category: null,
    tag: null,
    position: 0,
    createdAt: 0,
    updatedAt: 0,
    keepWorktree: false,
    autoHandoff: null,
    runId: null,
    phaseId: null,
    templateId: null,
    pipelineId: null,
    environment: null,
    createdBy: null,
    assignee: null,
    claim: null,
    manualChecks: [],
    capability: null,
    usageGroup: null,
    checkVerdicts: {}, checkAside: null,
    held: null,
  };

  it("asks for decisions-and-why, not a file list git already has", () => {
    const p = handoffPrompt();
    expect(p).toContain(HANDOFF_REL_PATH);
    expect(p).toMatch(/AND WHY/);
    expect(p).toMatch(/next step/i);
  });

  it("opens the incoming agent on the note, the spec and the acceptance criteria", () => {
    const p = continuationPrompt(card);
    expect(p).toContain(HANDOFF_REL_PATH);
    expect(p).toContain("Rewrite the parser to be streaming.");
    expect(p).toContain("- handles a 2GB file");
  });

  it("falls back to the title when a card has no spec", () => {
    expect(continuationPrompt({ ...card, spec: null, acceptance: [] })).toContain("rewrite the parser");
  });
});

describe("requestHandoff", () => {
  const noSleep = async () => {};
  const herdrOk = {
    async promptAgent() {},
    async getAgent() {
      return { agent_status: "working" };
    },
    async sendPaneKeys() {},
  };

  it("refuses a card with no running agent", async () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    const res = await requestHandoff(store, herdrOk as never, card.id, noSleep);
    expect(res).toMatchObject({ ok: false, error: { kind: "no-session" } });
  });

  it("stamps the request on the session so it survives a bridge restart", async () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    const res = await requestHandoff(store, herdrOk as never, card.id, noSleep);

    expect(res.ok).toBe(true);
    expect(store.getSession(s.id)!.handoffRequestedAt).not.toBeNull();
    expect(store.listEvents(card.id).some((e) => e.type === "handoff.requested")).toBe(true);
  });

  it("refuses a second request while one is in flight", async () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    store.openSession({ cardId: card.id, paneId: "w1:p1" });
    await requestHandoff(store, herdrOk as never, card.id, noSleep);
    const again = await requestHandoff(store, herdrOk as never, card.id, noSleep);
    expect(again).toMatchObject({ ok: false, error: { kind: "already-requested" } });
  });

  it("does NOT stamp the session when the prompt itself fails", async () => {
    const store = db();
    const card = store.createCard({ title: "x", status: "working" });
    const s = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    const failing = {
      async promptAgent() {
        throw new Error("socket closed");
      },
    };
    const res = await requestHandoff(store, failing as never, card.id, noSleep);
    expect(res).toMatchObject({ ok: false, error: { kind: "herdr" } });
    expect(store.getSession(s.id)!.handoffRequestedAt).toBeNull();
  });
});

describe("HandoffCoordinator", () => {
  /** A coordinator whose clock we control, over a card with a requested handoff. */
  function setup(requestedAgoMs: number) {
    const store = db();
    const card = store.createCard({ title: "x", status: "working", repoPath: "/repo" });
    const session = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    const t0 = 1_000_000;
    store.patchSession(session.id, { handoffRequestedAt: t0 });
    const now = () => t0 + requestedAgoMs;
    const calls: string[] = [];
    const herdr = {
      async createTab() {
        calls.push("createTab");
        return { paneId: "w1:p2", workspaceId: "wZ", tabId: "wZ:t2", cwd: "/wt" };
      },
      async closePane() {
        calls.push("closePane");
      },
      async startAgent() {
        calls.push("startAgent");
      },
      async promptAgent() {
        calls.push("promptAgent");
      },
      async getAgent() {
        return { interactive_ready: true };
      },
    };
    const co = new HandoffCoordinator(store, herdr as never, startCfg, now);
    return { store, card, session, co, calls };
  }

  it("ignores the idle state the agent was in when it was prompted (the settle window)", () => {
    const { store, session, co, calls } = setup(2_000);
    co.update(snapshot([pane("w1:p1", "idle")]));
    expect(calls).toEqual([]);
    expect(store.getSession(session.id)!.handoffRequestedAt).not.toBeNull();
  });

  it("never swaps the pane of a BLOCKED agent — that would throw its question away", () => {
    const { co, calls } = setup(60_000);
    co.update(snapshot([pane("w1:p1", "blocked")]));
    expect(calls).toEqual([]);
  });

  it("waits while the agent is still working", () => {
    const { co, calls } = setup(60_000);
    co.update(snapshot([pane("w1:p1", "working")]));
    expect(calls).toEqual([]);
  });

  it("gives up on a handoff the agent never wrote, rather than firing it days later", () => {
    const { store, card, session, co, calls } = setup(31 * 60 * 1000);
    co.update(snapshot([pane("w1:p1", "idle")]));
    expect(calls).toEqual([]);
    expect(store.getSession(session.id)!.handoffRequestedAt).toBeNull();
    expect(store.listEvents(card.id).some((e) => e.type === "handoff.expired")).toBe(true);
  });

  it("does nothing at all on a disconnected snapshot", () => {
    const { co, calls } = setup(60_000);
    co.update(snapshot([pane("w1:p1", "idle")], "disconnected"));
    expect(calls).toEqual([]);
  });
});

describe("promptAndConfirm", () => {
  it("does nothing extra when the prompt visibly landed (the agent went to work)", async () => {
    const store = db();
    const card = store.createCard({ title: "x", repoPath: "/repo" });
    const { client, calls } = fakeHerdr();
    await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });
    expect(calls).not.toContain("sendPaneKeys");
  });

  it("sends one Enter when the agent is still idle — herdr's prompt does not always submit", async () => {
    const store = db();
    const card = store.createCard({ title: "x", repoPath: "/repo" });
    const { client, calls } = fakeHerdr(new Set(["promptSwallowed"]));
    await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });
    expect(calls.filter((c) => c === "sendPaneKeys")).toHaveLength(1);
    expect(calls.indexOf("promptAgent")).toBeLessThan(calls.indexOf("sendPaneKeys"));
  });
});

describe("copilot output contract", () => {
  it("parses a bare JSON answer", () => {
    expect(parseJsonish('{"title":"x"}')).toEqual({ title: "x" });
  });

  it("accepts a fenced ```json block — the one deviation agents actually make", () => {
    expect(parseJsonish('```json\n{"title":"x"}\n```')).toEqual({ title: "x" });
    expect(parseJsonish('```\n{"title":"x"}\n```')).toEqual({ title: "x" });
  });

  it("returns null on prose, an empty file, or a half-written one", () => {
    expect(parseJsonish("Sure! Here is the JSON:")).toBeNull();
    expect(parseJsonish("")).toBeNull();
    expect(parseJsonish('{"title":"x"')).toBeNull();
  });

  it("keeps only well-formed fields of a reformulation, in either casing", () => {
    expect(
      toReformulation({
        title: " Ship it ",
        spec: "do the thing",
        acceptance: ["a", "", 3, " b "],
        branch_name: "Ship It!",
        split_suggestion: [],
      }),
    ).toEqual({ title: "Ship it", spec: "do the thing", acceptance: ["a", "b"], branchName: "Ship It!" });
  });

  it("rejects a non-object answer rather than half-applying it", () => {
    expect(toReformulation(["a"])).toBeNull();
    expect(toReformulation("nope")).toBeNull();
    expect(toReformulation({ unrelated: 1 })).toBeNull();
  });

  it("keeps only well-formed fields of a review", () => {
    expect(toReviewResult({ verdict: "drift", notes: "  ", todos: ["fix the parser"] })).toEqual({
      verdict: "drift",
      todos: [{ title: "fix the parser" }],
    });
  });

  it("keeps a review todo's spec and acceptance, not just its title", () => {
    expect(
      toReviewResult({
        todos: [{ title: "fix the parser", spec: "handles trailing commas", acceptance: ["a"] }],
      }),
    ).toEqual({
      todos: [{ title: "fix the parser", spec: "handles trailing commas", acceptance: ["a"] }],
    });
  });

  it("sanitises a model-suggested branch name — it lands in `git worktree add`", () => {
    expect(slugBranch("Ship It!")).toBe("ship-it");
    expect(slugBranch("réécrire~le/parseur")).toBe("reecrire-le-parseur");
    expect(slugBranch("!!!")).toBe("card");
  });
});

describe("copilot prompts", () => {
  it("tells the reformulator NOT to do the work — a coding agent otherwise starts editing", () => {
    const p = reformulatePrompt("make the parser streaming", ".board/out/ab12.json");
    expect(p).toMatch(/do NOT do the work/i);
    expect(p).toContain(".board/out/ab12.json");
    expect(p).toContain("make the parser streaming");
  });

  it("reviews from the STAT, never the full diff — that is the quota decision", () => {
    const p = reviewPrompt({
      title: "ship it",
      spec: "spec here",
      acceptance: ["tests pass"],
      statSummary: "src/a.ts | +12 -3",
      handoffMd: "we chose X because Y",
      outPath: ".board/out/cd34.json",
    });
    expect(p).toContain("git diff --stat");
    expect(p).toContain("src/a.ts | +12 -3");
    expect(p).toContain("we chose X because Y");
    expect(p).toContain("- tests pass");
    expect(p).toContain(".board/out/cd34.json");
  });

  it("shows the tag inventory AS the card is written, and asks for reuse first", () => {
    // The order is the point: a model that invents a tag and is corrected afterwards has already
    // committed to it, and pickTag only catches the spellings that are one hyphen apart.
    for (const p of [
      reformulatePrompt("note", "out.json", [], ["infra", "ui"]),
      reviewPrompt({
        title: "t",
        spec: null,
        acceptance: [],
        statSummary: "",
        handoffMd: null,
        outPath: "out.json",
        tags: ["infra", "ui"],
      }),
    ]) {
      expect(p).toContain("infra, ui");
      expect(p).toMatch(/copied VERBATIM/);
      expect(p).toMatch(/ONLY when none of them describes this work/);
    }
  });

  it("says so when the board has no tags yet — silence would read as 'do not tag'", () => {
    const p = reformulatePrompt("note", "out.json");
    expect(p).toContain("no tags yet");
    expect(p).not.toContain("copied VERBATIM");
  });

  it("corrects from the CARD, and forbids touching what the correction doesn't", () => {
    // The whole difference with a reformulation: the input is the card as it stands, and the rule is
    // "change nothing else". A refine that re-triaged (split, duplicate check) would be the
    // destructive answer to a one-sentence correction.
    const p = refinePrompt({
      title: "Export the report",
      spec: "The format is not specified.",
      acceptance: ["the file downloads"],
      instruction: "say the format will be json",
      outPath: ".board/out/ef56.json",
    });
    expect(p).toContain("The format is not specified.");
    expect(p).toContain("- the file downloads");
    expect(p).toContain("say the format will be json");
    expect(p).toMatch(/CHANGE NOTHING ELSE/);
    expect(p).toContain(".board/out/ef56.json");
    expect(p).not.toContain("duplicate_of");
    expect(p).not.toContain("split");
    expect(p).not.toContain("subtasks");
  });

  it("carries a container's sub-tasks into the same correction, keyed by id", () => {
    // A correction that stops at the parent leaves the cards someone actually works from describing
    // the old task. The ids are in the prompt because the answer only names the ones that change.
    const p = refinePrompt({
      title: "Export the reports",
      spec: "Two exporters.",
      acceptance: ["both export"],
      instruction: "the format will be json",
      subtasks: [
        { id: "c1", title: "Export the monthly report", spec: "Format unspecified.", acceptance: ["it downloads"] },
        { id: "c2", title: "Export the yearly report", spec: null, acceptance: [] },
      ],
      outPath: "/out.json",
    });
    expect(p).toContain("[c1] Export the monthly report");
    expect(p).toContain("[c2] Export the yearly report");
    expect(p).toContain("Format unspecified.");
    expect(p).toContain('"subtasks": [');
    expect(p).toMatch(/never drop one/);
    // Still a correction, not a re-triage — the two things a refine never does stay out.
    expect(p).not.toContain("duplicate_of");
  });
});

describe("toSubtaskEdits", () => {
  it("keeps the entries that carry an id and some text", () => {
    expect(
      toSubtaskEdits({
        subtasks: [
          { id: "c1", title: "new title", acceptance: ["a", "  "] },
          { id: "c2", spec: "new spec" },
        ],
      }),
    ).toEqual([{ id: "c1", title: "new title", acceptance: ["a"] }, { id: "c2", spec: "new spec" }]);
  });

  it("drops an id with nothing behind it — that is 'unchanged' in the shape of a change", () => {
    expect(toSubtaskEdits({ subtasks: [{ id: "c1" }, { id: "c2", spec: "  " }] })).toEqual([]);
  });

  it("drops the malformed rest without taking the answer down with it", () => {
    expect(toSubtaskEdits({ subtasks: ["c1", null, 7, { title: "no id" }] })).toEqual([]);
    expect(toSubtaskEdits({ subtasks: "nope" })).toEqual([]);
    expect(toSubtaskEdits(null)).toEqual([]);
  });
});

describe("pickTag", () => {
  it("reuses the board's spelling for a tag that already exists", () => {
    // The three variations a model actually produces for one existing tag.
    expect(pickTag("Front-End", ["frontend", "infra"])).toBe("frontend");
    expect(pickTag("front end", ["frontend"])).toBe("frontend");
    expect(pickTag(" BUG ", ["bug"])).toBe("bug");
  });

  it("keeps a genuinely new tag, normalised", () => {
    expect(pickTag("Release  Notes", ["bug"])).toBe("release notes");
    expect(pickTag("infra", [])).toBe("infra");
  });

  it("does not stem — `test` and `tests` stay two tags", () => {
    expect(pickTag("tests", ["test"])).toBe("tests");
  });

  it("folds accents apart, not together", () => {
    expect(pickTag("réf", ["ref"])).toBe("réf");
  });

  it("adds a new tag to the inventory, so the next card in the same answer matches it", () => {
    const inventory = ["bug"];
    expect(pickTag("front-end", inventory)).toBe("front-end");
    expect(pickTag("frontend", inventory)).toBe("front-end");
  });

  it("is null when there is nothing to tag with", () => {
    expect(pickTag(undefined, ["bug"])).toBeNull();
    expect(pickTag("   ", ["bug"])).toBeNull();
  });
});

describe("followUpCategories", () => {
  it("defaults to the whole vocabulary — opting into follow-ups opts into all of them", () => {
    expect(db().followUpCategories()).toEqual(["test", "feature", "bug", "docs", "chore", "explore"]);
  });

  it("round-trips a subset in the vocabulary's order, and survives the restart", () => {
    const file = join(mkdtempSync(join(tmpdir(), "collie-cats-")), "board.db");
    const first = new BoardDb(file);
    first.setFollowUpCategories(["docs", "feature"]);
    first.close();

    // Stored order doesn't matter: the vocabulary's does, so the settings rows never shuffle.
    const reopened = new BoardDb(file);
    expect(reopened.followUpCategories()).toEqual(["feature", "docs"]);
    reopened.close();
  });

  it("tells an empty list apart from an unset one — none is a real answer", () => {
    const store = db();
    store.setFollowUpCategories([]);
    expect(store.followUpCategories()).toEqual([]);
  });
});

describe("pickCategory", () => {
  it("takes a category from the vocabulary, however the model cased it", () => {
    expect(pickCategory("test")).toBe("test");
    expect(pickCategory(" Feature ")).toBe("feature");
    expect(pickCategory("BUG")).toBe("bug");
    expect(pickCategory("explore")).toBe("explore");
  });

  it("falls back to chore rather than inventing a category", () => {
    // A category no filter knows about is a card that filter can never show — the one outcome the
    // closed vocabulary exists to prevent.
    expect(pickCategory("refactor")).toBe("chore");
    expect(pickCategory("testing")).toBe("chore");
    expect(pickCategory("")).toBe("chore");
  });

  it("is never null — an automatic card always carries one", () => {
    expect(pickCategory(undefined)).toBe("chore");
  });
});

describe("agent adapters", () => {
  it("ships claude as the only agent claiming a readable transcript", () => {
    expect(BUILTIN_ADAPTERS.claude).toEqual({
      kind: "claude",
      clear: "/clear",
      context: true,
      sessionId: true,
      opencodeDb: false,
      modelFlag: "--model",
      effortFlag: "--effort",
      shellPrefix: "!",
    });
    // Everything else is explicitly false rather than guessed — a confident wrong percentage is
    // worse than no gauge (see bridge/context.ts).
    for (const [kind, a] of Object.entries(BUILTIN_ADAPTERS)) {
      if (kind !== "claude") expect(a.context).toBe(false);
    }
    // …and opencode as the only agent read from its own session db instead.
    expect(BUILTIN_ADAPTERS.opencode!.opencodeDb).toBe(true);
    for (const [kind, a] of Object.entries(BUILTIN_ADAPTERS)) {
      if (kind !== "opencode") expect(a.opencodeDb).toBe(false);
    }
  });

  it("assumes nothing about an agent nobody described", () => {
    const a = adapterFor(BUILTIN_ADAPTERS, "someagent");
    expect(a).toEqual({ kind: "someagent", clear: "", context: false, sessionId: false, opencodeDb: false, modelFlag: "" });
  });

  it("merges per FIELD, so overriding one line doesn't silently drop the rest", () => {
    const merged = mergeAdapters(BUILTIN_ADAPTERS, { agent: { claude: { clear: "/reset" } } });
    expect(merged.claude).toEqual({
      kind: "claude",
      clear: "/reset",
      context: true,
      sessionId: true,
      opencodeDb: false,
      modelFlag: "--model",
      effortFlag: "--effort",
      shellPrefix: "!",
    });
  });

  it("accepts a new agent the built-ins never heard of", () => {
    const merged = mergeAdapters(BUILTIN_ADAPTERS, {
      agent: { droid: { clear: "/new", session_id: true } },
    });
    expect(merged.droid).toEqual({
      kind: "droid",
      clear: "/new",
      context: false,
      sessionId: true,
      opencodeDb: false,
      modelFlag: "",
      effortFlag: "",
    });
  });

  it("accepts either spelling of session_id", () => {
    expect(mergeAdapters({}, { agent: { x: { sessionId: true } } }).x!.sessionId).toBe(true);
    expect(mergeAdapters({}, { agent: { x: { session_id: true } } }).x!.sessionId).toBe(true);
  });

  it("accepts either spelling of opencode_db", () => {
    expect(mergeAdapters({}, { agent: { x: { opencodeDb: true } } }).x!.opencodeDb).toBe(true);
    expect(mergeAdapters({}, { agent: { x: { opencode_db: true } } }).x!.opencodeDb).toBe(true);
  });

  it("ignores junk rather than corrupting the table", () => {
    expect(mergeAdapters(BUILTIN_ADAPTERS, null)).toEqual(BUILTIN_ADAPTERS);
    expect(mergeAdapters(BUILTIN_ADAPTERS, { agent: "nope" })).toEqual(BUILTIN_ADAPTERS);
    expect(mergeAdapters(BUILTIN_ADAPTERS, { agent: { claude: 3 } })).toEqual(BUILTIN_ADAPTERS);
    // A wrong-typed field falls back to the current value instead of poisoning it.
    expect(mergeAdapters(BUILTIN_ADAPTERS, { agent: { claude: { context: "yes" } } }).claude!.context).toBe(
      true,
    );
  });

  it("parses the shipped table without losing claude's capabilities", () => {
    const shipped = loadAdapters([new URL("../adapters/agents.toml", import.meta.url).pathname]);
    expect(shipped.claude).toEqual({
      kind: "claude",
      clear: "/clear",
      context: true,
      sessionId: true,
      opencodeDb: false,
      modelFlag: "--model",
      effortFlag: "--effort",
      shellPrefix: "!",
    });
    expect(shipped.codex!.context).toBe(false);
    // The reset commands are opposites and were once contradicted by web/src/lib/agent-commands.ts:
    // Codex resets with /new (/clear also wipes the terminal), Cursor has no /new at all.
    expect(shipped.codex!.clear).toBe("/new");
    expect(shipped.cursor).toEqual({
      kind: "cursor",
      clear: "/clear",
      context: false,
      sessionId: false,
      opencodeDb: false,
      modelFlag: "",
      effortFlag: "",
    });
    // No gauge is promised on a transcript format latestUsage() has never been run against.
    for (const kind of ["codex", "cursor"]) expect(shipped[kind]!.context).toBe(false);
    // OpenCode's gauge reads its own session db instead of a transcript (opencode-usage.ts).
    expect(shipped.opencode!.opencodeDb).toBe(true);
    expect(shipped.opencode!.context).toBe(false);
  });

  it("survives a missing file and a broken one", () => {
    expect(loadAdapters(["/nonexistent/agents.toml"])).toEqual(BUILTIN_ADAPTERS);
  });
});

describe("repo picker", () => {
  it("takes the last path segment as the display name", () => {
    expect(basename("/home/me/code/collie-board")).toBe("collie-board");
    expect(basename("/home/me/code/collie-board/")).toBe("collie-board");
    expect(basename("/")).toBe("/");
  });

  it("orders cards by most-recently-used, then the herd, then the scan", () => {
    const merged = mergeRepoChoices(
      [
        { path: "/r/old", lastUsedAt: 100 },
        { path: "/r/new", lastUsedAt: 900 },
      ],
      ["/r/open"],
      ["/r/found"],
    );
    expect(merged.map((r) => r.path)).toEqual(["/r/new", "/r/old", "/r/open", "/r/found"]);
    expect(merged.map((r) => r.source)).toEqual(["card", "card", "herd", "scan"]);
  });

  it("de-duplicates, and a carded repo stays 'card' even when it's also open", () => {
    const merged = mergeRepoChoices([{ path: "/r/a", lastUsedAt: 1 }], ["/r/a"], ["/r/a"]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.source).toBe("card");
  });

  it("on win32, git's C:/ form and herdr's C:\\ form are one repo, named by its last segment", () => {
    const merged = mergeRepoChoices([], ["C:/Users/me/src/collie-board"], ["C:\\Users\\ME\\src\\Collie-Board"], "win32");
    expect(merged).toEqual([{ path: "C:/Users/me/src/collie-board", name: "collie-board", source: "herd" }]);
  });

  it("resolves a repo root from a SUBDIRECTORY — a pane's cwd drifts as the agent works", async () => {
    const git: GitRunner = async (args, cwd) => {
      expect(cwd).toBe("/repo/src/deep");
      if (args.includes("--show-toplevel")) return { ok: true, stdout: "/repo\n", stderr: "" };
      return { ok: true, stdout: "/repo/.git\n", stderr: "" };
    };
    // `normalizePath`: on win32 the root is spelled the way herdr spells it (`C:\repo`).
    expect(await repoRootOf("/repo/src/deep", git)).toBe(normalizePath("/repo"));
  });

  it("collapses a CARD'S WORKTREE onto its source repo, not a repo of its own", async () => {
    // Live-verified shape: a linked worktree reports its own toplevel but the SHARED git dir.
    const git: GitRunner = async (args) => {
      if (args.includes("--show-toplevel")) {
        return { ok: true, stdout: "/home/me/.herdr/worktrees/proj/board-x\n", stderr: "" };
      }
      return { ok: true, stdout: "/home/me/code/proj/.git\n", stderr: "" };
    };
    expect(await repoRootOf("/home/me/.herdr/worktrees/proj/board-x", git)).toBe(normalizePath("/home/me/code/proj"));
  });

  it("falls back to the toplevel when the git dir isn't a plain <root>/.git", async () => {
    const git: GitRunner = async (args) => {
      if (args.includes("--show-toplevel")) return { ok: true, stdout: "/repo\n", stderr: "" };
      return { ok: true, stdout: "/elsewhere/gitdirs/repo\n", stderr: "" };
    };
    expect(await repoRootOf("/repo", git)).toBe(normalizePath("/repo"));
  });

  it("returns null for a directory that isn't in a repo", async () => {
    const git: GitRunner = async () => ({ ok: false, stdout: "", stderr: "not a git repository" });
    expect(await repoRootOf("/tmp", git)).toBeNull();
  });

  it("withDefaultBaseRef: fills an absent baseRef — a dependent card's too — and respects a given one", async () => {
    const git: GitRunner = async () => ({ ok: true, stdout: "origin/main\n", stderr: "" });
    expect((await withDefaultBaseRef({ repoPath: "/repo" }, git)).baseRef).toBe("main");
    expect((await withDefaultBaseRef({ repoPath: "/repo", baseRef: "dev" }, git)).baseRef).toBe("dev");
    // ADR 0034: a dependent forks from its own base once its predecessor has landed — so it needs one.
    expect((await withDefaultBaseRef({ repoPath: "/repo", dependsOn: "abc" }, git)).baseRef).toBe("main");
  });

  it("baseOf: the card's own base, else the repo's default — never the checked-out board branch", async () => {
    const asked: string[][] = [];
    const git: GitRunner = async (args) => {
      asked.push(args);
      if (args[1] === "--short") return { ok: true, stdout: "origin/main\n", stderr: "" };
      return { ok: true, stdout: "board/previous-card\n", stderr: "" };
    };
    expect(await baseOf({ repoPath: "/repo", baseRef: " dev " }, git)).toBe("dev");
    expect(asked).toEqual([]);
    expect(await baseOf({ repoPath: "/repo", baseRef: null }, git)).toBe("main");
    expect(await baseOf({ repoPath: null, baseRef: null }, git)).toBeNull();
    const broken: GitRunner = async () => {
      throw new Error("no such directory");
    };
    expect(await baseOf({ repoPath: "/gone", baseRef: null }, broken)).toBeNull();
  });

  it("backfillBaseRefs: fills every NULL base once, per repo, and leaves the rest alone", async () => {
    const store = db();
    const legacy = store.createCard({ title: "legacy", repoPath: "/repo" });
    const archived = store.createCard({ title: "old", repoPath: "/repo" });
    store.setStatus(archived.id, "archived", "test");
    const own = store.createCard({ title: "own", repoPath: "/repo", baseRef: "dev" });
    const loose = store.createCard({ title: "no repo" });
    const stamp = store.getCard(legacy.id)!.updatedAt;
    let calls = 0;
    const git: GitRunner = async () => {
      calls++;
      return { ok: true, stdout: "origin/main\n", stderr: "" };
    };
    expect(await backfillBaseRefs(store, git)).toBe(2);
    expect(calls).toBe(1);
    expect(store.getCard(legacy.id)!.baseRef).toBe("main");
    expect(store.getCard(archived.id)!.baseRef).toBe("main");
    expect(store.getCard(own.id)!.baseRef).toBe("dev");
    expect(store.getCard(loose.id)!.baseRef).toBeNull();
    // A migration, not an edit: the card does not jump to the top of "recently touched".
    expect(store.getCard(legacy.id)!.updatedAt).toBe(stamp);
    expect(await backfillBaseRefs(store, git)).toBe(0);
  });

  it("baseOf / backfillBaseRefs: a repo with no origin/HEAD, main nor master, checked out on board/x, gets no base", async () => {
    // The picker's last resort (the current branch) must never be persisted unseen: here it is the
    // previous card's branch, and every NULL card of the repo would fork off it for good.
    const git: GitRunner = async (args) => {
      if (args[0] === "symbolic-ref" || args.includes("--verify")) return { ok: false, stdout: "", stderr: "" };
      return { ok: true, stdout: "board/x\n", stderr: "" };
    };
    expect(await defaultBranchOf("/repo", git)).toBe("board/x");
    expect(await baseOf({ repoPath: "/repo", baseRef: null }, git)).toBeNull();
    const store = db();
    const legacy = store.createCard({ title: "legacy", repoPath: "/repo" });
    expect(await backfillBaseRefs(store, git)).toBe(0);
    expect(store.getCard(legacy.id)!.baseRef).toBeNull();
    // Nor a declared default that is itself a board branch.
    const boardHead: GitRunner = async (args) =>
      args.includes("--verify") ? { ok: false, stdout: "", stderr: "" } : { ok: true, stdout: "origin/board/y\n", stderr: "" };
    expect(await baseOf({ repoPath: "/repo", baseRef: null }, boardHead)).toBeNull();
  });

  it("baseOf: an origin/HEAD on a board branch falls through to main/master — with the configured prefix", async () => {
    const repo = (head: string, local: string): GitRunner => async (args) =>
      args[0] === "symbolic-ref" ? { ok: true, stdout: `${head}\n`, stderr: "" }
      : args.includes(`refs/heads/${local}`) ? { ok: true, stdout: "abc\n", stderr: "" }
      : { ok: false, stdout: "", stderr: "" };
    expect(await baseOf({ repoPath: "/repo", baseRef: null }, repo("origin/board/y", "main"))).toBe("main");
    expect(await baseOf({ repoPath: "/repo", baseRef: null }, repo("origin/board/y", "master"))).toBe("master");
    const before = process.env.COLLIE_BOARD_BRANCH_PREFIX;
    process.env.COLLIE_BOARD_BRANCH_PREFIX = "agent/";
    try {
      expect(await baseOf({ repoPath: "/repo", baseRef: null }, repo("origin/agent/y", "main"))).toBe("main");
      expect(await baseOf({ repoPath: "/repo", baseRef: null }, repo("origin/board/y", "main"))).toBe("board/y");
    } finally {
      if (before === undefined) delete process.env.COLLIE_BOARD_BRANCH_PREFIX;
      else process.env.COLLIE_BOARD_BRANCH_PREFIX = before;
    }
  });

  it("prefers origin/HEAD for the default branch, not whatever is checked out", async () => {
    // The repo is ON a board branch — taking HEAD would fork the next card off the previous card's
    // work, silently chaining unrelated changes.
    const git: GitRunner = async (args) => {
      if (args[1] === "--short") return { ok: true, stdout: "origin/main\n", stderr: "" };
      return { ok: true, stdout: "board/previous-card\n", stderr: "" };
    };
    expect(await defaultBranchOf("/repo", git)).toBe("main");
  });

  it("falls back to main/master when there is no remote", async () => {
    const git: GitRunner = async (args) => {
      if (args[1] === "--short") return { ok: false, stdout: "", stderr: "no origin" };
      if (args[0] === "rev-parse" && args.includes("refs/heads/main")) {
        return { ok: true, stdout: "abc123\n", stderr: "" };
      }
      return { ok: false, stdout: "", stderr: "" };
    };
    expect(await defaultBranchOf("/repo", git)).toBe("main");
  });

  it("falls back to the current branch for a repo with no remote and no main/master", async () => {
    const git: GitRunner = async (args) => {
      if (args[1] === "--short") return { ok: false, stdout: "", stderr: "" };
      if (args.includes("--verify")) return { ok: false, stdout: "", stderr: "" };
      return { ok: true, stdout: "trunk\n", stderr: "" };
    };
    expect(await defaultBranchOf("/repo", git)).toBe("trunk");
  });

  it("reports no default branch for a detached HEAD rather than the literal 'HEAD'", async () => {
    const git: GitRunner = async (args) => {
      if (args[1] === "--short" || args.includes("--verify")) return { ok: false, stdout: "", stderr: "" };
      return { ok: true, stdout: "HEAD\n", stderr: "" };
    };
    expect(await defaultBranchOf("/repo", git)).toBeUndefined();
  });

  it("asks git ONCE per distinct cwd, not once per pane", async () => {
    const store = db();
    const seen: string[] = [];
    const git: GitRunner = async (args, cwd) => {
      if (args.includes("--show-toplevel")) {
        seen.push(cwd);
        return { ok: true, stdout: "/repo\n", stderr: "" };
      }
      if (args.includes("--git-common-dir")) return { ok: true, stdout: "/repo/.git\n", stderr: "" };
      return { ok: true, stdout: "main\n", stderr: "" };
    };
    // Four panes, one directory.
    const panes = ["w1:p1", "w1:p2", "w1:p3", "w1:p4"].map((id) => pane(id, "idle", { cwd: "/repo" }));
    const repos = await withDefaultBranches(await listRepos(store, snapshot(panes), [], git), git);

    expect(seen).toEqual(["/repo"]);
    expect(repos.map((r) => r.path)).toEqual([normalizePath("/repo")]);
    expect(repos[0]!.defaultBranch).toBe("main");
  });

  it("surfaces a carded repo even when nothing is open in the herd", async () => {
    const store = db();
    store.createCard({ title: "x", repoPath: "/repo/carded" });
    const git: GitRunner = async () => ({ ok: false, stdout: "", stderr: "" });
    const repos = await listRepos(store, snapshot([]), [], git);
    expect(repos.map((r) => `${r.source}:${r.path}`)).toEqual(["card:/repo/carded"]);
  });
});

describe("scanRootsFor", () => {
  const conventional = [join("/home/me", "git"), join("/home/me", "code")];
  const exists = (p: string) => conventional.includes(p);

  it("falls back to the conventional roots that exist — this is the cold start", () => {
    expect(scanRootsFor([], "/home/me", exists)).toEqual(conventional);
  });

  it("REPLACES the defaults with the operator's roots rather than adding to them", () => {
    // Someone who names their roots has said where to look; also walking ~/code ignores them.
    expect(scanRootsFor(["/srv/repos"], "/home/me", exists)).toEqual(["/srv/repos"]);
  });

  it("returns nothing when no conventional root exists, instead of walking missing dirs", () => {
    expect(scanRootsFor([], "/home/me", () => false)).toEqual([]);
  });
});

describe("repo preferences", () => {
  it("lists a repo added by hand, keeps its other prefs when it is taken off, and prunes the empty row", () => {
    const store = db();
    store.setRepoListed("/repo/b", true);
    store.setRepoListed("/repo/a", true);
    store.setRepoGate("/repo/a", "make check");
    expect(store.listedRepos()).toEqual(["/repo/a", "/repo/b"]);
    store.setRepoListed("/repo/a", false);
    store.setRepoListed("/repo/b", false);
    expect(store.listedRepos()).toEqual([]);
    expect(store.repoGate("/repo/a")).toBe("make check");
    expect(store.dump().repo_pref).toHaveLength(1);
  });

  it("stores a hidden repo and reports it back", () => {
    const store = db();
    expect(store.hiddenRepos().size).toBe(0);
    store.setRepoHidden("/repo/noisy", true);
    expect([...store.hiddenRepos()]).toEqual(["/repo/noisy"]);
  });

  it("un-hiding DELETES the row rather than storing 'visible' forever", () => {
    const store = db();
    store.setRepoHidden("/repo/a", true);
    store.setRepoHidden("/repo/a", false);
    expect(store.hiddenRepos().size).toBe(0);
    // The default IS visible, so a row saying so carries no information and must not accumulate.
    store.setRepoHidden("/repo/never-hidden", false);
    expect(store.hiddenRepos().size).toBe(0);
  });

  it("hiding twice is idempotent", () => {
    const store = db();
    store.setRepoHidden("/repo/a", true);
    store.setRepoHidden("/repo/a", true);
    expect([...store.hiddenRepos()]).toEqual(["/repo/a"]);
  });

  it("marks a hidden repo in the listing instead of dropping it — the route decides", async () => {
    const store = db();
    store.createCard({ title: "x", repoPath: "/repo/kept" });
    store.createCard({ title: "y", repoPath: "/repo/noisy" });
    store.setRepoHidden("/repo/noisy", true);
    const git: GitRunner = async () => ({ ok: true, stdout: "main\n", stderr: "" });
    const repos = await listRepos(store, snapshot([]), [], git);

    expect(repos.find((r) => r.path === "/repo/noisy")?.hidden).toBe(true);
    expect(repos.find((r) => r.path === "/repo/kept")?.hidden).toBeUndefined();
  });

  it("does not resolve a default branch for a hidden repo — it is never offered", async () => {
    const store = db();
    store.createCard({ title: "y", repoPath: "/repo/noisy" });
    store.setRepoHidden("/repo/noisy", true);
    let branchCalls = 0;
    const git: GitRunner = async (args) => {
      if (args[0] === "symbolic-ref") branchCalls++;
      return { ok: true, stdout: "main\n", stderr: "" };
    };
    await withDefaultBranches(await listRepos(store, snapshot([]), [], git), git);
    expect(branchCalls).toBe(0);
  });

  it("listRepos alone resolves no default branch — the callers that only want paths spawn no git for it", async () => {
    const store = db();
    store.createCard({ title: "y", repoPath: "/repo/kept" });
    let branchCalls = 0;
    const git: GitRunner = async (args) => {
      if (args[0] === "symbolic-ref" || args[0] === "rev-parse") branchCalls++;
      return { ok: true, stdout: "main\n", stderr: "" };
    };
    const repos = await listRepos(store, snapshot([]), [], git);
    expect(branchCalls).toBe(0);
    expect(repos[0]!.defaultBranch).toBeUndefined();
  });

  it("survives a hidden repo that no longer exists anywhere — the row is simply inert", async () => {
    const store = db();
    store.setRepoHidden("/repo/deleted-long-ago", true);
    const git: GitRunner = async () => ({ ok: false, stdout: "", stderr: "" });
    expect(await listRepos(store, snapshot([]), [], git)).toEqual([]);
  });
});

describe("promptAndConfirm — a prompt swallowed by a first-run modal", () => {
  /**
   * Claude Code's trust dialog is up, herdr reports `interactive_ready` anyway, and the prompt is
   * eaten whole: nothing typed, nothing runs, and its Enter answers the dialog. Live-verified.
   */
  function swallowingHerdr(promptsEaten: number) {
    const calls: string[] = [];
    let prompts = 0;
    let status: AgentStatus = "idle";
    return {
      calls,
      client: {
        async promptAgent() {
          calls.push("promptAgent");
          prompts++;
          // A prompt past the modal actually starts the agent.
          if (prompts > promptsEaten) status = "working";
        },
        async sendPaneKeys() {
          calls.push("sendPaneKeys"); // dismisses the dialog; the agent stays idle
        },
        async getAgent() {
          return { agent_status: status };
        },
      },
    };
  }

  it("re-sends once when the first prompt after a launch left the agent idle", async () => {
    const { client, calls } = swallowingHerdr(1);
    await promptAndConfirm(client as never, "w1:p1", "do the thing", async () => {}, {
      firstAfterLaunch: true,
    });
    expect(calls).toEqual(["promptAgent", "sendPaneKeys", "promptAgent"]);
  });

  it("does NOT re-send a follow-up prompt — the agent would do the work twice", async () => {
    const { client, calls } = swallowingHerdr(99);
    await promptAndConfirm(client as never, "w1:p1", "do the thing", async () => {});
    expect(calls).toEqual(["promptAgent", "sendPaneKeys"]);
  });

  it("strips control bytes from the prompt before it reaches the pane (S9)", async () => {
    const texts: string[] = [];
    const client = { promptAgent: async (p: { text: string }) => void texts.push(p.text), getAgent: async () => ({ agent_status: "working", turn: 1 }) };
    await promptAndConfirm(client as never, "w1:p1", "spec\u001b[2J\nfin", async () => {}, { local: true });
    expect(texts).toEqual(["spec[2J\nfin"]);
  });

  it("stops at the first attempt when the prompt plainly landed", async () => {
    const { client, calls } = swallowingHerdr(0);
    await promptAndConfirm(client as never, "w1:p1", "x", async () => {}, { firstAfterLaunch: true });
    expect(calls).toEqual(["promptAgent"]);
  });

  it("stops after the Enter nudge when that was enough (the unsubmitted paste)", async () => {
    const calls: string[] = [];
    let status: AgentStatus = "idle";
    const client = {
      async promptAgent() {
        calls.push("promptAgent");
      },
      async sendPaneKeys() {
        calls.push("sendPaneKeys");
        status = "working"; // the draft was submitted
      },
      async getAgent() {
        return { agent_status: status };
      },
    };
    await promptAndConfirm(client as never, "w1:p1", "x", async () => {}, { firstAfterLaunch: true });
    expect(calls).toEqual(["promptAgent", "sendPaneKeys"]);
  });
});

describe("promptAndConfirm — an agent's own command (`/clear`) starts no turn", () => {
  // hc's answer to `/clear`: started false, the agent at rest, the turn unchanged.
  function hcIdle() {
    const calls: string[] = [];
    return {
      calls,
      client: {
        async promptAgent() {
          calls.push("promptAgent");
          return false;
        },
        async sendPaneKeys() {
          calls.push("sendPaneKeys");
        },
        async getAgent() {
          return { agent: "claude", agent_status: "done", turn: 7 };
        },
      },
    };
  }

  it("`local`: sent once, no Enter, no warning", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const { client, calls } = hcIdle();
    expect(await promptAndConfirm(client as never, "w1:p1", "/clear", async () => {}, { local: true })).toBe(true);
    expect(calls).toEqual(["promptAgent"]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a real prompt that did not take still logs it", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const { client } = hcIdle();
    expect(await promptAndConfirm(client as never, "w1:p1", "do it", async () => {})).toBe(false);
    expect(warn).toHaveBeenCalledWith("[board] pane w1:p1: prompt did not take");
    warn.mockRestore();
  });
});

describe("Copilot.ensurePane — adoption", () => {
  // A real (empty, throwaway) directory: ensurePane mkdirs its work dir before anything else.
  const WD = mkdtempSync(join(tmpdir(), "copilot-test-"));

  function copilotWith(snap: EngineSnapshot, fail: Set<string> = new Set(), label = "board") {
    const calls: string[] = [];
    const named: string[] = [];
    const typed: string[] = [];
    const herdr = {
      async createWorkspace(opts: { label: string }) {
        calls.push("createWorkspace");
        named.push(opts.label);
        if (fail.has("createWorkspace")) throw new Error("nope");
        return { paneId: "wNEW:p1", workspaceId: "wNEW", tabId: "wNEW:t1", cwd: WD };
      },
      async startAgent(opts: { name: string }) {
        calls.push("startAgent");
        named.push(opts.name);
        if (fail.has("startAgent")) throw new Error("herdr agent.start: agent_name_taken: …");
      },
      async getAgent() {
        return { interactive_ready: true, agent_status: "working" as AgentStatus };
      },
      async promptAgent(opts: { text: string }) {
        calls.push("promptAgent");
        typed.push(opts.text);
      },
      async sendPaneKeys() {
        calls.push("sendPaneKeys");
      },
    };
    const cfg = {
      boardCopilot: true,
      boardAgentKind: "claude",
      boardCopilotKind: "",
      helpModel: "sonnet",
      boardCopilotWorkspace: label,
    } as Config;
    // Tiny deadline: these tests are about which panes get adopted, not about waiting for an answer
    // file the fake agent never writes.
    return {
      calls,
      named,
      typed,
      copilot: new Copilot(herdr as never, cfg, WD, () => snap, {}, { timeoutMs: 30, pollMs: 10 }),
    };
  }

  it("adopts an agent already running in its directory — a restart must not build a second one", async () => {
    // Herdr agent names are globally unique, so a second `board` agent fails outright; and the
    // attempt leaves an orphan workspace behind first.
    const { calls, copilot } = copilotWith(snapshot([pane("wOLD:p1", "idle", { cwd: WD })]));
    await copilot.ask(() => "hi");
    expect(calls).not.toContain("createWorkspace");
    expect(calls).not.toContain("startAgent");
    expect(calls).toContain("promptAgent");
  });

  it("types the pane ONE short line and keeps the request itself in a file the line points to", async () => {
    // A long pasted prompt was answered "you pasted a text again" and its answer file never written.
    const { typed, copilot } = copilotWith(snapshot([pane("wOLD:p1", "idle", { cwd: WD })]));
    let written: string | null = null;
    const pending = copilot.ask((out) => `LONG REQUEST\nwrite ${out}`);
    // The file exists while the copilot is working on it; read it before the request ends.
    const dir = join(WD, ".board/prompts");
    for (let i = 0; i < 20 && written === null; i++) {
      await new Promise((r) => setTimeout(r, 2));
      try {
        const f = readdirSync(dir)[0];
        if (f) written = readFileSync(join(dir, f), "utf8");
      } catch {
        /* not there yet */
      }
    }
    await pending;
    expect(typed).toHaveLength(1);
    expect(typed[0]).not.toContain("\n");
    expect(typed[0]).toMatch(/Read \.board\/prompts\/[0-9a-f]{8}\.md/);
    expect(written).toContain("LONG REQUEST");
    expect(readdirSync(dir)).toEqual([]); // cleaned once the request is over
  });

  it("relaunches into a leftover SHELL in its directory rather than stacking a workspace", async () => {
    const snap: EngineSnapshot = {
      agents: [],
      shellPanes: [pane("wOLD:p1", "unknown", { cwd: WD, kind: "shell" })],
      workspaces: [],
      tabs: [],
      bridge: "connected",
    };
    const { calls, copilot } = copilotWith(snap);
    await copilot.ask(() => "hi");
    expect(calls).not.toContain("createWorkspace");
    expect(calls[0]).toBe("startAgent");
  });

  it("creates a workspace only when nothing of ours is in the herd", async () => {
    const { calls, copilot } = copilotWith(snapshot([pane("wX:p1", "idle", { cwd: "/somewhere/else" })]));
    await copilot.ask(() => "hi");
    expect(calls[0]).toBe("createWorkspace");
    expect(calls[1]).toBe("startAgent");
  });

  it("names the workspace AND the agent from config — the name is the only thing it changes", async () => {
    // Adoption is by cwd, so a rename can never orphan a running copilot; both names still have to
    // follow it, or the workspace says one thing and `herdr agent list` another.
    const { named, copilot } = copilotWith(snapshot([]), new Set(), "cerveau");
    await copilot.ask(() => "hi");
    expect(named).toEqual(["cerveau", "cerveau"]);
  });

  it("returns null and drops the pane when the launch fails, so the next request retries", async () => {
    const { copilot } = copilotWith(snapshot([]), new Set(["startAgent"]));
    expect(await copilot.ask(() => "hi")).toBeNull();
  });
});

describe("parseStartTicks", () => {
  it("splits on the LAST ')' — a process name can contain spaces and parens", () => {
    // Field 2 is the executable in parentheses; splitting on whitespace shifts every later field.
    const fields = Array.from({ length: 30 }, (_, i) => String(i + 3)).join(" ");
    expect(parseStartTicks(`1234 (weird (name) here) S ${fields}`)).toBe(21);
  });

  it("reads field 22 from a realistic line", () => {
    const stat =
      "259346 (claude) S 99176 259346 99176 34816 259346 4194304 100 0 0 0 10 5 0 0 20 0 12 0 " +
      "987654 100 200 300";
    expect(parseStartTicks(stat)).toBe(987654);
  });

  it("returns null on junk rather than a wrong number", () => {
    expect(parseStartTicks("")).toBeNull();
    expect(parseStartTicks("no parens here")).toBeNull();
    expect(parseStartTicks("1 (x) S")).toBeNull();
  });
});

describe("processStartedAt", () => {
  it("agrees with the current process's own start time, on whichever path this platform uses", async () => {
    // End-to-end on the real machine: our own pid must resolve to a moment in the past, and not an
    // implausible one. Exercises /proc on Linux, `ps` on macOS and kernel32 on Windows.
    const started = await processStartedAt(process.pid);
    expect(started).not.toBeNull();
    expect(started!).toBeLessThanOrEqual(Date.now() + 1000);
    expect(Date.now() - started!).toBeLessThan(24 * 60 * 60 * 1000);
  });

  it("returns null for a pid that does not exist rather than throwing", async () => {
    expect(await processStartedAt(2 ** 30)).toBeNull();
  });
});

describe("parseEtime — the macOS path", () => {
  it("reads the three shapes `ps` emits", () => {
    expect(parseEtime("00:00")).toBe(0);
    expect(parseEtime("01:30")).toBe(90);
    expect(parseEtime("08:37:34")).toBe(8 * 3600 + 37 * 60 + 34);
    expect(parseEtime("2-03:04:05")).toBe(2 * 86400 + 3 * 3600 + 4 * 60 + 5);
  });

  it("tolerates the leading whitespace ps pads with", () => {
    expect(parseEtime("      08:37:34\n")).toBe(8 * 3600 + 37 * 60 + 34);
  });

  it("returns null on anything else rather than a plausible wrong number", () => {
    expect(parseEtime("")).toBeNull();
    expect(parseEtime("garbage")).toBeNull();
    expect(parseEtime("1:2:3:4")).toBeNull();
    expect(parseEtime("-1:00")).toBeNull();
  });
});

describe("handleBoardRoute — the net under unexpected failures", () => {
  function ctx(overrides: Record<string, unknown> = {}) {
    const store = db();
    return {
      db: store,
      engine: { current: () => snapshot([]) },
      herdr: {},
      cfg: { boardRepoRoots: [] },
      audit: { record() {} },
      session: "default",
      guard: () => null,
      device: null,
      json: (data: unknown, status?: number) =>
        new Response(JSON.stringify(data), {
          status: status ?? 200,
          headers: { "content-type": "application/json" },
        }),
      text: (body: string, status: number) => new Response(body, { status }),
      copilot: { async reformulate() {} },
      ...overrides,
    } as never;
  }

  it("turns a thrown error into JSON, not Bun's HTML error page", async () => {
    // A git failure — a deleted repo, a permission problem, a cwd the service can't see — used to
    // reach Bun.serve and come back as a 500 HTML document to a client polling JSON.
    const boom = ctx({
      engine: {
        current() {
          throw new Error("git exploded");
        },
      },
    });
    const res = await handleBoardRoute("/api/cards", new Request("http://x/api/cards"), boom);
    expect(res!.status).toBe(500);
    expect(res!.headers.get("content-type")).toContain("json");
    expect(await res!.json()).toEqual({ ok: false, error: "git exploded", kind: "internal" });
  });

  it("still returns null for a path that isn't ours, so the caller falls through", async () => {
    const res = await handleBoardRoute("/api/snapshot", new Request("http://x/api/snapshot"), ctx());
    expect(res).toBeNull();
  });

  it("forwards a correction to the copilot, and refuses an empty one", async () => {
    const sent: [string, string][] = [];
    const store = db();
    const card = store.createCard({ title: "x" });
    const c = ctx({
      db: store,
      cfg: { boardRepoRoots: [], boardCopilot: true },
      copilot: {
        async refine(id: string, instruction: string) {
          sent.push([id, instruction]);
        },
        busy: () => new Set(),
      },
    });
    const post = (body: unknown) =>
      handleBoardRoute(
        `/api/cards/${card.id}/refine`,
        new Request(`http://x/api/cards/${card.id}/refine`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        c,
      );

    expect((await post({ instruction: "  " }))!.status).toBe(400);
    expect((await post({ instruction: "say json" }))!.status).toBe(200);
    expect(sent).toEqual([[card.id, "say json"]]);
  });
});

// ── splitting a dump into linked cards ────────────────────────────────────────
//
// The first version of the split emitted bare titles with nothing tying them together, so a
// dictated note that named three tasks produced three cards that each had to be rewritten by hand
// and looked, on the board, like three unrelated ones. These cover the two links that fixed it —
// `parentId` (where a card came from) and `dependsOn` (what it waits for) — and the rule that
// matters most in practice: the dependency is a GATE, never a trigger.

describe("toSplit", () => {
  it("keeps a whole card per task, not just its title", () => {
    expect(
      toSplit([{ title: " Fix the drawer ", spec: "use Vaul", acceptance: ["a drag scrolls", ""] }]),
    ).toEqual([{ title: "Fix the drawer", spec: "use Vaul", acceptance: ["a drag scrolls"] }]);
  });

  it("carries the tag through — a split card arrives filed, like one written by hand", () => {
    expect(toSplit([{ title: "a", tag: "infra" }])![0]!.tag).toBe("infra");
    expect(toSplit([{ title: "a" }])![0]!.tag).toBeUndefined();
  });

  it("still accepts a bare list of titles — the shape a model falls back to under pressure", () => {
    expect(toSplit(["desktop mode", "  ", "drawer"])).toEqual([
      { title: "desktop mode" },
      { title: "drawer" },
    ]);
  });

  it("honours a BACKWARD depends_on, in either casing", () => {
    const split = toSplit([{ title: "audit" }, { title: "fix", depends_on: 0 }])!;
    expect(split[1]!.dependsOn).toBe(0);
    expect(toSplit([{ title: "a" }, { title: "b", dependsOn: 0 }])![1]!.dependsOn).toBe(0);
  });

  it("drops a forward or self reference instead of building a cycle", () => {
    // Starting a task a beat early is recoverable; two cards each waiting on the other are two
    // cards that can never be started again, with nothing on screen to say why.
    expect(toSplit([{ title: "a", depends_on: 1 }, { title: "b" }])![0]!.dependsOn).toBeUndefined();
    expect(toSplit([{ title: "a", depends_on: 0 }])![0]!.dependsOn).toBeUndefined();
    expect(toSplit([{ title: "a" }, { title: "b", depends_on: 1.5 }])![1]!.dependsOn).toBeUndefined();
  });

  it("re-points depends_on when an earlier entry was dropped — indices are the MODEL's", () => {
    // Entry 1 is malformed and disappears, so what the model called index 2 is now index 1.
    const split = toSplit([{ title: "a" }, { nope: true }, { title: "c", depends_on: 0 }])!;
    expect(split.map((s) => s.title)).toEqual(["a", "c"]);
    expect(split[1]!.dependsOn).toBe(0);
  });

  it("drops a dependency on an entry that was itself dropped", () => {
    const split = toSplit([{ nope: true }, { title: "b", depends_on: 0 }])!;
    expect(split[0]!.dependsOn).toBeUndefined();
  });

  it("treats an empty or non-array split as no split at all", () => {
    expect(toSplit([])).toBeUndefined();
    expect(toSplit("nope")).toBeUndefined();
    expect(toSplit([{ spec: "no title" }])).toBeUndefined();
  });

  it("reaches toReformulation under the new name AND the old one", () => {
    expect(toReformulation({ title: "x", split: [{ title: "a" }] })!.split).toEqual([{ title: "a" }]);
    expect(toReformulation({ title: "x", split_suggestion: ["a"] })!.split).toEqual([{ title: "a" }]);
  });
});

describe("deriveParentStatus", () => {
  it("puts urgency first — one blocked child outranks three that are working", () => {
    expect(deriveParentStatus(["working", "blocked", "done"])).toBe("blocked");
    expect(deriveParentStatus(["working", "review"])).toBe("review");
    expect(deriveParentStatus(["backlog", "starting"])).toBe("working");
  });

  it("counts an orphaned child as needing you, because it does", () => {
    expect(deriveParentStatus(["done", "orphaned"])).toBe("blocked");
  });

  it("is done only when every unarchived child is", () => {
    expect(deriveParentStatus(["done", "done"])).toBe("done");
    expect(deriveParentStatus(["done", "archived"])).toBe("done");
    expect(deriveParentStatus(["done", "backlog"])).toBe("backlog");
  });

  it("derives nothing at all when there is nothing left to derive from", () => {
    expect(deriveParentStatus([])).toBeNull();
    expect(deriveParentStatus(["archived", "archived"])).toBeNull();
  });
});

describe("reconcile — container cards", () => {
  it("moves a container when its children move, since it has no pane of its own", () => {
    const store = db();
    const parent = store.createCard({ title: "refonte UI" });
    const a = store.createCard({ title: "desktop", parentId: parent.id });
    store.createCard({ title: "drawer", parentId: parent.id });

    reconcile(store, snapshot([]), 1000);
    expect(store.getCard(parent.id)!.status).toBe("backlog");

    store.setStatus(a.id, "blocked", "test");
    reconcile(store, snapshot([]), 2000);
    expect(store.getCard(parent.id)!.status).toBe("blocked");
  });

  it("leaves an archived container alone — its children don't get to resurrect it", () => {
    const store = db();
    const parent = store.createCard({ title: "epic", status: "archived" });
    store.createCard({ title: "child", parentId: parent.id, status: "working" });
    reconcile(store, snapshot([]), 1000);
    expect(store.getCard(parent.id)!.status).toBe("archived");
  });
});

describe("BoardDb — card links", () => {
  it("round-trips both links and lists children in board order", () => {
    const store = db();
    const parent = store.createCard({ title: "epic" });
    const a = store.createCard({ title: "first", parentId: parent.id, position: 1 });
    const b = store.createCard({ title: "second", parentId: parent.id, dependsOn: a.id, position: 2 });

    expect(store.getCard(b.id)!.dependsOn).toBe(a.id);
    expect(store.listChildren(parent.id).map((c) => c.title)).toEqual(["first", "second"]);
  });

  it("detaches, never cascades: deleting a container keeps the work it held", () => {
    const store = db();
    const parent = store.createCard({ title: "epic" });
    const child = store.createCard({ title: "the actual work", parentId: parent.id });
    store.deleteCard(parent.id);
    expect(store.getCard(child.id)!.parentId).toBeNull();
  });

  it("UNBLOCKS a successor when its predecessor is deleted", () => {
    // Otherwise the card waits forever on a ghost, and nothing on screen explains it.
    const store = db();
    const first = store.createCard({ title: "first" });
    const next = store.createCard({ title: "next", dependsOn: first.id });
    store.deleteCard(first.id);
    expect(store.getCard(next.id)!.dependsOn).toBeNull();
  });
});

describe("wouldCycle", () => {
  it("catches a direct and an indirect loop, and terminates on a pre-existing one", () => {
    const store = db();
    const a = store.createCard({ title: "a" });
    const b = store.createCard({ title: "b", dependsOn: a.id });
    const c = store.createCard({ title: "c", dependsOn: b.id });

    expect(wouldCycle(store, a.id, a.id, "dependsOn")).toBe(true);
    expect(wouldCycle(store, a.id, c.id, "dependsOn")).toBe(true);
    expect(wouldCycle(store, c.id, a.id, "dependsOn")).toBe(false);
    expect(wouldCycle(store, a.id, null, "dependsOn")).toBe(false);
  });
});

describe("startCard — containers and dependencies", () => {
  it("refuses a container: the work is in its children, not in it", async () => {
    const store = db();
    const parent = store.createCard({ title: "epic", repoPath: "/repo" });
    store.createCard({ title: "child", parentId: parent.id });
    const { client, calls } = fakeHerdr();
    const res = await startCard(store, client as never, startCfg, parent.id, { sleep: async () => {} });

    expect(res).toMatchObject({ ok: false, error: { kind: "container" } });
    expect(calls).toEqual([]);
  });

  it("gates a dependent card until its predecessor is done — and names what it waits on", async () => {
    const store = db();
    const first = store.createCard({ title: "audit the UI", repoPath: "/repo", status: "working" });
    const next = store.createCard({ title: "fix the drawer", repoPath: "/repo", dependsOn: first.id });
    const { client, calls } = fakeHerdr();
    const res = await startCard(store, client as never, startCfg, next.id, { sleep: async () => {} });

    expect(res).toMatchObject({ ok: false, error: { kind: "blocked-by" } });
    expect((res as { error: { message: string } }).error.message).toContain("audit the UI");
    expect(calls).toEqual([]);
  });

  it("is a GATE, not a trigger: a finished predecessor never starts anything by itself", () => {
    const store = db();
    const first = store.createCard({ title: "first", repoPath: "/repo", status: "working" });
    const next = store.createCard({ title: "next", repoPath: "/repo", dependsOn: first.id });
    store.setStatus(first.id, "done", "test");

    reconcile(store, snapshot([]), 1000);
    // Still in the backlog with no session. An agent that launches itself writes code and spends
    // quota with nobody watching — the whole board is arranged against that.
    expect(store.getCard(next.id)!.status).toBe("backlog");
    expect(store.listOpenSessions()).toHaveLength(0);
  });

  it("forks from the PREDECESSOR'S branch, not from the repo base — the real handoff", async () => {
    const store = db();
    const first = store.createCard({ title: "first", repoPath: "/repo", baseRef: "main" });
    store.patchCard(first.id, { branch: "board/first" });
    store.setStatus(first.id, "done", "test");
    const next = store.createCard({
      title: "next",
      repoPath: "/repo",
      baseRef: "main",
      dependsOn: first.id,
    });

    const bases: (string | null | undefined)[] = [];
    const { client } = fakeHerdr();
    const spy = {
      ...client,
      async createWorktree(opts: { branch: string; base?: string | null }) {
        bases.push(opts.base);
        return client.createWorktree(opts);
      },
    };
    const git: GitRunner = async () => ({ ok: true, stdout: "sha\n", stderr: "" });
    const res = await startCard(store, spy as never, startCfg, next.id, { sleep: async () => {}, git });

    expect(res.ok).toBe(true);
    expect(bases).toEqual(["board/first"]);
    // Persisted as resolved, because baseRef is also the left side of this card's diff — left at
    // "main" the card would show the predecessor's work as if this agent had written it.
    expect(store.getCard(next.id)!.baseRef).toBe("board/first");
  });

  it("falls back to its own base when the predecessor's branch was cleaned up after merge", async () => {
    // card.branch outlives the ref: deleteBranch runs after a card's work is merged, but nothing
    // clears the row, since the row is also the record that the work landed (IntegrationHistory).
    const store = db();
    const first = store.createCard({ title: "first", repoPath: "/repo", baseRef: "main" });
    store.patchCard(first.id, { branch: "board/first" });
    store.setStatus(first.id, "done", "test");
    const next = store.createCard({
      title: "next",
      repoPath: "/repo",
      baseRef: "main",
      dependsOn: first.id,
    });

    const bases: (string | null | undefined)[] = [];
    const { client } = fakeHerdr();
    const spy = {
      ...client,
      async createWorktree(opts: { branch: string; base?: string | null }) {
        bases.push(opts.base);
        return client.createWorktree(opts);
      },
    };
    const git: GitRunner = async () => ({ ok: false, stdout: "", stderr: "fatal: bad revision" });
    const res = await startCard(store, spy as never, startCfg, next.id, { sleep: async () => {}, git });

    expect(res.ok).toBe(true);
    // "main", not "board/first" — the deleted branch never reaches worktree.create as `base`.
    expect(bases).toEqual(["main"]);
    expect(store.getCard(next.id)!.baseRef).toBe("main");
  });

  describe("a predecessor whose PR was squash-merged (ADR 0034)", () => {
    async function startAfter(events: string[]) {
      const store = db();
      const first = store.createCard({ title: "first", repoPath: "/repo", baseRef: "main" });
      store.patchCard(first.id, { branch: "board/first" });
      for (const type of events) store.recordEvent(first.id, type, {});
      store.setStatus(first.id, "done", "test");
      const next = store.createCard({ title: "next", repoPath: "/repo", baseRef: "main", dependsOn: first.id });
      const bases: (string | null | undefined)[] = [];
      const { client } = fakeHerdr();
      const spy = {
        ...client,
        async createWorktree(opts: { branch: string; base?: string | null }) {
          bases.push(opts.base);
          return client.createWorktree(opts);
        },
      };
      // The branch still exists: only the merge in the journal can tell it apart from the handoff.
      const git: GitRunner = async () => ({ ok: true, stdout: "sha\n", stderr: "" });
      const res = await startCard(store, spy as never, startCfg, next.id, { sleep: async () => {}, git });
      expect(res.ok).toBe(true);
      return { bases, baseRef: store.getCard(next.id)!.baseRef };
    }

    it("forks from the up-to-date base, not from the merged branch", async () => {
      expect(await startAfter(["card.worktree", "card.pr_opened", "card.pr_merged"])).toEqual({ bases: ["main"], baseRef: "main" });
    });

    it("keeps the predecessor's branch while its PR is not merged", async () => {
      expect(await startAfter(["card.worktree", "card.pr_opened"])).toEqual({ bases: ["board/first"], baseRef: "board/first" });
    });

    it("keeps the predecessor's branch when it was relaunched after its merge", async () => {
      expect(await startAfter(["card.worktree", "card.pr_merged", "card.worktree"])).toEqual({ bases: ["board/first"], baseRef: "board/first" });
    });
  });

  it("falls back to its own base when the predecessor never actually ran", async () => {
    const store = db();
    const first = store.createCard({ title: "first", repoPath: "/repo", status: "done" });
    const next = store.createCard({
      title: "next",
      repoPath: "/repo",
      baseRef: "main",
      dependsOn: first.id,
    });
    const bases: (string | null | undefined)[] = [];
    const { client } = fakeHerdr();
    const spy = {
      ...client,
      async createWorktree(opts: { branch: string; base?: string | null }) {
        bases.push(opts.base);
        return client.createWorktree(opts);
      },
    };
    await startCard(store, spy as never, startCfg, next.id, { sleep: async () => {} });
    expect(bases).toEqual(["main"]);
  });
});

describe("initialPrompt — the warm start", () => {
  it("tells the agent the branch is NOT clean, and hands it the predecessor's review", () => {
    const store = db();
    const card = store.createCard({ title: "fix the drawer", spec: "use Vaul", acceptance: ["scrolls"] });
    const text = initialPrompt(store.getCard(card.id)!, {
      title: "audit the UI",
      notes: "the drawer closes on a downward drag",
    });

    expect(text).toContain("audit the UI");
    expect(text).toContain("ALREADY");
    expect(text).toContain("the drawer closes on a downward drag");
    // The checklist still lands last, so it is the final instruction the agent reads.
    expect(text.indexOf("audit the UI")).toBeLessThan(text.indexOf("Acceptance criteria"));
  });

  it("says nothing about a predecessor when there isn't one", () => {
    const store = db();
    const card = store.createCard({ title: "solo", spec: "do it" });
    expect(initialPrompt(store.getCard(card.id)!)).toBe(`do it\n\n${PUBLISH_HINT}`);
  });
});

describe("CopilotCoordinator.update — what counts as landed work", () => {
  /** Counts how many times the copilot was actually asked to review. */
  function counting() {
    const state = { asked: 0 };
    const copilot = {
      enabled: true,
      observe() {},
      async ask() {
        state.asked++;
        return { verdict: "complete", notes: "ok", todos: [] };
      },
    } as unknown as Copilot;
    return { state, copilot };
  }
  const cfg = { boardBranchPrefix: "board/" } as Config;
  const settle = () => new Promise((r) => setTimeout(r, 10));

  /** A card filed as done by hand, its session closed, with the wrapup note already collected. */
  function filed(store: BoardDb, opts: { wrapupPending: boolean }) {
    const card = store.createCard({ title: "x", status: "done", repoPath: "/repo" });
    const session = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    if (opts.wrapupPending) store.patchSession(session.id, { handoffRequestedAt: 1 });
    else store.patchSession(session.id, { handoffMd: "here is what I did" });
    return card;
  }

  it("reviews a card the operator filed as done — not only one that landed in review", async () => {
    const store = db();
    filed(store, { wrapupPending: false });
    const { state, copilot } = counting();

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    expect(state.asked).toBe(1);
  });

  it("leaves a launched lot's card to its lead — a planned lot's card is still reviewed", async () => {
    const store = db();
    const card = filed(store, { wrapupPending: false });
    const run = store.createRun({ repoPath: "/repo", cardIds: [card.id], foldInCap: 0, planned: true });
    const { state, copilot } = counting();
    const coordinator = new CopilotCoordinator(store, copilot, cfg);

    store.launchRun(run.id);
    coordinator.update(snapshot([]), async () => "stat");
    await settle();
    expect(state.asked).toBe(0);

    const other = store.createCard({ title: "z", status: "done", repoPath: "/repo" });
    store.closeSession(store.openSession({ cardId: other.id, paneId: "w1:p3" }).id, "done");
    store.createRun({ repoPath: "/repo", cardIds: [other.id], foldInCap: 0, planned: true });
    coordinator.update(snapshot([]), async () => "stat");
    await settle();
    expect(state.asked).toBe(1);
  });

  it("reviews each session once, and a new session again", async () => {
    const store = db();
    const card = filed(store, { wrapupPending: false });
    const { state, copilot } = counting();
    const coordinator = new CopilotCoordinator(store, copilot, cfg);

    coordinator.update(snapshot([]), async () => "stat");
    await settle();
    coordinator.update(snapshot([]), async () => "stat");
    await settle();
    expect(state.asked).toBe(1);

    store.openSession({ cardId: card.id, paneId: "w1:p2" });
    coordinator.update(snapshot([]), async () => "stat");
    await settle();
    expect(state.asked).toBe(2);
  });

  it("an unreachable copilot: one review_failed per series, and a growing wait between tries", async () => {
    const store = db();
    const card = filed(store, { wrapupPending: false });
    let asked = 0;
    const copilot = { enabled: true, observe() {}, async ask() { asked++; return null; } } as unknown as Copilot;
    let now = 0;
    const coordinator = new CopilotCoordinator(store, copilot, cfg, () => now);
    const poll = async () => (coordinator.update(snapshot([]), async () => "stat"), await settle());

    for (let i = 0; i < 10; i++) await poll(); // a tight poll: one try, not ten
    expect(asked).toBe(1);
    now += REVIEW_RETRY_MS;
    await poll();
    expect(asked).toBe(2);
    now += REVIEW_RETRY_MS; // the second wait is twice the first
    await poll();
    expect(asked).toBe(2);
    now += REVIEW_RETRY_MS;
    await poll();
    expect(asked).toBe(3);
    expect(store.listEvents(card.id).filter((e) => e.type === "copilot.review_failed")).toHaveLength(1);
  });

  it("an unreachable copilot with a single card waiting still raises « copilot down », once", async () => {
    const store = db();
    const card = filed(store, { wrapupPending: false });
    const copilot = { enabled: true, observe() {}, async ask() { return null; } } as unknown as Copilot;
    let now = 0;
    const coordinator = new CopilotCoordinator(store, copilot, cfg, () => now);
    const armed: string[] = [];
    const notifier = new BoardNotifier(store, new NotifyLog(), { arm: (key) => armed.push(key), retract() {} }, () => now, () => coordinator.reviewFailures());
    const poll = async () => (coordinator.update(snapshot([]), async () => "stat"), await settle(), notifier.update());

    for (let i = 0; i < COPILOT_DOWN_AFTER; i++) {
      expect(armed).toEqual([]);
      await poll();
      now += 60 * REVIEW_RETRY_MS; // past any backoff
    }
    expect(armed).toEqual(["copilot"]);
    expect(store.listEvents(card.id).filter((e) => e.type === "copilot.review_failed")).toHaveLength(1);
  });

  // reviewNow, reformulate and refine run once per operator tap and never re-arm themselves; a
  // reviewNow that fails joins the poll's series instead of opening a second one.
  it("an unreachable copilot: reviewNow, reformulate and refine try once per call and never loop", async () => {
    const store = db();
    const card = filed(store, { wrapupPending: false });
    let asked = 0;
    const copilot = { enabled: true, observe() {}, async ask() { asked++; return null; } } as unknown as Copilot;
    let now = 0;
    const coordinator = new CopilotCoordinator(store, copilot, cfg, () => now);
    const poll = async () => (coordinator.update(snapshot([]), async () => "stat"), await settle());

    await poll(); // the series opens
    await coordinator.reviewNow(card.id, async () => "stat");
    await coordinator.reviewNow(card.id, async () => "stat");
    expect(asked).toBe(3);
    for (let i = 0; i < 10; i++) await poll(); // the taps pushed the wait out, not cut it short
    expect(asked).toBe(3);
    expect(store.listEvents(card.id).filter((e) => e.type === "copilot.review_failed")).toHaveLength(1);

    await coordinator.reformulate(card.id, "dump");
    await coordinator.refine(card.id, "say json");
    await settle();
    expect(asked).toBe(5);
  });

  it("waits for the closing note first — reviewing early loses the account of what was left undone", async () => {
    const store = db();
    filed(store, { wrapupPending: true });
    const { state, copilot } = counting();

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    expect(state.asked).toBe(0);
  });

  it("turns a review todo into a full backlog card, not a bare title, and links the review to it", async () => {
    const store = db();
    const reviewed = filed(store, { wrapupPending: false });
    store.setAutoFollowUps(true);
    const copilot = {
      enabled: true,
      observe() {},
      async ask() {
        return {
          verdict: "partial",
          notes: "ok",
          todos: [{ title: "fix the parser", spec: "handles trailing commas", acceptance: ["a"] }],
        };
      },
    } as unknown as Copilot;

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    const created = store.listCards().find((c) => c.title === "fix the parser");
    expect(created?.spec).toBe("handles trailing commas");
    expect(created?.acceptance).toEqual(["a"]);
    expect(created?.status).toBe("backlog");

    // The review points at the card it produced — what lets the reviewed card's page link to it,
    // rather than only saying "1 follow-up added".
    const [review] = store.listReviews(reviewed.id);
    expect(review?.todos).toEqual([{ title: "fix the parser", cardId: created!.id }]);
  });

  // "Relancer la review" makes a second pass on one card the normal gesture, and the prompt reads a
  // `--stat` — which cannot show that a follow-up was since done. Without the guard, every tap files
  // another copy of every suggestion the first pass made.
  it("does not re-file a follow-up an earlier review already turned into a card", async () => {
    const store = db();
    const reviewed = filed(store, { wrapupPending: false });
    store.setAutoFollowUps(true);
    const copilot = {
      enabled: true,
      observe() {},
      async ask() {
        return { verdict: "partial", notes: "ok", todos: [{ title: "fix the parser" }] };
      },
    } as unknown as Copilot;
    const coordinator = new CopilotCoordinator(store, copilot, cfg);

    coordinator.update(snapshot([]), async () => "stat");
    await settle();
    await coordinator.reviewNow(reviewed.id, async () => "stat");

    expect(store.listReviews(reviewed.id)).toHaveLength(2);
    expect(store.listCards().filter((c) => c.title === "fix the parser")).toHaveLength(1);
  });

  it("creates no follow-up card unless the operator opted in — the review still lands", async () => {
    const store = db();
    const reviewed = filed(store, { wrapupPending: false });
    const copilot = {
      enabled: true,
      observe() {},
      async ask() {
        return { verdict: "partial", notes: "ok", todos: [{ title: "fix the parser" }] };
      },
    } as unknown as Copilot;

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    expect(store.listCards().some((c) => c.title === "fix the parser")).toBe(false);
    const [review] = store.listReviews(reviewed.id);
    expect(review?.verdict).toBe("partial");
    expect(review?.todos).toEqual([]);
  });

  it("defaults to off, and survives the restart every backend change needs", () => {
    const file = join(mkdtempSync(join(tmpdir(), "collie-prefs-")), "board.db");
    const first = new BoardDb(file);
    expect(first.autoFollowUps()).toBe(false);
    first.setAutoFollowUps(true);
    first.close();

    const reopened = new BoardDb(file);
    expect(reopened.autoFollowUps()).toBe(true);
    reopened.setAutoFollowUps(false);
    expect(reopened.autoFollowUps()).toBe(false);
    reopened.close();
  });

  it("reads an unset or out-of-range agent limit as 'no preference', never as a refusal", () => {
    const store = db();
    expect(store.maxAgents()).toBe(null); // never set — the caller keeps its env default
    store.setMaxAgents(5);
    expect(store.maxAgents()).toBe(5);
    store.setMaxAgents(0);
    expect(store.maxAgents()).toBe(0); // 0 is "no limit", the unlimited mode — startCard skips the check
    store.setMaxAgents(9999);
    expect(store.maxAgents()).toBe(null);
  });

  it("pins and unpins a session, re-pinning refreshes its name without a duplicate", () => {
    const store = db();
    expect(store.pins()).toEqual([]);
    store.setPin({ session: "s1" }, "chat", true);
    store.setPin({ session: "s2" }, "infra", true);
    expect(store.setPin({ session: "s1" }, "chat 2", true)).toEqual([{ session: "s2", name: "infra" }, { session: "s1", name: "chat 2" }]);
    expect(store.setPin({ session: "s2" }, "", false)).toEqual([{ session: "s1", name: "chat 2" }]);
  });

  it("pins a project and a card beside a session, each its own key", () => {
    const store = db();
    store.setPin({ session: "/r" }, "agent", true);
    store.setPin({ repoPath: "/r" }, "r", true);
    store.setPin({ cardId: "c1" }, "card", true);
    expect(store.pins()).toHaveLength(3); // a session and a repo that share a string are two pins
    expect(store.setPin({ repoPath: "/r" }, "", false)).toEqual([{ session: "/r", name: "agent" }, { cardId: "c1", name: "card" }]);
  });

  it("reads junk and two-target rows as no pin", () => {
    expect(pinId({ session: "s", repoPath: "/r" })).toBeNull();
    expect(pinId({ name: "x" })).toBeNull();
    expect(pinId({ cardId: "c" })).toBe("cardId:c");
  });
});

describe("the duplicate check", () => {
  const cfg = { boardBranchPrefix: "board/" } as Config;
  function answering(answer: unknown) {
    const prompts: string[] = [];
    const copilot = {
      enabled: true,
      observe() {},
      async ask(build: (out: string) => string) {
        prompts.push(build("/out.json"));
        return answer;
      },
    } as unknown as Copilot;
    return { prompts, copilot };
  }

  it("shows the copilot the other cards in the SAME repo, and not the card being triaged", async () => {
    const store = db();
    store.createCard({ title: "already there", repoPath: "/repo" });
    store.createCard({ title: "another project", repoPath: "/elsewhere" });
    const fresh = store.createCard({ title: "new", rawInput: "a dump", repoPath: "/repo" });
    const { prompts, copilot } = answering({ title: "New" });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(fresh.id);

    expect(prompts[0]).toContain("already there");
    expect(prompts[0]).not.toContain("another project");
    expect(prompts[0]).not.toContain(fresh.id);
  });

  it("records the link when the copilot names a real card in the same repo", async () => {
    const store = db();
    const original = store.createCard({ title: "the original", repoPath: "/repo" });
    const fresh = store.createCard({ title: "new", rawInput: "a dump", repoPath: "/repo" });
    const { copilot } = answering({ title: "New", duplicate_of: original.id });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(fresh.id);

    expect(store.getCard(fresh.id)!.duplicateOf).toBe(original.id);
  });

  it("DROPS an id that doesn't check out — a dead link is worse than no link", async () => {
    const store = db();
    const elsewhere = store.createCard({ title: "other repo", repoPath: "/elsewhere" });
    const fresh = store.createCard({ title: "new", rawInput: "a dump", repoPath: "/repo" });

    for (const answered of ["no-such-card", fresh.id, elsewhere.id, "null"]) {
      const { copilot } = answering({ title: "New", duplicate_of: answered });
      await new CopilotCoordinator(store, copilot, cfg).reformulate(fresh.id);
      expect(store.getCard(fresh.id)!.duplicateOf).toBeNull();
    }
  });

  it("says nothing about duplicates when the dump splits — which sub-task would it even mean?", async () => {
    const store = db();
    const original = store.createCard({ title: "the original", repoPath: "/repo" });
    const fresh = store.createCard({ title: "new", rawInput: "two things", repoPath: "/repo" });
    const { copilot } = answering({
      title: "Container",
      duplicate_of: original.id,
      split: [{ title: "one" }, { title: "two" }],
    });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(fresh.id);

    expect(store.getCard(fresh.id)!.duplicateOf).toBeNull();
  });

  it("keeps `done` cards as candidates — 'you did this last week' is the useful one", async () => {
    const store = db();
    store.createCard({ title: "shipped ages ago", repoPath: "/repo", status: "done" });
    const fresh = store.createCard({ title: "new", rawInput: "a dump", repoPath: "/repo" });
    const { prompts, copilot } = answering({ title: "New" });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(fresh.id);

    expect(prompts[0]).toContain("shipped ages ago");
  });
});

// A card the copilot writes arrives FILED. Without it every generated card invented its own tag and
// the filter strip — the whole reason tags exist — became a list of one-card tags.
describe("the copilot tags what it creates", () => {
  const cfg = { boardBranchPrefix: "board/" } as Config;
  const settle = () => new Promise((r) => setTimeout(r, 10));
  function fakeCopilot(answer: unknown) {
    const prompts: string[] = [];
    const copilot = {
      enabled: true,
      observe() {},
      async ask(build: (out: string) => string) {
        prompts.push(build("/out.json"));
        return answer;
      },
    } as unknown as Copilot;
    return { prompts, copilot };
  }

  it("tags the reformulated card, reusing the board's spelling", async () => {
    const store = db();
    store.createCard({ title: "old work", tag: "frontend" });
    const card = store.createCard({ title: "x", rawInput: "a dump" });
    const { prompts, copilot } = fakeCopilot({ title: "X", tag: "Front-End" });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(card.id);

    expect(prompts[0]).toContain("frontend");
    expect(store.getCard(card.id)!.tag).toBe("frontend");
  });

  it("never overwrites a tag put there by hand — a reformulation rewords, it does not refile", async () => {
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "a dump", tag: "infra" });
    const { copilot } = fakeCopilot({ title: "X", tag: "ui" });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(card.id);

    expect(store.getCard(card.id)!.tag).toBe("infra");
  });

  it("tags every child of a split, falling back to the container's tag", async () => {
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "two things" });
    const { copilot } = fakeCopilot({
      title: "Container",
      tag: "ui",
      split: [{ title: "one", tag: "docs" }, { title: "two" }],
    });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(card.id);

    expect(store.listChildren(card.id).map((c) => c.tag)).toEqual(["docs", "ui"]);
  });

  it("leaves a split's cards unmarked — you dictated the dump, and `parentId` already says where they came from", async () => {
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "two things" });
    const { copilot } = fakeCopilot({ title: "Container", split: [{ title: "one" }, { title: "two" }] });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(card.id);

    const children = store.listChildren(card.id);
    expect(children.map((c) => c.origin)).toEqual([null, null]);
    expect(children.every((c) => c.parentId === card.id)).toBe(true);
  });

  it("makes one split agree with itself — two spellings of a tag neither the board had", async () => {
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "two things" });
    const { copilot } = fakeCopilot({
      title: "Container",
      split: [{ title: "one", tag: "front-end" }, { title: "two", tag: "frontend" }],
    });

    await new CopilotCoordinator(store, copilot, cfg).reformulate(card.id);

    expect(store.listChildren(card.id).map((c) => c.tag)).toEqual(["front-end", "front-end"]);
  });

  it("marks a review follow-up as written by the copilot — the card it followed stays untouched", async () => {
    const store = db();
    const reviewed = store.createCard({ title: "shipped", status: "done", repoPath: "/r", tag: "infra" });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done" });
    store.setAutoFollowUps(true);
    const { copilot } = fakeCopilot({ verdict: "partial", notes: "ok", todos: [{ title: "next" }] });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    const created = store.listCards().find((c) => c.title === "next")!;
    expect(created.origin).toBe("copilot");
    // And it still carries a real tag: provenance is a second axis, it doesn't cost the card its own.
    expect(created.tag).toBe("infra");
    expect(store.getCard(reviewed.id)?.origin).toBeNull();
  });

  it("files a follow-up on the real base, not on the predecessor branch the reviewed card forked from", async () => {
    const store = db();
    const pred = store.createCard({ title: "first", status: "done", repoPath: "/r", baseRef: "main" });
    store.patchCard(pred.id, { branch: "board/first" });
    const reviewed = store.createCard({ title: "second", status: "done", repoPath: "/r", baseRef: "board/first", dependsOn: pred.id });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done" });
    store.setAutoFollowUps(true);
    const { copilot } = fakeCopilot({ verdict: "partial", notes: "ok", todos: [{ title: "next" }] });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    expect(store.listCards().find((c) => c.title === "next")!.baseRef).toBe("main");
  });

  it("categorises every review follow-up, on an axis of its own — and no hand-written card", async () => {
    const store = db();
    const reviewed = store.createCard({ title: "shipped", status: "done", repoPath: "/r", tag: "ui" });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done" });
    store.setAutoFollowUps(true);
    const { copilot } = fakeCopilot({
      verdict: "partial",
      notes: "ok",
      todos: [
        { title: "click through the sheet", category: "test" },
        { title: "the empty state is missing", category: "feature" },
        { title: "whatever this is", category: "polish" },
      ],
    });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    const of = (title: string) => store.listCards().find((c) => c.title === title)!;
    expect(of("click through the sheet").category).toBe("test");
    expect(of("the empty state is missing").category).toBe("feature");
    // Off-vocabulary lands on the bucket that means "the rest", never on a sixth category.
    expect(of("whatever this is").category).toBe("chore");
    // The second axis: all three still carry the reviewed card's ONE area tag.
    expect(of("click through the sheet").tag).toBe("ui");
    // …and the card a person made carries no category at all.
    expect(store.getCard(reviewed.id)?.category).toBeNull();
  });

  it("files nothing in a category switched off — and the rest of the review's cards land normally", async () => {
    const store = db();
    const reviewed = store.createCard({ title: "shipped", status: "done", repoPath: "/r" });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done" });
    store.setAutoFollowUps(true);
    store.setFollowUpCategories(["feature", "bug", "docs", "chore"]);
    const { copilot } = fakeCopilot({
      verdict: "partial",
      notes: "ok",
      todos: [
        { title: "click through the sheet", category: "test" },
        { title: "the empty state is missing", category: "feature" },
        // No category at all snaps to `chore`, and `chore` is on — so it lands.
        { title: "whatever this is" },
      ],
    });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    const titles = store.listCards().map((c) => c.title);
    // Never created, not created-then-hidden: nothing on the board, and nothing the review links to.
    expect(titles).not.toContain("click through the sheet");
    expect(titles).toContain("the empty state is missing");
    expect(titles).toContain("whatever this is");
    expect(store.listReviews(reviewed.id)[0]?.todos.map((t) => t.title)).toEqual([
      "the empty state is missing",
      "whatever this is",
    ]);
  });

  it("keeps the global switch the coarser cut — off, no category can let a card through", async () => {
    const store = db();
    const reviewed = store.createCard({ title: "shipped", status: "done", repoPath: "/r" });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done" });
    store.setFollowUpCategories(["test", "feature", "bug", "docs", "chore"]);
    const { copilot } = fakeCopilot({ verdict: "partial", notes: "ok", todos: [{ title: "next", category: "feature" }] });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    expect(store.listCards().map((c) => c.title)).not.toContain("next");
  });

  it("points a review follow-up back at the card it came out of — without making that card a container", async () => {
    const store = db();
    const reviewed = store.createCard({ title: "shipped", status: "done", repoPath: "/r" });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done" });
    store.setAutoFollowUps(true);
    const { copilot } = fakeCopilot({ verdict: "partial", notes: "ok", todos: [{ title: "test it" }] });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    const created = store.listCards().find((c) => c.title === "test it")!;
    expect(created.originCardId).toBe(reviewed.id);
    // The whole reason this isn't `parentId`: a container is not startable and its column is
    // derived from its children's. The reviewed card must stay an ordinary card.
    expect(created.parentId).toBeNull();
    expect(store.listChildren(reviewed.id)).toEqual([]);
  });

  it("tags a review follow-up, defaulting to the tag of the work it followed", async () => {
    const store = db();
    const reviewed = store.createCard({ title: "shipped", status: "done", repoPath: "/r", tag: "infra" });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done" });
    store.setAutoFollowUps(true);
    const { prompts, copilot } = fakeCopilot({
      verdict: "partial",
      notes: "ok",
      todos: [{ title: "tagged" }, { title: "its own", tag: "Infra " }],
    });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    expect(prompts[0]).toContain("infra");
    const tagOf = (title: string) => store.listCards().find((c) => c.title === title)!.tag;
    expect(tagOf("tagged")).toBe("infra");
    expect(tagOf("its own")).toBe("infra");
  });
});

describe("CopilotCoordinator.busy — telling 'working on it' from 'switched off'", () => {
  const cfg = { boardBranchPrefix: "board/" } as Config;

  it("holds a card for exactly as long as the copilot has it, and lets go on failure too", async () => {
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "a dictated dump" });
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const copilot = {
      enabled: true,
      observe() {},
      async ask() {
        await gate;
        // A refused answer: the card must still be released, or it stays "busy" forever.
        return null;
      },
    } as unknown as Copilot;
    const coordinator = new CopilotCoordinator(store, copilot, cfg);

    expect(coordinator.busy().has(card.id)).toBe(false);
    const inFlight = coordinator.reformulate(card.id);
    expect(coordinator.busy().has(card.id)).toBe(true);

    release();
    await inFlight;
    expect(coordinator.busy().has(card.id)).toBe(false);
  });

  it("reaches the card view, which is the only place it is ever read", () => {
    const store = db();
    const busy = store.createCard({ title: "busy" });
    const idle = store.createCard({ title: "idle" });

    const views = cardViews(store, snapshot([]), { copilotBusy: new Set([busy.id]) });

    expect(views.find((v) => v.id === busy.id)!.copilotBusy).toBe(true);
    expect(views.find((v) => v.id === idle.id)!.copilotBusy).toBe(false);
  });
});

// A reformulation re-reads the original dictation, which is the wrong tool when one sentence of an
// otherwise fine card is wrong: it throws the other nine away. `refine` is the other half — the card
// as it stands, plus one instruction.
describe("CopilotCoordinator.refine", () => {
  const cfg = { boardBranchPrefix: "board/" } as Config;
  function answering(answer: unknown) {
    const prompts: string[] = [];
    const copilot = {
      enabled: true,
      observe() {},
      async ask(build: (out: string) => string) {
        prompts.push(build("/out.json"));
        return answer;
      },
    } as unknown as Copilot;
    return { prompts, copilot };
  }

  it("works from the CURRENT card plus the instruction, not from the dictation", async () => {
    const store = db();
    const card = store.createCard({
      title: "Export the report",
      rawInput: "the original rambling dictation",
      spec: "The format is not specified.",
      acceptance: ["the file downloads"],
    });
    const { prompts, copilot } = answering({
      title: "Export the report as JSON",
      spec: "The report is exported as JSON.",
      acceptance: ["the downloaded file is valid json"],
    });

    await new CopilotCoordinator(store, copilot, cfg).refine(card.id, "say the format will be json");

    expect(prompts[0]).toContain("The format is not specified.");
    expect(prompts[0]).toContain("say the format will be json");
    expect(prompts[0]).not.toContain("the original rambling dictation");
    const fresh = store.getCard(card.id)!;
    expect(fresh.title).toBe("Export the report as JSON");
    expect(fresh.spec).toContain("JSON");
    expect(fresh.acceptance).toEqual(["the downloaded file is valid json"]);
  });

  it("journals the instruction, and what it overwrote — so it can be put back", async () => {
    const store = db();
    const card = store.createCard({ title: "old", spec: "the format is not specified" });
    const { copilot } = answering({ title: "new", spec: "json" });

    await new CopilotCoordinator(store, copilot, cfg).refine(card.id, "say json");

    const events = store.listEvents(card.id);
    expect(events.find((e) => e.type === "copilot.refined")!.payload).toEqual({
      instruction: "say json",
    });
    const edit = events.find((e) => e.type === "card.edited")!.payload as Record<string, unknown>;
    expect(edit.reason).toBe("copilot");
    expect(edit.replaced).toEqual({ title: "old", spec: "the format is not specified" });
  });

  it("leaves the card alone when the copilot answers nothing usable", async () => {
    const store = db();
    const card = store.createCard({ title: "untouched", spec: "still here" });
    const { copilot } = answering("not json at all");

    await new CopilotCoordinator(store, copilot, cfg).refine(card.id, "do a thing");

    expect(store.getCard(card.id)!.title).toBe("untouched");
    expect(store.listEvents(card.id).some((e) => e.type === "copilot.refine_failed")).toBe(true);
  });

  it("does nothing at all with an empty instruction — there is nothing to correct", async () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    const { prompts, copilot } = answering({ title: "y" });

    await new CopilotCoordinator(store, copilot, cfg).refine(card.id, "   ");

    expect(prompts).toEqual([]);
    expect(store.getCard(card.id)!.title).toBe("x");
  });

  // A container holds no work — its sub-tasks do, and they are what an agent is handed. A correction
  // that stopped at the parent left every one of them contradicting it.
  it("carries the correction through to the sub-tasks the answer names", async () => {
    const store = db();
    const parent = store.createCard({ title: "Export the reports", spec: "Format unspecified." });
    const monthly = store.createCard({
      title: "Export the monthly report",
      spec: "Format unspecified.",
      acceptance: ["it downloads"],
      parentId: parent.id,
    });
    const yearly = store.createCard({ title: "Export the yearly report", parentId: parent.id });
    const { prompts, copilot } = answering({
      title: "Export the reports as JSON",
      spec: "Both exports are JSON.",
      subtasks: [
        {
          id: monthly.id,
          title: "Export the monthly report as JSON",
          spec: "JSON.",
          acceptance: ["the downloaded file is valid json"],
        },
      ],
    });

    await new CopilotCoordinator(store, copilot, cfg).refine(parent.id, "the format will be json");

    expect(prompts[0]).toContain(`[${monthly.id}] Export the monthly report`);
    expect(prompts[0]).toContain(`[${yearly.id}] Export the yearly report`);
    expect(store.getCard(parent.id)!.title).toBe("Export the reports as JSON");
    const fixed = store.getCard(monthly.id)!;
    expect(fixed.title).toBe("Export the monthly report as JSON");
    expect(fixed.acceptance).toEqual(["the downloaded file is valid json"]);
    // Left out of the answer means the correction never reached it — not "blank it".
    expect(store.getCard(yearly.id)!.title).toBe("Export the yearly report");
    // Both ends of the trail: the parent says how far it went, the child says where it came from.
    expect(store.listEvents(parent.id).find((e) => e.type === "copilot.refined")!.payload).toEqual({
      instruction: "the format will be json",
      subtasks: 1,
    });
    expect(store.listEvents(monthly.id).find((e) => e.type === "copilot.refined")!.payload).toEqual({
      instruction: "the format will be json",
      parentId: parent.id,
    });
  });

  it("never rewrites a card that is not a child of the one being corrected", async () => {
    // The ids come back from the model, which was shown them — an unchecked one is a correction
    // landing on someone else's card.
    const store = db();
    const parent = store.createCard({ title: "container" });
    store.createCard({ title: "child", parentId: parent.id });
    const stranger = store.createCard({ title: "not in this split" });
    const { copilot } = answering({
      title: "container, corrected",
      subtasks: [{ id: stranger.id, title: "hijacked" }, { id: "no-such-card", title: "ghost" }],
    });

    await new CopilotCoordinator(store, copilot, cfg).refine(parent.id, "fix it");

    expect(store.getCard(stranger.id)!.title).toBe("not in this split");
    expect(store.listEvents(parent.id).find((e) => e.type === "copilot.refined")!.payload).toEqual({
      instruction: "fix it",
    });
  });

  it("leaves an archived sub-task out — archiving one is how you say it is not the work", async () => {
    const store = db();
    const parent = store.createCard({ title: "container" });
    const dropped = store.createCard({ title: "abandoned branch", parentId: parent.id });
    store.setStatus(dropped.id, "archived", "test");
    const { prompts, copilot } = answering({ title: "container, corrected" });

    await new CopilotCoordinator(store, copilot, cfg).refine(parent.id, "fix it");

    expect(prompts[0]).not.toContain("abandoned branch");
  });
});

describe("CopilotCoordinator.reformulate — the split", () => {
  /** A copilot whose one answer is fixed, so the test is about what the board DOES with it. */
  function fakeCopilot(answer: unknown) {
    return { enabled: true, async ask() { return answer; } } as unknown as Copilot;
  }
  const cfg = { boardBranchPrefix: "board/" } as Config;

  it("makes the parent a container and gives every child a real spec", async () => {
    const store = db();
    const card = store.createCard({
      title: "Il faut revoir l'UI",
      rawInput: "pas de mode desktop, et le drawer se ferme quand on scrolle",
      repoPath: "/repo",
      baseRef: "main",
    });
    const copilot = new CopilotCoordinator(store, fakeCopilot({
      title: "Refondre l'interface",
      branch_name: "refonte-ui",
      split: [
        { title: "Mode desktop", spec: "l'interface est mobile-only", acceptance: ["≥ 640px"] },
        { title: "Drawer", spec: "un drag vers le bas scrolle", depends_on: 0 },
      ],
    }), cfg);
    await copilot.reformulate(card.id);

    const children = store.listChildren(card.id);
    expect(children.map((c) => c.title)).toEqual(["Mode desktop", "Drawer"]);
    // The whole point: context, not just a title.
    expect(children[0]!.spec).toBe("l'interface est mobile-only");
    expect(children[0]!.acceptance).toEqual(["≥ 640px"]);
    expect(children[1]!.dependsOn).toBe(children[0]!.id);
    // Children inherit where the work happens; the container gets NO branch — it isn't startable.
    expect(children[0]!.repoPath).toBe("/repo");
    expect(store.getCard(card.id)!.branch).toBeNull();
    expect(store.getCard(card.id)!.title).toBe("Refondre l'interface");
  });

  it("keeps the chain in order — the default position would show it backwards", async () => {
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "three things" });
    const copilot = new CopilotCoordinator(store, fakeCopilot({
      title: "x",
      split: [{ title: "one" }, { title: "two" }, { title: "three" }],
    }), cfg);
    await copilot.reformulate(card.id);

    expect(store.listChildren(card.id).map((c) => c.title)).toEqual(["one", "two", "three"]);
  });

  it("REPLACES an untouched split on a re-run instead of duplicating it", async () => {
    // The re-run button exists because the first split came out wrong, so declining to touch the
    // split would decline the only thing it is for.
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "two things" });
    await new CopilotCoordinator(store, fakeCopilot({
      title: "x",
      split: [{ title: "a" }, { title: "b" }],
    }), cfg).reformulate(card.id);
    await new CopilotCoordinator(store, fakeCopilot({
      title: "x",
      split: [{ title: "better a" }, { title: "better b" }, { title: "and c" }],
    }), cfg).reformulate(card.id);

    expect(store.listChildren(card.id).map((c) => c.title)).toEqual([
      "better a",
      "better b",
      "and c",
    ]);
  });

  it("keeps the whole split once ONE sub-task has been started", async () => {
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "two things" });
    await new CopilotCoordinator(store, fakeCopilot({
      title: "x",
      split: [{ title: "a" }, { title: "b" }],
    }), cfg).reformulate(card.id);
    // A card with a worktree behind it is not something a second opinion gets to delete.
    const [first] = store.listChildren(card.id);
    store.patchCard(first!.id, { branch: "board/a", workspaceId: "wZ" });

    await new CopilotCoordinator(store, fakeCopilot({
      title: "x",
      split: [{ title: "totally different" }],
    }), cfg).reformulate(card.id);

    expect(store.listChildren(card.id).map((c) => c.title)).toEqual(["a", "b"]);
    expect(store.listEvents(card.id).some((e) => e.type === "copilot.split_kept")).toBe(true);
  });

  it("journals the replaced text as a plain edit — a re-run must not lose a hand edit", async () => {
    // Recorded by patchCard, NOT by the copilot: a hand edit through PATCH has to be just as
    // recoverable, and one mechanism is the only way both stay in step.
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "one thing", spec: "what I typed myself" });
    await new CopilotCoordinator(store, fakeCopilot({ title: "Rewritten", spec: "the copilot's" }), cfg)
      .reformulate(card.id);

    const event = store.listEvents(card.id).find((e) => e.type === "card.edited")!;
    const payload = event.payload as { reason: string; replaced: { spec: string; title: string } };
    expect(payload.reason).toBe("copilot");
    expect(payload.replaced.spec).toBe("what I typed myself");
    expect(payload.replaced.title).toBe("x");
  });

  it("still keeps a single-task card startable, branch and all", async () => {
    const store = db();
    const card = store.createCard({ title: "x", rawInput: "one thing" });
    const copilot = new CopilotCoordinator(store, fakeCopilot({
      title: "Ship it",
      spec: "do the thing",
      branch_name: "ship-it",
      split: [],
    }), cfg);
    await copilot.reformulate(card.id);

    expect(store.listChildren(card.id)).toHaveLength(0);
    expect(store.getCard(card.id)!.branch).toBe("board/ship-it");
  });
});

// ── the edit history, and putting it back ─────────────────────────────────────
//
// No version table and no undo stack. `patchCard` is the one choke point every writer routes
// through, so journalling the overwrite there covers the copilot's re-run and a hand edit with one
// mechanism — and the journal is append-only, so it already IS the history.

describe("patchCard — the edit journal", () => {
  it("records what an overwrite replaced, with its cause", () => {
    const store = db();
    const card = store.createCard({ title: "old", spec: "mine", acceptance: ["a"] });
    store.patchCard(card.id, { title: "new", spec: "theirs" }, "copilot");

    const event = store.listEvents(card.id).find((e) => e.type === "card.edited")!;
    expect(event.payload).toEqual({ reason: "copilot", replaced: { title: "old", spec: "mine" } });
  });

  it("records only the fields that actually CHANGED", () => {
    const store = db();
    const card = store.createCard({ title: "same", spec: "old" });
    store.patchCard(card.id, { title: "same", spec: "new" });

    const event = store.listEvents(card.id).find((e) => e.type === "card.edited")!;
    expect(event.payload).toEqual({ reason: "edit", replaced: { spec: "old" } });
  });

  it("stays silent when no written field is touched — startCard patches on every launch", () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    store.patchCard(card.id, { branch: "board/x", workspaceId: "wZ", baseRef: "main" });
    store.setStatus(card.id, "working", "test");

    expect(store.listEvents(card.id).some((e) => e.type === "card.edited")).toBe(false);
  });

  it("notices an acceptance list that changed by value, not by identity", () => {
    const store = db();
    const card = store.createCard({ title: "x", acceptance: ["a", "b"] });
    store.patchCard(card.id, { acceptance: ["a", "b"] });
    expect(store.listEvents(card.id).some((e) => e.type === "card.edited")).toBe(false);

    store.patchCard(card.id, { acceptance: ["a"] });
    const event = store.listEvents(card.id).find((e) => e.type === "card.edited")!;
    expect((event.payload as { replaced: { acceptance: string[] } }).replaced.acceptance).toEqual([
      "a",
      "b",
    ]);
  });
});

// ── shared fixtures for the route-level tests ────────────────────────────────

/**
 * The board context a route test needs: auth already granted, herdr never reached. Shared because
 * two suites had grown byte-identical copies of it.
 */
function routeCtx(store: BoardDb, herdr?: unknown) {
  return {
    db: store,
    herdr,
    engine: { current: () => snapshot([]) },
    // Every card view asks the copilot what it is working on, so a route test needs one even when
    // the copilot is beside the point.
    copilot: { busy: () => new Set<string>(), reformulate: () => {} },
    cfg: {} as Config,
    audit: { record: () => {} },
    session: "default",
    guard: () => null,
    device: null,
    json: (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }),
    text: (body: string, status: number) => new Response(body, { status }),
  } as never;
}

/** A POST to a card action, with an optional JSON body. */
function actionPost(id: string, action: string, body?: unknown): Request {
  return new Request(`http://x/api/cards/${id}/${action}`, {
    method: "POST",
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
}

describe("POST /api/cards/<id>/revert", () => {
  /** The board context these route tests need — auth already granted, herdr never reached. */

  it("puts back the text the last overwrite replaced", async () => {
    const store = db();
    const card = store.createCard({ title: "dictated", spec: "what I said" });
    store.patchCard(card.id, { title: "reformulated", spec: "what it wrote" }, "copilot");

    const res = await handleBoardRoute(`/api/cards/${card.id}/revert`, actionPost(card.id, "revert"), routeCtx(store));
    expect(res!.status).toBe(200);
    expect(store.getCard(card.id)!.spec).toBe("what I said");
    expect(store.getCard(card.id)!.title).toBe("dictated");
  });

  it("restores ONE named entry, so you needn't undo three things to reach the one you meant", async () => {
    const store = db();
    const card = store.createCard({ title: "x", spec: "first" });
    store.patchCard(card.id, { spec: "second" });
    store.patchCard(card.id, { spec: "third" });

    // Oldest edit event — the one holding "first".
    const wanted = store.listEvents(card.id).filter((e) => e.type === "card.edited").at(-1)!;
    const res = await handleBoardRoute(
      `/api/cards/${card.id}/revert`,
      actionPost(card.id, "revert", { eventId: wanted.id }),
      routeCtx(store),
    );

    expect(res!.status).toBe(200);
    expect(store.getCard(card.id)!.spec).toBe("first");
  });

  it("is itself an edit, so it can be undone in turn", async () => {
    const store = db();
    const card = store.createCard({ title: "x", spec: "original" });
    store.patchCard(card.id, { spec: "replacement" });
    await handleBoardRoute(`/api/cards/${card.id}/revert`, actionPost(card.id, "revert"), routeCtx(store));
    expect(store.getCard(card.id)!.spec).toBe("original");

    await handleBoardRoute(`/api/cards/${card.id}/revert`, actionPost(card.id, "revert"), routeCtx(store));
    expect(store.getCard(card.id)!.spec).toBe("replacement");
  });

  it("answers 409 on a card that has never been overwritten", async () => {
    const store = db();
    const card = store.createCard({ title: "untouched" });
    const res = await handleBoardRoute(`/api/cards/${card.id}/revert`, actionPost(card.id, "revert"), routeCtx(store));
    expect(res!.status).toBe(409);
    expect(await res!.json()).toMatchObject({ kind: "no-history" });
  });

  it("404s an unknown card rather than reporting no history", async () => {
    const res = await handleBoardRoute("/api/cards/nope/revert", actionPost("nope", "revert"), routeCtx(db()));
    expect(res!.status).toBe(404);
  });
});

describe("revert — reaching past the card view's event cap", () => {

  it("restores an entry older than the 100 listEvents returns", async () => {
    const store = db();
    const card = store.createCard({ title: "x", spec: "the one I want back" });
    store.patchCard(card.id, { spec: "v2" });
    const wanted = store.listEvents(card.id).find((e) => e.type === "card.edited")!;
    // Bury it well past the cap.
    for (let i = 0; i < 120; i++) store.recordEvent(card.id, "card.status", { i });
    expect(store.listEvents(card.id).some((e) => e.id === wanted.id)).toBe(false);

    const res = await handleBoardRoute(
      `/api/cards/${card.id}/revert`,
      actionPost(card.id, "revert", { eventId: wanted.id }),
      routeCtx(store),
    );
    expect(res!.status).toBe(200);
    expect(store.getCard(card.id)!.spec).toBe("the one I want back");
  });

  it("refuses an entry belonging to another card", async () => {
    const store = db();
    const mine = store.createCard({ title: "mine", spec: "mine v1" });
    const theirs = store.createCard({ title: "theirs", spec: "theirs v1" });
    store.patchCard(theirs.id, { spec: "theirs v2" });
    const foreign = store.listEvents(theirs.id).find((e) => e.type === "card.edited")!;

    const res = await handleBoardRoute(
      `/api/cards/${mine.id}/revert`,
      actionPost(mine.id, "revert", { eventId: foreign.id }),
      routeCtx(store),
    );
    expect(res!.status).toBe(400);
    expect(store.getCard(mine.id)!.spec).toBe("mine v1");
  });

  it("refuses a journal entry that is not an edit at all", async () => {
    const store = db();
    const card = store.createCard({ title: "x" });
    const created = store.listEvents(card.id).find((e) => e.type === "card.created")!;
    const res = await handleBoardRoute(
      `/api/cards/${card.id}/revert`,
      actionPost(card.id, "revert", { eventId: created.id }),
      routeCtx(store),
    );
    expect(res!.status).toBe(400);
  });
});

describe("childStatusesByParent", () => {
  it("groups only the cards that have a parent, archived included", () => {
    const store = db();
    const a = store.createCard({ title: "container A" });
    const b = store.createCard({ title: "container B" });
    store.createCard({ title: "1", parentId: a.id, status: "working" });
    store.createCard({ title: "2", parentId: a.id, status: "archived" });
    store.createCard({ title: "3", parentId: b.id });
    store.createCard({ title: "loose" });

    const map = store.childStatusesByParent();
    expect(map.size).toBe(2);
    expect(map.get(a.id)!.sort()).toEqual(["archived", "working"]);
    expect(map.get(b.id)).toEqual(["backlog"]);
  });
});

describe("trimEvent — the journal rides a polled response", () => {
  const long = "x".repeat(400);

  it("shortens a replaced spec and says it did", async () => {
    const store = db();
    const card = store.createCard({ title: "t", spec: long });
    store.patchCard(card.id, { spec: "short" }, "copilot");

    const res = await handleBoardRoute(
      `/api/cards/${card.id}`,
      new Request(`http://x/api/cards/${card.id}`),
      routeCtx(store),
    );
    const body = (await res!.json()) as {
      events: { type: string; payload: { truncated?: boolean; replaced: { spec: string } } }[];
    };
    const edit = body.events.find((e) => e.type === "card.edited")!;

    expect(edit.payload.replaced.spec.length).toBeLessThan(long.length);
    expect(edit.payload.replaced.spec.endsWith("…")).toBe(true);
    expect(edit.payload.truncated).toBe(true);
  });

  it("leaves a short one alone, and flags nothing", async () => {
    const store = db();
    const card = store.createCard({ title: "t", spec: "brief" });
    store.patchCard(card.id, { spec: "briefer" });

    const res = await handleBoardRoute(
      `/api/cards/${card.id}`,
      new Request(`http://x/api/cards/${card.id}`),
      routeCtx(store),
    );
    const body = (await res!.json()) as {
      events: { type: string; payload: { truncated?: boolean; replaced: { spec: string } } }[];
    };
    const edit = body.events.find((e) => e.type === "card.edited")!;

    expect(edit.payload.replaced.spec).toBe("brief");
    expect(edit.payload.truncated).toBeUndefined();
  });

  it("restores the WHOLE text, not the preview — trimming is a display concern", async () => {
    const store = db();
    const card = store.createCard({ title: "t", spec: long });
    store.patchCard(card.id, { spec: "short" }, "copilot");

    await handleBoardRoute(
      `/api/cards/${card.id}/revert`,
      actionPost(card.id, "revert"),
      routeCtx(store),
    );
    expect(store.getCard(card.id)!.spec).toBe(long);
  });
});

describe("explainPrompt — the copilot as a translator, never an actor", () => {
  const prompt = explainPrompt({
    action: "merge",
    error: "worktree_remove_failed: fatal: contains modified or untracked files, use --force",
    cardTitle: "Fix the drawer",
    outPath: "/out.json",
  });

  it("forbids acting BEFORE it shows the error", () => {
    // The copilot is a Claude session like any other, so it can reach whatever skills the machine
    // has — including one that drives this very API. Every action it takes must go through bridge
    // code, which is gated and journalled; this prompt is what keeps it a translator.
    expect(prompt).toContain("DO NOT ACT");
    expect(prompt).toContain("do not call any API or skill");
    expect(prompt.indexOf("DO NOT ACT")).toBeLessThan(prompt.indexOf("worktree_remove_failed"));
  });

  it("carries the error verbatim and the card it happened on", () => {
    expect(prompt).toContain("worktree_remove_failed");
    expect(prompt).toContain("Fix the drawer");
  });

  it("asks it to say when the fault looks like the board's own", () => {
    expect(prompt).toContain("likely_bug");
  });
});

describe("toExplanation", () => {
  it("takes either paragraph, and the bug flag when it is a real boolean", () => {
    expect(toExplanation({ meaning: "m", next: "n", likely_bug: true })).toEqual({
      meaning: "m",
      next: "n",
      likelyBug: true,
    });
    expect(toExplanation({ next: "just this" })).toEqual({ next: "just this" });
  });

  it("is null when there is no prose — a journal entry of only a flag is worse than none", () => {
    expect(toExplanation({ likely_bug: false })).toBeNull();
    expect(toExplanation({})).toBeNull();
    expect(toExplanation("nope")).toBeNull();
  });
});


describe("startCard — an agent is already in the worktree", () => {
  it("ADOPTS it instead of launching a second one over its name", async () => {
    // How this was found: filing a card ends its session but not its pane (ADR 0002), so a card
    // marked done still has its agent holding the herdr-global name. Restarting it — to settle the
    // merge conflict that was blocking it — answered `agent_name_taken`, with no way forward.
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo", branch: "board/ship-it" });
    const { client, calls } = fakeHerdr(new Set(["agentPresent"]));

    const res = await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(res.ok).toBe(true);
    expect(calls).not.toContain("startAgent");
    // And NOT prompted: this agent already lived the task, so re-sending the spec would make it
    // start the whole thing again.
    expect(calls).not.toContain("promptAgent");
    expect(store.getCard(card.id)!.status).toBe("working");
    expect(store.openSessionFor(card.id)!.paneId).toBe("wZ:p1");
  });

  it("still launches when the pane is a bare shell", async () => {
    const store = db();
    const card = store.createCard({ title: "ship it", repoPath: "/repo" });
    const { client, calls } = fakeHerdr();

    await startCard(store, client as never, startCfg, card.id, { sleep: async () => {} });

    expect(calls).toContain("startAgent");
  });
});

// ── a card an agent filed on its own ─────────────────────────────────────────

describe("POST /api/cards — provenance for a card an agent filed mid-turn (ADR 0010)", () => {
  /** A create POST, with the pane header an agent sends and a browser never does. */
  function createPost(title: string, pane?: string): Request {
    return new Request("http://x/api/cards", {
      method: "POST",
      headers: { "content-type": "application/json", ...(pane ? { [PANE_HEADER]: pane } : {}) },
      body: JSON.stringify({ title }),
    });
  }

  /** The card the POST just made — the response is a view, the assertions want the row. */
  function filed(store: BoardDb, title: string): Card {
    return store.listCards().find((c) => c.title === title)!;
  }

  it("marks it `agent` and links it back to the card the pane is working in", async () => {
    const store = db();
    const source = store.createCard({ title: "the work in progress" });
    store.openSession({ cardId: source.id, paneId: "w1:p2" });

    const res = await handleBoardRoute("/api/cards", createPost("worth recording", "w1:p2"), routeCtx(store));

    expect(res!.status).toBe(200);
    expect(filed(store, "worth recording").origin).toBe("agent");
    expect(filed(store, "worth recording").originCardId).toBe(source.id);
  });

  it("says the same thing on the session's own card, where the journal is read", async () => {
    const store = db();
    const source = store.createCard({ title: "the work in progress" });
    const session = store.openSession({ cardId: source.id, paneId: "w1:p2" });

    await handleBoardRoute("/api/cards", createPost("worth recording", "w1:p2"), routeCtx(store));

    const entry = store.listEvents(source.id).find((e) => e.type === "card.filed");
    const payload = entry?.payload as { sessionId: string; cardId: string; title: string } | undefined;
    // WHICH session, not just which card: a card with a handoff chain has several, and only the
    // journal can say which one was running when this appeared.
    expect(payload?.sessionId).toBe(session.id);
    expect(payload?.cardId).toBe(filed(store, "worth recording").id);
    expect(payload?.title).toBe("worth recording");
  });

  it("still marks a pane the board never started — the mark survives without the link", async () => {
    const store = db();

    await handleBoardRoute("/api/cards", createPost("from a hand-started pane", "w9:p9"), routeCtx(store));

    expect(filed(store, "from a hand-started pane").origin).toBe("agent");
    expect(filed(store, "from a hand-started pane").originCardId).toBeNull();
  });

  it("ignores a CLOSED session's pane — herdr reuses pane ids, so that is not evidence", async () => {
    const store = db();
    const source = store.createCard({ title: "finished yesterday" });
    const session = store.openSession({ cardId: source.id, paneId: "w1:p2" });
    store.closeSession(session.id, "done");

    await handleBoardRoute("/api/cards", createPost("today's note", "w1:p2"), routeCtx(store));

    expect(filed(store, "today's note").originCardId).toBeNull();
    expect(store.listEvents(source.id).some((e) => e.type === "card.filed")).toBe(false);
  });

  it("leaves a card with no pane header alone — that is the phone, and it is a person's card", async () => {
    const store = db();

    await handleBoardRoute("/api/cards", createPost("I typed this"), routeCtx(store));

    expect(filed(store, "I typed this").origin).toBeNull();
  });

  it("lets a person file an explore card, and the body still can't claim a provenance", async () => {
    const store = db();
    const req = new Request("http://x/api/cards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Why is X slow?", category: "explore", origin: "copilot", originCardId: "c1" }),
    });

    // A body claiming one is refused whole (card-fields.ts) — never filed with the claim dropped.
    expect((await handleBoardRoute("/api/cards", req, routeCtx(store)))!.status).toBe(400);
    expect(store.listCards()).toHaveLength(0);

    const plain = new Request("http://x/api/cards", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Why is X slow?", category: "explore" }),
    });
    expect((await handleBoardRoute("/api/cards", plain, routeCtx(store)))!.status).toBe(200);
    const card = filed(store, "Why is X slow?");
    expect(card.category).toBe("explore");
    expect(card.origin).toBeNull();
    expect(card.originCardId).toBeNull();
  });

  it("refuses a forged origin in the body — provenance is derived, never declared", async () => {
    const store = db();
    const res = await handleBoardRoute(
      "/api/cards",
      new Request("http://x/api/cards", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "pretending", origin: "agent", originCardId: "nope" }),
      }),
      routeCtx(store),
    );

    expect(res!.status).toBe(400);
    expect(await res!.text()).toContain('"origin" — it is derived by the bridge');
    expect(store.listCards()).toHaveLength(0);
  });
});

describe("too small for a card — the criterion", () => {
  // The case that started this: a follow-up out of the review of "the bell receives the board's
  // events", asking for one line in a tracking file. One edit, one named file, and the only check is
  // that the line is there — it should never have had to wait its turn in a column.
  const theCase = {
    title: "Note in NOTIFY_AUDIT.md that step 1 landed",
    spec: "Add a line to NOTIFY_AUDIT.md recording that step 1 is done.",
    tiny: true,
  };

  it("recognises the case it was written for", () => {
    expect(isTinyFollowUp(theCase, "docs")).toBe(true);
  });

  it("holds the floor the model cannot be trusted with — nothing verifiable is ever tiny", () => {
    // Clause 3 restated: a bug and a feature change behaviour someone has to see work, and a test
    // IS the verifying. The model saying `tiny` on one of those is the model answering a different
    // question, so the card stays an ordinary card.
    for (const category of ["bug", "feature", "test"] as const) {
      expect(isTinyFollowUp({ ...theCase, title: "fix the off-by-one" }, category)).toBe(false);
    }
    expect(isTinyFollowUp({ title: "drop the dead import", tiny: true }, "chore")).toBe(true);
  });

  it("needs a real `true` — an unanswered question is an ordinary card", () => {
    expect(isTinyFollowUp({ title: theCase.title }, "docs")).toBe(false);
    expect(isTinyFollowUp({ ...theCase, tiny: undefined }, "docs")).toBe(false);
    // …and a model that answers in the wrong shape has not made the judgement either.
    expect(toSplit([{ title: "x", tiny: "yes" }])).toEqual([{ title: "x" }]);
    expect(toSplit([{ title: "x", tiny: true }])).toEqual([{ title: "x", tiny: true }]);
  });

  it("puts the same criterion in front of the model that writes the answer", () => {
    const p = reviewPrompt({
      title: "the bell receives the board's events",
      spec: null,
      acceptance: [],
      statSummary: "1 file changed",
      handoffMd: null,
      outPath: "/tmp/out.json",
    });
    expect(p).toMatch(/TOO SMALL FOR A CARD/);
    expect(p).toContain("ONE edit to ONE file");
    expect(p).toContain("NOTIFY_AUDIT.md");
    expect(p).toContain('"tiny": true or false');
  });

  // The card renders `notes` through the Markdown reader (ADR 0012). Asking for "one short
  // paragraph" was asking for the one shape that reader has nothing to do with — which is what made
  // the review read as a wall of text. The prompt is the fix, so the prompt is what is asserted.
  it("asks for the notes in the shape the card actually renders", () => {
    const p = reviewPrompt({
      title: "t",
      spec: null,
      acceptance: [],
      statSummary: "1 file changed",
      handoffMd: null,
      outPath: "/tmp/out.json",
    });
    expect(p).toContain("It is Markdown, and it is rendered");
    expect(p).toContain("### Done");
    expect(p).toContain("### Missing");
    expect(p).toContain("`inline code`");
    expect(p).toContain("fenced code block");
    // …and the three that don't render are refused by name, so a model doesn't emit them literally.
    expect(p).toContain("no HTML, no diagrams, no images");
    // The old wording asked for prose and nothing else — it must be gone, not merely outvoted.
    expect(p).not.toContain("one short paragraph: what looks done");
  });
});

describe("the copilot keeps the small one off the board", () => {
  const cfg = { boardBranchPrefix: "board/" } as Config;
  const settle = () => new Promise((r) => setTimeout(r, 10));

  /** A reviewed card whose review answers with exactly these todos. */
  async function reviewWith(todos: unknown[]) {
    const store = db();
    store.setAutoFollowUps(true);
    const reviewed = store.createCard({ title: "the bell", status: "done", repoPath: "/repo" });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "here is what I did" });
    const copilot = {
      enabled: true,
      observe() {},
      async ask() {
        return { verdict: "partial", notes: "ok", todos };
      },
    } as unknown as Copilot;
    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();
    return { store, reviewed };
  }

  it("files no card for the small one, and keeps it on the review with what it takes to do it", async () => {
    const { store, reviewed } = await reviewWith([
      {
        title: "Note in NOTIFY_AUDIT.md that step 1 landed",
        spec: "Add one line to NOTIFY_AUDIT.md saying step 1 is done.",
        acceptance: ["the line is in NOTIFY_AUDIT.md"],
        category: "docs",
        tiny: true,
      },
    ]);

    // THE POINT: no card. A one-line edit does not become something to triage, filter and delete.
    expect(store.listCards().filter((c) => c.origin === "copilot")).toHaveLength(0);
    const [review] = store.listReviews(reviewed.id);
    expect(review!.todos).toEqual([
      {
        title: "Note in NOTIFY_AUDIT.md that step 1 landed",
        cardId: null,
        tiny: {
          spec: "Add one line to NOTIFY_AUDIT.md saying step 1 is done.",
          acceptance: ["the line is in NOTIFY_AUDIT.md"],
          doneAt: null,
        },
      },
    ]);
  });

  it("files every other follow-up in the backlog, exactly as before", async () => {
    const { store, reviewed } = await reviewWith([
      { title: "Note in NOTIFY_AUDIT.md that step 1 landed", category: "docs", tiny: true },
      // A `test` the model called tiny is not one — the floor holds, so it lands as a card.
      { title: "cover the parser with a test", category: "test", tiny: true },
      { title: "the bell fires twice on reconnect", spec: "…", category: "bug" },
    ]);
    const filed = store.listCards().filter((c) => c.origin === "copilot");

    expect(filed.map((c) => c.title).sort()).toEqual([
      "cover the parser with a test",
      "the bell fires twice on reconnect",
    ]);
    for (const c of filed) {
      expect(c.status).toBe("backlog");
      expect(c.originCardId).toBe(reviewed.id);
    }
    // …and the review lists all three, the small one card-less and the other two linked.
    const [review] = store.listReviews(reviewed.id);
    expect(review!.todos.map((t) => [t.cardId === null, !!t.tiny])).toEqual([
      [true, true],
      [false, false],
      [false, false],
    ]);
  });

  it("survives the round trip through the todos column — it is JSON in a text field", async () => {
    const { store, reviewed } = await reviewWith([
      { title: "note it", spec: "one line", acceptance: ["a"], category: "chore", tiny: true },
    ]);
    const [review] = store.listReviews(reviewed.id);
    expect(store.getReview(review!.id)!.todos[0]!.tiny).toEqual({
      spec: "one line",
      acceptance: ["a"],
      doneAt: null,
    });
  });
});

describe("the review files fewer parasites", () => {
  const cfg = { boardBranchPrefix: "board/" } as Config;
  const settle = () => new Promise((r) => setTimeout(r, 10));

  interface Answer {
    todos: unknown[];
    verdict?: string;
    stat?: string;
    /** Todos of ONE earlier review of the same card — the "already filed" half of the dedupe. */
    prior?: { title: string; cardId?: string | null }[];
  }

  /** A done card with a closed session, reviewed once with this answer. */
  async function reviewAnswer({ todos, verdict = "partial", stat = "stat", prior = [] }: Answer) {
    const store = db();
    store.setAutoFollowUps(true);
    const reviewed = store.createCard({ title: "the bell", status: "done", repoPath: "/repo" });
    // Two turns: the earlier review filed `prior` on the first session, the answer under test is
    // reviewed on the second — one review per card per session is the pipeline's own dedupe, and
    // a second review on the SAME session would never run.
    const first = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(first.id, "done");
    for (const p of prior) {
      const filed = p.cardId
        ? { id: p.cardId, title: p.title, status: "backlog" as const }
        : store.createCard({ title: p.title, status: "backlog", repoPath: "/repo" });
      store.createReview({
        cardId: reviewed.id,
        sessionId: first.id,
        verdict: "partial",
        todos: [{ title: p.title, cardId: filed.id }],
      });
    }
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "here is what I did" });
    const copilot = {
      enabled: true,
      observe() {},
      async ask() {
        return { verdict, notes: "ok", todos };
      },
    } as unknown as Copilot;
    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => stat);
    await settle();
    return { store, reviewed };
  }

  function copilotCards(store: BoardDb) {
    return store.listCards().filter((c) => c.origin === "copilot");
  }

  function filtered(store: BoardDb, cardId: string) {
    return store
      .listEvents(cardId)
      .filter((e) => e.type === "copilot.review_filtered")
      .flatMap((e) => (e.payload as { dropped: { title: string; reason: string }[] }).dropped);
  }

  it("folds a title to its dedupe key — case, accents and punctuation carry nothing", () => {
    expect(normalizeTitle("Dire sur l'écran carte que la PR est en conflit")).toBe(
      normalizeTitle("dire sur l ecran carte que la pr est en conflit"),
    );
    expect(normalizeTitle("  Retrouver, ou refaire ! ")).toBe("retrouver ou refaire");
  });

  it("reads an empty stat as no change, and nothing else as one", () => {
    expect(isEmptyStat("(no changes)")).toBe(true);
    expect(isEmptyStat("")).toBe(true);
    expect(isEmptyStat("3 files changed, 10 insertions(+), 2 deletions(-)")).toBe(false);
  });

  it("recognises branch janitoring — and nothing that merely removes code", () => {
    // Sortir AGENTS.md et CLAUDE.md du périmètre de la carte scroll: two untracked strays on the
    // reviewed branch, decided to commit-or-delete so the card's commit stays scoped.
    expect(
      isBranchCleanupTodo(
        {
          title: "Sortir AGENTS.md et CLAUDE.md du périmètre de la carte scroll",
          spec: "Apparus en fichiers non suivis pendant ce travail. Décider commit dédié ou suppression, pour que le commit de la carte reste limité à scroll-area.tsx.",
        },
        "docs",
      ),
    ).toBe(true);
    // Retirer scroll-area.tsx, AGENTS.md et CLAUDE.md de la branche STEP: a file from another card
    // plus two files Next regenerates, to take out of the branch.
    expect(
      isBranchCleanupTodo(
        {
          title: "Retirer scroll-area.tsx, AGENTS.md et CLAUDE.md de la branche STEP",
          spec: "Sortir ces trois fichiers de la branche ; AGENTS.md et CLAUDE.md régénérés à chaque next dev, à ajouter au .gitignore.",
        },
        "chore",
      ),
    ).toBe(true);
    // Retirer paneDisplayName s'il n'a plus d'appelant: dead-code removal across the repo — a real
    // card, whatever verb it starts with.
    expect(
      isBranchCleanupTodo(
        {
          title: "Retirer paneDisplayName s'il n'a plus d'appelant",
          spec: "Rechercher les appelants restants ; s'il n'en reste aucun, supprimer la fonction et noter le retrait dans NOTIFY_AUDIT.md.",
        },
        "chore",
      ),
    ).toBe(false);
    // …and the category floor still holds: janitoring-shaped, but filed as a bug.
    expect(
      isBranchCleanupTodo(
        { title: "Sortir le fichier généré de la branche", spec: "untracked, hors périmètre" },
        "bug",
      ),
    ).toBe(false);
  });

  it("drops what should never have been a card, and keeps the tiny ones reaching the agent", () => {
    const small = { title: "note it", tiny: true };
    const big = { title: "rebuild it" };
    expect(dropReasonFor(small, "docs", { emptyDiff: true, complete: false })).toBeNull();
    expect(dropReasonFor(big, "chore", { emptyDiff: true, complete: false })).toBe("empty-diff");
    expect(dropReasonFor(big, "chore", { emptyDiff: false, complete: true })).toBe(
      "complete-no-cards",
    );
    expect(dropReasonFor(big, "feature", { emptyDiff: false, complete: false })).toBeNull();
  });

  it("tells the model the three gates and what is already filed", () => {
    const base = {
      title: "t",
      spec: null,
      acceptance: [],
      statSummary: "1 file changed",
      handoffMd: null,
      outPath: "/tmp/out.json",
    };
    const p = reviewPrompt({ ...base, alreadyFiled: ["Dire sur l'écran carte"] });
    expect(p).toContain("WHEN NOTHING SHOULD BECOME A CARD");
    expect(p).toContain("EMPTY DIFF");
    expect(p).toContain("COMPLETE MEANS NO NEW CARDS");
    expect(p).toContain("BRANCH CLEANUP IS TINY");
    expect(p).toContain("ALREADY FILED");
    expect(p).toContain("Dire sur l'écran carte");
    // …and the filed section is absent when there is nothing filed, not an empty permission.
    expect(reviewPrompt(base)).not.toContain("ALREADY FILED");
  });

  it("files no card for a research task invented on an empty diff", async () => {
    // Retrouver ou refaire l'affichage du conflit de PR: filed by a review that read an empty
    // diff — a "retrouver" task with no change behind it is the model inventing work.
    const { store, reviewed } = await reviewAnswer({
      stat: "(no changes)",
      todos: [
        {
          title: "Retrouver ou refaire l'affichage du conflit de PR sur l'écran carte",
          spec: "Relue avec un diff vide. Chercher la branche avant d'écrire, sinon faire le travail décrit par l'ADR 0014.",
          category: "feature",
        },
      ],
    });
    expect(copilotCards(store)).toHaveLength(0);
    const [review] = store.listReviews(reviewed.id);
    expect(review!.todos).toEqual([]);
    expect(filtered(store, reviewed.id)).toEqual([
      {
        title: "Retrouver ou refaire l'affichage du conflit de PR sur l'écran carte",
        reason: "empty-diff",
      },
    ]);
  });

  it("files no card on a complete verdict, but still offers the tiny polish", async () => {
    // Vérifier la carte de mise en œuvre promise par §3.5: a board-admin check filed by a review
    // that judged the work complete — checking a card exists is one glance, not a worktree.
    const { store, reviewed } = await reviewAnswer({
      verdict: "complete",
      todos: [
        {
          title: "Vérifier la carte de mise en œuvre promise par §3.5",
          spec: "Relire la conclusion ; si elle tranche « faire », s'assurer qu'une carte existe au backlog.",
          category: "chore",
        },
        { title: "note it", spec: "one line", acceptance: ["a"], category: "chore", tiny: true },
      ],
    });
    expect(copilotCards(store)).toHaveLength(0);
    const [review] = store.listReviews(reviewed.id);
    expect(review!.todos.map((t) => [t.cardId === null, !!t.tiny])).toEqual([[true, true]]);
    expect(filtered(store, reviewed.id)).toEqual([
      { title: "Vérifier la carte de mise en œuvre promise par §3.5", reason: "complete-no-cards" },
    ]);
  });

  it("does not refile the same work under a folded title", async () => {
    const { store, reviewed } = await reviewAnswer({
      prior: [{ title: "Dire sur l'écran carte que la PR est en conflit" }],
      todos: [{ title: "dire sur l ecran carte que la pr est en conflit", category: "feature" }],
    });
    expect(copilotCards(store)).toHaveLength(0);
    expect(filtered(store, reviewed.id)).toEqual([
      {
        title: "dire sur l ecran carte que la pr est en conflit",
        reason: "already-filed",
      },
    ]);
  });

  it("turns branch janitoring into an action even when the model did not call it tiny", async () => {
    const { store, reviewed } = await reviewAnswer({
      todos: [
        {
          title: "Sortir AGENTS.md et CLAUDE.md du périmètre de la carte scroll",
          spec: "Apparus en fichiers non suivis pendant ce travail. Décider commit dédié ou suppression, pour que le commit de la carte reste limité à scroll-area.tsx.",
          acceptance: ["le commit ne contient que scroll-area.tsx"],
          category: "docs",
        },
      ],
    });
    // THE POINT: no card — a new worktree cannot clean the reviewed branch. The action stays on
    // the review, with the spec the card would have carried.
    expect(copilotCards(store)).toHaveLength(0);
    const [review] = store.listReviews(reviewed.id);
    expect(review!.todos).toHaveLength(1);
    expect(review!.todos[0]!.tiny).toEqual({
      spec: expect.stringContaining("non suivis"),
      acceptance: ["le commit ne contient que scroll-area.tsx"],
      doneAt: null,
    });
    expect(filtered(store, reviewed.id)).toEqual([]);
  });
});

describe("finishNow — the suggestion done by the agent that is still here", () => {
  /** A reviewed card with a live agent and one small suggestion on its review. */
  function reviewed(opts: { live?: boolean; tiny?: boolean; doneAt?: number } = {}) {
    const store = db();
    const card = store.createCard({ title: "the bell", status: "review", repoPath: "/repo" });
    const session = store.openSession({ cardId: card.id, paneId: "w1:p1" });
    if (opts.live === false) store.closeSession(session.id, "done");
    const review = store.createReview({
      cardId: card.id,
      sessionId: session.id,
      verdict: "complete",
      todos: [
        {
          title: "Note in NOTIFY_AUDIT.md that step 1 landed",
          cardId: null,
          ...(opts.tiny === false
            ? {}
            : {
                tiny: {
                  spec: "Add one line to NOTIFY_AUDIT.md saying step 1 is done.",
                  acceptance: ["the line is in NOTIFY_AUDIT.md"],
                  doneAt: opts.doneAt ?? null,
                },
              }),
        },
      ],
    });
    return { store, card, review, title: "Note in NOTIFY_AUDIT.md that step 1 landed" };
  }

  it("prompts the reviewed card's own pane, creates nothing, and marks the suggestion sent", async () => {
    const { store, card, review, title } = reviewed();
    const { client, calls } = fakeHerdr();

    const res = await finishNow(store, client as never, card.id, { reviewId: review.id, title }, async () => {});

    expect(res.ok).toBe(true);
    // No card, no worktree, no second agent — the whole point.
    expect(store.listCards()).toHaveLength(1);
    expect(calls).not.toContain("createWorktree");
    expect(calls).not.toContain("startAgent");
    expect(calls).toContain("promptAgent");
    expect(store.getReview(review.id)!.todos[0]!.tiny!.doneAt).toBeGreaterThan(0);
    expect(store.listEvents(card.id).some((e) => e.type === "card.finished_now")).toBe(true);
    // The card itself is untouched — it is the agent that was asked, not the board.
    expect(store.getCard(card.id)!.status).toBe("review");
  });

  it("says what the agent is being asked, and that it is already on the branch", () => {
    const text = finishNowPrompt("Note in NOTIFY_AUDIT.md that step 1 landed", {
      spec: "Add one line to NOTIFY_AUDIT.md saying step 1 is done.",
      acceptance: ["the line is in NOTIFY_AUDIT.md"],
    });
    expect(text).toContain("branch you are already in");
    expect(text).toContain("Add one line to NOTIFY_AUDIT.md saying step 1 is done.");
    expect(text).toContain("- the line is in NOTIFY_AUDIT.md");
  });

  it("refuses a second send rather than making the agent do the same edit twice", async () => {
    const { store, card, review, title } = reviewed({ doneAt: 1 });
    const { client, calls } = fakeHerdr();

    const res = await finishNow(store, client as never, card.id, { reviewId: review.id, title }, async () => {});

    expect(res.ok === false && res.error.kind).toBe("already-done");
    expect(calls).toHaveLength(0);
  });

  it("refuses a suggestion that was never one of the small ones", async () => {
    const { store, card, review, title } = reviewed({ tiny: false });
    const { client, calls } = fakeHerdr();

    const res = await finishNow(store, client as never, card.id, { reviewId: review.id, title }, async () => {});

    expect(res.ok === false && res.error.kind).toBe("not-tiny");
    expect(calls).toHaveLength(0);
  });

  it("refuses a review that belongs to another card — the write gate is per request, not per card", async () => {
    const { store, review, title } = reviewed();
    const other = store.createCard({ title: "someone else", status: "review" });
    store.openSession({ cardId: other.id, paneId: "w9:p9" });
    const { client, calls } = fakeHerdr();

    const res = await finishNow(store, client as never, other.id, { reviewId: review.id, title }, async () => {});

    expect(res.ok === false && res.error.kind).toBe("not-tiny");
    expect(calls).toHaveLength(0);
  });

  it("keeps the suggestion when the agent is gone — it is the offer that lapses, not the note", async () => {
    const { store, card, review, title } = reviewed({ live: false });
    const { client, calls } = fakeHerdr();

    const res = await finishNow(store, client as never, card.id, { reviewId: review.id, title }, async () => {});

    expect(res.ok === false && res.error.kind).toBe("no-session");
    expect(res.ok === false && res.error.message).toMatch(/stays on the review/);
    expect(calls).toHaveLength(0);
    expect(store.getReview(review.id)!.todos[0]!.tiny!.doneAt).toBeNull();
  });

  it("leaves it on offer when the prompt fails — nothing is marked that was never sent", async () => {
    const { store, card, review, title } = reviewed();
    const { client } = fakeHerdr(new Set(["promptAgent"]));

    const res = await finishNow(store, client as never, card.id, { reviewId: review.id, title }, async () => {});

    expect(res.ok === false && res.error.kind).toBe("herdr");
    expect(store.getReview(review.id)!.todos[0]!.tiny!.doneAt).toBeNull();
  });
});

describe("POST /api/cards/<id>/finish-now", () => {
  it("is wired, and refuses a suggestion this card's reviews don't hold", async () => {
    const store = db();
    const card = store.createCard({ title: "the bell" });
    const res = await handleBoardRoute(
      `/api/cards/${card.id}/finish-now`,
      actionPost(card.id, "finish-now", { reviewId: "nope", title: "note it" }),
      routeCtx(store),
    );
    expect(res!.status).toBe(409);
    expect(await res!.json()).toMatchObject({ kind: "not-tiny" });
  });

  it("400s a body that doesn't name a suggestion", async () => {
    const store = db();
    const card = store.createCard({ title: "the bell" });
    const res = await handleBoardRoute(
      `/api/cards/${card.id}/finish-now`,
      actionPost(card.id, "finish-now", { reviewId: "r1" }),
      routeCtx(store),
    );
    expect(res!.status).toBe(400);
  });

  it("404s an unknown card rather than reasoning about a card that isn't there", async () => {
    const res = await handleBoardRoute(
      "/api/cards/nope/finish-now",
      actionPost("nope", "finish-now", { reviewId: "r1", title: "note it" }),
      routeCtx(db()),
    );
    expect(res!.status).toBe(404);
  });
});

// The manual half of the same arbitrage: a card the OPERATOR judges too small becomes an action on
// another card, and stops being a card. What matters is that the two halves produce the same thing —
// a tiny todo `finishNow` can hand over — and that nothing is left behind on the board.
describe("convertToAction — the card that stops being one", () => {
  function pair() {
    const store = db();
    const target = store.createCard({ title: "the bell", status: "review", repoPath: "/repo" });
    const small = store.createCard({
      title: "Note in NOTIFY_AUDIT.md that step 1 landed",
      spec: "Add one line to NOTIFY_AUDIT.md saying step 1 is done.",
      acceptance: ["the line is in NOTIFY_AUDIT.md"],
      parentId: target.id,
    });
    return { store, target, small };
  }

  it("moves the card's spec onto the target as a tiny todo, and deletes the card", () => {
    const { store, target, small } = pair();

    const res = convertToAction(store, small.id, target.id);

    expect(res.ok).toBe(true);
    expect(store.getCard(small.id)).toBeNull();
    expect(store.listCards().map((c) => c.id)).toEqual([target.id]);
    const review = store.listReviews(target.id).at(-1)!;
    expect(review.verdict).toBe(CONVERTED_VERDICT);
    expect(review.todos).toEqual([
      {
        title: "Note in NOTIFY_AUDIT.md that step 1 landed",
        cardId: null,
        tiny: {
          spec: "Add one line to NOTIFY_AUDIT.md saying step 1 is done.",
          acceptance: ["the line is in NOTIFY_AUDIT.md"],
          doneAt: null,
        },
      },
    ]);
  });

  it("is the same row finishNow hands over", async () => {
    const { store, target, small } = pair();
    store.openSession({ cardId: target.id, paneId: "w1:p1" });
    const { client } = fakeHerdr();

    const res = convertToAction(store, small.id, target.id);
    const reviewId = res.ok ? res.reviewId : "";
    const sent = await finishNow(store, client as never, target.id, { reviewId, title: small.title }, async () => {});

    expect(sent.ok).toBe(true);
    expect(store.getReview(reviewId)!.todos[0]!.tiny!.doneAt).toBeGreaterThan(0);
  });

  // `finishNow` matches by EXACT title, so a caller that wants to convert and send in one gesture
  // must be TOLD the title rather than reuse the one on screen. A promoted card gets renamed — by
  // hand, or by a copilot reformulation — and the row that offered the conversion still says the
  // old one. Guessing there deletes the card and then fails to send it.
  it("answers with the title it filed the action under, not the caller's", async () => {
    const { store, target, small } = pair();
    store.openSession({ cardId: target.id, paneId: "w1:p1" });
    const { client } = fakeHerdr();
    store.patchCard(small.id, { title: "renamed after it was promoted" });

    const res = convertToAction(store, small.id, target.id);
    expect(res.ok && res.title).toBe("renamed after it was promoted");

    const reviewId = res.ok ? res.reviewId : "";
    const stale = await finishNow(store, client as never, target.id, { reviewId, title: small.title }, async () => {});
    expect(stale.ok === false && stale.error.kind).toBe("not-tiny");

    const sent = await finishNow(
      store,
      client as never,
      target.id,
      { reviewId, title: res.ok ? res.title : "" },
      async () => {},
    );
    expect(sent.ok).toBe(true);
  });

  // Journalled as what it is. `review.created` would credit the copilot with a review it never ran —
  // and the bell announces that one (board-notify.ts `tell`), for a tap the operator just made.
  it("journals the conversion on the target, not a review", () => {
    const { store, target, small } = pair();

    convertToAction(store, small.id, target.id);

    const types = store.listEvents(target.id).map((e) => e.type);
    expect(types).toContain("card.action_added");
    expect(types).not.toContain("review.created");
  });

  it("refuses a target that isn't there, and a card becoming an action on itself", () => {
    const { store, target, small } = pair();

    const gone = convertToAction(store, small.id, "nope");
    const self = convertToAction(store, small.id, small.id);

    expect(gone.ok === false && gone.error.kind).toBe("no-target");
    expect(self.ok === false && self.error.kind).toBe("self");
    // Nothing half-done: the card is still a card in both cases.
    expect(store.getCard(small.id)).not.toBeNull();
    expect(store.listReviews(target.id)).toHaveLength(0);
  });

  // Deleting a card detaches what pointed at it — a sub-task of the converted card is real work.
  it("leaves the converted card's own children on the board", () => {
    const { store, target, small } = pair();
    const grandChild = store.createCard({ title: "real work", parentId: small.id });

    convertToAction(store, small.id, target.id);

    expect(store.getCard(grandChild.id)!.parentId).toBeNull();
  });
});

describe("POST /api/cards/<id>/to-action", () => {
  it("is wired, and answers with the card that now holds the action", async () => {
    const store = db();
    const target = store.createCard({ title: "the bell" });
    const small = store.createCard({ title: "note it", parentId: target.id });

    const res = await handleBoardRoute(
      `/api/cards/${small.id}/to-action`,
      actionPost(small.id, "to-action", { targetId: target.id }),
      routeCtx(store),
    );

    expect(res!.status).toBe(200);
    expect(await res!.json()).toMatchObject({ ok: true, card: { id: target.id } });
    expect(store.getCard(small.id)).toBeNull();
  });

  it("400s a body that doesn't name a target", async () => {
    const store = db();
    const card = store.createCard({ title: "note it" });
    const res = await handleBoardRoute(
      `/api/cards/${card.id}/to-action`,
      actionPost(card.id, "to-action", {}),
      routeCtx(store),
    );
    expect(res!.status).toBe(400);
    expect(store.getCard(card.id)).not.toBeNull();
  });

  it("404s an unknown card, 409s an unknown target", async () => {
    const store = db();
    const card = store.createCard({ title: "note it" });
    const missing = await handleBoardRoute(
      "/api/cards/nope/to-action",
      actionPost("nope", "to-action", { targetId: card.id }),
      routeCtx(store),
    );
    const target = await handleBoardRoute(
      `/api/cards/${card.id}/to-action`,
      actionPost(card.id, "to-action", { targetId: "nope" }),
      routeCtx(store),
    );
    expect(missing!.status).toBe(404);
    expect(target!.status).toBe(409);
  });
});

// A review that sees uncommitted files must not open a card for them: the agent stopped before
// `git commit`, and the fix is one prompt to the agent still in the branch — an action on the
// reviewed card, never a backlog card.
describe("review commit asks — an action on this card, never a new card", () => {
  const cfg = { boardBranchPrefix: "board/" } as Config;
  const settle = () => new Promise((r) => setTimeout(r, 10));
  function fakeCopilot(answer: unknown) {
    return { enabled: true, observe() {}, async ask() { return answer; } } as unknown as Copilot;
  }
  function reviewedCard(store: BoardDb) {
    const reviewed = store.createCard({ title: "shipped", status: "done", repoPath: "/r" });
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p1" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done" });
    return reviewed;
  }

  it("isCommitFollowUp spots a commit-only ask, FR or EN — and not real work with a commit in it", () => {
    expect(isCommitFollowUp({ title: "Commiter les fichiers non commités" })).toBe(true);
    expect(
      isCommitFollowUp({ title: "Commit the forgotten untracked files", spec: "left uncommitted" }),
    ).toBe(true);
    expect(isCommitFollowUp({ title: "Committer les fichiers oubliés" })).toBe(true);
    expect(isCommitFollowUp({ title: "Add a test for the parser" })).toBe(false);
    // Real work that happens to mention a commit stays a card: the commit is inside the job.
    expect(isCommitFollowUp({ title: "Commit and push the feature" })).toBe(false);
  });

  it("the commit prompt names the exact gesture — add, commit, no push, nothing else", () => {
    const text = commitRequestPrompt();
    expect(text).toContain("git add -A");
    expect(text).toContain("git commit");
    expect(text.toLowerCase()).toContain("do not push");
    expect(text).toContain(".board/");
  });

  it("tells the copilot a commit ask is never a card", () => {
    const prompt = reviewPrompt({
      title: "x",
      spec: null,
      acceptance: [],
      statSummary: "a.ts | +1 -0",
      handoffMd: null,
      outPath: "/out.json",
    });
    expect(prompt).toContain("COMMIT, NOT A CARD");
    expect(prompt).toContain("tiny");
  });

  it("a review that finds ONLY uncommitted files files no card — the commit lands as an action", async () => {
    const store = db();
    const reviewed = reviewedCard(store);
    store.setAutoFollowUps(true);
    const copilot = fakeCopilot({
      verdict: "partial",
      notes: "ok",
      todos: [
        {
          title: "Commiter les fichiers non commités",
          spec: "des fichiers sont restés non commités",
          category: "chore",
          tiny: true,
        },
      ],
    });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    expect(store.listCards().map((c) => c.title)).toEqual(["shipped"]);
    const review = store.listReviews(reviewed.id)[0]!;
    expect(review.todos).toHaveLength(1);
    expect(review.todos[0]!.cardId).toBeNull();
    expect(review.todos[0]!.tiny).not.toBeNull();
  });

  it("proposes the commit action even when automatic follow-ups are off", async () => {
    const store = db();
    const reviewed = reviewedCard(store);
    store.setAutoFollowUps(false);
    const copilot = fakeCopilot({
      verdict: "partial",
      notes: "ok",
      todos: [{ title: "Commit the forgotten untracked files", spec: "left uncommitted" }],
    });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    expect(store.listCards().map((c) => c.title)).toEqual(["shipped"]);
    const review = store.listReviews(reviewed.id)[0]!;
    expect(review.todos).toHaveLength(1);
    expect(review.todos[0]!.tiny).not.toBeNull();
  });

  it("files the real follow-ups as cards and keeps only the commit as an action", async () => {
    const store = db();
    reviewedCard(store);
    store.setAutoFollowUps(true);
    const copilot = fakeCopilot({
      verdict: "partial",
      notes: "ok",
      todos: [
        { title: "Commiter les fichiers non commités", spec: "committez", category: "chore" },
        { title: "the empty state is missing", category: "feature" },
      ],
    });

    new CopilotCoordinator(store, copilot, cfg).update(snapshot([]), async () => "stat");
    await settle();

    const titles = store.listCards().map((c) => c.title);
    expect(titles).toContain("the empty state is missing");
    expect(titles).not.toContain("Commiter les fichiers non commités");
  });

  it("does not stack a second commit row while one is still unsent", async () => {
    const store = db();
    const reviewed = reviewedCard(store);
    store.setAutoFollowUps(true);
    const answer = {
      verdict: "partial",
      notes: "ok",
      todos: [{ title: "Commiter les fichiers non commités", spec: "non commités", category: "chore" }],
    };
    const first = new CopilotCoordinator(store, fakeCopilot(answer), cfg);
    first.update(snapshot([]), async () => "stat");
    await settle();
    // Second review of a NEW session — the dedupe that matters here is the pending commit row,
    // not the per-session review gate.
    const session = store.openSession({ cardId: reviewed.id, paneId: "w1:p2" });
    store.closeSession(session.id, "done");
    store.patchSession(session.id, { handoffMd: "done again" });
    new CopilotCoordinator(store, fakeCopilot(answer), cfg).update(snapshot([]), async () => "stat");
    await settle();

    const commitRows = store
      .listReviews(reviewed.id)
      .flatMap((r) => r.todos)
      .filter((t) => t.tiny && /commit/i.test(t.title));
    expect(commitRows).toHaveLength(1);
  });

  it("finish-now on a commit action sends the commit wording, not the generic small-task one", async () => {
    const store = db();
    const card = store.createCard({ title: "work", status: "review" });
    store.openSession({ cardId: card.id, paneId: "w1:p1" });
    const review = store.createReview({
      cardId: card.id,
      verdict: "partial",
      todos: [
        {
          title: "Commiter les fichiers non commités",
          cardId: null,
          tiny: { spec: "committez", acceptance: [], doneAt: null },
        },
      ],
    });
    const texts: string[] = [];
    const herdr = {
      async promptAgent({ text }: { text: string }) { texts.push(text); },
      async getAgent() { return { agent_status: "working", interactive_ready: true }; },
      async sendPaneKeys() {},
    };

    const res = await finishNow(store, herdr as never, card.id, { reviewId: review.id, title: review.todos[0]!.title }, async () => {});
    expect(res.ok).toBe(true);
    expect(texts[0]).toContain("git commit");
  });
});

describe("requestCommit — ask this card's agent to commit", () => {
  function capturingHerdr(texts: string[]) {
    return {
      async promptAgent({ text }: { text: string }) { texts.push(text); },
      async getAgent() { return { agent_status: "working", interactive_ready: true }; },
      async sendPaneKeys() {},
    };
  }

  it("prompts the open session with the commit wording and marks pending commit rows sent", async () => {
    const store = db();
    const card = store.createCard({ title: "work", status: "review" });
    store.openSession({ cardId: card.id, paneId: "w1:p1" });
    const review = store.createReview({
      cardId: card.id,
      verdict: "partial",
      todos: [
        {
          title: "Commiter les fichiers non commités",
          cardId: null,
          tiny: { spec: "committez", acceptance: [], doneAt: null },
        },
      ],
    });
    const texts: string[] = [];

    const res = await requestCommit(store, capturingHerdr(texts) as never, card.id, async () => {});

    expect(res).toMatchObject({ ok: true, paneId: "w1:p1" });
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("git commit");
    expect(store.getReview(review.id)!.todos[0]!.tiny!.doneAt).not.toBeNull();
    expect(store.listEvents(card.id).some((e) => e.type === "card.commit_requested")).toBe(true);
  });

  it("refuses when the card's agent is gone — relaunch to commit", async () => {
    const store = db();
    const card = store.createCard({ title: "gone", status: "review" });
    const texts: string[] = [];
    const res = await requestCommit(store, capturingHerdr(texts) as never, card.id, async () => {});
    expect(res).toMatchObject({ ok: false, error: { kind: "no-session" } });
    expect(texts).toHaveLength(0);
  });

  it("404s an unknown card", async () => {
    const res = await handleBoardRoute(
      "/api/cards/nope/request-commit",
      actionPost("nope", "request-commit"),
      routeCtx(db()),
    );
    expect(res!.status).toBe(404);
  });

  it("409s when there is no running agent, 200 when the ask lands", async () => {
    const gone = db();
    const card = gone.createCard({ title: "gone", status: "review" });
    const refused = await handleBoardRoute(
      `/api/cards/${card.id}/request-commit`,
      actionPost(card.id, "request-commit"),
      routeCtx(gone, fakeHerdr().client),
    );
    expect(refused!.status).toBe(409);

    const store = db();
    const live = store.createCard({ title: "work", status: "review" });
    store.openSession({ cardId: live.id, paneId: "wZ:p1" });
    const { client } = fakeHerdr();
    const sent = await handleBoardRoute(
      `/api/cards/${live.id}/request-commit`,
      actionPost(live.id, "request-commit"),
      routeCtx(store, client),
    );
    expect(sent!.status).toBe(200);
  });
});

describe("GET /api/cards?view=summary", () => {
  it("drops the bulky text, counts them, and leaves the plain list alone", async () => {
    const store = db();
    store.createCard({ title: "live", spec: "# Goal\nmore", acceptance: ["a", "b"], repoPath: "/r" });
    for (let i = 0; i < 7; i++) store.createCard({ title: `done ${i}`, spec: "x", status: "done", repoPath: "/r" });
    const get = (q: string) => handleBoardRoute("/api/cards", new Request(`http://x/api/cards${q}`), routeCtx(store));

    const plain = (await (await get(""))!.json()) as { cards: { spec: string | null }[]; counts?: unknown };
    expect(plain.cards).toHaveLength(8);
    expect(plain.counts).toBeUndefined();

    const sum = (await (await get("?view=summary"))!.json()) as {
      cards: Record<string, unknown>[];
      counts: { delivered: number; doneByRepo: Record<string, number> };
    };
    expect(sum.cards).toHaveLength(8); // the live card + every card finished this week (the Board's Fini column)
    const live = sum.cards.find((c) => c.title === "live")!;
    expect(live).not.toHaveProperty("spec");
    expect(live).not.toHaveProperty("acceptance");
    expect(live).not.toHaveProperty("rawInput");
    expect(live.specLine).toBe("Goal");
    expect(live.acceptanceCount).toBe(2);
    expect(sum.counts.delivered).toBe(7);
    expect(sum.counts.doneByRepo).toEqual({ "/r": 7 });

    expect((await get("?view=bogus"))!.status).toBe(400);
  });
});

// ── who created a card, and who it is for (ADR 0048 §5) ──────────────────────

describe("POST/PATCH /api/cards — createdBy derived, assignee declared (ADR 0048 §5)", () => {
  const post = (body: unknown, pane?: string) =>
    new Request("http://x/api/cards", {
      method: "POST",
      headers: { "content-type": "application/json", ...(pane ? { [PANE_HEADER]: pane } : {}) },
      body: JSON.stringify(body),
    });
  const shared = () => {
    const store = db();
    store.setRepoShare("/r/shared", "origin");
    store.setPeerIdentity("/r/shared", "me@pair");
    return store;
  };

  it("stamps the creating pair's git identity, and refuses a body that claims one", async () => {
    const store = shared();
    const forged = await handleBoardRoute("/api/cards", post({ title: "forged", repoPath: "/r/shared", createdBy: "evil@x" }), routeCtx(store));
    expect(forged!.status).toBe(400);
    await handleBoardRoute("/api/cards", post({ title: "mine", repoPath: "/r/shared" }), routeCtx(store));
    expect(store.listCards().map((c) => c.title)).toEqual(["mine"]);
    expect(store.listCards()[0]!.createdBy).toBe("me@pair");
  });

  it("an agent's card stays `agent`, created by the machine's owner", async () => {
    const store = shared();
    await handleBoardRoute("/api/cards", post({ title: "filed", repoPath: "/r/shared" }, "w1:p1"), routeCtx(store));
    expect(store.listCards().find((c) => c.title === "filed")).toMatchObject({ origin: "agent", createdBy: "me@pair" });
  });

  it("an unshared repo's card has no createdBy", async () => {
    const store = db();
    store.setPeerIdentity("/r/local", "me@pair");
    await handleBoardRoute("/api/cards", post({ title: "local", repoPath: "/r/local" }), routeCtx(store));
    expect(store.listCards().find((c) => c.title === "local")!.createdBy).toBeNull();
  });

  it("assignee is set at creation and by PATCH; createdBy never by PATCH", async () => {
    const store = shared();
    await handleBoardRoute("/api/cards", post({ title: "for alice", repoPath: "/r/shared", assignee: "alice@x" }), routeCtx(store));
    const card = store.listCards().find((c) => c.title === "for alice")!;
    expect(card.assignee).toBe("alice@x");
    const patch = new Request(`http://x/api/cards/${card.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assignee: "bob@x", createdBy: "evil@x" }),
    });
    // Refused whole: neither the forged createdBy nor the assignee beside it is written.
    expect((await handleBoardRoute(`/api/cards/${card.id}`, patch, routeCtx(store)))!.status).toBe(400);
    expect(store.getCard(card.id)).toMatchObject({ assignee: "alice@x", createdBy: "me@pair" });
    const ok = new Request(`http://x/api/cards/${card.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assignee: "bob@x" }),
    });
    await handleBoardRoute(`/api/cards/${card.id}`, ok, routeCtx(store));
    expect(store.getCard(card.id)).toMatchObject({ assignee: "bob@x", createdBy: "me@pair" });
  });
});

describe("GET /api/cards — identities per shared repo (ADR 0048 §5)", () => {
  it("names me and everyone the repo knows; an unshared repo is absent", async () => {
    const store = db();
    store.setRepoShare("/r/shared", "origin");
    store.setPeerIdentity("/r/shared", "me@pair");
    store.createCard({ title: "a", repoPath: "/r/shared", assignee: "bob@pair" });
    store.createCard({ title: "b", repoPath: "/r/local", assignee: "nobody@local" });
    const r = await handleBoardRoute("/api/cards", new Request("http://x/api/cards?view=summary"), routeCtx(store));
    const body = (await r!.json()) as { identities: Record<string, unknown> };
    expect(body.identities).toEqual({
      "/r/shared": {
        me: "me@pair",
        pair: null,
        people: ["bob@pair", "me@pair"],
        names: { "bob@pair": { name: "bob", initials: "BO", email: "bob@pair" }, "me@pair": { name: "me", initials: "ME", email: "me@pair" } },
      },
    });
  });
});

describe("promptLanded", () => {
  it("a turn started since the send counts, even already done", () => {
    expect(promptLanded({ agent_status: "done", turn: 8 }, 7)).toBe(true);
  });
  it("same turn and idle: it never saw it", () => {
    expect(promptLanded({ agent_status: "idle", turn: 7 }, 7)).toBe(false);
  });
  it("no turn counter (herdr 0.9): the status alone decides", () => {
    expect(promptLanded({ agent_status: "done" }, undefined)).toBe(false);
    expect(promptLanded({ agent_status: "working" }, undefined)).toBe(true);
  });
});

describe("identities — .collie/people.toml (ADR 0064)", () => {
  it("names a listed email and folds its alias into one person", async () => {
    const store = db();
    store.setRepoShare("/r/shared", "origin");
    store.setPeerIdentity("/r/shared", "me@pair");
    store.createCard({ title: "a", repoPath: "/r/shared", assignee: "Steph@Home" });
    store.setRepoPeople("/r/shared", [{ email: "me@pair", name: "Stéphane Wetterwald", aliases: ["steph@home"] }]);
    const ids = store.identities()["/r/shared"]!;
    expect(ids.people).toEqual(["me@pair"]);
    expect(ids.names["me@pair"]).toEqual({ name: "Stéphane Wetterwald", initials: "SW", email: "me@pair" });
    expect(ids.names["Steph@Home"]).toEqual({ name: "Stéphane Wetterwald", initials: "SW", email: "me@pair" });
  });
});
