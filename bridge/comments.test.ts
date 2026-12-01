import { describe, expect, test } from "bun:test";

import { handleCommentRoute, mentionsOf, type Comment } from "./comments.ts";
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

async function thread(db: BoardDb, id: string): Promise<Comment[]> {
  const res = await handleCommentRoute(`/api/cards/${id}/comments`, new Request(`http://x/api/cards/${id}/comments`), ctx(db), null);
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
});
