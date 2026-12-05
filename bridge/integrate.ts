// Integration — what happens to a card's branch once the work on it is done.
//
// Until now the board opened a worktree and never closed the loop: a card could be filed as done
// while its branch sat outside `main` with nobody to say so. Five gestures end that, and all five
// are TAPS — nothing here ever runs on a poll tick, on a status change, or on the copilot's word.
// That is the same rule the dependency gate follows (`cards.ts`): the board makes a thing possible,
// the operator decides it happens.
//
//   merge    — `git merge --no-ff` into the base, in the main checkout. Nothing is pushed.
//   pr       — push the branch, then `gh pr create`. The base is never touched.
//   resolve  — hand a conflict to the card's own agent, to settle on its own branch.
//   reopen   — the same, for a filed card whose PR conflicted AFTER it was opened: the branch comes
//              back from origin and a new agent is started on it (ADR 0014).
//   cleanup  — close the pane, remove the worktree, delete the branch. Refused unless the commits
//              are somewhere else: merged into the base, or pushed to the branch's upstream.
//   discard  — the same, on work that will NEVER be integrated. The one destructive gesture.
//
// EVERY ONE BUT THE LAST REFUSES BEFORE IT ACTS. The gate is `refusalFor` in git.ts, and it is
// shared so the button, the request and the subprocess cannot disagree about what is allowed. The
// refusals matter more than the actions: the operator is on a phone and cannot fix a half-merged
// repository, so "no, and here is why" is the only acceptable outcome of a doubtful tap.
//
// `discard` is the exception, and it is a separate word rather than a `force` flag precisely so it
// cannot be reached for to make a refusal go away. It is the only place in this bridge that destroys
// work knowingly, so it says what it is about to lose and takes two taps to confirm.

import { isAgentGone, lastSessionOf, promptAndConfirm, startCard } from "./cards.ts";
import type { Config } from "./config.ts";
import { closeHcPanesIn, closePanes } from "./worktree-sweep.ts";
import { EVENT_WINDOW, isPendingWrapup, type BoardDb, type Card, type CardSession } from "./db.ts";
import {
  baseOf,
  cardDiffStat,
  checksOf,
  classifyMergeRefusal,
  createPr,
  deleteBranch,
  enableAutoMerge,
  type MergeMode,
  failedLog,
  fetchBase,
  formatDiffStat,
  hasOrigin,
  integrationOf,
  isAncestor,
  mergeConflicts,
  mergeIntoBase,
  originOnly,
  prStatusOf,
  pushBranch,
  pushMergedBase,
  refusalFor,
  refusalMessage,
  removeWorktreeAt,
  restoreBranch,
  runGh,
  updateBranch,
  worktreeDirFor,
  worktreePathFor,
  type GitRunner,
  type Integration,
  type PrStatus,
  type Checks,
} from "./git.ts";
import type { Mux } from "./mux/mux.ts";
import type { MergePlan } from "./merge-plan.ts";

export type IntegrateError =
  | { kind: "refused"; message: string }
  | { kind: "git"; message: string }
  | { kind: "herdr"; message: string }
  /** A merge conflict — the one failure with a remedy, so it gets its own kind for the UI. */
  | { kind: "conflict"; message: string };

/**
 * What the card's agent is asked to do about a conflict.
 *
 * IT MERGES THE BASE INTO ITS OWN BRANCH, never the other way round. That is the whole safety
 * argument: the conflict is resolved in a throwaway checkout by the agent that wrote the code, and
 * the main repository never enters a conflicted state at all. Once the branch contains the base,
 * merging it back is trivial by construction — but that merge back is the OPERATOR'S tap, in the
 * shared main checkout, never this agent's: two agents merging into main from two worktrees at once
 * is exactly the race this design avoids. This prompt says so explicitly, because leaving it implied
 * reads as "your job is done" and invites exactly that push.
 *
 * Step 1 asks the agent to check what is new even if it has done this before for the same branch:
 * `${base}` keeps moving on its own — other cards land on it independently — so a prior resolution
 * only ever covered the divergence that existed at the time, and a second conflict on the same
 * branch is not a re-ask of the same question.
 *
 * `via` is the gesture that hit the conflict. After a PR, `base` is `origin/<base>` — what the PR is
 * compared with — and the step the operator takes back is opening the PR, not merging.
 *
 * Pure + exported so the wording is reviewable — this prompt drives a real terminal.
 */
export function resolvePrompt(base: string, branch: string, via: "merge" | "pr" = "merge"): string {
  const attempt =
    via === "pr" ? `Opening a PR from this branch (${branch}) against ${base}` : `Merging this branch (${branch}) into ${base}`;
  const notYours =
    via === "pr" ? "Do NOT open the PR yourself — pushing and opening it is" : `Do NOT merge this branch back into ${base} yourself — that is`;
  return [
    `${attempt} hit a conflict, so ${base} has moved on since you`,
    "branched. Bring it in here and settle it, in THIS checkout:",
    "",
    `1. git log --oneline HEAD..${base} — see what is actually new. Even if you resolved a conflict`,
    `   against ${base} before, check again: it moves independently, and more may have landed on it`,
    "   since your last look. Don't skip the merge because this looks like a repeat.",
    `2. git merge ${base}`,
    "3. Resolve every conflict. Keep both intentions where they are compatible; where they are not,",
    "   the change on this branch is the newer decision — but read the other side before dropping it.",
    "4. Make sure the project still builds and its tests still pass.",
    "5. Commit the merge.",
    "",
    `Do NOT push, do NOT check out ${base}, and do not touch any other checkout of this repository.`,
    `${notYours} the operator's own tap, once your`,
    "commit exists here. Stop when the merge commit exists here; nothing else is yours to do.",
  ].join("\n");
}

