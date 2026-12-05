// How a run's PR lands on its base, so that main reads like a real project's history (ADR 0073).
// A lot of several cards: one commit per card (laid by `foldIntoLot`), merged in rebase to keep them.
// One card: squashed, under a message a person wrote the shape of — never the list of work commits.

import type { BoardDb, Card } from "./db.ts";
import type { MergeMode } from "./git.ts";

/** What `gh pr merge` is given: the mode, and for a squash the commit's subject and body. */
export interface MergePlan {
  mode: MergeMode;
  subject?: string;
  body?: string;
  /** Set when the plan is not the one wanted — said once on the card, never an error. */
  note?: string;
}

const TYPE: Record<string, string> = { feature: "feat", bug: "fix", test: "test", docs: "docs", chore: "chore", explore: "docs", business: "docs" };
const CONVENTIONAL = /^[a-z]+(\([^)]*\))?!?: /;

/** A card as a conventional commit: `type: title`, then 2-3 lines of its spec. Pure. */
export function humanMessage(card: Pick<Card, "title" | "spec" | "category">): { subject: string; body: string } {
  const title = card.title.trim().replace(/\s+/g, " ");
  const subject = (CONVENTIONAL.test(title) ? title : `${TYPE[card.category ?? ""] ?? "feat"}: ${title}`).slice(0, 100);
  const lines = (card.spec ?? "")
    .split("\n")
    .map((l) => l.replace(/^[\s>#*-]*(\d+[.)]\s+)?/, "").trim())
    .filter(Boolean)
    .slice(0, 3)
    .map((l) => (l.length > 100 ? `${l.slice(0, 99)}…` : l));
  return { subject, body: lines.join("\n") };
}

export const REBASE_OFF_NOTE =
  "rebase merge is not allowed on this repository: the lot is squashed into one commit — allowing it is the operator's repository setting";

/**
 * The merge for a PR carrying `cards` cards, given the modes the repo allows (`mergeModesOf`; empty
 * when unreadable). Several: rebase, or squash with a note when the repo refuses it. One: squash. Pure.
 */
export function mergePlanFor(cards: Pick<Card, "title" | "spec" | "category">[], allowed: MergeMode[], lotName?: string | null): MergePlan {
  if (cards.length === 1) return { mode: "squash", ...humanMessage(cards[0]!) };
  if (allowed.includes("rebase")) return { mode: "rebase" };
  return {
    mode: "squash",
    subject: `feat: ${lotName?.trim() || cards.map((c) => c.title.trim()).join(", ")}`.slice(0, 100),
    body: cards.map((c) => `- ${humanMessage(c).subject}`).join("\n"),
    note: REBASE_OFF_NOTE,
  };
}

/**
 * The plan for a run's PR: a lot's folded cards, or the card alone. `modes` is `mergeModesOf`, read
 * only for a lot of several (cached after the first ask).
 */
export async function runMergePlan(
  db: Pick<BoardDb, "getRun" | "runMembers" | "listEventsOf">,
  card: Card,
  modes: (repoPath: string) => Promise<MergeMode[]>,
): Promise<MergePlan> {
  const run = card.runId ? db.getRun(card.runId) : null;
  const folded = run?.integration === "lot" ? db.runMembers(run.id).filter((c) => db.listEventsOf(c.id, ["card.lot_merged"]).length > 0) : [];
  const cards = folded.length > 1 ? folded : [card];
  return mergePlanFor(cards, cards.length > 1 ? await modes(card.repoPath!) : [], run?.name);
}
