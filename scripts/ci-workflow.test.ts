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
    expect(ci).toContain("bash scripts/herdwise-ctl.test.sh");
    expect(ci).toContain("cd web && bun run test --coverage");
    expect(ci).toMatch(/run: bun audit --prod$/m);
    expect(ci).toContain("cd web && bun audit --prod");
  });

  test("release.yml cuts once a day and on demand, never on each merge", () => {
    expect(release).toContain('- cron: "0 4 * * *"');
    expect(release).toMatch(/^  workflow_dispatch:$/m);
    expect(release).not.toContain("workflow_run");
  });

  test("release.yml releases a green commit picked by release-commit.ts, before it pushes", () => {
    expect(release).toMatch(/^  actions: read\b/m);
    const pick = release.indexOf("bun scripts/release-commit.ts");
    expect(pick).toBeGreaterThan(-1);
    expect(pick).toBeLessThan(release.indexOf("bun scripts/release.ts"));
    expect(release.indexOf("bun scripts/release.ts")).toBeLessThan(release.indexOf("git push --atomic"));
    expect(release).toContain("GITHUB_STEP_SUMMARY");
  });

  test("@types/bun is a fixed version", () => {
    expect(JSON.parse(read("package.json")).devDependencies["@types/bun"]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