type Result<T> = { ok: true; value: T } | { ok: false; error: IntegrateError };

/** The card's branch state, or null when it has no repo/branch to speak of. */
export async function integrationFor(card: Card): Promise<Integration | null> {
  if (!card.repoPath || !card.branch) return null;
  return await integrationOf(card.repoPath, card.branch, await baseOf(card));
}

/**
 * How long a PR reading stays fresh. A pull request changes state a handful of times in its life, so
 * a minute is nowhere near stale enough to mislead, and it is long enough that re-reading the card
 * after every tap costs nothing.
 */
const PR_TTL_MS = 60_000;

/** ponytail: one entry per card branch, never evicted — bounded by the size of the board. */
const prCache = new Map<string, { at: number; value: PrStatus | null }>();
const prKey = (card: Card) => `${card.repoPath}\u0000${card.branch}`;

/**
 * What the card's PR became, cached.
 *
 * THE ONLY NETWORK CALL BEHIND A CARD. It is deliberately NOT folded into `integrationFor`: that one
 * rides the card screen's own on-open read, and half a second of GitHub would be half a second of a
 * section not rendering. The screen asks for this separately, afterwards, and shows what its journal
 * knows until the answer lands. Nothing here is periodic — the tap and the card open are the clock.
 *
 * A `null` reading is cached like any other: a repo with no `gh`, no auth or no GitHub remote must
 * not spawn a doomed subprocess on every read of the card.
 */
export async function prStatusFor(
  card: Card,
  now: () => number = Date.now,
  /** Skip the cache: the "Check" tap, and a reopen about to spend an agent on the answer. */
  fresh = false,
  gh?: GitRunner,
): Promise<PrStatus | null> {
  if (!card.repoPath || !card.branch) return null;
  const key = prKey(card);
  const hit = prCache.get(key);
  if (!fresh && hit && now() - hit.at < PR_TTL_MS) return hit.value;
  const value = await prStatusOf(card.repoPath, card.branch, gh);
  prCache.set(key, { at: now(), value });
  return value;
}

/** Read the state and apply the shared gate. Cleanup reads the state itself, so it asks directly. */
async function gate(
  card: Card,
  action: "merge" | "pr",
): Promise<{ ok: true; state: Integration } | { ok: false; error: IntegrateError }> {
  const state = await integrationFor(card);
  const refusal = refusalFor(state, action);
  if (refusal) return { ok: false, error: { kind: "refused", message: refusalMessage(refusal, state) } };
  return { ok: true, state: state! };
}

/**
 * The card's `--stat` at the moment its work lands, spread into that gesture's journal entry. Past a
 * merge the diff reads zero (the base now contains the branch) and past a cleanup there is no checkout
 * left, yet a review asked for again still has to judge this work — git.ts `landedStat` reads it back.
 * Omitted when it measures nothing: an empty stat is the very reading this stands in for.
 */
async function landingStat(db: BoardDb, card: Card): Promise<{ stat?: string }> {
  const stat = await cardDiffStat(db, card.id);
  return stat?.files.length ? { stat: formatDiffStat(stat) } : {};
}

/**
 * Merge the card's branch into its base, and push the base. A PR open on the branch is merged on
 * GitHub instead: a local merge beside it leaves the PR open and lands whatever the local branch still
 * holds — the version from before a rebase pushed elsewhere (incident 20/10, card e3745ea1).
 */
export async function mergeCard(
  db: BoardDb,
  card: Card,
  gh: GitRunner = runGh,
  /** A run on a repo set to merge direct (ADR 0043): nobody is watching, so a dirty base is refused too. */
  opts: { direct?: boolean; mode?: MergeMode } = {},
): Promise<Result<{ base: string; ahead: number; url?: string }>> {
  const pr = card.repoPath && card.branch ? await prStatusOf(card.repoPath, card.branch, gh) : null;
  if (pr?.state === "open") return await mergeOpenPr(db, card, pr, gh, opts.mode);

  const checked = await gate(card, "merge");
  if (!checked.ok) return checked;
  const { state } = checked;
  if (opts.direct && state.baseDirty)
    return refused(`the checkout of ${state.base} has uncommitted changes — commit or stash them, then resume the run. Nothing was merged.`);
  // Origin ahead of either side: the merge would land a stale branch, or a base that cannot be pushed.
  const remote = await hasOrigin(card.repoPath!);
  if (remote) {
    for (const ref of [state.branch, state.base]) {
      const missing = await originOnly(card.repoPath!, ref);
      if (missing) {
        db.recordEvent(card.id, "card.merge_failed", { branch: state.branch, base: state.base, kind: "behind-origin", ref });
        return refused(
          ref === state.base
            ? `origin/${ref} has ${missing} commit(s) ${ref} lacks here — pull ${ref} first, or the merge could not be pushed. Nothing was changed.`
            : `origin/${ref} has ${missing} commit(s) the local branch lacks (pushed or rebased elsewhere) — open its PR, or bring the branch level with origin. Nothing was merged.`,
        );
      }
    }
  }
  // BEFORE the merge: after it, the base contains the branch and the same measure reads zero.
  const landing = await landingStat(db, card);

  const merged = await mergeIntoBase(card.repoPath!, state.branch);
  if (!merged.ok) {
    db.recordEvent(card.id, "card.merge_failed", {
      branch: state.branch,
      base: state.base,
      kind: merged.kind,
      error: merged.error,
    });
    // The repository is already back where it was. What this reports is WHICH failure it was,
    // because each has a different next step and only one of them is the board's to take.
    if (merged.kind === "conflict") {
      return {
        ok: false,
        error: {
          kind: "conflict",
          message: `${state.base} has moved on and the merge conflicts. Nothing was changed here — hand it to the agent to settle on its own branch.`,
        },
      };
    }
    if (merged.kind === "would-overwrite") {
      // Deliberately NOT offered as something to automate. The uncommitted work in the base is the
      // operator's own, in progress, and neither a stash nor an agent gets to decide its fate: a
      // stash pop after this merge would conflict in the working tree, and an agent committing it
      // would be putting a message on a change nobody chose to keep yet. A PR needs none of it.
      const files = merged.error
        .split("\n")
        .filter((l) => /^\t/.test(l))
        .map((l) => l.trim());
      return {
        ok: false,
        error: {
          kind: "refused",
          message: files.length
            ? `this merge would overwrite your uncommitted work in ${files.join(", ")} — commit or stash it first, or open a PR instead. Nothing was changed.`
            : `this merge would overwrite uncommitted work in ${state.base} — commit or stash it first, or open a PR instead. Nothing was changed.`,
        },
      };
    }
    return { ok: false, error: { kind: "git", message: merged.error } };
  }
  // A merge that stays local is not a landing: the card is not filed on it (the route files on ok).
  if (remote) {
    const pushed = await pushMergedBase(card.repoPath!, state.base);
    if (!pushed.ok) {
      db.recordEvent(card.id, "card.merge_failed", { branch: state.branch, base: state.base, kind: "push", undone: pushed.undone, error: pushed.error });
      return {
        ok: false,
        error: {
          kind: "git",
          message: pushed.undone
            ? `the push of ${state.base} was refused, so the merge was undone — nothing changed:\n${pushed.error}`
            : `merged into ${state.base} here, but the push was refused and the merge could not be undone — push or reset ${state.base} yourself:\n${pushed.error}`,
        },
      };
    }
  }
  db.recordEvent(card.id, "card.merged", { branch: state.branch, base: state.base, ahead: state.ahead, ...landing });
  return { ok: true, value: { base: state.base, ahead: state.ahead } };
}

