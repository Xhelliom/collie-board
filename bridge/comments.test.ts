import { mentionOwed } from "./mention-wake.ts";
import { describe, expect, test } from "bun:test";

import { BoardNotifier } from "./board-notify.ts";
import { handleCommentRoute, mentionsOf, resolveMention, unreadCounts, type Comment } from "./comments.ts";
import type { Alert } from "./notifications.ts";
import { NotifyLog } from "./notify-log.ts";
import { BoardDb } from "./db.ts";
import { Hlc } from "./journal.ts";
import { createMcp } from "./mcp.ts";
import { orchestratorLabel } from "./orchestrator.ts";

const REPO = "/r/shared";

function board(): BoardDb {
  let t = 1_000;
  return new BoardDb(":memory:", () => t++);
}

function ctx(db: BoardDb) {
  const agents = [
    { paneId: "p-agent", workspaceLabel: "card-x" },
    { paneId: "p-orch", workspaceLabel: orchestratorLabel(REPO) },
  ];
  return {
    db,
    engine: { current: () => ({ agents, shellPanes: [], workspaces: [], tabs: [], bridge: "connected" }) },
    guard: () => null,
    json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status }),
    text: (body: string, status: number) => new Response(body, { status }),
  } as never;
}

async function post(db: BoardDb, id: string, text: unknown, pane: string | null = null, headers: Record<string, string> = {}): Promise<Response> {
  const req = new Request(`http://x/api/cards/${id}/comments`, { method: "POST", headers, body: JSON.stringify({ text, by: "forged@x", as: "person" }) });
  return (await handleCommentRoute(`/api/cards/${id}/comments`, req, ctx(db), pane))!;
}

async function thread(db: BoardDb, id: string, pane: string | null = null): Promise<Comment[]> {
  const res = await handleCommentRoute(`/api/cards/${id}/comments`, new Request(`http://x/api/cards/${id}/comments`), ctx(db), pane);
  return ((await res!.json()) as { comments: Comment[] }).comments;
}

