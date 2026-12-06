import { describe, expect, it } from "bun:test";

import { pickCommit, type Run } from "./release-commit.ts";

const run = (headSha: string, status: string, conclusion: string | null = null): Run => ({ headSha, status, conclusion });

describe("pickCommit", () => {
  it("takes the newest green commit even when HEAD's CI is still running", () => {
    const runs = [run("c", "in_progress"), run("b", "completed", "success"), run("a", "completed", "success")];
    expect(pickCommit(["c", "b", "a"], runs)).toEqual({ kind: "sha", sha: "b" });
  });
  it("skips a red commit", () => {
    expect(pickCommit(["b", "a"], [run("b", "completed", "failure"), run("a", "completed", "success")])).toEqual({ kind: "sha", sha: "a" });
  });
  it("waits when nothing is green but a run is going", () => {
    expect(pickCommit(["b", "a"], [run("b", "queued"), run("a", "completed", "failure")]).kind).toBe("pending");
  });
  it("says why when nothing is publishable", () => {
    expect(pickCommit([], []).kind).toBe("none");
    expect(pickCommit(["a"], [run("a", "completed", "failure")]).kind).toBe("none");
    expect(pickCommit(["a"], []).kind).toBe("none");
  });
});
