// Git for one card.
//
// A card owns a branch, and herdr gives that branch its own worktree — so "the diff for this card"
// needs no path bookkeeping and no per-file scoping: it is simply everything that checkout differs
// from its fork point by. That is the whole payoff of 1 card = 1 branch = 1 workspace.
//
// WHAT WE DIFF AGAINST. `git diff <base>...HEAD` (three dots) shows only COMMITTED work, and agents
// routinely leave a session with nothing committed — that diff would read empty while the checkout
// is full of changes. So we resolve the merge base once and diff the WORKING TREE against it. That
// covers committed and uncommitted work in one view, which is what "what has the agent written" means
// on a phone. Untracked files are listed separately, since `git diff` cannot see them at all.
//
// SECURITY. This is the only place the bridge shells out — `git`, and `gh` for the one PR call.
// Two rules hold it shut:
//   - every argument is passed as an argv element, never through a shell — no `sh -c`, ever;
//   - the client-supplied `path` is validated (no leading `-`, no traversal) and always follows a
//     `--` separator, so it can never be read as a git option.
// The repo path itself is server-side (it comes from the card), never from the request.
//
// WRITES. Everything above the `── integration ──` marker only reads. Below it, three calls change
// the world: a merge, a push, and a branch delete. Each one refuses before it acts rather than
// unwinding afterwards — see `checkIntegration`, which is the gate all three share.

import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, posix, resolve, win32 } from "node:path";
import { boardBranchPrefix } from "./config.ts";
import { normalizePath, pathKey } from "./paths.ts";

import { EVENT_WINDOW, type JournalEntry } from "./db.ts";
import { formatEvent, parseEvent } from "./journal.ts";

/** Wall-clock cap on any git call. A pathological repo must not wedge the request. */
const GIT_TIMEOUT_MS = 15_000;

/**
 * A push runs the repo's `pre-push` hook, which may typecheck and run a whole test suite — this
 * repo's takes about a minute. Under the 15 s cap the bridge killed every push mid-hook.
 */
const PUSH_TIMEOUT_MS = 10 * 60_000;

/** Cap on a single file diff handed to the phone. Beyond this you want a laptop anyway. */
const MAX_DIFF_BYTES = 512 * 1024;

/** One changed file in the card's diff. */
export interface DiffFile {
  path: string;
  added: number;
  removed: number;
  /** `binary` files report no line counts; `untracked` never reached the index. */
  kind: "text" | "binary" | "untracked";
}

export interface DiffStat {
  /** The commit the diff is measured from — the merge base with the card's base ref. */
  base: string;
  files: DiffFile[];
  added: number;
  removed: number;
}

export interface GitRunner {
  (args: string[], cwd: string, stdin?: string): Promise<{ ok: boolean; stdout: string; stderr: string }>;
}

/** The real runner. Injectable so every parser below is testable without a repo on disk. */
export const runGit: GitRunner = async (args, cwd, stdin) => {
  // Git locates its directory from the ENVIRONMENT before it looks at the `cwd` below — and git
  // exports GIT_DIR to its hooks, so a bridge started under one (or any parent leaking these)
  // would run every card operation on the wrong repository. Drop the locating vars outright.
  const childEnv: Record<string, string | undefined> = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_PREFIX", "GIT_INDEX_FILE"]) delete childEnv[key];
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
    stdout: "pipe",
    stderr: "pipe",
    // A git subprocess must never wait on a credential prompt or a pager — both hang forever
    // under a service with no tty.
    //
    // LC_ALL=C because we READ these messages. git is localised, and on a French system a conflict
    // announces itself as "CONFLIT", which the merge path's `/conflict/i` silently missed — so a
    // conflict was reported as a generic git failure, with no offer to hand it to the agent. Every
    // parser here now sees the same English git the tests do.
    env: {
      ...childEnv,
      GIT_TERMINAL_PROMPT: "0",
      GIT_PAGER: "cat",
      PAGER: "cat",
      LC_ALL: "C",
      LANG: "C",
    },
  });
  const timer = setTimeout(() => proc.kill(), args[0] === "push" ? PUSH_TIMEOUT_MS : GIT_TIMEOUT_MS);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { ok: code === 0, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Parse `git worktree list --porcelain` into (path, branch) pairs.
 *
 * Records are blank-line separated; `branch` is a full ref (`refs/heads/board/x`) and is absent on a
 * detached checkout. Pure + exported: this output is how a card finds its checkout WITHOUT storing a
 * path that herdr could move under us.
 */
export function parseWorktreeList(
  stdout: string,
  platform: NodeJS.Platform = process.platform,
): { path: string; branch: string | null }[] {
  const out: { path: string; branch: string | null }[] = [];
  let current: { path: string; branch: string | null } | null = null;
  for (const line of stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current) out.push(current);
      current = { path: normalizePath(line.slice("worktree ".length).trim(), platform), branch: null };
    } else if (line.startsWith("branch ") && current) {
      current.branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//, "");
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * The checkout directory for a card's branch, or null when the branch has no worktree.
 *
 * Derived on demand rather than stored: herdr owns where worktrees live, and a stored path is a
 * stored lie the first time that changes. This is one cheap subprocess on an on-demand route — it
 * never runs on the poll loop.
 */
export async function worktreePathFor(
  repoPath: string,
  branch: string,
  git: GitRunner = runGit,
): Promise<string | null> {
  const r = await git(["worktree", "list", "--porcelain"], repoPath);
  if (!r.ok) return null;
  return parseWorktreeList(r.stdout).find((w) => w.branch === branch)?.path ?? null;
}

/**
 * Parse `git diff --numstat`. Format is `<added>\t<removed>\t<path>`, with `-` in both count
 * columns for a binary file. Pure + exported.
 *
 * Rename records (`a => b`, or the `\0`-separated `-z` form) are NOT special-cased: the path is kept
 * verbatim, which reads fine and keeps the parser honest about what git printed.
 */
export function parseNumstat(stdout: string): DiffFile[] {
  const files: DiffFile[] = [];
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const [a, r] = parts;
    const path = parts.slice(2).join("\t");
    const binary = a === "-" || r === "-";
    files.push({
      path,
      added: binary ? 0 : Number(a) || 0,
      removed: binary ? 0 : Number(r) || 0,
      kind: binary ? "binary" : "text",
    });
  }
  return files;
}

/**
 * Untracked paths from `git status --porcelain`. `git diff` is blind to these, and a brand-new file
 * is the single most common thing an agent produces — leaving them out would make the first diff of
 * most cards read "no changes". Pure + exported.
 */
export function parseUntracked(stdout: string): string[] {
  return stdout
    .split("\n")
    .filter((l) => l.startsWith("?? "))
    .map((l) => l.slice(3).trim())
    .filter(Boolean);
}

/**
 * The commit a card's work is measured from: the merge base of its base ref and HEAD, so a base
 * branch that moved on doesn't show up as the card's own changes. Falls back to the base ref itself
 * (a base that isn't an ancestor still gives a usable diff), then to HEAD (which diffs to nothing —
 * honest, and better than an error).
 */
export async function resolveBase(
  cwd: string,
  baseRef: string | null,
  git: GitRunner = runGit,
): Promise<string> {
  if (baseRef) {
    const merge = await git(["merge-base", baseRef, "HEAD"], cwd);
    if (merge.ok && merge.stdout.trim()) return merge.stdout.trim();
    const rev = await git(["rev-parse", "--verify", `${baseRef}^{commit}`], cwd);
    if (rev.ok && rev.stdout.trim()) return rev.stdout.trim();
  }
  return "HEAD";
}

/**
 * Does this branch still exist? A predecessor card's `branch` column outlives the branch itself —
 * cleanup after a merge (`deleteBranch`, below) removes the ref but never clears the card's own
 * row, since the row is also the record that the work landed. `startCard` forks a dependent card
 * from its predecessor's branch, so it needs to know before handing a deleted ref to
 * `worktree.create` as `base` — which fails immediately with `worktree_create_failed` otherwise.
 */
export async function branchExists(cwd: string, branch: string, git: GitRunner = runGit): Promise<boolean> {
  const r = await git(["rev-parse", "--verify", `${branch}^{commit}`], cwd);
  return r.ok;
}

/**
 * The board's own scratch directory — where the outgoing agent writes its handoff note. It is
 * plumbing, not the card's work, and it would otherwise sit at the top of every diff of a handed-off
 * card. Pure + exported for the test.
 */
export function isBoardPath(path: string): boolean {
  return path === ".board" || path.startsWith(".board/");
}

/** Everything the card's checkout differs from its fork point by, as a file list. */
export async function diffStat(
  cwd: string,
  baseRef: string | null,
  git: GitRunner = runGit,
): Promise<DiffStat> {
  const base = await resolveBase(cwd, baseRef, git);
  const [numstat, status] = await Promise.all([
    git(["diff", "--numstat", base], cwd),
    git(["status", "--porcelain"], cwd),
  ]);
  const files = numstat.ok ? parseNumstat(numstat.stdout).filter((f) => !isBoardPath(f.path)) : [];
  if (status.ok) {
    for (const path of parseUntracked(status.stdout)) {
      if (isBoardPath(path)) continue;
      files.push({ path, added: 0, removed: 0, kind: "untracked" });
    }
  }
  files.sort((a, b) => b.added + b.removed - (a.added + a.removed) || a.path.localeCompare(b.path));
  return {
    base,
    files,
    added: files.reduce((n, f) => n + f.added, 0),
    removed: files.reduce((n, f) => n + f.removed, 0),
  };
}

/**
 * Whether a client-supplied diff path is safe to hand to git.
 *
 * Rejects an option-looking argument (`--output=…`) even though every call site also uses `--`, and
 * rejects anything that escapes the checkout after resolution. Belt and braces on purpose: this is
 * the only string that reaches a subprocess from a request. Pure + exported. On win32 the checkout
 * may be spelled `C:/…` (git) or `C:\…` (Node), in any case: both are compared by `pathKey`.
 */
export function isSafeDiffPath(cwd: string, path: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!path || path.startsWith("-")) return false;
  if (path.includes("\0")) return false;
  const lib = platform === "win32" ? win32 : posix;
  const root = pathKey(cwd, platform);
  const full = pathKey(lib.resolve(cwd, path), platform);
  return full === root || full.startsWith(root + lib.sep);
}