/** The Merge tap on a card whose branch has an open PR: GitHub merges it, now, the way a run does. */
async function mergeOpenPr(
  db: BoardDb,
  card: Card,
  pr: PrStatus,
  gh: GitRunner,
  mode?: MergeMode,
): Promise<Result<{ base: string; ahead: number; url: string }>> {
  const base = (await baseOf(card)) ?? "the base";
  if (pr.conflicting) {
    return { ok: false, error: { kind: "conflict", message: `the PR ${pr.url} conflicts with ${base} — hand it to the agent to settle. Nothing was merged.` } };
  }
  const r = await enableAutoMerge(card.repoPath!, card.branch!, gh, [], mode);
  prCache.delete(prKey(card));
  if (!r.ok) {
    db.recordEvent(card.id, "card.merge_failed", { branch: card.branch, via: "pr", url: pr.url, error: r.error });
    return { ok: false, error: { kind: "git", message: `GitHub would not merge ${pr.url}: ${r.error}` } };
  }
  notePrOutcome(db, card.id, { ...pr, state: "merged", mergedAt: Date.now() });
  return { ok: true, value: { base, ahead: 0, url: pr.url } };
}

/**
 * Push the branch and open a pull request.
 *
 * The body is the card: its spec and acceptance criteria are what the PR is FOR, and re-deriving
 * them from the diff is exactly the work the board exists to avoid.
 */
export async function prForCard(
  db: BoardDb,
  card: Card,
  /** A run sets it (ADR 0017): GitHub merges on green. Off, this is the "Open a PR & done" tap. */
  opts: { autoMerge?: boolean; gate?: MergeGate } = {},
): Promise<Result<{ url: string | null }>> {
  const checked = await gate(card, "pr");
  if (!checked.ok) return checked;
  const { state } = checked;

  // BEFORE the push (ADR 0014). `gh pr create` succeeds on a branch that conflicts — GitHub works
  // mergeability out afterwards — and that success files the card and cleans its checkout away. So
  // the conflict is looked for here, against what the PR is compared with, while the agent is still
  // around to settle it. A conflict pushes nothing and leaves the card open, like a merge's does.
  const fetched = await fetchBase(card.repoPath!, state.base);
  if (!fetched.ok) {
    db.recordEvent(card.id, "card.pr_failed", { stage: "fetch", error: fetched.error });
    return { ok: false, error: { kind: "git", message: fetched.error } };
  }
  const remoteBase = `origin/${state.base}`;
  const clash = await mergeConflicts(card.repoPath!, remoteBase, state.branch);
  if (!clash.ok) {
    db.recordEvent(card.id, "card.pr_failed", { stage: "merge-tree", error: clash.error });
    return { ok: false, error: { kind: "git", message: clash.error } };
  }
  if (clash.files.length) {
    db.recordEvent(card.id, "card.pr_failed", {
      stage: "conflict",
      branch: state.branch,
      base: remoteBase,
      files: clash.files,
    });
    return {
      ok: false,
      error: {
        kind: "conflict",
        message: `${remoteBase} has moved on and the PR would conflict in ${clash.files.join(", ")}. Nothing was pushed — hand it to the agent to settle on its own branch.`,
      },
    };
  }

  const pushed = await pushBranch(card.repoPath!, state.branch);
  if (!pushed.ok) {
    db.recordEvent(card.id, "card.pr_failed", { stage: "push", error: pushed.error });
    return { ok: false, error: { kind: "git", message: pushed.error } };
  }

  const body = [
    card.spec?.trim() || card.title.trim(),
    ...(card.acceptance.length ? ["", "## Acceptance criteria", ...card.acceptance.map((a) => `- [ ] ${a}`)] : []),
  ].join("\n");

  const pr = await createPr(card.repoPath!, {
    branch: state.branch,
    base: state.base,
    title: card.title,
    body,
  });
  if (!pr.ok) {
    db.recordEvent(card.id, "card.pr_failed", { stage: "create", error: pr.error });
    return { ok: false, error: { kind: "git", message: pr.error } };
  }
  // The push just changed what GitHub will say — a minute-old "conflicting" must not outlive it.
  prCache.delete(prKey(card));
  // A PR that already existed was UPDATED by the push above — a reopened card settling its conflict.
  // Its own word, so the card keeps saying when the PR was opened, not when it was last pushed to.
  db.recordEvent(card.id, pr.existed ? "card.pr_updated" : "card.pr_opened", {
    branch: state.branch,
    base: state.base,
    url: pr.url,
  });
  if (opts.autoMerge) await landPr(db, card.id, card.repoPath!, state.branch, opts.gate);
  return { ok: true, value: { url: pr.url } };
}

