import { describe, expect, test } from "bun:test";

import { BoardDb } from "./db.ts";
import { Hlc } from "./journal.ts";
import { parsePeople, resolvePeople } from "./people.ts";
import { decodePhoto, handleProfileRoute, imageType, MAX_PHOTO_BYTES, parseProfile } from "./profile.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");
const SVG = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>").toString("base64");
const PAIR = "aaaaaaaaaaaa";

describe("photo bytes", () => {
  test("imageType: PNG, JPEG, WebP by magic number; SVG and the rest → null", () => {
    expect(imageType(Buffer.from(PNG, "base64"))).toBe("image/png");
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(imageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(imageType(Buffer.from(SVG, "base64"))).toBeNull();
    expect(imageType(new Uint8Array([]))).toBeNull();
  });
  test("decodePhoto refuses SVG, junk and anything over the cap", () => {
    expect(decodePhoto(PNG)?.type).toBe("image/png");
    expect(decodePhoto(SVG)).toBeNull();
    expect(decodePhoto("not base64!")).toBeNull();
    const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
    big.set([0x89, 0x50, 0x4e, 0x47]);
    expect(decodePhoto(Buffer.from(big).toString("base64"))).toBeNull();
  });
  test("parseProfile: trims, uppercases initials, clears with empty, refuses bad types", () => {
    expect(parseProfile("a@x", { name: " Ana ", initials: "al", photo: PNG })).toEqual({ ok: true, profile: { email: "a@x", name: "Ana", initials: "AL", photo: PNG } });
    expect(parseProfile("a@x", { name: "", photo: "" })).toEqual({ ok: true, profile: { email: "a@x", name: null, initials: null, photo: null } });
    expect(parseProfile("a@x", { photo: SVG }).ok).toBe(false);
    expect(parseProfile("a@x", { name: 3 }).ok).toBe(false);
    expect(parseProfile("a@x", { initials: "ABCD" }).ok).toBe(false);
  });
});

describe("resolvePeople with profiles", () => {
  const own = (e: string) => (e === "ana@corp" || e === "zoe@x" ? { name: "Self Named", initials: "SN", photo: `/p/${e}` } : undefined);
  test("the file wins on the name when it lists the person; the photo comes from the profile", () => {
    const roster = parsePeople(`[[people]]\nemail = "ana@corp"\nname = "Ana Lima"\naliases = ["ana@home"]`);
    const r = resolvePeople(["ana@home"], roster, own);
    expect(r.names["ana@home"]).toEqual({ name: "Ana Lima", initials: "AL", email: "ana@corp", photo: "/p/ana@corp" });
  });
  test("unlisted: the profile names the person; no profile: the local part", () => {
    const r = resolvePeople(["zoe@x", "bo@x"], [], own);
    expect(r.names["zoe@x"]).toEqual({ name: "Self Named", initials: "SN", email: "zoe@x", photo: "/p/zoe@x" });
    expect(r.names["bo@x"]).toEqual({ name: "bo", initials: "BO", email: "bo@x" });
  });
});

describe("the profile in the journal", () => {
  const shared = () => {
    const db = new BoardDb(":memory:");
    db.setRepoShare("/r", "origin");
    db.setPeerIdentity("/r", "me@x");
    db.setPairId(PAIR);
    return db;
  };
  const line = (by: string, fields: Record<string, unknown>, hlc = "1800000000000.0000.bbbbbbbbbbbb") => ({
    entity: "profiles/bbbbbbbbbbbb",
    event: { v: 1 as const, hlc, type: "profile.set", by, fields },
  });

  test("saving queues a profile.set signed by the repo's identity, and names me at once", () => {
    const db = shared();
    db.setOwnProfile(["me@x"], { email: "me@x", name: "Moi Même", initials: null, photo: PNG });
    const out = db.journalOutbox("/r", new Hlc(PAIR), "me@x");
    expect(out.map((o) => [o.entity, o.event.type, o.event.fields.email])).toEqual([["profiles/aaaaaaaaaaaa", "profile.set", "me@x"]]);
    const me = db.identities()["/r"]!.names["me@x"]!;
    expect(me.name).toBe("Moi Même");
    expect(me.initials).toBe("MM");
    expect(me.photo).toStartWith("/api/people/photo?email=me%40x&v=");
  });

  test("a colleague's line names them; a line naming someone else than its signer is ignored", () => {
    const db = shared();
    db.applyJournal("/r", [line("bo@x", { email: "bo@x", name: "Bo Real", initials: null, photo: null }), line("eve@x", { email: "bo@x", name: "Forged", initials: null, photo: null }, "1900000000000.0000.cccccccccccc")], new Hlc(PAIR));
    expect(db.identities()["/r"]!.names["bo@x"]!.name).toBe("Bo Real");
  });

  test("the newest line wins, whatever order they arrive in; an SVG photo is refused", () => {
    const db = shared();
    const newer = line("bo@x", { email: "bo@x", name: "New", initials: null, photo: null }, "1900000000000.0000.bbbbbbbbbbbb");
    db.applyJournal("/r", [newer], new Hlc(PAIR));
    db.applyJournal("/r", [line("bo@x", { email: "bo@x", name: "Old", initials: null, photo: null })], new Hlc(PAIR));
    db.applyJournal("/r", [line("bo@x", { email: "bo@x", name: "Svg", initials: null, photo: SVG }, "2000000000000.0000.bbbbbbbbbbbb")], new Hlc(PAIR));
    expect(db.profileOf("bo@x")?.name).toBe("New");
  });
});

describe("routes", () => {
  const ctx = (db: BoardDb) => ({ db, guard: () => null, json: (d: unknown) => Response.json(d), text: (b: string, s: number) => new Response(b, { status: s }) }) as never;
  const put = (body: unknown) => new Request("http://x/api/profile", { method: "PUT", body: JSON.stringify(body) });

  test("an agent pane cannot write a profile", async () => {
    const db = new BoardDb(":memory:");
    const r = await handleProfileRoute("/api/profile", put({ name: "x" }), ctx(db), "w1:p1", async () => ["me@x"]);
    expect(r!.status).toBe(403);
    expect(db.profileOf("me@x")).toBeNull();
  });

  test("a person saves, then the photo is served from here as its own type; SVG is refused", async () => {
    const db = new BoardDb(":memory:");
    expect((await handleProfileRoute("/api/profile", put({ photo: SVG }), ctx(db), null, async () => ["me@x"]))!.status).toBe(400);
    const saved = await (await handleProfileRoute("/api/profile", put({ name: "Moi", photo: PNG }), ctx(db), null, async () => ["me@x"]))!.json();
    expect(saved.name).toBe("Moi");
    const photo = await handleProfileRoute("/api/people/photo", new Request(`http://x${saved.photo}`), ctx(db), null, async () => []);
    expect(photo!.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await photo!.arrayBuffer()).toString("base64")).toBe(PNG);
    expect((await handleProfileRoute("/api/people/photo", new Request("http://x/api/people/photo?email=nobody@x"), ctx(db), null, async () => []))!.status).toBe(404);
  });
});