/**
 * A unified diff for one file. An UNTRACKED file has nothing to diff against, so it is rendered
 * against the empty tree with `--no-index`, which produces a normal all-additions patch — the point
 * of the view is to read what the agent wrote, and "new file" is the most common case.
 */
export async function diffFile(
  cwd: string,
  baseRef: string | null,
  path: string,
  opts: { untracked?: boolean } = {},
  git: GitRunner = runGit,
): Promise<{ ok: true; diff: string; truncated: boolean } | { ok: false; error: string }> {
  if (!isSafeDiffPath(cwd, path)) return { ok: false, error: "bad path" };
  const r = opts.untracked
    ? // --no-index exits 1 when the files differ, which is the normal case here; judge it on output.
      await git(["diff", "--no-index", "--", "/dev/null", path], cwd)
    : await git(["diff", await resolveBase(cwd, baseRef, git), "--", path], cwd);
  if (!r.ok && r.stdout.trim() === "") {
    return { ok: false, error: r.stderr.trim() || "git diff failed" };
  }
  const truncated = r.stdout.length > MAX_DIFF_BYTES;
  return { ok: true, diff: truncated ? r.stdout.slice(0, MAX_DIFF_BYTES) : r.stdout, truncated };
}

/**
 * The worktree's own copy of one file, as text.
 *
 * A diff answers "what changed"; a generated report needs "what does it say", and the two part ways
 * the moment the file is a MODIFICATION rather than a new one — a patch then carries only its hunks,
 * which is half a document. So the reader reads the file, it does not un-prefix a patch.
 *
 * Same guard as {@link diffFile} and the same cap: `isSafeDiffPath` is the whole security surface
 * for a client-supplied path, and it is the only string here that comes from a request.
 */
export async function readWorktreeFile(
  cwd: string,
  path: string,
): Promise<{ ok: true; text: string; truncated: boolean } | { ok: false; error: string }> {
  if (!isSafeDiffPath(cwd, path)) return { ok: false, error: "bad path" };
  const file = Bun.file(resolve(cwd, path));
  if (!(await file.exists())) return { ok: false, error: "no such file in this worktree" };
  const truncated = file.size > MAX_DIFF_BYTES;
  return {
    ok: true,
    text: truncated ? await file.slice(0, MAX_DIFF_BYTES).text() : await file.text(),
    truncated,
  };
}

// ── The repo's documentation, read off a ref's TREE — never a checkout (the Documents page) ─────

/** One Markdown file of a ref's tree. */
export interface TreeDoc {
  path: string;
  size: number;
}

/**
 * A doc path a client may name: relative, `.md`, no `..`/`.` segment, no backslash, no NUL, no option
 * shape. It is only ever looked up in a tree (which cannot hold `..`), and always after `--` — this
 * is the belt to that brace. Pure + exported.
 */