describe("card comments", () => {
  test("the author is derived, never read from the body; agents and the orchestrator are marked", async () => {
    const db = board();
    db.setPeerIdentity(REPO, "me@corp.io");
    const card = db.createCard({ title: "c", repoPath: REPO });
    expect((await post(db, card.id, "hello @bob")).status).toBe(201);
    await post(db, card.id, "from an agent", "p-agent");
    await post(db, card.id, "from the lead", "p-orch");
    await post(db, card.id, "unknown pane", "p-gone");
    const got = await thread(db, card.id);
    expect(got.map((c) => [c.text, c.by, c.as])).toEqual([
      ["hello @bob", "me@corp.io", "person"],
      ["from an agent", "me@corp.io", "agent"],
      ["from the lead", "me@corp.io", "orchestrator"],
      ["unknown pane", "me@corp.io", "agent"],
    ]);
    expect(got[0]!.mentions).toEqual(["bob"]);
  });

  test("a person comment with no Origin is marked scripted — not a person for the @agent loop guard", async () => {
    const db = board();
    db.setPeerIdentity(REPO, "me@corp.io");
    const card = db.createCard({ title: "c", repoPath: REPO });
    await post(db, card.id, "from the app", null, { origin: "http://x" });
    await post(db, card.id, "from curl");
    await post(db, card.id, "from an agent", "p-agent");
    expect((await thread(db, card.id)).map((c) => c.scripted)).toEqual([undefined, true, undefined]);
  });

  test("an empty or non-string text is refused, an unknown card is a 404", async () => {
    const db = board();
    const card = db.createCard({ title: "c" });
    expect((await post(db, card.id, "   ")).status).toBe(400);
    expect((await post(db, card.id, 42)).status).toBe(400);
    expect((await post(db, "nope", "hi")).status).toBe(404);
    expect(await thread(db, card.id)).toEqual([]);
  });

  test("a comment travels by the shared journal, and the thread reads in writing order", async () => {
    const a = board();
    const b = board();
    for (const db of [a, b]) db.setRepoShare(REPO, "origin");
    a.setPeerIdentity(REPO, "alice@corp.io");
    b.setPeerIdentity(REPO, "bob@corp.io");
    const card = a.createCard({ title: "shared", repoPath: REPO });
    await post(a, card.id, "first");
    b.applyJournal(REPO, a.journalOutbox(REPO, new Hlc("aaaaaaaaaaaa"), "alice@corp.io"), new Hlc("bbbbbbbbbbbb"));
    await post(b, card.id, "reply @alice");
    const got = await thread(b, card.id);
    expect(got.map((c) => [c.by, c.text])).toEqual([
      ["alice@corp.io", "first"],
      ["bob@corp.io", "reply @alice"],
    ]);
  });

  test("an agent's comment names the card it runs: its own @agent will not wake it", async () => {
    const db = board();
    db.setPeerIdentity(REPO, "me@corp.io");
    const card = db.createCard({ title: "Ma carte", repoPath: REPO });
    db.openSession({ cardId: card.id, paneId: "p-agent" });
    await post(db, card.id, "@agent noté", "p-agent");
    expect(mentionOwed(db, card.id)).toBeNull();
    const other = db.createCard({ title: "Autre", repoPath: REPO });
    await post(db, other.id, "@agent à toi", "p-agent");
    expect(mentionOwed(db, other.id)?.from).toBe("l'agent de « Ma carte »");
  });

  test("mentions: handles and emails, once each, not a mid-word @", () => {
    expect(mentionsOf("@alice ping (@bob@corp.io) and @alice again, mail x@y.z")).toEqual(["alice", "bob@corp.io"]);
    expect(mentionsOf("@Stéphane et @agent, voyez")).toEqual(["Stéphane", "agent"]);
  });

  test("over MCP: an orchestrator comments and mentions, its pane relayed; read_thread gives the thread back", async () => {
    const db = board();
    db.setPeerIdentity(REPO, "me@corp.io");
    const card = db.createCard({ title: "c", repoPath: REPO });
    const bridge = (async (url: string, init?: RequestInit) => {
      const req = new Request(url, init);
      return (await handleCommentRoute(new URL(url).pathname, req, ctx(db), req.headers.get("x-collie-pane"))) ?? new Response("no route", { status: 404 });
    }) as unknown as typeof fetch;
    const call = async (name: string, args: Record<string, unknown>) =>
      ((await createMcp({ HERDR_PANE_ID: "p-orch" }, bridge).handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as {
        result: { content: { text: string }[]; isError?: boolean };
      }).result;
    expect((await call("comment_card", { cardId: card.id, text: "@Stéphane relis, @agent attends" })).content[0]!.text).toBe("Commentaire publié (mentionne @Stéphane, @agent).");
    expect((await thread(db, card.id)).map((c) => [c.as, c.mentions])).toEqual([["orchestrator", ["Stéphane", "agent"]]]);
    expect((await call("read_thread", { cardId: card.id })).content[0]!.text).toMatch(/me@corp\.io \(orchestrator\) : @Stéphane relis, @agent attends$/);
    expect((await call("comment_card", { cardId: card.id, text: " " })).isError).toBe(true);
  });

  test("mentions: accents, and a handle resolves to the one member it names", () => {
    expect(mentionsOf("merci @Stéphane")).toEqual(["Stéphane"]);
    const names = {
      "steph@home": { name: "Stéphane Wetterwald", initials: "SW", email: "s@corp.io" },
      "s@corp.io": { name: "Stéphane Wetterwald", initials: "SW", email: "s@corp.io" },
      "sam@corp.io": { name: "Sam Weil", initials: "SW", email: "sam@corp.io" },
    };
    expect(resolveMention("stephane", names)).toBe("s@corp.io");
    expect(resolveMention("steph", names)).toBe("s@corp.io");
    expect(resolveMention("StéphaneWetterwald", names)).toBe("s@corp.io");
    expect(resolveMention("sw", names)).toBe("sw"); // two people: no guess
    expect(resolveMention("nobody", names)).toBe("nobody");
    // `@agent` is the card's agent, even beside a colleague whose handle is « agent ».
    expect(resolveMention("Agent", { "agent@corp.io": { name: "Agent Smith", initials: "AS", email: "agent@corp.io" } })).toBe("Agent");
  });

  test("unread: a colleague's line counts until the thread is opened; my own never does", async () => {
    const a = board();
    const b = board();
    for (const [db, me] of [[a, "alice@corp.io"], [b, "bob@corp.io"]] as const) {
      db.setRepoShare(REPO, "origin");
      db.setPeerIdentity(REPO, me);
    }
    const unread = (db: BoardDb) => unreadCounts(db.unreadComments(), (r) => ({ me: db.peerIdentity(r) ?? null, names: {} }));
    const card = a.createCard({ title: "shared", repoPath: REPO });
    await post(a, card.id, "à toi");
    expect(unread(a)).toEqual({}); // mine
    b.applyJournal(REPO, a.journalOutbox(REPO, new Hlc("aaaaaaaaaaaa"), "alice@corp.io"), new Hlc("bbbbbbbbbbbb"));
    expect(unread(b)).toEqual({ [card.id]: 1 });
    await post(b, card.id, "reçu");
    expect(unread(b)).toEqual({ [card.id]: 1 }); // my reply is not news, and did not read the thread for me
    await thread(b, card.id, "p-agent"); // an agent reading is not me reading
    expect(unread(b)).toEqual({ [card.id]: 1 });
    await thread(b, card.id);
    expect(unread(b)).toEqual({});
    await post(b, card.id, "@agent go", "p-agent"); // an agent's line is someone else's
    expect(unread(b)).toEqual({ [card.id]: 1 });
  });

  test("a mention rings the colleague's board on the synced line, not the author's, and retracts when the card is read", async () => {
    const roster = [
      { email: "alice@corp.io", name: "Alice Durand", aliases: [] },
      { email: "bob@corp.io", name: "Bob Martin", aliases: [] },
    ];
    const a = board();
    const b = board();
    for (const [db, me] of [[a, "alice@corp.io"], [b, "bob@corp.io"]] as const) {
      db.setRepoShare(REPO, "origin");
      db.setPeerIdentity(REPO, me);
      db.setRepoPeople(REPO, roster);
    }
    const sink = () => {
      const armed = new Map<string, Alert>();
      return { armed, arm: (k: string, al: Alert) => armed.set(k, al), retract: (k: string) => armed.delete(k) };
    };
    const [alertsA, alertsB] = [sink(), sink()];
    const notifierA = new BoardNotifier(a, new NotifyLog(() => 0), alertsA);
    const notifierB = new BoardNotifier(b, new NotifyLog(() => 0), alertsB);

    const card = a.createCard({ title: "shared", repoPath: REPO });
    await post(a, card.id, "@bob tu regardes ? et note pour @alice");
    expect((await thread(a, card.id))[0]!.mentions).toEqual(["bob@corp.io", "alice@corp.io"]);
    notifierA.update();
    expect(alertsA.armed.size).toBe(0); // one's own mention notifies nobody

    b.applyJournal(REPO, a.journalOutbox(REPO, new Hlc("aaaaaaaaaaaa"), "alice@corp.io"), new Hlc("bbbbbbbbbbbb"));
    notifierB.update();
    const alert = alertsB.armed.get(`mention:${card.id}`);
    expect(alert?.subtitle).toBe("Alice Durand t'a mentionné sur « shared »");
    expect(alert?.cardId).toBe(card.id);

    await thread(b, card.id, "p-agent"); // an agent reading the thread is not Bob reading it
    notifierB.update();
    expect(alertsB.armed.size).toBe(1);
    await Bun.sleep(2);
    await thread(b, card.id);
    notifierB.update();
    expect(alertsB.armed.size).toBe(0);
  });
});

describe("project comments", () => {
  const url = (repo: string) => `http://x/api/project/comments?repo=${encodeURIComponent(repo)}`;
  const postP = async (db: BoardDb, repo: string, text: string, pane: string | null = null) =>
    (await handleCommentRoute("/api/project/comments", new Request(url(repo), { method: "POST", body: JSON.stringify({ text }) }), ctx(db), pane))!;
  const threadP = async (db: BoardDb, repo: string, pane: string | null = null): Promise<Comment[]> =>
    ((await (await handleCommentRoute("/api/project/comments", new Request(url(repo)), ctx(db), pane))!.json()) as { comments: Comment[] }).comments;

  test("over MCP: an orchestrator writes and reads the project's thread, its pane relayed", async () => {
    const db = board();
    db.setPeerIdentity(REPO, "me@corp.io");
    const bridge = (async (u: string, init?: RequestInit) => {
      const req = new Request(u, init);
      return (await handleCommentRoute(new URL(u).pathname, req, ctx(db), req.headers.get("x-collie-pane"))) ?? new Response("no route", { status: 404 });
    }) as unknown as typeof fetch;
    const call = async (name: string, args: Record<string, unknown>) =>
      ((await createMcp({ HERDR_PANE_ID: "p-orch" }, bridge).handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as {
        result: { content: { text: string }[]; isError?: boolean };
      }).result;
    expect((await call("read_project_thread", { repoPath: REPO })).content[0]!.text).toBe("Aucun message dans le fil de ce projet.");
    expect((await call("comment_project", { repoPath: REPO, text: "Lot fini, @Stéphane relis" })).content[0]!.text).toBe("Message publié dans le fil du projet (mentionne @Stéphane).");
    expect((await threadP(db, REPO)).map((c) => c.as)).toEqual(["orchestrator"]);
    expect((await call("read_project_thread", { repoPath: REPO })).content[0]!.text).toMatch(/me@corp\.io \(orchestrator\) : Lot fini, @Stéphane relis$/);
    expect((await call("comment_project", { repoPath: "rel", text: "x" })).isError).toBe(true);
  });

  test("an unshared repo keeps a local thread; a bad repo is refused", async () => {
    const db = board();
    db.setPeerIdentity("/r/local", "me@corp.io");
    expect((await postP(db, "/r/local", "note locale")).status).toBe(201);
    expect((await threadP(db, "/r/local")).map((c) => c.text)).toEqual(["note locale"]);
    expect(db.journalUnsent("/r/local")).toBe(0);
    expect((await handleCommentRoute("/api/project/comments", new Request("http://x/api/project/comments?repo=rel"), ctx(db), null))!.status).toBe(400);
  });

  test("on a shared repo it travels as project.comment, rings @bob there, and retracts when Bob reads the thread", async () => {
    const roster = [
      { email: "alice@corp.io", name: "Alice Durand", aliases: [] },
      { email: "bob@corp.io", name: "Bob Martin", aliases: [] },
    ];
    const a = board();
    const b = board();
    for (const [db, me] of [[a, "alice@corp.io"], [b, "bob@corp.io"]] as const) {
      db.setRepoShare(REPO, "origin");
      db.setPeerIdentity(REPO, me);
      db.setRepoPeople(REPO, roster);
    }
    const armed = new Map<string, Alert>();
    const notifierB = new BoardNotifier(b, new NotifyLog(() => 0), { arm: (k, al) => armed.set(k, al), retract: (k) => armed.delete(k) });
    await postP(a, REPO, "@bob regarde le lot");
    const out = a.journalOutbox(REPO, new Hlc("aaaaaaaaaaaa"), "alice@corp.io");
    expect(out.map((e) => [e.entity, e.event.type])).toEqual([["project", "project.comment"]]);
    b.applyJournal(REPO, out, new Hlc("bbbbbbbbbbbb"));
    b.applyJournal(REPO, out, new Hlc("bbbbbbbbbbbb")); // idempotent
    expect((await threadP(b, REPO)).map((c) => [c.by, c.text, c.mentions])).toEqual([["alice@corp.io", "@bob regarde le lot", ["bob@corp.io"]]]);
    expect(b.journalUnsent(REPO)).toBe(0); // an applied line is not journaled back
    await Bun.sleep(2); // the read above came before the line: it does not retract it
    notifierB.update();
    expect(armed.get(`mention:repo:${REPO}`)?.subtitle).toBe("Alice Durand t'a mentionné dans la discussion du projet shared");
    await Bun.sleep(2);
    await threadP(b, REPO);
    notifierB.update();
    expect(armed.size).toBe(0);
  });
});
