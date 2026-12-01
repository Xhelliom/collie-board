import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import type { CardView } from "@/lib/board";
import { claimHolder, mainEmail, personName, useIdentities, type RepoIdentities } from "@/lib/identities";
import { ActorToken, type PersonToken } from "@/components/actor-token";

type PeopleCard = Pick<CardView, "repoPath" | "createdBy" | "assignee" | "claim" | "status">;

/** An email as a token: its person's main email (the colour), name and initials from `.collie/people.toml`. */
export function personOf(email: string, ids: RepoIdentities, meLabel: string): PersonToken {
  const known = ids.names?.[email];
  const main = mainEmail(email, ids);
  const local = email.split("@")[0] || email;
  return {
    email: main,
    name: ids.me && main === mainEmail(ids.me, ids) ? meLabel : (known?.name ?? personName(email, ids.me, meLabel)),
    initials: known?.initials || local.slice(0, 2).toUpperCase(),
    ...(known?.photo ? { photo: known.photo } : {}),
  };
}

/**
 * Who filed a card and who it is for, on a shared board (ADR 0048 §5): « par alice » when someone
 * else created it, a chip « à bob » when it is assigned, « en cours chez carol » while another pair
 * holds it (§7). The tokens carry every one of them, the creator included even when it is me.
 * Nothing at all on an unshared repo.
 */
export function useCardPeople(card: PeopleCard) {
  const t = useT();
  const all = useIdentities();
  const ids = card.repoPath ? all[card.repoPath] : undefined;
  if (!ids) return null;
  const tok = (email: string | null | undefined) => (email ? personOf(email, ids, t("people.me")) : null);
  const creator = tok(card.createdBy);
  const by = card.createdBy && card.createdBy !== ids.me ? creator : null;
  const to = tok(card.assignee);
  const at = tok(claimHolder(card, all)?.by);
  return creator || to || at ? { creator, by, to, at } : null;
}

/** The tile's tokens: the creator, then the assignee — or, unassigned, whoever is running it. */
export function CardPeopleTokens({ card, className }: { card: PeopleCard; className?: string }) {
  const people = useCardPeople(card);
  if (!people) return null;
  const tokens = [people.creator, people.to ?? people.at].filter((p): p is PersonToken => !!p);
  if (!tokens.length) return null;
  return (
    <span className={cn("flex shrink-0 items-center gap-0.5", className)}>
      {tokens.map((p, i) => (
        <ActorToken key={i} person={p} />
      ))}
    </span>
  );
}

export function CardPeople({ card, className }: { card: PeopleCard; className?: string }) {
  const t = useT();
  const people = useCardPeople(card);
  if (!people) return null;
  return (
    <span className={cn("flex shrink-0 items-center gap-1.5", className)}>
      {people.by && (
        <span title={card.createdBy ?? undefined} className="flex items-center gap-1">
          <ActorToken person={people.by} />
          {t("people.by", { name: people.by.name })}
        </span>
      )}
      {people.to && (
        <span title={card.assignee ?? undefined} className="flex items-center gap-1 rounded-sm border border-foreground/20 bg-accent px-1.5 py-px font-medium text-foreground">
          <ActorToken person={people.to} />
          {t("people.to", { name: people.to.name })}
        </span>
      )}
      {people.at && (
        <span title={card.claim?.by} className="flex items-center gap-1 rounded-sm bg-status-working/15 px-1.5 py-px font-medium text-status-working">
          <ActorToken person={people.at} />
          {t("people.runningAt", { name: people.at.name })}
        </span>
      )}
    </span>
  );
}
