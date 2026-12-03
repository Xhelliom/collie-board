import { describe, expect, test } from "bun:test";

import { resolveMention } from "./comments.ts";
import { BoardDb } from "./db.ts";
import { Hlc } from "./journal.ts";
import { resolvePeople } from "./people.ts";

const REPO = "/r";
const authorsOf = (db: BoardDb, id: string) =>
  db.listEvents(id).filter((e) => e.type === "card.edited").map((e) => (e.payload as { author?: unknown }).author);

describe("who the history names", () => {
  test("a person on a shared repo, an agent as itself, nobody extra on an unshared one", async () => {
    const db = new BoardDb(":memory:");
    const own = db.createCard({ title: "a", repoPath: REPO });
    db.patchCard(own.id, { title: "b" });
    expect(authorsOf(db, own.id)).toEqual([undefined]);

    db.setRepoShare(REPO, "origin");
    db.setPeerIdentity(REPO, "pipo@corp.io");
    const card = db.createCard({ title: "a", repoPath: REPO });
    db.patchCard(card.id, { title: "b" });
    await db.writtenBy(() => "agent", async () => {
      await Promise.resolve();
      db.patchCard(card.id, { title: "c" });
    });
    expect(authorsOf(db, card.id)).toEqual([{ as: "agent" }, { as: "person", by: "pipo@corp.io" }]);

    // Through the shared journal: the author arrives with the line.
    const clock = new Hlc("aaaaaaaaaaaa");
    db.stampJournal(clock);
    const other = new BoardDb(":memory:");
    other.setRepoShare(REPO, "origin");
    other.setPeerIdentity(REPO, "me@corp.io");
    other.applyJournal(REPO, db.journalOutbox(REPO, clock, "pipo@corp.io"), new Hlc("bbbbbbbbbbbb"));
    expect(authorsOf(other, card.id)).toContainEqual({ as: "person", by: "pipo@corp.io" });
  });

  test("GitHub's masked address loses its number, for the name and for @alice", () => {
    const email = "12345+alice@users.noreply.github.com";
    const { names } = resolvePeople([email, "12+bob@corp.io"], []);
    expect(names[email]).toMatchObject({ name: "alice", initials: "AL" });
    expect(names["12+bob@corp.io"]!.name).toBe("12+bob");
    expect(resolveMention("alice", names)).toBe(email);
  });
});
