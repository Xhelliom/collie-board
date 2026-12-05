import { describe, expect, it } from "bun:test";

import { BoardDb } from "./db.ts";
import type { GitRunner } from "./git.ts";
import { handleBoardRoute, PANE_HEADER } from "./board-routes.ts";
import { mergeBlocker, parseCheckRows, parsePrDetail, parsePrNumber, prDetail, prRerun, prUpdateBranch } from "./pr-detail.ts";

const VIEW = JSON.stringify({
  number: 7,
  title: "Fix it",
  body: "## Why\nbecause",
  author: { login: "ana" },
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
  baseRefName: "main",
  headRefName: "board/fix",
  state: "OPEN",
  mergeable: "MERGEABLE",
  isDraft: false,
  url: "https://github.com/o/r/pull/7",
  files: [{ path: "a.ts", additions: 3, deletions: 1 }, { nope: 1 }],
});

describe("the PR number", () => {
  it("accepts only a plain positive integer", () => {
    expect(parsePrNumber("12")).toBe(12);
    for (const bad of ["0", "-1", "1.5", "1e3", "--web", "12 ", "", "abc"]) expect(parsePrNumber(bad)).toBeNull();
  });
});

describe("parsePrDetail", () => {
  it("shapes what gh said, dropping a file row without a path", () => {
    const d = parsePrDetail(VIEW)!;
    expect(d).toMatchObject({ number: 7, author: "ana", base: "main", head: "board/fix", state: "open", mergeable: true, conflicting: false, isDraft: false });
    expect(d.files).toEqual([{ path: "a.ts", additions: 3, deletions: 1 }]);
    expect(d.createdAt).toBe(Date.parse("2026-01-01T00:00:00Z"));
  });
  it("is null on garbage or a missing number", () => {
    expect(parsePrDetail("nope")).toBeNull();
    expect(parsePrDetail("{}")).toBeNull();
  });
});

describe("prDetail", () => {
  const db = new BoardDb(":memory:");
  db.setRepoListed("/repo", true);
  const gh: GitRunner = async (args) =>
    args[1] === "view" ? { ok: true, stdout: VIEW, stderr: "" } : { ok: true, stdout: "diff --git a/a.ts b/a.ts\n+x\n", stderr: "" };

  it("refuses an unknown repo (403) and a bad number (400) before any gh call", async () => {
    let called = 0;
    const spy: GitRunner = async (a, c) => (called++, gh(a, c));
    expect(await prDetail(db, "/elsewhere", "7", spy)).toMatchObject({ ok: false, status: 403 });
    expect(await prDetail(db, "/repo", "--web", spy)).toMatchObject({ ok: false, status: 400 });
    expect(called).toBe(0);
  });
  it("returns the sheet with its diff for a known repo", async () => {
    const r = await prDetail(db, "/repo", "7", gh);
    expect(r).toMatchObject({ ok: true, detail: { number: 7, diff: expect.stringContaining("+x"), diffTruncated: false, card: null } });
  });
});

