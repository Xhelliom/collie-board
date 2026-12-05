// "PR & done" (ADR 0035): the tap opens the PR and journals `card.pr_follow`; the card is filed only
// when the PR merges. This follows those PRs on `engine.onUpdate` — no timer — reading everything from
// the journal, so a bridge restart picks every follow up again on its first tick.

import type { BoardDb, Card } from "./db.ts";
import { parseGate, runGate, type GateResult } from "./gate.ts";
import { worktreePathFor, type PrStatus } from "./git.ts";
import { humanMessage } from "./merge-plan.ts";
import type { Mux } from "./mux/mux.ts";
import { askEvery, mergeWhenReady, notePrOutcome, prStatusFor, type MergeGate } from "./integrate.ts";
import { exclusive, integrating } from "./integration-lock.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { fileAsDone } from "./wrapup.ts";

/** GitHub's checks take minutes; the tick is 1.5 s. Same pace as a run's `land` step. */
const FOLLOW_EVERY_MS = 30_000;

export interface FollowPorts {
  /** `prStatusFor(card, now, true)`: fresh, a cached "open" would hide a merge. */
  prStatus(card: Card): Promise<PrStatus | null>;
  /** The gate verdict for this follow, run at most once and journaled as `run.gate { runId }`. */
  gate(card: Card, runId: string): Promise<MergeGate>;
  /** `mergeWhenReady` — journals `run.merge` (and `card.pr_merged` when it merged). "busy": a gesture holds the card. */
  land(card: Card, gate: MergeGate): Promise<void | "busy">;
  fileAsDone(card: Card): void;
  /** A gesture holds the card's integration lock (`integrating`): no `gh` at all until it is released. */
  held(card: Card): boolean;
}

/** card id → the follow on its current PR, folded from the PR events oldest first. Pure + exported. */
export function followsOf(events: readonly { id: number; cardId: string | null; type: string }[]): Map<string, { followId: number; merged: boolean }> {
  const out = new Map<string, { followId: number | null; merged: boolean }>();
  for (const e of events) {
    if (!e.cardId) continue;
    if (e.type === "card.pr_opened") out.set(e.cardId, { followId: null, merged: false });
    // `pr_updated` with no PR open in the journal: one the agent opened itself (`gh pr create`). After a
    // merge it is a NEW PR, like `openPrsOf`/`foldFacts` read it — a stale `merged` would file the card done.
    else if (e.type === "card.pr_updated") { if (!out.get(e.cardId) || out.get(e.cardId)!.merged) out.set(e.cardId, { followId: null, merged: false }); }
    else if (e.type === "card.pr_closed") out.delete(e.cardId);
    else if (e.type === "card.pr_merged") { const f = out.get(e.cardId); if (f) f.merged = true; }
    // A re-push of a PR already open journals `pr_updated`, not `pr_opened`: the follow attaches to the open PR.
    else if (e.type === "card.pr_follow") { const f = out.get(e.cardId); if (f && !f.merged) f.followId = e.id; }
  }
  return new Map([...out].flatMap(([id, f]) => (f.followId === null ? [] : [[id, { followId: f.followId, merged: f.merged }]])));
}

export const followRunId = (followId: number): string => `pr-follow-${followId}`;

export class PrFollower {
  private readonly asked = new Map<string, number>();
  private readonly busy = new Set<string>();

  constructor(
    private readonly db: BoardDb,
    private readonly ports: FollowPorts,
    private readonly now: () => number = Date.now,
  ) {}

  update(snap: EngineSnapshot): void {
    if (snap.bridge === "disconnected") return;
    for (const [cardId, { followId, merged }] of followsOf(this.db.listPrEvents())) {
      const card = this.db.getCard(cardId);
      if (!card || card.status === "done" || card.status === "archived" || this.busy.has(cardId)) continue;
      // Merged while the bridge was down between the merge and the filing: file it now.
      if (merged) { this.ports.fileAsDone(card); continue; }
      // A push (and its pre-push hook) can hold the lock for minutes: asking GitHub on every 1.5 s tick
      // meanwhile would only end in `land` → busy. Skip the card, `asked` untouched; resume once free.
      if (this.ports.held(card)) continue;
      const asked = this.asked.get(cardId);
      if (asked !== undefined && this.now() - asked < FOLLOW_EVERY_MS) continue;
      // A stopped follow (red check, conflict…) is only watched for a merge by hand: slower and slower
      // while its PR stays open (ADR 0036), never a `gh pr view` every 30 s for days.
      const stop = this.stoppedAt(cardId, followRunId(followId));
      if (asked !== undefined && stop !== null && this.now() - asked < askEvery(this.now() - stop)) continue;
      this.asked.set(cardId, this.now());
      this.busy.add(cardId);
      void this.tick(card, followRunId(followId))
        .catch(() => {})
        .finally(() => this.busy.delete(cardId));
    }
  }

