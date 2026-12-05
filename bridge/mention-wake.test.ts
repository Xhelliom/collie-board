import { describe, expect, test } from "bun:test";
import type { Comment } from "./comments.ts";
import { COMMENT_EVENT } from "./comments.ts";
import { BoardDb, PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import type { Config } from "./config.ts";
import { swapToFreshSession } from "./handoff.ts";
import { Hlc } from "./journal.ts";
import { MENTION_TOLD_EVENT, MentionWaker, isLaunching, mentionDelivery, mentionDue, mentionNotice, mentionOwed, projectMentionOwed, recordMentionTold, whileLaunching } from "./mention-wake.ts";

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

describe("its own author is never woken", () => {
  const orch = (id: number, text: string) => ({ ...c(id, "orchestrator", text), mentions: ["orchestrateur"] });
  test("the orchestrator quoting @orchestrateur in its own bilan", () => {
    expect(mentionDue([orch(1, "bilan : la fonctionnalité @orchestrateur")], null, "orchestrateur")).toBeNull();
    const fromPerson = { ...c(2, "person", "@orchestrateur ?"), mentions: ["orchestrateur"] };
    expect(mentionDue([orch(1, "@orchestrateur"), fromPerson], null, "orchestrateur")?.upTo).toBe(2);
  });
  test("a card's agent writing @agent on its own card; another card's agent still wakes it", () => {
    const own = { ...c(1, "agent", "@agent noté", null), agentCard: "k1", agentTitle: "K1" };
    expect(mentionDue([own], null, "agent", {}, "k1")).toBeNull();
    expect(mentionDue([{ ...own, agentCard: "k2", agentTitle: "K2" }], null, "agent", {}, "k1")?.from).toBe("l'agent de « K2 »");
  });
  test("the notice names the author: profile name, the orchestrator, the agent", () => {
    const names = { "alice@x.io": { name: "Alice Martin", initials: "AM", email: "alice@x.io" } };
    expect(mentionDue([c(1, "person", "@agent")], null, "agent", names)?.from).toBe("Alice Martin");
    expect(mentionDue([c(1, "orchestrator", "@agent")], null)?.from).toBe("l'orchestrateur");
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

test("the notice points at the thread, never quotes it, and gives the header that marks the answer agent", () => {
  const notice = mentionNotice("abc", "bob");
  expect(notice).toContain("GET /api/cards/abc/comments");
  expect(notice).toContain('-H "x-herdwise-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}"');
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

describe("@orchestrateur in the project thread", () => {
  const setup = () => {
    let t = 1_000;
    const db = new BoardDb(":memory:", () => t++);
    db.recordEvent(projectThreadKey("/g/app"), PROJECT_COMMENT_EVENT, { by: "bob", as: "person", text: "@orchestrateur ?", mentions: ["orchestrateur"] });
    const sent: string[] = [];
    let now = 0;
    const waker = new MentionWaker(db, {} as never, () => (now += 10_000), async (_h, pane, text) => (sent.push(`${pane}:${text}`), true));
    const snap = (status: string) => ({ bridge: "connected", agents: [{ paneId: "o1", status, workspaceLabel: "orchestrator-app", cwd: "/g/app" }] }) as never;
    return { db, sent, waker, snap };
  };

  test("tells the repo's orchestrator at rest once, never a working one", async () => {
    const { db, sent, waker, snap } = setup();
    waker.update(snap("working"));
    expect(sent).toEqual([]);
    waker.update(snap("idle"));
    await Bun.sleep(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("o1:[fil projet] bob t'a mentionné");
    expect(sent[0]).toContain(`/api/project/comments?repo=${encodeURIComponent("/g/app")}`);
    expect(projectMentionOwed(db, "/g/app")).toBeNull();
    waker.update(snap("idle"));
    expect(sent).toHaveLength(1);
  });

  test("an @agent there is not a call to the orchestrator, and no orchestrator means it stays owed", () => {
    const { db, sent, waker } = setup();
    waker.update({ bridge: "connected", agents: [] } as never);
    expect(sent).toEqual([]);
    expect(projectMentionOwed(db, "/g/app")?.from).toBe("bob");
    expect(mentionDue([c(1, "person", "@agent")], null, "orchestrateur")).toBeNull();
  });
});

describe("the @agent marker stays on its machine", () => {
  test("a pair's marker never travels, so it cannot mask a mention on the other pair", () => {
    const REPO = "/r/shared";
    let t = 1_000;
    const a = new BoardDb(":memory:", () => t++);
    const b = new BoardDb(":memory:", () => t++);
    for (const db of [a, b]) db.setRepoShare(REPO, "origin");
    // a's ids run far ahead of b's: its marker's `upTo` would cover b's later comments.
    const local = a.createCard({ title: "local" });
    for (let i = 0; i < 50; i++) a.recordEvent(local.id, "card.note", {});
    const card = a.createCard({ title: "shared", repoPath: REPO });
    a.recordEvent(card.id, COMMENT_EVENT, { by: "alice", as: "person", text: "@agent", mentions: ["agent"] });
    recordMentionTold(a, card.id, mentionOwed(a, card.id)!);
    const outbox = a.journalOutbox(REPO, new Hlc("aaaaaaaaaaaa"), "alice");
    expect(JSON.stringify(outbox)).not.toContain(MENTION_TOLD_EVENT);
    b.applyJournal(REPO, outbox, new Hlc("bbbbbbbbbbbb"));
    expect(mentionOwed(a, card.id)).toBeNull();
    // b runs the card: alice's @agent is still owed there, and so is bob's new one.
    expect(mentionOwed(b, card.id)?.from).toBe("alice");
    b.recordEvent(card.id, COMMENT_EVENT, { by: "bob", as: "person", text: "@agent", mentions: ["agent"] });
    expect(mentionOwed(b, card.id)?.from).toBe("bob");
  });
});

test("a handoff keeps the waker out until its continuation prompt is typed", async () => {
  let t = 1_000;
  const db = new BoardDb(":memory:", () => t++);
  const card = db.createCard({ title: "x", status: "working" });
  db.patchCard(card.id, { workspaceId: "wZ" });
  const session = db.openSession({ cardId: card.id, paneId: "w1:p1" });
  const seen: boolean[] = [];
  const herdr = {
    createTab: async () => ({ paneId: "w1:p2", workspaceId: "wZ", tabId: "wZ:t2" }),
    closePane: async () => {},
    startAgent: async () => {},
    getAgent: async () => ({ interactive_ready: true, agent_status: "working" }),
    promptAgent: async () => (seen.push(isLaunching(card.id)), true),
  };
  await swapToFreshSession(db, herdr as never, { boardAgentKind: "claude" } as Config, db.getCard(card.id)!, session, "note");
  expect(seen).toEqual([true]);
  expect(isLaunching(card.id)).toBe(false);
});
