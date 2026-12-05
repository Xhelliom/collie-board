// What the CI must prove (publication review T5, T3, S6): a workflow edit that drops it fails here.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");
const ci = read(".github/workflows/ci.yml");
const release = read(".github/workflows/release.yml");

describe("CI workflows", () => {
  test("every action is pinned to a full SHA, with its version in a comment", () => {
    const uses = [ci, release].flatMap((yml) => yml.match(/\buses:.*/g) ?? []);
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  test("ci.yml only reads the repository", () => {
    expect(ci).toMatch(/^permissions:\n  contents: read\n/m);
  });

  test("ci.yml builds the web app, measures both coverages and audits production dependencies", () => {
    expect(ci).toContain("cd web && bun run build");
    expect(ci).toContain("bun test --coverage ./bridge ./scripts");
    expect(ci).toContain("bash scripts/collie-board-ctl.test.sh");
    expect(ci).toContain("cd web && bun run test --coverage");
    expect(ci).toMatch(/run: bun audit --prod$/m);
    expect(ci).toContain("cd web && bun audit --prod");
  });

  test("@types/bun is a fixed version", () => {
    expect(JSON.parse(read("package.json")).devDependencies["@types/bun"]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
