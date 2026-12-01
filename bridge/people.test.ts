import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { initialsOf, parsePeople, peopleOnDefaultBranch, resolvePeople } from "./people.ts";

const TOML = `
[[people]]
email = "ana@corp"
name = "Ana Lima"
aliases = ["ana@home", "ANA@old"]

[[people]]
email = "bo@corp"
name = "Bo"
initials = "B"

[[people]]
name = "no email, skipped"
`;

describe("parsePeople", () => {
  test("reads email, name, initials and aliases; skips an entry without email", () => {
    expect(parsePeople(TOML)).toEqual([
      { email: "ana@corp", name: "Ana Lima", initials: undefined, aliases: ["ana@home", "ANA@old"] },
      { email: "bo@corp", name: "Bo", initials: "B", aliases: [] },
    ]);
  });
  test("bad TOML or no [[people]] is an empty roster", () => {
    expect(parsePeople("not = [toml")).toEqual([]);
    expect(parsePeople('people = "x"')).toEqual([]);
  });
});

describe("resolvePeople", () => {
  const roster = parsePeople(TOML);
  test("aliases fold into one person, whatever their case", () => {
    const r = resolvePeople(["ana@home", "ana@old", "ana@corp", "bo@corp"], roster);
    expect(r.people).toEqual(["ana@corp", "bo@corp"]);
    expect(r.names["ana@home"]).toEqual({ name: "Ana Lima", initials: "AL", email: "ana@corp" });
    expect(r.names["bo@corp"]).toEqual({ name: "Bo", initials: "B", email: "bo@corp" });
  });
  test("an unlisted email keeps its local part, initials computed", () => {
    expect(resolvePeople(["zoé.martin@x"], roster)).toEqual({ people: ["zoé.martin@x"], names: { "zoé.martin@x": { name: "zoé.martin", initials: "ZM", email: "zoé.martin@x" } } });
    expect(resolvePeople(["a@x"], [])).toEqual({ people: ["a@x"], names: { "a@x": { name: "a", initials: "A", email: "a@x" } } });
  });
  test("initialsOf", () => {
    expect(initialsOf("Stéphane Wetterwald")).toBe("SW");
    expect(initialsOf("bob")).toBe("BO");
  });
});

describe("peopleOnDefaultBranch — from the git tree, never the working copy", () => {
  const git = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd });
    if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  };
  test("absent file → empty; committed file → read; an uncommitted edit is ignored", async () => {
    const dir = mkdtempSync(join(tmpdir(), "people-"));
    git(dir, "init", "-q", "-b", "main");
    git(dir, "commit", "-q", "--allow-empty", "-m", "init");
    expect(await peopleOnDefaultBranch(dir)).toEqual([]);
    mkdirSync(join(dir, ".collie"));
    writeFileSync(join(dir, ".collie/people.toml"), TOML);
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "people");
    writeFileSync(join(dir, ".collie/people.toml"), "");
    expect((await peopleOnDefaultBranch(dir)).map((p) => p.email)).toEqual(["ana@corp", "bo@corp"]);
  });
});