describe("parseCheckRows", () => {
  it("maps CheckRun and StatusContext states, and finds the run id", () => {
    const rows = parseCheckRows([
      { name: "a", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-01-01T00:00:00Z", completedAt: "2026-01-01T00:01:00Z", detailsUrl: "https://github.com/o/r/actions/runs/123/job/9" },
      { name: "b", status: "COMPLETED", conclusion: "FAILURE" },
      { name: "c", status: "IN_PROGRESS", conclusion: "" },
      { name: "d", status: "COMPLETED", conclusion: "SKIPPED" },
      { name: "e", status: "COMPLETED", conclusion: "CANCELLED" },
      { context: "ci/x", state: "PENDING", targetUrl: "https://ci/x" },
      { context: "ci/y", state: "ERROR" },
    ]);
    expect(rows.map((r) => r.state)).toEqual(["success", "failure", "pending", "skipped", "cancelled", "pending", "failure"]);
    expect(rows[0]).toMatchObject({ runId: "123", completedAt: Date.parse("2026-01-01T00:01:00Z") });
    expect(rows[5]).toMatchObject({ name: "ci/x", runId: null, url: "https://ci/x" });
    expect(parseCheckRows(undefined)).toEqual([]);
  });
});

describe("rerun", () => {
  const db = new BoardDb(":memory:");
  db.setRepoListed("/repo", true);
  it("runs `gh run rerun --failed` for a digit run id only", async () => {
    const seen: string[][] = [];
    const gh: GitRunner = async (a) => (seen.push(a), { ok: true, stdout: "", stderr: "" });
    expect(await prRerun(db, "/repo", "7", "123", gh)).toEqual({ ok: true });
    expect(seen).toEqual([["run", "rerun", "123", "--failed"]]);
    expect(await prRerun(db, "/repo", "7", "--web", gh)).toMatchObject({ ok: false, status: 400 });
    expect(await prRerun(db, "/else", "7", "123", gh)).toMatchObject({ ok: false, status: 403 });
    expect(seen.length).toBe(1);
  });
  it("the route refuses a request carrying x-herdwise-pane (403)", async () => {
    const req = new Request("http://x/api/board/prs/7/rerun", {
      method: "POST",
      headers: { "content-type": "application/json", [PANE_HEADER]: "p1" },
      body: JSON.stringify({ repo: "/repo", runId: "123" }),
    });
    const res = await handleBoardRoute("/api/board/prs/7/rerun", req, { db, guard: () => null, text: (m: string, status: number) => new Response(m, { status }), json: (b: unknown, status = 200) => Response.json(b, { status }) } as never);
    expect(res!.status).toBe(403);
  });
});

describe("merge modes and blockers", () => {
  const ok = { state: "open", isDraft: false, conflicting: false, reviewDecision: "", checks: [] as never[] };
  const chk = (state: string) => [{ state }] as never[];
  it("names the first reason a PR cannot merge, in fixing order", () => {
    expect(mergeBlocker(ok)).toBeNull();
    expect(mergeBlocker({ ...ok, isDraft: true, conflicting: true })).toBe("draft");
    expect(mergeBlocker({ ...ok, conflicting: true, checks: chk("failure") })).toBe("conflict");
    expect(mergeBlocker({ ...ok, checks: chk("failure") })).toBe("red");
    expect(mergeBlocker({ ...ok, checks: chk("pending") })).toBe("pending");
    expect(mergeBlocker({ ...ok, reviewDecision: "CHANGES_REQUESTED" })).toBe("review");
    expect(mergeBlocker({ ...ok, state: "merged", isDraft: true })).toBeNull();
  });
  it("puts the repo's allowed modes and the blocker on the sheet", async () => {
    const db = new BoardDb(":memory:");
    db.setRepoListed("/modes", true);
    const gh: GitRunner = async (args) =>
      args[1] === "view" && args[0] === "repo"
        ? { ok: true, stdout: JSON.stringify({ squashMergeAllowed: false, mergeCommitAllowed: true, rebaseMergeAllowed: true }), stderr: "" }
        : args[1] === "view"
          ? { ok: true, stdout: JSON.stringify({ ...JSON.parse(VIEW), mergeable: "CONFLICTING" }), stderr: "" }
          : { ok: true, stdout: "", stderr: "" };
    const r = await prDetail(db, "/modes", "7", gh);
    expect(r).toMatchObject({ ok: true, detail: { modes: ["merge", "rebase"], blocker: "conflict" } });
  });
  it("the merge route refuses a pane (403)", async () => {
    const db = new BoardDb(":memory:");
    const req = new Request("http://x/api/board/prs/merge", { method: "POST", headers: { "x-herdwise-pane": "p1" }, body: JSON.stringify({ repo: "/repo", number: 7 }) });
    const res = await handleBoardRoute("/api/board/prs/merge", req, { db, guard: () => null, text: (m: string, status: number) => new Response(m, { status }), json: (b: unknown, status = 200) => Response.json(b, { status }) } as never);
    expect(res!.status).toBe(403);
  });
});

describe("update the branch", () => {
  const db = new BoardDb(":memory:");
  db.setRepoListed("/repo", true);
  const run = (modes: object) => {
    const seen: string[][] = [];
    const gh: GitRunner = async (a) =>
      (seen.push(a), a[0] === "repo" ? { ok: true, stdout: JSON.stringify(modes), stderr: "" } : { ok: true, stdout: "", stderr: "" });
    return { seen, gh };
  };
  it("says behind only for BEHIND, never for a conflict or an up-to-date PR", () => {
    const p = (mergeStateStatus: string) => parsePrDetail(JSON.stringify({ ...JSON.parse(VIEW), mergeStateStatus }))!;
    expect(p("BEHIND").behind).toBe(true);
    expect(p("CLEAN").behind).toBe(false);
    expect(p("DIRTY").behind).toBe(false);
  });
  it("runs `gh pr update-branch` (merge by default), rebase only when the repo allows it", async () => {
    const { seen, gh } = run({ squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: false });
    expect(await prUpdateBranch(db, "/repo", "7", undefined, gh)).toEqual({ ok: true });
    expect(seen.at(-1)).toEqual(["pr", "update-branch", "7"]);
    expect(await prUpdateBranch(db, "/repo", "7", "rebase", gh)).toMatchObject({ ok: false, status: 409 });
    expect(await prUpdateBranch(db, "/repo", "7", "--web", gh)).toMatchObject({ ok: false, status: 400 });
    expect(await prUpdateBranch(db, "/else", "7", undefined, gh)).toMatchObject({ ok: false, status: 403 });
    expect(await prUpdateBranch(db, "/repo", "x", undefined, gh)).toMatchObject({ ok: false, status: 400 });
  });
  it("passes --rebase when asked and allowed", async () => {
    const { seen, gh } = run({ squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: true });
    expect(await prUpdateBranch(db, "/repo2", "7", "rebase", gh)).toMatchObject({ status: 403 });
    db.setRepoListed("/repo2", true);
    expect(await prUpdateBranch(db, "/repo2", "7", "rebase", gh)).toEqual({ ok: true });
    expect(seen.at(-1)).toEqual(["pr", "update-branch", "7", "--rebase"]);
  });
  it("the route refuses a request carrying x-herdwise-pane (403)", async () => {
    const req = new Request("http://x/api/board/prs/7/update-branch", {
      method: "POST",
      headers: { "content-type": "application/json", [PANE_HEADER]: "p1" },
      body: JSON.stringify({ repo: "/repo" }),
    });
    const res = await handleBoardRoute("/api/board/prs/7/update-branch", req, { db, guard: () => null, text: (m: string, status: number) => new Response(m, { status }), json: (b: unknown, status = 200) => Response.json(b, { status }) } as never);
    expect(res!.status).toBe(403);
  });
});
