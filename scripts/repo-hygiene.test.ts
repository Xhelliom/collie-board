import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// What a public tree must not carry: someone's machine, someone's address, generated files.
const root = join(import.meta.dir, "..");
const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root }).stdout.toString().split("\n").filter(Boolean);
const EXAMPLE_USERS = new Set(["alice", "me", "proj", "repo", "u", "user", "x", "you"]);

describe("public tree", () => {
  test("home directories are example ones", () => {
    const found = git("grep", "-ohIE", "(/home/|-var-home-)[a-z][a-z0-9_]*");
    expect(found.length).toBeGreaterThan(0);
    expect([...new Set(found.filter((p) => !EXAMPLE_USERS.has(p.split(/[/-]/).pop()!)))]).toEqual([]);
  });

  test("terminal captures only carry example addresses", () => {
    const found = git("grep", "-ohIE", "[A-Za-z0-9._+-]+@[A-Za-z0-9-]+\\.[a-z]{2,}", "--", "web/src/fixtures");
    expect(found.filter((a) => !a.endsWith("@example.com"))).toEqual([]);
  });

  test("generated files are not tracked", () => {
    expect(git("ls-files", "*gpui-kit.d.ts", "*.tsbuildinfo")).toEqual([]);
  });

  test(".mailmap writes no personal address", () => {
    const addresses = readFileSync(join(root, ".mailmap"), "utf8").match(/<[^>]*>/g) ?? [];
    expect(addresses.length).toBeGreaterThan(0);
    expect(addresses.filter((a) => a !== "<t@t>" && !a.endsWith("@users.noreply.github.com>"))).toEqual([]);
  });
});