/**
 * How long an EMPTY check rollup reads as "GitHub has not registered the checks yet" rather than
 * "this repo runs no CI" (ADR 0036). Measured from the last push — the newest of the card's journaled
 * `card.pr_opened`/`card.pr_updated` and the PR's own `createdAt` — so a re-push's new head gets its
 * grace too, and a repo without CI still merges, a few minutes late.
 */
export const CHECKS_GRACE_MS = 5 * 60_000;

/**
 * How many asks in a row may find GitHub unreadable (network, `gh` logged out, rate limit) before the
 * board stops and says so (ADR 0036). Below it, unreadable is a wait like any other: the caller's next
 * tick (≥ 30 s apart) asks again.
 */
export const MAX_UNREADABLE = 5;

/**
 * How often to re-ask GitHub about a PR the board has stopped acting on, but still watches for a merge
 * (a stopped "PR & done" follow, a dependent waiting on its predecessor's auto-merge): every 30 s at
 * first, then a quarter of the time already waited, at most every 30 min (ADR 0036). Pure.
 */
export const askEvery = (waited: number): number => Math.min(30 * 60_000, Math.max(30_000, waited / 4));

/**
 * How long one wait on GitHub (checks running, mergeability unknown…) may last before the board stops
 * and says so: a PR of a lot never sits open in silence. Measured from the first wait of the streak.
 */
export const MAX_WAIT_MS = 3 * 60 * 60_000;

/** ponytail: consecutive unreadable asks per card+run, in memory — a restart only starts the count again. */
const unreadable = new Map<string, number>();

/** What a run knows about the gate when its PR opens: the board merges itself only on `ok`. */
export interface MergeGate {
  runId: string;
  ok: boolean;
  why: string;
  /** How the PR merges (ADR 0073); absent, a plain squash. */
  merge?: MergePlan;
}

/**
 * ADR 0027: GitHub's auto-merge first (a bonus); when the repo refuses it, the board merges the PR
 * itself — but only on a green gate and a PR GitHub says is MERGEABLE. Every skip is journaled
 * (`run.merge`) with its reason. NEVER fails the PR.
 */
export async function landPr(
  db: BoardDb,
  cardId: string,
  repoPath: string,
  branch: string,
  gate: MergeGate | undefined,
  gh: GitRunner = runGh,
): Promise<void> {
  if (await armAutoMerge(db, cardId, repoPath, branch, gh, gate?.ok === true, gate?.merge)) return;
  await mergeWhenReady(db, cardId, repoPath, branch, gate, gh);
}

/**
 * The merge half of {@link landPr}, and what the coordinator and the "PR & done" follower re-ask on
 * their next tick. Three answers, all journaled as `run.merge`:
 *   - merged (and `card.pr_merged`), or the PR found already merged (`card.pr_merged` alone);
 *   - `{ wait: true }`, ONCE — GitHub has not answered yet: mergeability `UNKNOWN`, checks running,
 *     no check registered within {@link CHECKS_GRACE_MS} of the last push, or GitHub unreadable fewer
 *     than {@link MAX_UNREADABLE} times in a row (ADR 0036). No timer, no loop here: the caller's next
 *     tick asks again;
 *   - a skip with its reason: red gate, red check (`ci`, for the worker), conflict (`conflict`), a PR
 *     closed, GitHub unreadable {@link MAX_UNREADABLE} times in a row, the merge refused. The caller
 *     decides; nothing here files a card.
 */
/** How long the board waits before asking GitHub again after « Base branch was modified ». */
export const RACE_RETRY_MS = 3_000;

