import { useSyncExternalStore } from "react";

import type { CardView, Lot } from "./board";

// Who is who on a shared board (ADR 0048 §5): per shared repo, this pair's git identity and every
// identity the repo knows. Rides `/api/cards` — whichever fetch read it last publishes it here, so the
// tile, the card page and the editor agree without a request of their own. Unshared repos are absent:
// that absence is what keeps all of this off a board nobody else sees.

export interface RepoIdentities {
  me: string | null;
  /** This installation's pair id — what a card's claim is compared with (ADR 0048 §7). Optional: older bridges omit it. */
  pair?: string | null;
  /** One email per person — `.collie/people.toml` aliases folded in (ADR 0064). */
  people: string[];
  /** Every email seen → its name and initials; optional: older bridges omit it. */
  names?: Record<string, { name: string; initials: string; email: string; photo?: string }>;
}

/** The person behind an email: its main email when `.collie/people.toml` lists it as an alias (ADR 0064), else itself. */
export function mainEmail(email: string, ids: Pick<RepoIdentities, "names"> | undefined): string {
  return ids?.names?.[email]?.email ?? email;
}

let current: Record<string, RepoIdentities> = {};
let key = "{}";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function publishIdentities(next: Record<string, RepoIdentities> | undefined): void {
  const k = JSON.stringify(next ?? {});
  if (k === key) return; // every poll brings it back: same content, same reference, no re-render
  key = k;
  current = next ?? {};
  for (const fn of listeners) fn();
}

export function useIdentities(): Record<string, RepoIdentities> {
  return useSyncExternalStore(subscribe, () => current);
}

/** A repo's identities, or undefined when it is not shared. */
export function useRepoIdentities(repo: string | null | undefined): RepoIdentities | undefined {
  const all = useIdentities();
  return repo ? all[repo] : undefined;
}

/** An email's local part; GitHub's masked address loses the account number before the login (bridge/people.ts). */
export function localPart(email: string): string {
  const local = email.split("@")[0] || email;
  return /@users\.noreply\.github\.com$/i.test(email) ? local.replace(/^\d+\+/, "") : local;
}

/** What a screen calls someone, this pair included: their name, else the email's local part. */
export function personName(email: string, ids?: Pick<RepoIdentities, "names">): string {
  return ids?.names?.[email]?.name ?? localPart(email);
}

/** « À moi »: a shared repo's card assigned to this pair. An unshared repo's card is everyone's — kept. */
export function assignedToMe(card: Pick<CardView, "repoPath" | "assignee">, ids: Record<string, RepoIdentities>): boolean {
  const repo = card.repoPath ? ids[card.repoPath] : undefined;
  return !repo || (repo.me !== null && card.assignee != null && mainEmail(card.assignee, repo) === mainEmail(repo.me, repo));
}

/** The creator of another pair's lot (ADR 0048 §7) — it is seen here, never launched or resumed. Null: this pair's, or unshared. */
export function lotOwner(lot: Pick<Lot, "repoPath" | "createdBy" | "createdPair">, ids: Record<string, RepoIdentities>): string | null {
  const pair = ids[lot.repoPath]?.pair;
  return pair && lot.createdPair && lot.createdPair !== pair ? (lot.createdBy ?? lot.createdPair) : null;
}

/** Another pair's claim that keeps a card from launching here (ADR 0048 §7); done or archived releases it. */
export function claimHolder(card: Pick<CardView, "repoPath" | "claim" | "status">, ids: Record<string, RepoIdentities>): NonNullable<CardView["claim"]> | null {
  const repo = card.repoPath ? ids[card.repoPath] : undefined;
  const c = card.claim;
  if (!repo?.pair || !c || c.pair === repo.pair || card.status === "done" || card.status === "archived") return null;
  return c;
}

/** Whose a card is, on a shared repo: where it runs (another pair's claim), else its assignee, else its author — main email. */
export function cardPerson(card: Pick<CardView, "assignee" | "createdBy" | "claim">, ids: Pick<RepoIdentities, "names">): string | null {
  const email = card.claim?.by ?? card.assignee ?? card.createdBy;
  return email ? mainEmail(email, ids) : null;
}

/** The « Qui » filter: `me` is « à moi », an email is that person's cards ({@link cardPerson}). No `who`: every card. */
export function matchesWho(card: Pick<CardView, "repoPath" | "assignee" | "createdBy" | "claim">, who: string | null, ids: Record<string, RepoIdentities>): boolean {
  if (!who) return true;
  if (who === "me") return assignedToMe(card, ids);
  const repo = card.repoPath ? ids[card.repoPath] : undefined;
  return !!repo && cardPerson(card, repo) === who;
}
