import { describe, expect, test } from "bun:test";

import { handleBoardRoute } from "./board-routes.ts";
import { BoardDb } from "./db.ts";
import { Hlc } from "./journal.ts";
import { deliveredAt, manualChecksPrompt, parseRecetteBody, prepareMessage, recetteState } from "./recette.ts";
import { wrapupPrompt } from "./wrapup.ts";

const REPO = "/r/app";

function board(): BoardDb {
  let t = Date.now(); // une livraison de 1970 serait « ancienne » : mise de côté d office
  return new BoardDb(":memory:", () => t++);
}

function ctx(db: BoardDb) {
  return {
    db,
    // The card view the PATCH answers with reads these; nothing here reaches herdr.
    engine: { current: () => ({ agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" }) },
    copilot: { busy: () => new Set<string>(), reformulate: () => {} },
    cfg: {},
    audit: { record: () => {} },
    session: "default",
    guard: () => null,
    device: null,
    json: (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }),
    text: (body: string, status: number) => new Response(body, { status }),
  } as never;
}

function call(db: BoardDb, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const req = new Request(`http://x${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return handleBoardRoute(new URL(req.url).pathname, req, ctx(db)) as Promise<Response>;
}

/** A delivered card carrying a two-step recette. */
function delivered(db: BoardDb, title = "route /api/node/launch") {
  const card = db.createCard({ title, repoPath: REPO });
  db.patchCard(card.id, {
    capability: "Lancer une carte sur dev depuis l'éditeur",
    usageGroup: "Piloter une autre machine",
    manualChecks: [
      { id: "a", text: "Choisir « dev » dans Environnement", expected: "le chip dev apparaît" },
      { id: "b", text: "Démarrer la carte", shot: "dev.png" },
    ],
  });
  db.setStatus(card.id, "done", "test");
  return db.getCard(card.id)!;
}

describe("parseRecetteBody", () => {
  test("a step without an id gets one from its text — rewording asks for a fresh verdict", () => {
    const r = parseRecetteBody({ manualChecks: ["Ouvrir la Recette", { text: "Ouvrir la Recette ", expected: "x" }] });
    expect(r.ok).toBe(false); // same text twice is the same step
    const a = parseRecetteBody({ manualChecks: ["Ouvrir la Recette"] });
    const b = parseRecetteBody({ manualChecks: ["Ouvrir la Recette"] });
    const c = parseRecetteBody({ manualChecks: ["Ouvrir la Recette du jour"] });
    if (!a.ok || !b.ok || !c.ok) throw new Error("refused");
    expect(a.value.manualChecks![0]!.id).toBe(b.value.manualChecks![0]!.id);
    expect(a.value.manualChecks![0]!.id).not.toBe(c.value.manualChecks![0]!.id);
  });

  test("a step is one line: over 100 chars is refused, as is a step with no text", () => {
    expect(parseRecetteBody({ manualChecks: ["x".repeat(101)] }).ok).toBe(false);
    expect(parseRecetteBody({ manualChecks: [{ text: "ok", expected: "y".repeat(101) }] }).ok).toBe(false);
    expect(parseRecetteBody({ manualChecks: [{ expected: "y" }] }).ok).toBe(false);
    expect(parseRecetteBody({ manualChecks: "nope" }).ok).toBe(false);
    expect(parseRecetteBody({ capability: 3 }).ok).toBe(false);
  });
});

describe("PATCH /api/cards/:id — manualChecks", () => {
  test("an agent pane may write its card's recette", async () => {
    const db = board();
    const card = db.createCard({ title: "t", repoPath: REPO });
    const res = await call(db, "PATCH", `/api/cards/${card.id}`, { capability: "Voir X", manualChecks: [{ text: "Ouvrir X", expected: "X s'affiche" }] }, { "x-herdwise-pane": "p1" });
    expect(res.status).toBe(200);
    const after = db.getCard(card.id)!;
    expect(after.capability).toBe("Voir X");
    expect(after.manualChecks).toEqual([{ id: expect.any(String), text: "Ouvrir X", expected: "X s'affiche" }]);
    expect((await call(db, "PATCH", `/api/cards/${card.id}`, { manualChecks: ["z".repeat(150)] })).status).toBe(400);
  });
});

describe("POST /api/cards/:id/checks/:step — the verdict", () => {
  test("refused to an agent pane: an agent does not pass its own recette", async () => {
    const db = board();
    const card = delivered(db);
    const res = await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "ok" }, { "x-herdwise-pane": "p1" });
    expect(res.status).toBe(403);
    expect(db.getCard(card.id)!.checkVerdicts).toEqual({});
  });

  test("by is derived — operator on an unshared repo, the pair's identity on a shared one, never the body", async () => {
    const db = board();
    const card = delivered(db);
    await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "ok", by: "someone@else" });
    expect(db.getCard(card.id)!.checkVerdicts.a).toMatchObject({ status: "ok", by: "operator" });
    db.setRepoShare(REPO, "origin");
    db.setPeerIdentity(REPO, "me@pair");
    await call(db, "POST", `/api/cards/${card.id}/checks/b`, { status: "skip" });
    expect(db.getCard(card.id)!.checkVerdicts.b).toMatchObject({ status: "skip", by: "me@pair" });
  });

  test("bad status, unknown step and unknown card are refused", async () => {
    const db = board();
    const card = delivered(db);
    expect((await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "maybe" })).status).toBe(400);
    expect((await call(db, "POST", `/api/cards/${card.id}/checks/zz`, { status: "ok" })).status).toBe(404);
    expect((await call(db, "POST", `/api/cards/nope/checks/a`, { status: "ok" })).status).toBe(404);
  });

  test("« Pas bon » files ONE correction card in the tested card's phase, linked back — no cause required", async () => {
    const db = board();
    const card = delivered(db);
    expect((await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "ok", followUp: true })).status).toBe(400);
    const first = (await (await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "ko", followUp: true })).json()) as { followUp: { id: string } };
    const f = db.getCard(first.followUp.id)!;
    expect(f.originCardId).toBe(card.id);
    expect(f.repoPath).toBe(REPO);
    expect(f.phaseId).toBe(card.phaseId);
    expect(f.spec).toContain("Choisir « dev » dans Environnement");
    expect(f.origin).toBeNull();
    // A note added later, or a second step KO, lands in the same card.
    const again = (await (await call(db, "POST", `/api/cards/${card.id}/checks/b`, { status: "ko", note: "rien ne s'affiche", followUp: true })).json()) as { followUp: { id: string } };
    expect(again.followUp.id).toBe(f.id);
    expect(db.getCard(f.id)!.spec).toContain("rien ne s'affiche");
    expect(db.listCards().filter((c) => c.originCardId === card.id)).toHaveLength(1);
  });
});

describe("POST /api/cards/:id/checks/:step/prepare", () => {
  test("refused to an agent pane, 409 with no orchestrator", async () => {
    const db = board();
    const card = delivered(db);
    expect((await call(db, "POST", `/api/cards/${card.id}/checks/a/prepare`, {}, { "x-herdwise-pane": "p1" })).status).toBe(403);
    expect((await call(db, "POST", `/api/cards/${card.id}/checks/zz/prepare`, {})).status).toBe(404);
    expect((await call(db, "POST", `/api/cards/${card.id}/checks/a/prepare`, {})).status).toBe(409);
  });

  test("the message names the step, the expected result and the card", () => {
    const msg = prepareMessage({ id: "c1", title: "T", capability: "Faire X" }, { text: "Ouvrir Cartes", expected: "les colonnes" });
    expect(msg).toContain("Ouvrir Cartes");
    expect(msg).toContain("les colonnes");
    expect(msg).toContain("« T » (c1)");
  });
});

describe("GET /api/recette", () => {
  type Body = { groups: { usage: string | null; entries: { cardId: string; capability: string; state: string; followUpDone: boolean; steps: unknown[] }[] }[] };
  const read = async (db: BoardDb, q = "") => (await (await call(db, "GET", `/api/recette?repo=${REPO}${q}`)).json()) as Body;

  test("delivered cards with steps, titled by the capability and grouped by use; internal and undelivered ones absent", async () => {
    const db = board();
    const card = delivered(db);
    db.createCard({ title: "refacto interne", repoPath: REPO, status: "done" }); // no steps: internal
    const wip = db.createCard({ title: "en cours", repoPath: REPO });
    db.patchCard(wip.id, { manualChecks: [{ id: "x", text: "Ouvrir" }] });
    const body = await read(db);
    expect(body.groups).toHaveLength(1);
    expect(body.groups[0]!.usage).toBe("Piloter une autre machine");
    expect(body.groups[0]!.entries.map((e) => [e.cardId, e.capability, e.state])).toEqual([[card.id, "Lancer une carte sur dev depuis l'éditeur", "todo"]]);
    // The entry is titled by the capability; the card's own title only rides along for its « carte : … » chip.
    expect(body.groups[0]!.entries[0]).toMatchObject({ title: "route /api/node/launch", fixCardId: null });
  });

  test("fully validated cards are left out unless all=1; since filters by delivery", async () => {
    const db = board();
    const card = delivered(db);
    await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "ok" });
    expect((await read(db)).groups[0]!.entries[0]!.state).toBe("todo");
    await call(db, "POST", `/api/cards/${card.id}/checks/b`, { status: "skip" });
    expect((await read(db)).groups).toEqual([]);
    expect((await read(db, "&all=1")).groups[0]!.entries[0]!.state).toBe("ok");
    expect((await read(db, `&all=1&since=${Date.now() + 60_000}`)).groups).toEqual([]);
    expect((await call(db, "GET", "/api/recette?since=nonsense")).status).toBe(400);
  });

  test("a KO stays until its follow-up card is delivered", async () => {
    const db = board();
    const card = delivered(db);
    const res = await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "ko", followUp: true });
    const { followUp } = (await res.json()) as { followUp: { id: string } };
    expect((await read(db)).groups[0]!.entries[0]!.state).toBe("ko");
    db.setStatus(followUp.id, "done", "test");
    expect((await read(db)).groups).toEqual([]);
    expect((await read(db, "&all=1")).groups[0]!.entries.find((e) => e.cardId === card.id)).toMatchObject({ state: "ko", followUpDone: true });
  });

  test("each entry carries its thread: project (all repos only), phase id, lot id, its PR", async () => {
    const db = board();
    const card = delivered(db);
    db.recordEvent(card.id, "card.pr_opened", { url: "https://gh/o/r/pull/1" });
    db.recordEvent(card.id, "card.pr_updated", { url: "https://gh/o/r/pull/2" });
    expect((await read(db)).groups[0]!.entries[0]).toMatchObject({ project: null, phaseId: null, runId: null, prUrl: "https://gh/o/r/pull/2" });
    const all = (await (await call(db, "GET", "/api/recette")).json()) as { groups: { entries: { project: string }[] }[] };
    expect(all.groups[0]!.entries[0]!.project).toBe("app");
  });

  test("one KO marks the entry KO", () => {
    expect(recetteState({ manualChecks: [{ id: "a", text: "x" }, { id: "b", text: "y" }], checkVerdicts: { b: { status: "ko", by: "o", at: 1 } } })).toBe("ko");
  });
});

describe("the recette travels through the shared journal", () => {
  test("steps and verdicts are journaled as two fields, and applied on the other pair", async () => {
    const a = board();
    a.setRepoShare(REPO, "origin");
    const card = delivered(a);
    await call(a, "POST", `/api/cards/${card.id}/checks/a`, { status: "ko", note: "n" });
    const entries = a.journalOutbox(REPO, new Hlc("aaaaaaaaaaaa"), "a@pair");
    const fields = entries.flatMap((e) => Object.keys((e.event as { fields: Record<string, unknown> }).fields));
    expect(fields).toContain("manual_checks");
    expect(fields).toContain("check_verdicts");

    const b = board();
    b.setRepoShare(REPO, "origin");
    b.applyJournal(REPO, entries, new Hlc("bbbbbbbbbbbb"));
    const there = b.getCard(card.id)!;
    expect(there.manualChecks.map((s) => s.id)).toEqual(["a", "b"]);
    expect(there.checkVerdicts.a).toMatchObject({ status: "ko", note: "n" });
    expect(there.usageGroup).toBe("Piloter une autre machine");
  });
});

describe("the worker is asked for its recette", () => {
  test("in its closing report, with the card's id, and told to write nothing for internal work", () => {
    const card = board().createCard({ title: "t" });
    const prompt = wrapupPrompt(card);
    expect(prompt).toContain(manualChecksPrompt(card.id));
    expect(prompt).toContain(`/api/cards/${card.id}`);
    expect(manualChecksPrompt(card.id)).toContain("Purely internal work");
    expect(manualChecksPrompt(card.id)).toContain("GET /api/recette?repo=");
    expect(manualChecksPrompt(card.id)).toContain("ANOTHER card");
    expect(manualChecksPrompt(card.id)).toContain("Never a verdict");
  });
});

describe("deliveredAt", () => {
  const ev = (type: string, ts: number, payload: unknown = null) => ({ id: ts, cardId: "c", type, payload, ts });
  const card = { updatedAt: 1 };
  const folded = [ev("card.status", 10, { to: "done" }), ev("card.lot_merged", 9, { runId: "r" })];

  test("one-PR lot still running: a folded, done card is not delivered", () => {
    expect(deliveredAt(card, folded, { branch: "board/lot-x", members: [folded, []] })).toBeNull();
  });

  test("one-PR lot finished, its PR still open: not delivered", () => {
    const closer = [...folded, ev("card.pr_opened", 20, { url: "u" })];
    expect(deliveredAt(card, folded, { branch: "board/lot-x", members: [folded, closer] })).toBeNull();
    // Merged by hand into the lot branch is still not main.
    const byHand = [...folded, ev("card.merged", 12, { base: "board/lot-x" })];
    expect(deliveredAt(card, byHand, { branch: "board/lot-x", members: [byHand, closer] })).toBeNull();
  });

  test("one-PR lot whose PR merged: delivered at that merge, on every member", () => {
    const closer = [...folded, ev("card.pr_opened", 20), ev("card.pr_merged", 30, { url: "u" })];
    const lot = { branch: "board/lot-x", members: [folded, closer] };
    expect(deliveredAt(card, folded, lot)).toBe(30);
    expect(deliveredAt(card, closer, lot)).toBe(30);
    // A member done outside the lot with its own PR does not deliver the others.
    const outside = [ev("card.pr_merged", 40)];
    expect(deliveredAt(card, folded, { branch: "board/lot-x", members: [folded, outside] })).toBeNull();
    expect(deliveredAt(card, outside, { branch: "board/lot-x", members: [folded, outside] })).toBe(40);
  });

  test("one PR per card, or no lot: unchanged — merge, else done, else last write", () => {
    expect(deliveredAt(card, [ev("card.status", 10, { to: "done" }), ev("card.merged", 15)], null)).toBe(15);
    expect(deliveredAt(card, [ev("card.status", 10, { to: "done" })], null)).toBe(10);
    expect(deliveredAt(card, [], null)).toBe(1);
  });
});

describe("mise de côté", () => {
  type Body = { groups: { entries: { cardId: string; state: string; aside: boolean }[] }[] };
  const read = async (db: BoardDb) => ((await (await call(db, "GET", `/api/recette?repo=${REPO}&all=1`)).json()) as Body).groups.flatMap((g) => g.entries);
  const DAY = 86_400_000;
  /** Une base dont l'horloge a livré la carte il y a 31 jours, puis revient à maintenant. */
  const aged = () => {
    let t = Date.now() - 31 * DAY;
    const db = new BoardDb(":memory:", () => t++);
    const card = delivered(db);
    t = Date.now();
    return { db, card };
  };

  test("livrée depuis plus de 30 jours sans verdict : mise de côté d'office, mais toujours listée", async () => {
    const { db, card } = aged();
    const fresh = delivered(db, "récente");
    const e = await read(db);
    expect(e.find((x) => x.cardId === card.id)!.aside).toBe(true);
    expect(e.find((x) => x.cardId === fresh.id)!.aside).toBe(false);
  });

  test("un verdict, même skip, la garde dans la file", async () => {
    const { db, card } = aged();
    await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "skip" });
    expect((await read(db))[0]!.aside).toBe(false);
  });

  test("le seuil se règle par dépôt, 30 j par défaut", async () => {
    const { db, card } = aged();
    expect(db.recetteAsideDaysOf(REPO)).toBe(30);
    expect((await call(db, "POST", "/api/repos/recette-aside", { path: REPO, days: 60 })).status).toBe(200);
    expect(db.recetteAsideDaysOf(REPO)).toBe(60);
    expect((await read(db)).find((x) => x.cardId === card.id)!.aside).toBe(false);
    expect((await call(db, "POST", "/api/repos/recette-aside", { path: REPO, days: 0 })).status).toBe(400);
    expect((await call(db, "POST", "/api/repos/recette-aside", { path: REPO, days: 5 }, { "x-herdwise-pane": "p1" })).status).toBe(403);
  });

  test("à la main : un bouton met de côté, un bouton remet en file — même une entrée ancienne", async () => {
    const db = board();
    const card = delivered(db);
    expect((await call(db, "POST", `/api/cards/${card.id}/recette-aside`, { aside: true })).status).toBe(200);
    expect((await read(db))[0]!.aside).toBe(true);
    expect((await call(db, "POST", `/api/cards/${card.id}/recette-aside`, { aside: false })).status).toBe(200);
    expect((await read(db))[0]!.aside).toBe(false);
    const { db: db2, card: o } = aged();
    await call(db2, "POST", `/api/cards/${o.id}/recette-aside`, { aside: false });
    expect((await read(db2))[0]!.aside).toBe(false);
    expect((await call(db, "POST", `/api/cards/${card.id}/recette-aside`, { aside: "x" })).status).toBe(400);
    expect((await call(db, "POST", `/api/cards/nope/recette-aside`, { aside: true })).status).toBe(404);
  });

  test("un agent met de côté avec une note obligatoire, tracée ; il ne pose toujours pas de verdict", async () => {
    const db = board();
    const card = delivered(db);
    const as = { "x-herdwise-pane": "p1" };
    expect((await call(db, "POST", `/api/cards/${card.id}/recette-aside`, { aside: true }, as)).status).toBe(400);
    expect((await call(db, "POST", `/api/cards/${card.id}/recette-aside`, { aside: true, note: "  " }, as)).status).toBe(400);
    expect((await call(db, "POST", `/api/cards/${card.id}/recette-aside`, { aside: true, note: "périmé, refondu" }, as)).status).toBe(200);
    expect(db.getCard(card.id)!.checkAside).toMatchObject({ aside: true, note: "périmé, refondu", by: "agent p1" });
    expect((await call(db, "POST", `/api/cards/${card.id}/checks/a`, { status: "ok" }, as)).status).toBe(403);
    expect(db.getCard(card.id)!.checkVerdicts).toEqual({});
  });

  test("voyage par le journal partagé", async () => {
    const a = board();
    a.setRepoShare(REPO, "origin");
    const card = delivered(a);
    await call(a, "POST", `/api/cards/${card.id}/recette-aside`, { aside: true, note: "n" });
    const entries = a.journalOutbox(REPO, new Hlc("aaaaaaaaaaaa"), "a@pair");
    const b = board();
    b.setRepoShare(REPO, "origin");
    b.applyJournal(REPO, entries, new Hlc("bbbbbbbbbbbb"));
    expect(b.getCard(card.id)!.checkAside).toMatchObject({ aside: true, note: "n" });
  });
});