export async function mergeWhenReady(
  db: BoardDb,
  cardId: string,
  repoPath: string,
  branch: string,
  gate: MergeGate | undefined,
  gh: GitRunner = runGh,
  now: () => number = Date.now,
): Promise<void> {
  const runId = gate?.runId ?? "";
  const skip = (reason: string, extra: object = {}) => db.recordRunEvent(cardId, "run.merge", { runId, merged: false, reason, ...extra });
  const wait = (reason: string) => {
    const last = db.listEvents(cardId, 50).find((e) => e.type === "run.merge" && (e.payload as { runId?: string }).runId === runId);
    if (!(last?.payload as { wait?: boolean } | undefined)?.wait) return skip(reason, { wait: true });
    if (now() - last!.ts > MAX_WAIT_MS) skip(`${reason.replace(/ — (waiting|asking again)$/, "")} for ${Math.round((now() - last!.ts) / 3_600_000)} h — not merging`);
  };
  // Consecutive: any ask that does not end unreadable clears the count.
  const key = `${cardId}\u0000${runId}`;
  const failures = unreadable.get(key) ?? 0;
  unreadable.delete(key);
  const unread = (what: string) => {
    if (failures + 1 >= MAX_UNREADABLE) return skip(`could not read ${what} from GitHub ${failures + 1} times in a row — not merging`);
    unreadable.set(key, failures + 1);
    wait(`could not read ${what} from GitHub — asking again`);
  };
  if (!gate?.ok) return skip(gate ? gate.why : "no gate verdict — not merging");
  const pr = await prStatusOf(repoPath, branch, gh);
  if (!pr) return unread("the PR's state");
  // GitHub's auto-merge or a human got there first: that is a landing too.
  if (pr.state === "merged") return notePrOutcome(db, cardId, pr);
  if (pr.state !== "open") return skip(`the PR is already ${pr.state}`);
  if (pr.conflicting) return skip("the PR has a conflict — not merging", { conflict: true });
  // GitHub computes mergeability lazily — `UNKNOWN` for a while after `pr create` or a push.
  if (!pr.mergeable) return wait("GitHub has not worked out mergeability yet — waiting");
  // A `business` card's deliverable is a document: no CI is required of it, so the board does not wait on one.
  const noCi = db.getCard(cardId)?.category === "business";
  const checks: Checks | null = noCi ? { state: "none" } : await checksOf(repoPath, branch, gh);
  if (!checks) return unread("the PR's checks");
  if (checks.state === "red") {
    const log = await failedLog(repoPath, checks.detailsUrl, gh);
    return skip(`the check ${checks.name} failed — not merging`, { ci: { name: checks.name, log } });
  }
  if (checks.state === "pending") return wait("the PR's checks are still running — waiting");
  // Right after `pr create` — or a push to it — the rollup is empty before GitHub registers the checks
  // of the new head. Read against the last push, not the repo's workflow files (ADR 0036): a
  // `paths:`/`branches:` filter would wait forever. Neither known: no grace, it merges.
  if (!noCi && checks.state === "none" && now() - lastPushOf(db, cardId, pr) < CHECKS_GRACE_MS) {
    return wait("GitHub has registered no check on this PR yet — waiting");
  }
  let r = await enableAutoMerge(repoPath, branch, gh, [], gate.merge?.mode, gate.merge);
  if (!r.ok && classifyMergeRefusal(r.error) === "race") {
    await new Promise((done) => setTimeout(done, RACE_RETRY_MS));
    r = await enableAutoMerge(repoPath, branch, gh, [], gate.merge?.mode, gate.merge);
  }
  const refusal = r.ok ? null : classifyMergeRefusal(r.error);
  if (refusal === "conflict") return skip(`merge refused: ${(r as { error: string }).error}`, { conflict: true });
  if (refusal === "behind") {
    // The repo wants the branch up to date: GitHub merges the base in, the checks run again, the next
    // ask merges. `updated` counts as a push for the checks' grace (lastPushOf).
    const u = await updateBranch(repoPath, branch, gh);
    if (u.ok) return skip("the base moved on — branch updated, waiting for its checks", { wait: true, updated: true });
    if (classifyMergeRefusal(u.error) === "conflict") return skip(`the base moved on and conflicts with the branch: ${u.error}`, { conflict: true });
    return skip(`the base moved on and the branch could not be updated: ${u.error}`);
  }
  db.recordRunEvent(cardId, "run.merge", {
    runId,
    merged: r.ok,
    reason: r.ok ? `lead validated, ${gate.why}, no conflict, ${noCi ? "no CI required (business card)" : checks.state === "green" ? "checks green" : "no checks"}; auto-merge unavailable, the board merged it` : `merge refused: ${r.error}`,
  });
  // The board knows it merged: take the PR off Open PRs now, instead of waiting for a Check tap.
  if (r.ok) notePrMerged(db, cardId, { url: pr.url });
}

/**
 * The card's newest PR word: opened, or merged / closed. `card.pr_updated` counts as opened — a PR the
 * agent opened itself with `gh pr create` is only ever `pr_updated` in the journal.
 */
const lastPrWord = (db: BoardDb, cardId: string) =>
  db.listEvents(cardId, EVENT_WINDOW).find((e) => ["card.pr_opened", "card.pr_updated", "card.pr_merged", "card.pr_closed"].includes(e.type));

/** When the card's PR last received a push, epoch ms: see {@link CHECKS_GRACE_MS}. -Infinity when unknown. */
function lastPushOf(db: BoardDb, cardId: string, pr: PrStatus): number {
  const pushed = db
    .listEvents(cardId, EVENT_WINDOW)
    .find((e) => e.type === "card.pr_opened" || e.type === "card.pr_updated" || (e.type === "run.merge" && (e.payload as { updated?: boolean }).updated));
  return Math.max(pushed?.ts ?? -Infinity, pr.createdAt ?? -Infinity);
}

/**
 * Write down what a card's PR became, each time GitHub says something new — and only then, so a card
 * screen re-reading a merged PR doesn't journal it again on every open. A merge is final; a close can
 * be undone on GitHub: a PR journaled closed, then reopened and merged there, is journaled merged too —
 * the land step would otherwise ask GitHub for ever without the card ever being filed.
 */
export function notePrOutcome(db: BoardDb, cardId: string, pr: PrStatus | null): void {
  if (pr?.state !== "merged" && pr?.state !== "closed") return;
  const last = lastPrWord(db, cardId);
  if (!last || last.type === `card.pr_${pr.state}`) return;
  const payload = { url: pr.url, ...(pr.mergedAt ? { mergedAt: pr.mergedAt } : {}) };
  if (pr.state === "merged") notePrMerged(db, cardId, payload);
  else db.recordEvent(cardId, "card.pr_closed", payload);
}

/**
 * Every merge the board learns of comes through here: its own, GitHub's auto-merge, a human's — seen
 * by the follower, a Check tap or a card screen. The squash put the card's work in its base, so the
 * cards forked from its branch are repointed there ({@link rebindDependents}): a successor must not
 * keep that branch as its base, nor open its PR against it.
 *
 * The base: the card's `baseRef`, else — a row filed before every card had one — the base its PR was
 * opened against, as `prForCard` journaled it. Neither: nothing is repointed.
 */