export function isSafeDocPath(path: string, ext: RegExp = /\.md$/i): boolean {
  if (!path || path.length > 512 || !ext.test(path)) return false;
  if (path.startsWith("/") || path.startsWith("-") || /[\\\0]/.test(path)) return false;
  return path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/** `git ls-tree -r -z -l` records → regular `.md` blobs. Symlinks and submodules stay out. Pure + exported. */
export function parseDocTree(stdout: string): TreeDoc[] {
  const out: TreeDoc[] = [];
  for (const rec of stdout.split("\0")) {
    const m = /^(100644|100755) blob [0-9a-f]+ +(\d+)\t(.+)$/s.exec(rec);
    if (m && /\.md$/i.test(m[3]!)) out.push({ path: m[3]!, size: Number(m[2]) });
  }
  return out;
}

/** Every Markdown file on `ref`, or null when the ref can't be read. */
export async function docsOnRef(repoPath: string, ref: string, git: GitRunner = runGit): Promise<TreeDoc[] | null> {
  const r = await git(["ls-tree", "-r", "-z", "-l", "--full-tree", ref, "--"], repoPath);
  return r.ok ? parseDocTree(r.stdout) : null;
}

/** Where a project's custom pages live: one `<name>.html` per tab, top level only. */
export const PAGES_DIR = "docs/pages/";

/** A page name: letters, digits, `_` and `-`, no dot — so it can't climb or hide an extension. Pure. */
export const isSafePageName = (name: string): boolean => name.length <= 80 && /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(name);

/** `git ls-tree -z -l -- docs/pages/` records → the pages' names, sorted. Pure + exported. */
export function parsePageTree(stdout: string): { name: string; size: number }[] {
  const out: { name: string; size: number }[] = [];
  for (const rec of stdout.split("\0")) {
    const m = /^(?:100644|100755) blob [0-9a-f]+ +(\d+)\tdocs\/pages\/([^/]+)\.html$/s.exec(rec);
    if (m && isSafePageName(m[2]!)) out.push({ name: m[2]!, size: Number(m[1]) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The custom pages on `ref` — empty when `docs/pages/` is absent or the ref unreadable. */
export async function pagesOnRef(repoPath: string, ref: string, git: GitRunner = runGit): Promise<{ name: string; size: number }[]> {
  const r = await git(["ls-tree", "-z", "-l", "--full-tree", ref, "--", PAGES_DIR], repoPath);
  return r.ok ? parsePageTree(r.stdout) : [];
}

/** One doc's text on `ref`: its blob found by `ls-tree … -- <path>`, then `cat-file`. Null: bad path or absent. */
export async function readDocOnRef(
  repoPath: string,
  ref: string,
  path: string,
  git: GitRunner = runGit,
  ext: RegExp = /\.md$/i,
): Promise<{ text: string; truncated: boolean } | null> {
  if (!isSafeDocPath(path, ext)) return null;
  const ls = await git(["ls-tree", "-z", "-l", "--full-tree", ref, "--", path], repoPath);
  const m = ls.ok ? /^(?:100644|100755) blob ([0-9a-f]+) +(\d+)\t(.+)$/s.exec(ls.stdout.split("\0")[0] ?? "") : null;
  if (!m || m[3] !== path) return null;
  const blob = await git(["cat-file", "blob", m[1]!], repoPath);
  if (!blob.ok) return null;
  const truncated = Number(m[2]) > MAX_DIFF_BYTES;
  return { text: truncated ? blob.stdout.slice(0, MAX_DIFF_BYTES) : blob.stdout, truncated };
}

/** A matched line of {@link grepDocsOnRef}. */
export interface DocLine {
  path: string;
  line: number;
  text: string;
}

/**
 * `git grep` over the `.md` files of `ref`'s tree. `-n` mode: every matching line (`ref:path\0n\0text`);
 * `-l` mode: the paths only. The pattern is the operand of `-e`, so it is never read as an option.
 */
export async function grepDocsOnRef(
  repoPath: string,
  ref: string,
  pattern: string,
  /** `lines`: a regex, every matching line. `paths`: a literal, case-insensitive, the files only. */
  mode: "lines" | "paths",
  git: GitRunner = runGit,
): Promise<DocLine[]> {
  const flags = mode === "lines" ? ["-n", "-E"] : ["-l", "-i", "-F"];
  const r = await git(["grep", "-I", "-z", ...flags, "-e", pattern, ref, "--", "*.md"], repoPath);
  // Exit 1 is "no match", not a failure — both read as nothing found.
  if (!r.ok) return [];
  const prefix = `${ref}:`;
  const strip = (p: string) => (p.startsWith(prefix) ? p.slice(prefix.length) : p);
  if (mode === "paths") return r.stdout.split("\0").filter(Boolean).map((p) => ({ path: strip(p), line: 0, text: "" }));
  const out: DocLine[] = [];
  for (const row of r.stdout.split("\n")) {
    const [p, n, ...rest] = row.split("\0");
    if (p && n) out.push({ path: strip(p), line: Number(n), text: rest.join("\0") });
  }
  return out;
}

/**
 * A one-screen `--stat` summary of a {@link DiffStat}, as text — the copilot's review input (both
 * {@link cardDiffSummary} and {@link cwdDiffSummary} format through this one place). Pure + exported.
 */
export function formatDiffStat(stat: DiffStat): string {
  if (stat.files.length === 0) return "(no changes)";
  const lines = stat.files
    .slice(0, 100)
    .map((f) => `${f.path} | ${f.kind === "text" ? `+${f.added} -${f.removed}` : f.kind}`);
  if (stat.files.length > 100) lines.push(`… and ${stat.files.length - 100} more files`);
  lines.push(`${stat.files.length} files changed, ${stat.added} insertions(+), ${stat.removed} deletions(-)`);
  return lines.join("\n");
}

/**
 * The same stat as ONE push-body line — `3 files, +180 -12`. Null when nothing changed, so the
 * notification body's cascade (notify-subtitle.ts §3.3) falls through to nothing rather than
 * announcing an empty diff. Pure + exported; deliberately not {@link formatDiffStat}'s per-file
 * listing, which is a prompt's worth of text and a lock screen's worth of nothing.
 */
export function diffStatLine(stat: DiffStat): string | null {
  const n = stat.files.length;
  if (n === 0) return null;
  return `${n} file${n === 1 ? "" : "s"}, +${stat.added} -${stat.removed}`;
}

/**
 * A card's diff, measured in its worktree against its base ref. Null when the card has no branch or
 * no worktree on disk — there is nothing to measure, which is not the same as measuring zero.
 *
 * Explicitly NOT the full patch: every consumer wants the stat, and the full diff would burn the
 * quota the copilot is meant to be careful with.
 */
export async function cardDiffStat(
  db: { getCard(id: string): { repoPath: string | null; branch: string | null; baseRef: string | null } | null },
  cardId: string,
): Promise<DiffStat | null> {
  const card = db.getCard(cardId);
  if (!card?.repoPath || !card.branch) return null;
  const cwd = await worktreePathFor(card.repoPath, card.branch);
  if (!cwd) return null;
  return diffStat(cwd, await baseOf(card));
}

/**
 * The card's `--stat` as recorded when its work LANDED — the newest `card.merged` or `card.cleaned_up`
 * that carries one (integrate.ts `landingStat`). Null when none does.
 *
 * Past those two gestures the stat stops being measurable: a merge puts the branch inside its base, so
 * the diff reads zero, and a cleanup removes the checkout and the branch. Yet that is exactly when a
 * review gets asked for again — the agent forgot to commit a file, the verdict said `partial`, the file
 * was committed and the card filed — and this is the only place the work can still be read.
 */
// ponytail: reads the card's newest EVENT_WINDOW journal entries; a landing is near the end of a card's life.
export function landedStat(
  db: { listEvents(cardId: string, limit?: number): { type: string; payload: unknown }[] },
  cardId: string,
): string | null {
  for (const e of db.listEvents(cardId, EVENT_WINDOW)) {
    if (e.type !== "card.merged" && e.type !== "card.cleaned_up") continue;
    const stat = (e.payload as { stat?: unknown } | null)?.stat;
    if (typeof stat === "string") return stat;
  }
  return null;
}

/**
 * That stat as the copilot's review input. The worktree first; when it shows nothing — gone, or merged
 * and so reading zero — the stat recorded when the work landed ({@link landedStat}). A plain sentence
 * when there is neither, so the prompt never contains an empty section.
 */
export async function cardDiffSummary(
  db: {
    getCard(id: string): { repoPath: string | null; branch: string | null; baseRef: string | null } | null;
    listEvents(cardId: string, limit?: number): { type: string; payload: unknown }[];
  },
  cardId: string,
): Promise<string> {
  const stat = await cardDiffStat(db, cardId);
  if (stat?.files.length) return formatDiffStat(stat);
  return landedStat(db, cardId) ?? (stat ? formatDiffStat(stat) : "(no worktree for this card)");
}

// ── integration ───────────────────────────────────────────────────────────────
//
// Where a card's branch stands against the branch it forked from, and the three writes that end it.
// Nothing here ever runs on its own: every one of them is a tap, on a card the operator has already
// decided is finished.

/** Where a card's branch stands relative to its base. */
export interface Integration {
  /** The branch the card owns. */
  branch: string;
  /** What it would be merged into — the card's base ({@link baseOf}). */
  base: string;
  /** Commits on the branch that the base doesn't have. 0 means "nothing left to integrate". */
  ahead: number;
  /** Commits the base has that the branch doesn't. Only informative — a merge handles them. */
  behind: number;
  /** Uncommitted work in the MAIN checkout. A merge into a dirty tree is refused. */
  baseDirty: boolean;
  /**
   * Uncommitted work in the CARD's checkout.
   *
   * The loudest thing on this screen when it is true: the card's diff view shows working-tree
   * changes, so a card can look full of work while `ahead` is 0 — merging then integrates nothing,
   * and cleaning up afterwards would delete it.
   */
  branchDirty: boolean;
  /** The base branch is checked out in the main worktree, which a merge requires. */
  baseCheckedOut: boolean;
  /**
   * Every commit on this branch is also on its upstream — it has been pushed, so nothing here is
   * unrecoverable even once the checkout and the local branch are gone. False when the branch has no
   * upstream at all, which is where every branch starts.
   */
  pushed: boolean;
}

/**
 * Does `git status --porcelain` show work worth protecting?
 *
 * `.board/` is excluded for the same reason it is excluded from every diff (`isBoardPath`): it holds
 * the handoff and wrapup notes this bridge writes, so it is nearly always "untracked" in a card's
 * checkout. Counting it as work would refuse the cleanup of every finished card, forever — found
 * exactly that way, against a real worktree whose only change was `?? .board/`.
 *
 * Pure + exported. Handles the rename form (`R  old -> new`) by looking at the destination, which is
 * the path that would actually be lost.
 */
export function hasRealChanges(stdout: string): boolean {
  return stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .some((line) => {
      const path = line.slice(2).trim();
      const arrow = path.lastIndexOf(" -> ");
      const target = (arrow === -1 ? path : path.slice(arrow + 4)).replace(/^"|"$/g, "");
      return target !== "" && !isBoardPath(target);
    });
}

/** What the board asks git to ignore, and the line that says why it is there. */
const EXCLUDE_PATTERN = ".board/";
const EXCLUDE_NOTE =
  "# Collie Board — handoff and wrapup notes it writes into card worktrees. Local only.";

/**
 * Teach this repository to ignore `.board/`, via `.git/info/exclude`.
 *
 * NOT the project's `.gitignore`, and not a commit. The notes belong to the board, not to the code:
 * committing them would carry them into the base branch on the first merge and make two cards that
 * both handed off conflict over a file that has nothing to do with either. And `.gitignore` is a
 * versioned file shared with everyone who clones — the board writes into repositories that have
 * never heard of it. `info/exclude` is git's own answer to exactly this: local, unversioned, one
 * line, and shared by every worktree of the repo (hence `--git-common-dir`, not `--git-dir`).
 *
 * Idempotent, and quiet on failure: a repo we cannot write to still works, it just keeps showing
 * `?? .board/`. Returns whether it actually added the line.
 */
export async function ensureBoardExcluded(repoPath: string, git: GitRunner = runGit): Promise<boolean> {
  // One try around everything, including the subprocess: this is fire-and-forget from `startCard`,
  // and NOTHING here is worth failing a start over — a repo we cannot write to simply keeps showing
  // `?? .board/`, which is where we were before.
  try {
    const dir = await git(["rev-parse", "--git-common-dir"], repoPath);
    if (!dir.ok || !dir.stdout.trim()) return false;
    // `--git-common-dir` answers relative to the repo when it can (".git"), absolute otherwise.
    const path = join(resolve(repoPath, dir.stdout.trim()), "info", "exclude");
    const file = Bun.file(path);
    const current = (await file.exists()) ? await file.text() : "";
    if (current.split("\n").some((l) => l.trim() === EXCLUDE_PATTERN)) return false;
    const prefix = current === "" || current.endsWith("\n") ? "" : "\n";
    await Bun.write(path, `${current}${prefix}${EXCLUDE_NOTE}\n${EXCLUDE_PATTERN}\n`);
    return true;
  } catch {
    return false;
  }
}

/** The main checkout's current branch, or null when detached / not a repo. */
export async function currentBranch(repoPath: string, git: GitRunner = runGit): Promise<string | null> {
  const r = await git(["rev-parse", "--abbrev-ref", "HEAD"], repoPath);
  const name = r.stdout.trim();
  return r.ok && name && name !== "HEAD" ? name : null;
}

/**
 * A repo's DECLARED default branch: `origin/HEAD`, else a local `main`/`master`. Never the branch that
 * happens to be checked out — after a single card that is a `board/…` branch, and forking the next card
 * off it would silently chain unrelated work. Undefined when the repo declares none.
 */
async function declaredDefaultBranchOf(root: string, git: GitRunner): Promise<string | undefined> {
  const refs = filesRefStore(root);
  let declared: string;
  if (refs) {
    declared = refs.originHead() ?? "";
  } else {
    const remote = await git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], root);
    declared = remote.ok ? remote.stdout.trim().replace(/^origin\//, "") : "";
  }
  // An origin/HEAD on a board branch is a previous card's work, not a default: main/master come next.
  const prefix = boardBranchPrefix();
  if (declared && !(prefix && declared.startsWith(prefix))) return declared;
  for (const candidate of ["main", "master"]) {
    if (refs) {
      if (refs.hasBranch(candidate)) return candidate;
      continue;
    }
    const verify = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${candidate}`], root);
    if (verify.ok && verify.stdout.trim()) return candidate;
  }
  return undefined;
}

/**
 * The repo's refs read straight from disk — each `git` spawned costs the event loop ≈ 4 ms synchronously,
 * and « Nouvelle carte » asks this of every repo (docs/dev/mesure-p13-p14.md). Only for the plain
 * `files` ref backend; null (→ ask `git`) for anything else: no `.git`, a bare repo, reftable, an
 * unreadable layout.
 */
function filesRefStore(root: string): { originHead(): string | undefined; hasBranch(name: string): boolean } | null {
  try {
    let gitDir = join(root, ".git");
    if (!statSync(gitDir).isDirectory()) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(readFileSync(gitDir, "utf8"))?.[1]?.trim();
      if (!pointer) return null;
      gitDir = resolve(root, pointer);
    }
    // A linked worktree keeps its refs in the main repo's directory.
    const commonFile = join(gitDir, "commondir");
    const common = existsSync(commonFile) ? resolve(gitDir, readFileSync(commonFile, "utf8").trim()) : gitDir;
    if (existsSync(join(common, "reftable")) || !existsSync(join(common, "refs"))) return null;
    const loose = (ref: string): string | undefined => {
      try {
        return readFileSync(join(common, ref), "utf8").trim();
      } catch {
        return undefined;
      }
    };
    let packed: string | undefined;
    return {
      // A symbolic ref is never packed: no loose file means no origin/HEAD.
      originHead: () => /^ref: refs\/remotes\/origin\/(.+)$/.exec(loose("refs/remotes/origin/HEAD") ?? "")?.[1],
      hasBranch: (name) => {
        const ref = `refs/heads/${name}`;
        if (/^[0-9a-f]{40,64}$/.test(loose(ref) ?? "")) return true;
        packed ??= loose("packed-refs") ?? "";
        return packed.split("\n").some((line) => line.endsWith(` ${ref}`) && /^[0-9a-f]{40,64} /.test(line));
      },
    };
  } catch {
    return null;
  }
}

/**
 * A repo's default branch as the repo PICKER pre-fills it: the declared one, else the current branch
 * for a repo with no remote and no `main`/`master`. A suggestion the operator sees and can edit before
 * the card is filed — {@link baseOf} never takes this last-resort fallback.
 */
export async function defaultBranchOf(root: string, git: GitRunner = runGit): Promise<string | undefined> {
  return (await declaredDefaultBranchOf(root, git)) ?? (await currentBranch(root, git)) ?? undefined;
}

/**
 * THE base of a card: the one answer every diff, integration check, fork and review reads. Its
 * `baseRef` — filled at creation (`withDefaultBaseRef`) and back-filled once for older rows
 * ({@link backfillBaseRefs}) — else its repo's DECLARED default branch. Never the main checkout's
 * current branch and never a `board/…` branch as a fallback: that is a previous card's work. Null
 * without a repo, or for a repo that declares no default — no answer rather than a guess.
 */
export async function baseOf(
  card: { repoPath: string | null; baseRef: string | null },
  git: GitRunner = runGit,
): Promise<string | null> {
  const own = card.baseRef?.trim();
  if (own) return own;
  if (!card.repoPath) return null;
  return (await declaredDefaultBranchOf(card.repoPath, git).catch(() => undefined)) ?? null;
}

/**
 * The one-time migration of cards filed before every card got a `baseRef`: each NULL row with a repo
 * takes that repo's default branch ({@link baseOf}). A repo that declares none, or is gone, is skipped
 * — never filled with whatever branch its checkout is on. Idempotent — a later boot finds nothing to
 * fill. Returns how many rows it filled.
 */
export async function backfillBaseRefs(
  db: {
    listCards(opts: { includeArchived?: boolean }): { id: string; repoPath: string | null; baseRef: string | null }[];
    fillBaseRef(id: string, baseRef: string): void;
  },
  git: GitRunner = runGit,
): Promise<number> {
  const perRepo = new Map<string, Promise<string | null>>();
  let filled = 0;
  for (const card of db.listCards({ includeArchived: true })) {
    if (card.baseRef?.trim() || !card.repoPath) continue;
    if (!perRepo.has(card.repoPath)) perRepo.set(card.repoPath, baseOf({ repoPath: card.repoPath, baseRef: null }, git));
    const base = await perRepo.get(card.repoPath)!;
    if (!base) continue;
    db.fillBaseRef(card.id, base);
    filled++;
  }
  return filled;
}

/**
 * Parse `git rev-list --count --left-right <base>...<branch>`, whose output is `<behind>\t<ahead>`.
 * Pure + exported: getting these two the wrong way round would offer to merge nothing, or refuse a
 * cleanup that is perfectly safe.
 */
export function parseLeftRight(stdout: string): { behind: number; ahead: number } | null {
  const m = /^(\d+)\s+(\d+)$/.exec(stdout.trim());
  return m ? { behind: Number(m[1]), ahead: Number(m[2]) } : null;
}

/**
 * Where a card's branch stands. Read-only, and every failure degrades to "nothing to say" rather
 * than to an error: this rides the card view, and a repo that has moved under us must not turn the
 * card screen into a stack trace.
 */
export async function integrationOf(
  repoPath: string,
  branch: string,
  /** The card's base, from {@link baseOf}. */
  base: string | null,
  git: GitRunner = runGit,
): Promise<Integration | null> {
  if (!base || base === branch) return null;
  const head = await currentBranch(repoPath, git);

  const counts = await git(["rev-list", "--count", "--left-right", `${base}...${branch}`], repoPath);
  const parsed = counts.ok ? parseLeftRight(counts.stdout) : null;
  if (!parsed) return null;

  const [baseStatus, checkout, unpushed] = await Promise.all([
    git(["status", "--porcelain"], repoPath),
    worktreePathFor(repoPath, branch, git),
    // Fails outright when the branch has no upstream, which is the answer we want: nothing pushed.
    git(["rev-list", "--count", `${branch}@{upstream}..${branch}`], repoPath),
  ]);
  const branchStatus = checkout ? await git(["status", "--porcelain"], checkout) : null;

  return {
    branch,
    base,
    ahead: parsed.ahead,
    behind: parsed.behind,
    baseDirty: baseStatus.ok && hasRealChanges(baseStatus.stdout),
    branchDirty: (branchStatus?.ok && hasRealChanges(branchStatus.stdout)) ?? false,
    baseCheckedOut: head === base,
    pushed: unpushed.ok && unpushed.stdout.trim() === "0",
  };
}

export type IntegrationRefusal =
  | "no-branch"
  | "nothing-to-merge"
  | "branch-dirty"
  | "base-not-checked-out"
  | "not-merged";

/**
 * The shared gate. Every write below asks this first, and a refusal is a SENTENCE the card screen
 * shows — not an exception, and never something the operator discovers by finding their repository
 * in a state they didn't ask for.
 */
export function refusalFor(
  state: Integration | null,
  action: "merge" | "pr" | "cleanup",
): IntegrationRefusal | null {
  if (!state) return "no-branch";
  if (action === "merge") {
    if (state.ahead === 0) return "nothing-to-merge";
    if (state.branchDirty) return "branch-dirty";
    if (!state.baseCheckedOut) return "base-not-checked-out";
    // `baseDirty` is deliberately NOT a refusal, though it looks like one should be. Measured: git
    // merges happily over uncommitted changes it does not touch — which is the common case, since
    // the card worked in a different part of the tree — and preserves them. When the merge WOULD
    // overwrite them it refuses by itself, before changing anything, and names the files. It knows
    // the exact intersection; we would only be guessing at it, and guessing conservatively here
    // means refusing most merges for a collision that isn't there.
    return null;
  }
  if (action === "pr") {
    if (state.ahead === 0) return "nothing-to-merge";
    if (state.branchDirty) return "branch-dirty";
    return null;
  }
  // Cleanup deletes a checkout and a branch. `ahead > 0` means the base does not have these commits
  // — but "the base" is not the only place they can live: a pushed branch has them on its upstream,
  // which is exactly what the PR gesture leaves behind, and deleting a checkout of work that is
  // already on the remote loses nothing. That is also the rule `git branch -d` enforces one step
  // later (merged into HEAD *or its upstream*), so the two locks on this door now agree. A dirty
  // checkout stays a refusal either way: uncommitted work is on no remote.
  if (state.ahead > 0 && !state.pushed) return "not-merged";
  if (state.branchDirty) return "branch-dirty";
  return null;
}

/** Every refusal, as the sentence the phone shows. Pure + exported so the wording is reviewable. */
export function refusalMessage(reason: IntegrationRefusal, state: Integration | null): string {
  switch (reason) {
    case "no-branch":
      return "this card has no branch to integrate";
    case "nothing-to-merge":
      return `nothing to merge — ${state?.base ?? "the base"} already has every commit on this branch`;
    case "branch-dirty":
      return "the card's checkout has uncommitted work — commit it from the agent's pane first, or it will not be integrated";
    case "base-not-checked-out":
      return `the repository is not on ${state?.base ?? "the base"} right now — switch to it first, so a merge never moves the branch you are working on`;
    case "not-merged":
      return `${state?.ahead ?? "some"} commit(s) are on this branch and nowhere else — merge or open a PR before cleaning up`;
  }
}

/**
 * Merge the card's branch into its base, in the MAIN checkout.
 *
 * `--no-ff` on purpose: a card is a unit of work, and a merge commit is the only thing that says so
 * afterwards. On conflict it aborts immediately and reports git's own message — the operator is on a
 * phone and cannot resolve anything, so leaving a half-merged tree behind would be the worst
 * possible outcome of a tap.
 */
export async function mergeIntoBase(
  repoPath: string,
  branch: string,
  git: GitRunner = runGit,
): Promise<
  | { ok: true; stdout: string }
  | { ok: false; error: string; kind: "conflict" | "would-overwrite" | "other" }
> {
  const r = await git(["merge", "--no-ff", "--no-edit", "--", branch], repoPath);
  if (r.ok) return { ok: true, stdout: r.stdout.trim() };
  const out = `${r.stdout}\n${r.stderr}`;
  // Three outcomes, because each has a different next step and only the middle one is ours to fix:
  //   conflict        — the branch and the base disagree. The agent can settle it on its branch.
  //   would-overwrite — the merge collides with UNCOMMITTED work in the base. Only the person who
  //                     wrote it can decide what happens to it; git stopped before touching a byte.
  //   other           — anything else, reported verbatim.
  const kind = /conflict/i.test(out)
    ? "conflict"
    : /would be overwritten|Please commit your changes or stash/i.test(out)
      ? "would-overwrite"
      : "other";
  // Only a conflict leaves a merge in progress; the other two failed before starting. Harmless
  // either way — `merge --abort` on a repo with no merge in flight is a no-op.
  await git(["merge", "--abort"], repoPath);
  return { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 5).join("\n"), kind };
}

/**
 * Where to run the push: the branch's own worktree, so the pre-push hook judges what is pushed and
 * not whatever the main checkout has (a red local main blocked the very card that fixes it). The
 * repo itself when the worktree is gone — the previous behaviour.
 */
export async function pushDir(
  repoPath: string,
  branch: string,
  git: GitRunner = runGit,
  exists: (p: string) => boolean = existsSync,
): Promise<string> {
  const wt = await worktreePathFor(repoPath, branch, git);
  return wt && exists(wt) ? wt : repoPath;
}

/**
 * GitHub refuses now and then with « ! [remote rejected] a -> a (failed) » and no rule named: a
 * passing outage. A refusal that names a rule (protected branch, hook declined, GH013…) carries a
 * reason in parentheses other than the bare « failed », or a « remote: » line — those stay refusals.
 */
export function isTransientPushRefusal(output: string): boolean {
  if (/^remote: /m.test(output)) return false;
  return /! \[remote rejected\][^\n]*\(failed\)\s*$/m.test(output);
}

export const PUSH_RETRY_DELAY_MS = 5000;

/** Every push goes through here: a transient refusal is retried ONCE after a few seconds. */
export async function gitPush(
  git: GitRunner,
  args: string[],
  cwd: string,
  sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
): ReturnType<GitRunner> {
  const r = await git(["push", ...args], cwd);
  if (r.ok || !isTransientPushRefusal(`${r.stderr}\n${r.stdout}`)) return r;
  await sleep(PUSH_RETRY_DELAY_MS);
  return git(["push", ...args], cwd);
}

/** Push the card's branch and set its upstream. Needed before a PR can reference it. */
export async function pushBranch(
  repoPath: string,
  branch: string,
  git: GitRunner = runGit,
  exists: (p: string) => boolean = existsSync,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await gitPush(git, ["--set-upstream", "origin", branch], await pushDir(repoPath, branch, git, exists));
  return r.ok ? { ok: true } : { ok: false, error: tailOf(r.stderr || r.stdout) || "git push failed" };
}

/**
 * The END of a refused push's output, plus its first line. A pre-push hook prints its progress first
 * and its verdict last — the head alone showed "typecheck…" and hid the error every time.
 */
export function tailOf(output: string, maxLines = 40, maxChars = 4000): string {
  const lines = output.trim().split("\n");
  if (lines.length <= maxLines && output.trim().length <= maxChars) return output.trim();
  const first = lines[0]!;
  let tail = lines.slice(Math.max(1, lines.length - maxLines)).join("\n");
  if (tail.length > maxChars) tail = tail.slice(-maxChars);
  return `${first}\n…\n${tail}`;
}

/** Bring `origin/<base>` up to date — it is what a PR is compared with, not the local base. */
export async function fetchBase(
  repoPath: string,
  base: string,
  git: GitRunner = runGit,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await git(["fetch", "origin", "--", base], repoPath);
  return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 4).join("\n") };
}

/** The repo has an `origin` to push to. Without one a local merge is the whole landing. */
export async function hasOrigin(repoPath: string, git: GitRunner = runGit): Promise<boolean> {
  return (await git(["remote", "get-url", "origin"], repoPath)).ok;
}

/** `origin`'s URL as configured, or null (no remote, no repo there). Raw: `normalizeRemote` strips it. */
export async function originUrl(repoPath: string, git: GitRunner = runGit): Promise<string | null> {
  const r = await git(["remote", "get-url", "origin"], repoPath).catch(() => null);
  return r?.ok ? r.stdout.trim() || null : null;
}

/**
 * An origin URL reduced to `host/owner/repo`, lowercase: what two clones of one repo share whatever
 * their protocol — scp-like ssh, ssh://, https — and with no user or token in it. Null for a local path.
 */
export function normalizeRemote(raw: string | null): string | null {
  const s = raw?.trim() ?? "";
  let host: string;
  let path: string;
  const scp = /^(?:[^@/]+@)?([^:/\\]+):(?!\/)([^\\]+)$/.exec(s);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    [, host, path] = scp as unknown as [string, string, string];
    if (host.length === 1) return null; // `C:repo` is a Windows drive, not a host
  } else {
    try {
      const u = new URL(s);
      if (u.protocol === "file:" || !u.hostname) return null;
      host = u.hostname;
      path = u.pathname;
    } catch {
      return null;
    }
  }
  path = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  return path ? `${host}/${path}`.toLowerCase() : null;
}

/**
 * How many commits `origin/<ref>` has that the local `<ref>` lacks, freshly fetched. Null when origin
 * has no such branch (a card branch never pushed) or cannot be asked. A rebase pushed from elsewhere
 * reads here: merging the local branch then would land the version from before it.
 */
export async function originOnly(repoPath: string, ref: string, git: GitRunner = runGit): Promise<number | null> {
  if (!(await fetchBase(repoPath, ref, git)).ok) return null;
  const r = await git(["rev-list", "--count", `refs/heads/${ref}..refs/remotes/origin/${ref}`], repoPath);
  return r.ok ? Number(r.stdout.trim()) : null;
}

/**
 * Push the base a merge just landed on. Refused (hook, race, offline), the merge commit is undone —
 * `reset --keep` stops rather than lose uncommitted work — so the base matches origin again and the
 * card, still open, can be tapped again. `undone: false` says the merge is still there, unpushed.
 */
export async function pushMergedBase(
  repoPath: string,
  base: string,
  git: GitRunner = runGit,
): Promise<{ ok: true } | { ok: false; error: string; undone: boolean }> {
  const r = await gitPush(git, ["origin", `refs/heads/${base}:refs/heads/${base}`], repoPath);
  if (r.ok) return { ok: true };
  const undone = (await git(["reset", "--keep", "HEAD^1"], repoPath)).ok;
  return { ok: false, error: tailOf(r.stderr || r.stdout) || "git push failed", undone };
}

/**
 * Give a cleaned-up card its branch back, from `origin` (ADR 0014). A no-op when the branch is still
 * here — a card filed with `keepWorktree` never lost it. `--track`, so the branch reads as pushed
 * again and the cleanup that follows the next PR tap is allowed, exactly as the first time.
 */
export async function restoreBranch(
  repoPath: string,
  branch: string,
  git: GitRunner = runGit,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!branch || branch.startsWith("-")) return { ok: false, error: `not a branch name: ${branch}` };
  if (await branchExists(repoPath, branch, git)) return { ok: true };
  const fetched = await fetchBase(repoPath, branch, git);
  if (!fetched.ok) return fetched;
  const r = await git(["branch", "--track", "--", branch, `origin/${branch}`], repoPath);
  return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n")[0] ?? "branch restore failed" };
}

/**
 * Bring the base a new card forks from level with `origin`, before the branch is cut.
 *
 * Cards merge through PRs on the remote, and nothing else moves the LOCAL base — so without this
 * every card started behind the last one that landed. But the local base is not simply stale either:
 * the merge path and a hand commit put work there that `origin` lacks. So neither side wins by
 * default, the more complete one does:
 *   - origin has everything local has → fast-forward the local base (the card forks from it, and
 *     its `baseRef` stays a local branch, which every diff and merge here is measured against);
 *   - local has everything origin has → nothing to do;
 *   - both have their own commits → refused, naming both counts. Picking either drops the other.
 *
 * Nothing to do for a branch that already exists (a relaunch — its base was chosen long ago), for a
 * base that is not a local branch (a sha, a tag, `origin/x`), or when `origin` cannot be asked:
 * offline or no remote degrades to forking from the local base, as before, with a note that says so.
 */
export async function syncBaseWithOrigin(
  repoPath: string,
  /** The card's base, from {@link baseOf}. */
  base: string | null,
  branch: string,
  git: GitRunner = runGit,
): Promise<{ ok: true; note: string | null } | { ok: false; error: string }> {
  try {
    if (!base || base.startsWith("-") || (await branchExists(repoPath, branch, git))) return { ok: true, note: null };
    const local = `refs/heads/${base}`;
    const remote = `refs/remotes/origin/${base}`;
    const localSha = await git(["rev-parse", "--verify", "--quiet", local], repoPath);
    if (!localSha.ok) return { ok: true, note: null };

    const fetched = await fetchBase(repoPath, base, git);
    if (!fetched.ok) return { ok: true, note: `not compared with origin/${base}: ${fetched.error}` };
    const counts = await git(["rev-list", "--count", "--left-right", `${local}...${remote}`], repoPath);
    const split = counts.ok ? parseLeftRight(counts.stdout) : null;
    if (!split) return { ok: true, note: null };
    // Left of the three dots is the local base, right is origin's.
    const { behind: localOnly, ahead: remoteOnly } = split;
    if (remoteOnly === 0) return { ok: true, note: null };
    if (localOnly > 0) {
      return {
        ok: false,
        error: `${base} and origin/${base} have diverged — ${localOnly} commit(s) only here, ${remoteOnly} only on origin. Reconcile ${base} (pull, then push) before starting a card, or it would start without one side.`,
      };
    }

    // Checked out somewhere → move it there, so that checkout's files follow; git refuses, before
    // touching anything, a fast-forward that would overwrite uncommitted work. Checked out nowhere →
    // move the ref alone, and only if it still points where we measured it.
    const checkout = await worktreePathFor(repoPath, base, git);
    const ff = checkout
      ? await git(["merge", "--ff-only", "--quiet", remote], checkout)
      : await git(["update-ref", local, remote, localSha.stdout.trim()], repoPath);
    if (!ff.ok) {
      const why = (ff.stderr || ff.stdout).trim().split("\n").slice(0, 4).join("\n");
      return { ok: false, error: `${base} is ${remoteOnly} commit(s) behind origin/${base} and could not be fast-forwarded: ${why}` };
    }
    return { ok: true, note: `fast-forwarded ${base} to origin/${base} (+${remoteOnly})` };
  } catch {
    // git could not even be spawned (the repo path is gone): the start fails further on, and says why.
    return { ok: true, note: null };
  }
}

/**
 * Read `git merge-tree --write-tree --name-only`: `[]` when clean, the conflicted files otherwise,
 * null when it is not a merge answer at all.
 *
 * Clean exits 0 with the tree oid alone. A conflict exits 1 with the oid, one file per line, a blank
 * line, then git's messages. An unknown ref ALSO exits 1 — with nothing on stdout — so the exit code
 * alone cannot tell a conflict from a failure; the oid on the first line does.
 */
export function parseMergeTree(ok: boolean, stdout: string): string[] | null {
  const [oid, ...files] = (stdout.split("\n\n")[0] ?? "").trim().split("\n");
  if (!/^[0-9a-f]{40,64}$/.test(oid ?? "")) return null;
  if (ok) return [];
  return files.length ? files : null;
}

/**
 * Would merging `branch` onto `onto` conflict? The merge happens in memory — no checkout, no index —
 * so the PR gesture learns what GitHub will say before anything is pushed (ADR 0014).
 */
export async function mergeConflicts(
  repoPath: string,
  onto: string,
  branch: string,
  git: GitRunner = runGit,
): Promise<{ ok: true; files: string[] } | { ok: false; error: string }> {
  const r = await git(["merge-tree", "--write-tree", "--name-only", "--", onto, branch], repoPath);
  const files = parseMergeTree(r.ok, r.stdout);
  if (files) return { ok: true, files };
  return { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 4).join("\n") || "git merge-tree failed" };
}

/** Whether `ancestor` is already in `ref`'s history (`merge-base --is-ancestor`). False when git cannot say. */
export async function isAncestor(repoPath: string, ancestor: string, ref: string, git: GitRunner = runGit): Promise<boolean> {
  return (await git(["merge-base", "--is-ancestor", "--", ancestor, ref], repoPath)).ok;
}

/**
 * Delete the card's branch, with `-d` rather than `-D`.
 *
 * The lowercase flag refuses a branch that is merged into neither HEAD nor its upstream — the same
 * rule `refusalFor` applies one step earlier, and the one lock on that door that git enforces rather
 * than us.
 */
export async function deleteBranch(
  repoPath: string,
  branch: string,
  git: GitRunner = runGit,
  /** `true` only on discard, where throwing the commits away IS the request. */
  force = false,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await git(["branch", force ? "-D" : "-d", "--", branch], repoPath);
  return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n")[0] ?? "branch delete failed" };
}

/**
 * Remove a worktree checkout through git rather than through herdr.
 *
 * The fallback for a checkout herdr has no workspace for — a bridge restart, a workspace closed by
 * hand, a worktree that outlived the session that made it. Without it those are unreachable from the
 * phone forever: `git branch -d` refuses while a worktree holds the branch, and nothing else in the
 * app removes one. `--force` because a discard has already accepted losing what is in there.
 */
export async function removeWorktreeAt(
  repoPath: string,
  checkout: string,
  git: GitRunner = runGit,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await git(["worktree", "remove", "--force", "--", checkout], repoPath);
  return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n")[0] ?? "worktree remove failed" };
}

/**
 * Where the bridge puts a checkout it makes itself (herdr-core has no worktrees, ADR 0052): herdr's own
 * layout, `~/.herdr/worktrees/<repo>/<branch, / → ->`, so both engines find the same directory.
 */
export function worktreeDirFor(repoPath: string, branch: string, home = homedir()): string {
  return join(home, ".herdr", "worktrees", basename(normalizePath(repoPath)), branch.replaceAll("/", "-"));
}

/**
 * `git worktree add`: `branch` checked out when it exists, else cut from `base`. Fails when the
 * directory exists — the relaunch case, which opens the checkout instead (see `startCard`).
 */
export async function addWorktreeAt(
  repoPath: string,
  checkout: string,
  branch: string,
  base: string | null,
  git: GitRunner = runGit,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!branch || branch.startsWith("-") || base?.startsWith("-")) return { ok: false, error: `not a branch name: ${branch}` };
  const args = base && !(await branchExists(repoPath, branch, git))
    ? ["worktree", "add", "-b", branch, "--", checkout, base]
    : ["worktree", "add", "--", checkout, branch];
  const r = await git(args, repoPath);
  return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n")[0] ?? "worktree add failed" };
}

/** The real `gh` runner. Same rules as {@link runGit}: argv only, hard timeout, no tty. */
export const runGh: GitRunner = async (args, cwd) => {
  const proc = Bun.spawn(["gh", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", GH_PAGER: "cat" },
  });
  const timer = setTimeout(() => proc.kill(), GIT_TIMEOUT_MS);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { ok: code === 0, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
};

/** The PR url in `gh pr create`'s output, or null. It prints the url on its own line. Pure. */
export function parsePrUrl(stdout: string): string | null {
  const m = /https:\/\/\S*\/pull\/\d+/.exec(stdout);
  return m ? m[0] : null;
}

/**
 * Open a pull request for the card's branch. Assumes {@link pushBranch} has run.
 *
 * An EXISTING pr is a success, not an error: `gh` refuses to create a second one and says so, and
 * "there is already a PR for this branch" is exactly the outcome the operator wanted.
 */
export async function createPr(
  repoPath: string,
  input: { branch: string; base: string; title: string; body: string },
  gh: GitRunner = runGh,
): Promise<{ ok: true; url: string | null; existed: boolean } | { ok: false; error: string }> {
  const r = await gh(
    [
      "pr",
      "create",
      "--base",
      input.base,
      "--head",
      input.branch,
      "--title",
      input.title,
      "--body",
      input.body,
    ],
    repoPath,
  );
  if (r.ok) return { ok: true, url: parsePrUrl(r.stdout), existed: false };
  const message = (r.stderr || r.stdout).trim();
  if (/already exists/i.test(message)) {
    const existing = await gh(["pr", "view", input.branch, "--json", "url", "--jq", ".url"], repoPath);
    return { ok: true, url: existing.ok ? existing.stdout.trim() || null : null, existed: true };
  }
  return { ok: false, error: message.split("\n").slice(0, 4).join("\n") };
}

/** How a run's PR merges once GitHub says it may. A constant until something asks to choose. */
export const AUTO_MERGE_STRATEGY = "--squash";

export const MERGE_MODES = ["squash", "merge", "rebase"] as const;
export type MergeMode = (typeof MERGE_MODES)[number];
const modesCache = new Map<string, MergeMode[]>();

/**
 * The merge modes the repo allows, read on GitHub once then kept (a settings change shows after a
 * restart — shortcut: no expiry). Squash first: it is the mode the board always used, so it is the
 * default when allowed. Empty when GitHub cannot be read: the sheet then offers no choice and merges as before.
 */
export async function mergeModesOf(repoPath: string, gh: GitRunner = runGh): Promise<MergeMode[]> {
  const hit = modesCache.get(repoPath);
  if (hit) return hit;
  try {
    const r = await gh(["repo", "view", "--json", "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed"], repoPath);
    if (!r.ok) return [];
    const j = JSON.parse(r.stdout) as Record<string, unknown>;
    const modes = MERGE_MODES.filter((m) => j[{ squash: "squashMergeAllowed", merge: "mergeCommitAllowed", rebase: "rebaseMergeAllowed" }[m]] === true);
    modesCache.set(repoPath, modes);
    return modes;
  } catch {
    return [];
  }
}

/**
 * Ask GitHub to merge the branch's PR itself once its checks pass (ADR 0017, step 7). GitHub is the
 * watcher: the board never polls for green. A repo without branch protection makes `gh` refuse —
 * that is an answer, not a crash, so it comes back as `ok: false` for the caller to journal.
 * Same leading-`-` guard as {@link prStatusOf}: `gh pr merge` takes one positional, no `--`.
 */
export async function enableAutoMerge(
  repoPath: string,
  branch: string,
  gh: GitRunner = runGh,
  /** `--auto` arms GitHub's merge-on-green; without it the PR merges now (ADR 0027). */
  flags: string[] = ["--auto"],
  /** The operator's pick on a PR's sheet; every other caller keeps the squash. */
  mode: MergeMode = "squash",
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!branch || branch.startsWith("-")) return { ok: false, error: `refusing branch name ${JSON.stringify(branch)}` };
  try {
    const r = await gh(["pr", "merge", branch, ...flags, mode === "squash" ? AUTO_MERGE_STRATEGY : `--${mode}`], repoPath);
    return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 4).join("\n") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Why GitHub refused to merge, from `gh`'s own words: `behind` — the base moved on and the repo wants
 * the branch up to date (the board updates it); `conflict` — a real one; `race` — another merge landed
 * at the same instant (the board asks again once); `other` — the operator's. Pure.
 */
export function classifyMergeRefusal(error: string): "behind" | "conflict" | "race" | "other" {
  if (/conflict|cannot be cleanly created/i.test(error)) return "conflict";
  // Another PR of the lot merged at the same instant: a race, not a decision — asking again settles it.
  if (/Base branch was modified/i.test(error)) return "race";
  if (/not up to date with the base branch/i.test(error)) return "behind";
  return "other";
}

/**
 * Bring the PR's branch up to date with its base, on GitHub (`gh pr update-branch`, a merge commit):
 * nothing local is touched, the push re-runs the checks. Same leading-`-` guard as {@link prStatusOf}.
 */
export async function updateBranch(
  repoPath: string,
  branch: string,
  gh: GitRunner = runGh,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!branch || branch.startsWith("-")) return { ok: false, error: `refusing branch name ${JSON.stringify(branch)}` };
  try {
    const r = await gh(["pr", "update-branch", branch], repoPath);
    return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 4).join("\n") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * What a card's pull request BECAME, as GitHub sees it. `mergedAt` is epoch ms, null unless merged.
 *
 * Deliberately not part of {@link Integration}: everything there is answered by local refs, this one
 * leaves the machine.
 */
export interface PrStatus {
  state: "open" | "merged" | "closed";
  url: string;
  mergedAt: number | null;
  /** Open AND GitHub says CONFLICTING. `UNKNOWN` (not computed yet) is false: no guessed state. */
  conflicting: boolean;
  /** Open AND GitHub says MERGEABLE. Neither this nor `conflicting`: GitHub hasn't worked it out yet. */
  mergeable: boolean;
  /** When the PR was opened, epoch ms; null when GitHub did not say. An empty rollup is read against it. */
  createdAt: number | null;
}

/**
 * Parse `gh pr view --json state,mergedAt,url,mergeable,createdAt`. Anything unrecognised is `null`, never a
 * guess — the card then keeps saying only what its journal knows.
 *
 * Pure + exported: this is the fragile half, so it is the half with a test.
 */
export function parsePrView(stdout: string): PrStatus | null {
  let raw: { state?: unknown; mergedAt?: unknown; url?: unknown; mergeable?: unknown; createdAt?: unknown };
  try {
    raw = JSON.parse(stdout) as typeof raw;
  } catch {
    return null;
  }
  // `gh` shouts them: OPEN / MERGED / CLOSED.
  const state = typeof raw.state === "string" ? raw.state.toLowerCase() : "";
  if (state !== "open" && state !== "merged" && state !== "closed") return null;
  if (typeof raw.url !== "string" || !raw.url) return null;
  const merged = typeof raw.mergedAt === "string" ? Date.parse(raw.mergedAt) : NaN;
  const created = typeof raw.createdAt === "string" ? Date.parse(raw.createdAt) : NaN;
  return {
    state,
    url: raw.url,
    mergedAt: Number.isFinite(merged) ? merged : null,
    conflicting: state === "open" && raw.mergeable === "CONFLICTING",
    mergeable: state === "open" && raw.mergeable === "MERGEABLE",
    createdAt: Number.isFinite(created) ? created : null,
  };
}

/**
 * Ask GitHub what the branch's pull request became. THE ONE NETWORK READ IN THIS MODULE.
 *
 * Never called from `integrationOf` and never from a poll — it is its own on-demand route, cached by
 * `prStatusFor` (integrate.ts), because half a second of network has no business in a section the
 * card screen renders on open.
 *
 * DEGRADES TO `null`, ALWAYS: no `gh` on PATH (Bun.spawn throws), not logged in, no GitHub remote,
 * no PR for this branch, offline. Same posture as the context gauge — no reading beats a wrong one.
 *
 * `gh pr view` takes exactly one positional and so cannot be given a `--` separator; `branch` is
 * usually the board's own slug, but it is a writable card field, so a leading `-` is refused here
 * rather than handed to a flag parser.
 */
export async function prStatusOf(
  repoPath: string,
  branch: string,
  gh: GitRunner = runGh,
): Promise<PrStatus | null> {
  if (!branch || branch.startsWith("-")) return null;
  try {
    const r = await gh(["pr", "view", branch, "--json", "state,mergedAt,url,mergeable,createdAt"], repoPath);
    return r.ok ? parsePrView(r.stdout) : null;
  } catch {
    return null;
  }
}

/** What a PR's GitHub checks say (ADR 0029). `none`: the repo runs no CI — nothing to wait for. */
export type Checks = { state: "none" | "pending" | "green" } | { state: "red"; name: string; detailsUrl: string };

const GOOD = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/** Parse `gh pr view --json statusCheckRollup`. Red beats pending: no reason to wait on a lost PR. Pure. */
export function parseChecks(stdout: string): Checks | null {
  let rollup: unknown;
  try {
    rollup = (JSON.parse(stdout) as { statusCheckRollup?: unknown }).statusCheckRollup;
  } catch {
    return null;
  }
  return rollupChecks(rollup);
}

/** The verdict of one `statusCheckRollup` array, wherever `gh` printed it. Pure. */
export function rollupChecks(rollup: unknown): Checks | null {
  if (!Array.isArray(rollup)) return null;
  let pending = false;
  for (const c of rollup as Record<string, string | null>[]) {
    // A CheckRun carries status/conclusion; a commit StatusContext carries state.
    const verdict = c.status ? (c.status === "COMPLETED" ? (c.conclusion ?? "") : "PENDING") : (c.state ?? "");
    if (GOOD.has(verdict)) continue;
    if (verdict === "PENDING" || verdict === "EXPECTED") pending = true;
    else return { state: "red", name: c.name ?? c.context ?? "(unnamed check)", detailsUrl: c.detailsUrl ?? c.targetUrl ?? "" };
  }
  return { state: rollup.length === 0 ? "none" : pending ? "pending" : "green" };
}

/** The checks of the branch's PR; `null` when GitHub cannot be read. Same leading-`-` guard as {@link prStatusOf}. */
export async function checksOf(repoPath: string, branch: string, gh: GitRunner = runGh): Promise<Checks | null> {
  if (!branch || branch.startsWith("-")) return null;
  try {
    const r = await gh(["pr", "view", branch, "--json", "statusCheckRollup"], repoPath);
    return r.ok ? parseChecks(r.stdout) : null;
  } catch {
    return null;
  }
}

/** One pull request as `gh pr list` sees it — the Open PRs screen's row, card or no card. */
export interface GhPr {
  number: number;
  title: string;
  url: string;
  branch: string;
  createdAt: number | null;
  /** Merged list only. */
  mergedAt?: number | null;
  conflicting: boolean;
  mergeable: boolean;
  checks: Checks | null;
  /** GitHub wants a review before it merges: changes asked for, or one still owed. */
  review: "changes" | "required" | null;
  draft: boolean;
}

const PR_LIST_FIELDS = {
  open: "number,title,url,headRefName,createdAt,mergeable,reviewDecision,isDraft,statusCheckRollup",
  merged: "number,title,url,headRefName,createdAt,mergedAt",
} as const;

/** Parse `gh pr list --json …`. A row missing its number or url is dropped, never guessed. Pure. */
export function parsePrList(stdout: string): GhPr[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const date = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);
  const out: GhPr[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (typeof r.number !== "number" || typeof r.url !== "string") continue;
    out.push({
      number: r.number,
      title: typeof r.title === "string" ? r.title : "",
      url: r.url,
      branch: typeof r.headRefName === "string" ? r.headRefName : "",
      createdAt: date(r.createdAt),
      ...("mergedAt" in r ? { mergedAt: date(r.mergedAt) } : {}),
      conflicting: r.mergeable === "CONFLICTING",
      mergeable: r.mergeable === "MERGEABLE",
      checks: "statusCheckRollup" in r ? rollupChecks(r.statusCheckRollup) : null,
      review: r.reviewDecision === "CHANGES_REQUESTED" ? "changes" : r.reviewDecision === "REVIEW_REQUIRED" ? "required" : null,
      draft: r.isDraft === true,
    });
  }
  return out;
}

/**
 * The repo's open PRs, or its 10 newest merged ones — every PR, the board's own off-card ones too
 * (`docs(plan)`). `null` when GitHub cannot be read, as {@link prStatusOf}.
 */
export async function listPrs(repoPath: string, state: "open" | "merged", gh: GitRunner = runGh): Promise<GhPr[] | null> {
  try {
    const r = await gh(["pr", "list", "--state", state, "--limit", state === "open" ? "100" : "10", "--json", PR_LIST_FIELDS[state]], repoPath);
    return r.ok ? parsePrList(r.stdout) : null;
  } catch {
    return null;
  }
}

/** `gh pr view <n> --json …` for the PR sheet: raw JSON, or null when GitHub cannot be read. `number` is a validated integer. */
export async function prViewRaw(repoPath: string, number: number, gh: GitRunner = runGh): Promise<string | null> {
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  const fields = "number,title,body,author,createdAt,updatedAt,baseRefName,headRefName,state,mergeable,mergeStateStatus,isDraft,reviewDecision,url,files,statusCheckRollup";
  try {
    const r = await gh(["pr", "view", String(number), "--json", fields], repoPath);
    return r.ok ? r.stdout : null;
  } catch {
    return null;
  }
}

/** `gh pr diff <n>`, capped like a card's diff. Null when GitHub cannot be read. */
export async function prDiffText(repoPath: string, number: number, gh: GitRunner = runGh): Promise<{ diff: string; truncated: boolean } | null> {
  if (!Number.isSafeInteger(number) || number <= 0) return null;
  try {
    const r = await gh(["pr", "diff", String(number)], repoPath);
    if (!r.ok) return null;
    const truncated = r.stdout.length > MAX_DIFF_BYTES;
    return { diff: truncated ? r.stdout.slice(0, MAX_DIFF_BYTES) : r.stdout, truncated };
  } catch {
    return null;
  }
}

/** `gh run rerun <id> --failed` — the operator's tap on a PR's sheet. `runId` is digits only (it ends up in an argv). */
export async function rerunFailed(repoPath: string, runId: string, gh: GitRunner = runGh): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^\d{1,15}$/.test(runId)) return { ok: false, error: "bad run id" };
  try {
    const r = await gh(["run", "rerun", runId, "--failed"], repoPath);
    return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 4).join("\n") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** `gh pr update-branch <n>` — the operator's tap: merges the base into the PR's branch (`--rebase` when asked). */
export async function updatePrBranch(repoPath: string, number: number, rebase: boolean, gh: GitRunner = runGh): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await gh(["pr", "update-branch", String(number), ...(rebase ? ["--rebase"] : [])], repoPath);
    return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 4).join("\n") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Retitle a PR by number — the board's rolling `docs(plan)` PR only. */
export async function editPrTitle(repoPath: string, number: number, title: string, gh: GitRunner = runGh, body?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await gh(["pr", "edit", String(number), "--title", title, ...(body === undefined ? [] : ["--body", body])], repoPath);
  return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 4).join("\n") };
}

/** Close a PR without merging it — the operator's tap, nothing else calls it. Same guard as {@link enableAutoMerge}. */
export async function closePr(repoPath: string, ref: string, gh: GitRunner = runGh): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!ref || ref.startsWith("-")) return { ok: false, error: `refusing PR ${JSON.stringify(ref)}` };
  try {
    const r = await gh(["pr", "close", ref], repoPath);
    return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n").slice(0, 4).join("\n") };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The end of a failed check's log, or "" when the run cannot be told or read. */
export async function failedLog(repoPath: string, detailsUrl: string, gh: GitRunner = runGh): Promise<string> {
  const id = /\/actions\/runs\/(\d+)/.exec(detailsUrl)?.[1];
  if (!id) return "";
  try {
    const r = await gh(["run", "view", id, "--log-failed"], repoPath);
    return r.ok ? r.stdout.trim().split("\n").slice(-40).join("\n").slice(-3000) : "";
  } catch {
    return "";
  }
}

// ── the shared board's journal (ADR 0048 §2–3) ──
//
// Plumbing only: no checkout, no index, no merge, no worktree — the operator's checkout is never
// touched. The branch `collie-board` is orphan on the remote; locally it lives outside refs/heads, so
// no branch picker, `git branch` or worktree ever sees it. Each pair only appends to its own files
// (`<entity>/<pairId>.jsonl`), so two trees unite by path and no text conflict can exist.

/** What this pair has built and read: its last journal commit. */
export const JOURNAL_REF = "refs/collie-board/journal";
/** The remote branch as last fetched or pushed. */
export const JOURNAL_REMOTE_REF = "refs/collie-board/remote";
const JOURNAL_BRANCH = "refs/heads/collie-board";
const JOURNAL_FILE_RE = /^((?:cards|phases|runs|profiles)\/[^/]+|roadmap|project)\/([0-9a-f]{12})\.jsonl$/;
const ENTITY_RE = /^(?:(?:cards|phases|runs|profiles)\/[A-Za-z0-9_-]+|roadmap|project)$/;

export type JournalFailure = {
  ok: false;
  /** `rejected`: another pair pushed first — fetch, then send again next tick. `denied`: no right to push (403, protected). */
  kind: "rejected" | "denied" | "unreachable" | "error";
  error: string;
};

/** Sort a failed fetch or push by what the caller must do next. Pure, so the patterns are tested. */
export function journalFailure(output: string): JournalFailure {
  const kind = /\[rejected\]|non-fast-forward|fetch first/i.test(output)
    ? "rejected"
    : /\[remote rejected\]|\b403\b|permission denied|permission to .* denied|protected branch|authentication failed/i.test(output)
      ? "denied"
      : /could not resolve host|unable to access|could not read from remote|does not appear to be a git repository|connection (refused|timed out|reset)|network is unreachable|no route to host|operation timed out/i.test(output)
        ? "unreachable"
        : "error";
  return { ok: false, kind, error: tailOf(output) || "git failed" };
}

const okRemote = (remote: string) => /^[A-Za-z0-9._-]+$/.test(remote) && !remote.startsWith("-");

export async function revOf(repoPath: string, ref: string, git: GitRunner = runGit): Promise<string | null> {
  const r = await git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], repoPath);
  return r.ok ? r.stdout.trim() : null;
}

async function blobOf(repoPath: string, rev: string | null, path: string, git: GitRunner): Promise<string> {
  if (!rev) return "";
  const r = await git(["cat-file", "blob", `${rev}:${path}`], repoPath);
  return r.ok ? r.stdout : "";
}

const linesOf = (text: string) => text.split("\n").filter((l) => l !== "");

/**
 * Fetch the remote journal and return the lines this pair has not read yet: every journal file the
 * remote changed since {@link JOURNAL_REF}, minus the lines already there. Apply them, THEN call
 * {@link sendJournal} — which is what marks them read. A remote with no journal yet is an empty one.
 */
export async function receiveJournal(
  repoPath: string,
  remote: string,
  git: GitRunner = runGit,
): Promise<{ ok: true; entries: JournalEntry[]; rewritten?: true } | JournalFailure> {
  if (!okRemote(remote)) return { ok: false, kind: "error", error: `not a remote name: ${remote}` };
  const before = await revOf(repoPath, JOURNAL_REMOTE_REF, git);
  const f = await git(["fetch", "--no-tags", "--no-write-fetch-head", remote, `+${JOURNAL_BRANCH}:${JOURNAL_REMOTE_REF}`], repoPath);
  if (!f.ok && !/couldn't find remote ref/i.test(f.stderr)) return journalFailure(f.stderr || f.stdout);
  const theirs = await revOf(repoPath, JOURNAL_REMOTE_REF, git);
  if (!theirs) return { ok: true, entries: [] };
  // §3: the remote no longer descends from what was last known — force-pushed. Exit 1 with no stderr is
  // "not an ancestor"; any other failure is not evidence, so it says nothing.
  let rewritten = false;
  if (before && before !== theirs) {
    const a = await git(["merge-base", "--is-ancestor", before, theirs], repoPath);
    rewritten = !a.ok && a.stderr.trim() === "";
  }
  const ours = await revOf(repoPath, JOURNAL_REF, git);
  const changed = ours
    ? await git(["diff-tree", "-r", "-z", "--no-renames", "--name-only", ours, theirs], repoPath)
    : await git(["ls-tree", "-r", "-z", "--name-only", theirs], repoPath);
  if (!changed.ok) return journalFailure(changed.stderr);
  const entries: JournalEntry[] = [];
  for (const path of changed.stdout.split("\0")) {
    const entity = JOURNAL_FILE_RE.exec(path)?.[1];
    if (!entity) continue;
    const seen = new Set(linesOf(await blobOf(repoPath, ours, path, git)));
    for (const line of linesOf(await blobOf(repoPath, theirs, path, git))) {
      if (seen.has(line)) continue;
      const p = parseEvent(line);
      // A bad line is skipped, not fatal: one broken writer must not stop everyone reading the rest.
      if (p.ok) entries.push({ entity, event: p.event });
    }
  }
  return rewritten ? { ok: true, entries, rewritten: true } : { ok: true, entries };
}

/**
 * Every line this pair has written, read back from its own files in {@link JOURNAL_REF} — what
 * « Renvoyer mon journal » hands to {@link sendJournal} after the remote branch was rewritten to an
 * older state. Nothing when this pair has no journal yet.
 */
export async function ownJournal(repoPath: string, pairId: string, git: GitRunner = runGit): Promise<JournalEntry[]> {
  const ours = await revOf(repoPath, JOURNAL_REF, git);
  if (!ours) return [];
  const ls = await git(["ls-tree", "-r", "-z", "--name-only", ours], repoPath);
  if (!ls.ok) throw new Error(tailOf(ls.stderr) || "git ls-tree failed");
  const entries: JournalEntry[] = [];
  for (const path of ls.stdout.split("\0")) {
    const m = JOURNAL_FILE_RE.exec(path);
    if (!m || m[2] !== pairId) continue;
    for (const line of linesOf(await blobOf(repoPath, ours, path, git))) {
      const p = parseEvent(line);
      if (p.ok) entries.push({ entity: m[1]!, event: p.event });
    }
  }
  return entries;
}

/**
 * Append the outbox to this pair's own files on top of the remote journal, commit it (parents: the
 * local and the remote journal, or none on the very first send — the orphan) and push it. Never
 * forced: a pair that pushed in between makes it `rejected`, and the next tick receives then sends
 * again. A line already on the remote is not appended twice, so resending an outbox is harmless.
 * With nothing to append, it only records the remote as read. Clear the outbox on `ok` only.
 */
export async function sendJournal(
  repoPath: string,
  remote: string,
  pairId: string,
  outbox: JournalEntry[],
  git: GitRunner = runGit,
  message = `collie-board: ${outbox.length} events from ${pairId}`,
): Promise<{ ok: true; pushed: boolean } | JournalFailure> {
  if (!okRemote(remote)) return { ok: false, kind: "error", error: `not a remote name: ${remote}` };
  if (!/^[0-9a-f]{12}$/.test(pairId)) return { ok: false, kind: "error", error: `not a pair id: ${pairId}` };
  const bad = outbox.find((e) => !ENTITY_RE.test(e.entity));
  if (bad) return { ok: false, kind: "error", error: `not a journal entity: ${bad.entity}` };
  const fail = (r: { stdout: string; stderr: string }) => journalFailure(r.stderr || r.stdout);

  const theirs = await revOf(repoPath, JOURNAL_REMOTE_REF, git);
  const ours = await revOf(repoPath, JOURNAL_REF, git);

  // The remote tree, as dir → name → entry; directories are rebuilt only along the changed paths.
  type Entry = { mode: string; type: string; oid: string };
  const dirs = new Map<string, Map<string, Entry>>([["", new Map()]]);
  if (theirs) {
    const ls = await git(["ls-tree", "-r", "-t", "-z", theirs], repoPath);
    if (!ls.ok) return fail(ls);
    for (const rec of ls.stdout.split("\0")) {
      const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.+)$/s.exec(rec);
      if (!m) continue;
      const path = m[4]!;
      const dir = posix.dirname(path) === "." ? "" : posix.dirname(path);
      if (!dirs.has(dir)) dirs.set(dir, new Map());
      dirs.get(dir)!.set(posix.basename(path), { mode: m[1]!, type: m[2]!, oid: m[3]! });
      if (m[2] === "tree" && !dirs.has(path)) dirs.set(path, new Map());
    }
  }

  const byEntity = new Map<string, string[]>();
  for (const e of outbox) byEntity.set(e.entity, [...(byEntity.get(e.entity) ?? []), formatEvent(e.event)]);
  const dirty = new Set<string>();
  for (const [entity, lines] of byEntity) {
    const path = `${entity}/${pairId}.jsonl`;
    const base = linesOf(await blobOf(repoPath, theirs, path, git));
    const have = new Set(base);
    const fresh = lines.filter((l) => !have.has(l) && have.add(l));
    if (fresh.length === 0) continue;
    const h = await git(["hash-object", "-w", "--stdin"], repoPath, [...base, ...fresh].join("\n") + "\n");
    if (!h.ok) return fail(h);
    // Register the file, and every directory above it, as changed.
    let child = posix.basename(path);
    let entry: Entry = { mode: "100644", type: "blob", oid: h.stdout.trim() };
    for (let dir = entity; ; dir = posix.dirname(dir) === "." ? "" : posix.dirname(dir)) {
      if (!dirs.has(dir)) dirs.set(dir, new Map());
      dirs.get(dir)!.set(child, entry);
      dirty.add(dir);
      if (dir === "") break;
      child = posix.basename(dir);
      entry = { mode: "040000", type: "tree", oid: "" }; // filled when `dir` is written below
    }
  }

  if (dirty.size === 0) {
    // Nothing of ours to add: the remote, already received, is now what this pair has read.
    if (theirs && theirs !== ours) {
      const u = await git(["update-ref", JOURNAL_REF, theirs], repoPath);
      if (!u.ok) return fail(u);
    }
    return { ok: true, pushed: false };
  }

  // Deepest first, so a directory's subtrees have their oids before it is written.
  let root = "";
  for (const dir of [...dirty].sort((a, b) => b.split("/").length - a.split("/").length || b.length - a.length)) {
    const input = [...dirs.get(dir)!].map(([name, e]) => `${e.mode} ${e.type} ${e.oid}\t${name}\0`).join("");
    const t = await git(["mktree", "-z"], repoPath, input);
    if (!t.ok) return fail(t);
    const oid = t.stdout.trim();
    if (dir === "") root = oid;
    else {
      const parent = posix.dirname(dir) === "." ? "" : posix.dirname(dir);
      dirs.get(parent)!.get(posix.basename(dir))!.oid = oid;
    }
  }

  const parents = [...new Set([ours, theirs].filter((p): p is string => !!p))].flatMap((p) => ["-p", p]);
  const c = await git(["commit-tree", root, ...parents, "-m", message], repoPath);
  if (!c.ok) return fail(c);
  const commit = c.stdout.trim();
  const u = await git(["update-ref", JOURNAL_REF, commit], repoPath);
  if (!u.ok) return fail(u);
  // --no-verify: the repo's pre-push hook judges code, and this branch carries none.
  const p = await git(["push", "--porcelain", "--no-verify", remote, `${JOURNAL_REF}:${JOURNAL_BRANCH}`], repoPath);
  if (!p.ok) return journalFailure(`${p.stdout}\n${p.stderr}`);
  await git(["update-ref", JOURNAL_REMOTE_REF, commit], repoPath);
  return { ok: true, pushed: true };
}

/** This clone's git identity — the `by` of its journal events (ADR 0048 §5); "" when none is set. */
export async function gitUserEmail(repoPath: string, git: GitRunner = runGit): Promise<string> {
  const r = await git(["config", "user.email"], repoPath);
  return r.ok ? r.stdout.trim() : "";
}

/** The clone's remotes — the choice offered when sharing its board (ADR 0048 §1). */
export async function gitRemotes(repoPath: string, git: GitRunner = runGit): Promise<string[]> {
  const r = await git(["remote"], repoPath);
  return r.ok ? linesOf(r.stdout).map((l) => l.trim()) : [];
}

/** Whether `remote` has a shared board branch: null when it cannot be asked. Only ever signalled, never acted on (§ 1). */
export async function journalBranchOn(repoPath: string, remote: string, git: GitRunner = runGit): Promise<boolean | null> {
  if (!okRemote(remote)) return null;
  const r = await git(["ls-remote", "--heads", remote, JOURNAL_BRANCH], repoPath);
  return r.ok ? r.stdout.trim() !== "" : null;
}

/** Whether this clone has sent or read a journal before — a re-activation, which loses what was edited meanwhile (§ 6). */
export async function journalWasShared(repoPath: string, git: GitRunner = runGit): Promise<boolean> {
  return (await revOf(repoPath, JOURNAL_REF, git)) !== null;
}

/** Forget what this pair has read, so the next {@link receiveJournal} returns the whole journal — an activation's rebuild. */
export async function forgetJournal(repoPath: string, git: GitRunner = runGit): Promise<void> {
  await git(["update-ref", "-d", JOURNAL_REF], repoPath);
}
