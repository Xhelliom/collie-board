#!/usr/bin/env bun
// Which commit of main does the release publish? — ADR 0074.
//
// The newest one whose CI is green, not necessarily HEAD: a cron that fires late must not skip the
// day because a commit merged a minute ago is still being tested. Only commits since the last
// release count (older ones are already shipped). Prints the sha on stdout, and on stderr why when
// there is none. Exit 0 = sha printed · 2 = nothing green yet, a run is still going (wait) · 3 = nothing to release.

export interface Run {
  headSha: string;
  status: string;
  conclusion: string | null;
}
export type Pick = { kind: "sha"; sha: string } | { kind: "pending"; why: string } | { kind: "none"; why: string };

/** `commits` newest first, already limited to those since the last release. */
export function pickCommit(commits: string[], runs: Run[]): Pick {
  if (!commits.length) return { kind: "none", why: "no commit on main since the last release" };
  const of = (sha: string) => runs.filter((r) => r.headSha === sha);
  const green = commits.find((c) => of(c).some((r) => r.conclusion === "success"));
  if (green) return { kind: "sha", sha: green };
  const running = commits.find((c) => of(c).some((r) => r.status !== "completed"));
  if (running) return { kind: "pending", why: `no green CI yet, ${running.slice(0, 8)} is still being tested` };
  return { kind: "none", why: "no commit since the last release has a green CI" };
}

const sh = (cmd: string[]) => new TextDecoder().decode(Bun.spawnSync(cmd).stdout).trim();

if (import.meta.main) {
  const last = sh(["git", "log", "-1", "--format=%H", "--grep=^chore(release):", "origin/main"]);
  const commits = sh(["git", "rev-list", last ? `${last}..origin/main` : "origin/main"]).split("\n").filter(Boolean);
  const runs: Run[] = JSON.parse(
    sh(["gh", "run", "list", "--workflow", "ci.yml", "--branch", "main", "--limit", "100", "--json", "headSha,status,conclusion"]) || "[]",
  );
  const pick = pickCommit(commits, runs);
  if (pick.kind === "sha") console.log(pick.sha);
  else console.error(pick.why);
  process.exit(pick.kind === "sha" ? 0 : pick.kind === "pending" ? 2 : 3);
}