function notePrMerged(db: BoardDb, cardId: string, payload: { url: string; mergedAt?: number }): void {
  // Once: a card screen may journal the merge while the board's own merge call is still in flight.
  // The first one rebound the dependents already.
  if (lastPrWord(db, cardId)?.type === "card.pr_merged") return;
  db.recordEvent(cardId, "card.pr_merged", payload);
  const card = db.getCard(cardId);
  const opened = db.listEvents(cardId, EVENT_WINDOW).find((e) => e.type === "card.pr_opened" || e.type === "card.pr_updated");
  const base = card?.baseRef?.trim() || String((opened?.payload as { base?: unknown } | null)?.base ?? "").trim();
  if (card?.branch && base) rebindDependents(db, card.branch, base, "predecessor PR merged");
}

/**
 * Arm GitHub's auto-merge on a just-opened PR, and journal what GitHub said. NEVER fails the PR: a
 * refusal (no branch protection, auto-merge off on the repo) is written on the card and the card
 * counts as done with its PR open — ADR 0017, step 7. Returns whether it was armed. `boardMerges`:
 * the caller merges the PR itself on a refusal (landPr, green gate) — the bell's B15 stays silent then.
 */
export async function armAutoMerge(
  db: BoardDb,
  cardId: string,
  repoPath: string,
  branch: string,
  gh: GitRunner = runGh,
  boardMerges = false,
  plan?: MergePlan,
): Promise<boolean> {
  const r = await enableAutoMerge(repoPath, branch, gh, ["--auto"], plan?.mode, plan);
  db.recordEvent(cardId, r.ok ? "card.automerge_armed" : "card.automerge_refused", {
    branch,
    ...(r.ok ? {} : { error: r.error, ...(boardMerges ? { boardMerges } : {}) }),
  });
  return r.ok;
}

/** Both ways a conflict can find nobody to hand itself to — see `resolveConflict`. */
const NO_AGENT = "this card has no running agent — start it again to resolve the conflict";

/**
 * Hand a conflict to the card's own agent, to settle in its own checkout.
 *
 * Deliberately fire-and-forget, with no marker and no coordinator: unlike a handoff or a wrapup,
 * there is nothing for the board to collect afterwards. The result is a commit, and the commit shows
 * up in `behind` on the next read of the integration state — so the card screen answers "is it done
 * yet" from git itself rather than from a flag we would have to keep true.
 *
 * Requires a LIVE agent. A card whose pane is gone is told to relaunch rather than having one
 * started under it: launching an agent spends the operator's quota, and that is always a tap.
 */
export async function resolveConflict(
  db: BoardDb,
  herdr: Mux,
  card: Card,
  /** The gesture that hit the conflict: a merge settles against the local base, a PR against origin's. */
  via: "merge" | "pr" = "merge",
): Promise<Result<{ paneId: string }>> {
  const state = await integrationFor(card);
  if (!state) return { ok: false, error: { kind: "refused", message: "this card has no branch to integrate" } };
  if (state.branchDirty) {
    return {
      ok: false,
      error: {
        kind: "refused",
        message: "the card's checkout already has uncommitted work — deal with that first, or the merge will bury it",
      },
    };
  }

  const session = db.openSessionFor(card.id);
  if (!session?.paneId) return { ok: false, error: { kind: "refused", message: NO_AGENT } };

  // Fetched again rather than trusted from the PR tap: this one can come long after it.
  let base = state.base;
  if (via === "pr") {
    const fetched = await fetchBase(card.repoPath!, state.base);
    if (!fetched.ok) return { ok: false, error: { kind: "git", message: fetched.error } };
    base = `origin/${state.base}`;
  }

  try {
    await promptAndConfirm(herdr, session.paneId, resolvePrompt(base, state.branch, via));
  } catch (err) {
    // THE SAME SITUATION as the check above, one step later: that one catches a session the board
    // knows is over, this one the pane that outlived its agent — which is what a restart leaves.
    if (isAgentGone(err)) return { ok: false, error: { kind: "refused", message: NO_AGENT } };
    return { ok: false, error: { kind: "herdr", message: (err as Error).message } };
  }
  db.recordEvent(card.id, "card.resolve_requested", { branch: state.branch, base, via, paneId: session.paneId });
  return { ok: true, value: { paneId: session.paneId } };
}

/**
 * What a reopened card's agent is told. The resolve prompt, behind the two things a fresh checkout
 * cannot tell it: that this PR was clean once, and what the card's closing report said — the agent
 * that wrote the code is gone, and that report is all that is left of its conversation.
 *
 * Pure + exported so the wording is reviewable — this prompt drives a real terminal.
 */
export function reopenPrompt(base: string, branch: string, url: string, report: string | null): string {
  return [
    [
      `This card was finished and its pull request (${url}) was opened clean, but ${base} has moved on`,
      "since and GitHub now reports a conflict. This checkout is that branch, restored from origin.",
      ...(report?.trim() ? ["", "The closing report written when the card was filed:", report.trim()] : []),
    ].join("\n"),
    resolvePrompt(base, branch, "pr"),
  ].join("\n\n");
}

const refused = (message: string): { ok: false; error: IntegrateError } => ({
  ok: false,
  error: { kind: "refused", message },
});