  /** When this follow stopped merging — its last `run.merge` is not a wait — or null while it still merges. */
  private stoppedAt(cardId: string, runId: string): number | null {
    const last = this.db.listEvents(cardId, 200).find((e) => e.type === "run.merge" && (e.payload as { runId?: string }).runId === runId);
    return last && !(last.payload as { wait?: boolean }).wait ? last.ts : null;
  }

  /** One ask. Exported through `update` only; public so a test can await it. */
  async tick(card: Card, runId: string): Promise<void> {
    // The PR's state FIRST, every time: a merge by hand or by GitHub's auto-merge files the card even
    // on a follow that has stopped merging.
    const pr = await this.ports.prStatus(card);
    notePrOutcome(this.db, card.id, pr);
    if (pr?.state === "merged") return this.ports.fileAsDone(this.db.getCard(card.id)!);
    // Unreadable (null) goes on to `land`, which counts it as a wait up to MAX_UNREADABLE (ADR 0036).
    if (pr && pr.state !== "open") return;
    // A red check, a red gate, a conflict: the board said no and why (`run.merge`). The board stops
    // merging there — a new "PR & done" tap after the fix journals a new follow. Only a wait (checks
    // running, GitHub not done computing or unreadable — ADR 0036) asks again.
    if (this.stoppedAt(card.id, runId) !== null) return;
    if ((await this.ports.land(card, await this.ports.gate(card, runId))) === "busy") {
      this.asked.delete(card.id); // a gesture holds the card (integration-lock.ts): ask on the next tick
      return;
    }
    const merge = this.db.listEvents(card.id, 20).find((e) => e.type === "run.merge" && (e.payload as { runId?: string }).runId === runId);
    if ((merge?.payload as { merged?: boolean } | undefined)?.merged) this.ports.fileAsDone(this.db.getCard(card.id)!);
  }
}

/** The real ports, gated like a run (ADR 0027/0029): the repo's gate runs once in the card's checkout. */
export function prFollowHook(db: BoardDb, herdr: Mux): (snap: EngineSnapshot) => void {
  const follower = new PrFollower(db, {
    prStatus: (card) => prStatusFor(card, Date.now, true),
    gate: async (card, runId) => {
      // Opened by an agent on a peer (remote-idle.ts): nobody here reviewed it, and its checkout is there.
      if (card.environment) return { runId, ok: false, why: "a card run on a peer — its PR is merged by hand, the board files the card at the merge" };
      const command = db.cardGate(card);
      if (!command) return { runId, ok: true, why: "no gate set" };
      const ran = db.listEvents(card.id, 200).find((e) => e.type === "run.gate" && (e.payload as { runId?: string }).runId === runId);
      let ok = (ran?.payload as { ok?: boolean } | undefined)?.ok;
      if (ok === undefined) {
        const argv = parseGate(command);
        const worktree = card.repoPath && card.branch ? await worktreePathFor(card.repoPath, card.branch) : null;
        const r: GateResult = !argv ? { kind: "error", message: "empty gate command" } : !worktree ? { kind: "error", message: "the checkout is gone" } : await runGate(argv, worktree, undefined, card.id);
        ok = r.kind === "pass";
        db.recordRunEvent(card.id, "run.gate", { runId, command, ok, ...(r.kind === "fail" ? { summary: r.summary } : r.kind === "error" ? { summary: r.message } : r.note ? { note: r.note } : {}) });
      }
      return { runId, ok, why: ok ? "gate green" : "the gate is red — not merging" };
    },
    land: async (card, gate) => ((await exclusive(integrating, card.id, () => mergeWhenReady(db, card.id, card.repoPath!, card.branch!, { ...gate, merge: { mode: "squash", ...humanMessage(card) } }))).busy ? "busy" : undefined),
    fileAsDone: (card) => fileAsDone(db, herdr, card),
    held: (card) => integrating.has(card.id),
  });
  return (snap) => follower.update(snap);
}