/**
 * Bring a filed card back to settle a conflict its PR met AFTER it was opened — ADR 0014, case 2.
 * Clean when opened, the card closed completely: pane, worktree, local branch. What survives is the
 * branch on origin, the PR and the closing report, and that is all this needs.
 *
 * The branch comes back from origin, `startCard` does the rest (worktree, agent, prompt — its herdr
 * races included), and the push that updates the PR stays the operator's tap, through the ordinary
 * PR gesture. A tap, like every start: it spends quota.
 *
 * GitHub is asked FRESH, not from the card screen's cache: a conflict settled on GitHub a minute ago
 * must not launch an agent onto nothing.
 */
export async function reopenForPr(
  db: BoardDb,
  herdr: Mux,
  cfg: Config,
  card: Card,
): Promise<Result<{ paneId: string }>> {
  if (db.openSessionFor(card.id)) return refused("this card already has an agent — hand it the conflict instead");
  const pr = await prStatusFor(card, Date.now, true);
  if (!pr) return refused("GitHub could not be asked about this card's PR — nothing was started");
  if (pr.state !== "open") return refused(`this PR is ${pr.state} — there is nothing left to settle`);
  if (!pr.conflicting) return refused("GitHub no longer reports a conflict on this PR — nothing was started");

  // `prStatusFor` answered, so the card has both.
  const restored = await restoreBranch(card.repoPath!, card.branch!);
  if (!restored.ok) return { ok: false, error: { kind: "git", message: restored.error } };
  const state = await integrationFor(card);
  if (!state) return refused("this card has no branch to integrate");
  const fetched = await fetchBase(card.repoPath!, state.base);
  if (!fetched.ok) return { ok: false, error: { kind: "git", message: fetched.error } };

  const base = `origin/${state.base}`;
  const prompt = reopenPrompt(base, state.branch, pr.url, lastSessionOf(db, card.id)?.handoffMd ?? null);
  const started = await startCard(db, herdr, cfg, card.id, { promptText: prompt });
  if (!started.ok) {
    return { ok: false, error: { kind: started.error.kind === "herdr" ? "herdr" : "refused", message: started.error.message } };
  }
  const { paneId } = started.value.worktree;
  // `keepWorktree` left the old agent in its pane: `startCard` adopts it and sends nothing.
  if (started.value.adopted) {
    try {
      await promptAndConfirm(herdr, paneId, prompt);
    } catch (err) {
      return { ok: false, error: { kind: "herdr", message: `agent adopted but the prompt failed: ${(err as Error).message}` } };
    }
  }
  db.recordEvent(card.id, "card.reopened", { reason: "pr-conflict", url: pr.url, branch: state.branch, base, paneId });
  return { ok: true, value: { paneId } };
}

/**
 * Close the card's pane, remove its worktree, delete its branch.
 *
 * Ordered so that a failure never leaves a worse state than it found: the pane goes first (a closed
 * pane is recoverable — the worktree is still there), then the checkout, then the branch. The branch
 * delete uses `git branch -d`, which enforces the same rule as our own gate — merged into the base,
 * or pushed — one step later and in git rather than in us.
 */
/**
 * Refuse cleanup while the card's closing report is still in flight.
 *
 * Filing a card Done fires the report into THIS SAME checkout (wrapup.ts) and returns immediately —
 * the note can still be minutes from landing. Removing the worktree now closes the pane mid-write and
 * deletes the directory the coordinator would have read it from, so the note is gone for good rather
 * than merely late. Pure given the last session, so the one real risk here — the edge case, not the
 * happy path — is testable without a fake git or herdr.
 */
export function wrapupGate(lastSession: CardSession | null): IntegrateError | null {
  if (!lastSession || !isPendingWrapup(lastSession)) return null;
  return {
    kind: "refused",
    message: "the agent is still writing its closing report — wait for it to finish, or the note is lost when the worktree goes",
  };
}

/**
 * Repoint every card forked from `deletedBranch` to `resolvedBase`, the ref the cleanup gate just
 * checked it against — or, on a merged PR ({@link notePrMerged}), the base it was squashed into.
 *
 * A dependent card's `baseRef` is persisted as the predecessor's branch name, frozen at fork time
 * (`cards.ts`). Deleting that branch here would otherwise leave it dangling forever: `resolveBase`
 * (git.ts) can't resolve a ref that no longer exists and silently falls back to `HEAD`, which empties
 * every diff and integration check the dependent ever shows again — with no error, just a card that
 * looks finished and offers no merge or PR. Repointing to `resolvedBase` changes nothing about the
 * dependent's diff when the predecessor was merged; when it was only PUSHED (cleaned up behind an
 * open PR), the predecessor's commits show up in the dependent's diff until that PR lands, which is
 * the honest reading — they really are not in the base yet.
 *
 * Only the LABEL moves. A dependent already started (and not yet filed) holds the predecessor's commits in its own branch
 * — squash-merged, they are not ancestors of the base, so its PR would carry them (and their `changes/`
 * fragment) a second time (ADR 0034). The board does not rewrite an agent's branch: it journals
 * `card.base_moved { from, to }` on that card, for its agent or the operator to merge `to` into it.
 * `moved: false` says there is nothing to merge: the branch is already in the base (a local merge), or
 * its work was thrown away (a discard).
 */
export function rebindDependents(db: BoardDb, deletedBranch: string, resolvedBase: string, reason = "predecessor branch deleted", moved = true): void {
  for (const dependent of db.listCards({ includeArchived: true })) {
    if (dependent.baseRef !== deletedBranch) continue;
    db.patchCard(dependent.id, { baseRef: resolvedBase }, reason);
    if (moved && dependent.status !== "done" && dependent.status !== "archived" && db.listEvents(dependent.id, 500).some((e) => e.type === "card.worktree")) {
      db.recordEvent(dependent.id, "card.base_moved", { from: deletedBranch, to: resolvedBase, reason });
    }
  }
}

export async function cleanupCard(
  db: BoardDb,
  herdr: Mux,
  card: Card,
  /**
   * DISCARD: throw the work away instead of refusing to.
   *
   * The one gesture in the board that destroys work on purpose, so it is a separate word rather than
   * a `force` flag someone reaches for to make an error go away. It skips the "is it integrated"
   * gate — that gate IS what it overrides — deletes the branch with `-D`, and files the card as
   * `archived`, because a card whose branch was thrown away is not done.
   */
  opts: { discard?: boolean } = {},
): Promise<Result<{ branch: string; discarded: number }>> {
  const state = await integrationFor(card);
  // The board itself landed this card's work (a PR it opened was merged, or it was folded into its lot's
  // branch). What the branch still holds is what came AFTER — the agent's closing bilan committed past the
  // fold, or commits a squash-merge never makes ancestors — and "ahead and not pushed" would refuse
  // that for ever, in silence: 28 finished CrewDesign lot cards kept their checkout this way.
  const landedByBoard = db.listEvents(card.id, 500).some((e) => e.type === "card.pr_merged" || e.type === "card.lot_merged");
  if (!opts.discard) {
    // `refusalFor` rather than `gate`, which would re-read the state we already have.
    let blocked = refusalFor(state, "cleanup");
    if (blocked === "not-merged" && landedByBoard) blocked = refusalFor(state && { ...state, ahead: 0 }, "cleanup");
    if (blocked) {
      db.recordEvent(card.id, "card.cleanup_refused", { reason: blocked });
      return { ok: false, error: { kind: "refused", message: refusalMessage(blocked, state) } };
    }
    // `discard` is exempt on purpose: it is the one gesture that already means "I know, throw it away
    // anyway", and gating it too would defeat that escape hatch.
    const refusal = wrapupGate(lastSessionOf(db, card.id));
    if (refusal) return { ok: false, error: refusal };
  } else if (!state) {
    return { ok: false, error: { kind: "refused", message: "this card has no branch to discard" } };
  }
  const branch = state!.branch;
  // While there is still a checkout to measure. Not on a discard: that work is thrown away, and a
  // review of it is a review of nothing.
  const landing = opts.discard ? {} : await landingStat(db, card);

  const session = db.openSessionFor(card.id);
  if (session?.paneId) {
    await closePanes(db, herdr, card.id, [session.paneId]);
    db.closeSession(session.id, opts.discard ? "abandoned" : "done");
  }

  // Two ways a checkout gets removed, and the second one matters more than it looks: a card whose
  // workspace herdr no longer knows (a restart, a workspace closed by hand) would otherwise be
  // unreachable forever — `git branch -d` refuses while a worktree holds the branch, and nothing
  // else in the app removes one.
  // A workspace herdr no longer knows (closed by hand, a restart) is the same card as one with no
  // workspace at all: git removes the checkout. Only `workspace_not_found` falls back — any other herdr
  // refusal (a dirty checkout) is right and stays one.
  let viaGit = !card.workspaceId;
  if (card.workspaceId) {
    try {
      // `force` ONLY on a discard, where throwing uncommitted work away is the request itself. A
      // cleanup has already been refused unless the checkout is clean, so it has nothing to force —
      // and if herdr refuses it anyway, something really is in there and the refusal is right.
      // `.board/` used to make this necessary everywhere; `ensureBoardExcluded` removed that.
      await herdr.removeWorktree({ workspaceId: card.workspaceId, force: opts.discard === true });
    } catch (err) {
      if (!(err as Error).message.includes("workspace_not_found")) {
        db.recordEvent(card.id, "card.cleanup_failed", { stage: "worktree", error: (err as Error).message });
        return { ok: false, error: { kind: "herdr", message: (err as Error).message } };
      }
      viaGit = true;
    }
  }
  if (viaGit) {
    const checkout = await worktreePathFor(card.repoPath!, branch);
    // No workspace went with it (hc has none), so no pane did either — and a card filed `done` has no
    // open session left to name its pane: close what sits in the checkout, even one already gone.
    await closeHcPanesIn(db, herdr, card.id, checkout ?? worktreeDirFor(card.repoPath!, branch));
    if (checkout) {
      const removed = await removeWorktreeAt(card.repoPath!, checkout);
      if (!removed.ok) {
        db.recordEvent(card.id, "card.cleanup_failed", { stage: "worktree", error: removed.error });
        return { ok: false, error: { kind: "git", message: removed.error } };
      }
    }
  }

  // Read before the branch goes: merged locally (`--no-ff` or not), its commits are already ancestors
  // of the base, and a dependent forked from it has nothing to merge. Squash-merged or only pushed, it does.
  const landed = !opts.discard && (await isAncestor(card.repoPath!, branch, state!.base));
  // `-d` asks for a branch merged into HEAD; a card folded into a lot's branch (ADR 0041) is merged into
  // that one. Reachable from its base is the same guarantee that nothing is lost.
  const deleted = await deleteBranch(card.repoPath!, branch, undefined, opts.discard || landed || landedByBoard);
  if (!deleted.ok) {
    // The checkout is already gone, so say what actually happened rather than claiming a clean run.
    db.recordEvent(card.id, "card.cleanup_failed", { stage: "branch", error: deleted.error });
    return { ok: false, error: { kind: "git", message: `worktree removed, but the branch is still there: ${deleted.error}` } };
  }
  rebindDependents(db, branch, state!.base, undefined, !opts.discard && !landed);

  if (opts.discard) {
    db.setStatus(card.id, "archived", "work discarded");
  }
  db.recordEvent(card.id, opts.discard ? "card.discarded" : "card.cleaned_up", {
    branch,
    ...(opts.discard ? { commits: state!.ahead, uncommitted: state!.branchDirty } : landing),
  });
  return { ok: true, value: { branch, discarded: opts.discard ? state!.ahead : 0 } };
}
