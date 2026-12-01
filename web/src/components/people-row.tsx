import { useT } from "@/i18n";
import type { CardView } from "@/lib/board";
import { cardPerson, mainEmail, personName, type RepoIdentities } from "@/lib/identities";
import { cn } from "@/lib/utils";

/**
 * Who works on what, at the head of a shared project: one pill per person with cards in flight
 * (working / review, {@link cardPerson}), a press filters the page on them (`?who=<email>`). Read from
 * the cards the page already has — no request. Absent on an unshared repo.
 */
export function PeopleRow({
  ids,
  cards,
  who,
  onPick,
}: {
  ids: RepoIdentities | undefined;
  cards: CardView[];
  who: string | null;
  onPick: (who: string | null) => void;
}) {
  const t = useT();
  if (!ids) return null;
  const counts = new Map<string, number>();
  for (const c of cards) {
    if (c.status !== "working" && c.status !== "review") continue;
    const p = cardPerson(c, ids);
    if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  const me = ids.me ? mainEmail(ids.me, ids) : null;
  const name = (email: string) => (email === me ? t("people.me") : (ids.names?.[email]?.name ?? personName(email, me, t("people.me"))));
  return (
    <div role="group" aria-label={t("people.working")} className="flex flex-wrap items-center gap-1.5 px-1">
      {[...counts].sort((a, b) => b[1] - a[1]).map(([email, n]) => (
        <button
          key={email}
          type="button"
          title={email}
          aria-pressed={who === email}
          onClick={() => onPick(who === email ? null : email)}
          className={cn(
            "inline-flex min-h-11 items-center gap-1.5 rounded-full border bg-card/70 px-3 py-1 text-xs font-medium transition-colors sm:min-h-8",
            who === email ? "border-foreground/50 bg-accent" : "hover:border-foreground/25",
          )}
        >
          <span className="size-2 rounded-full bg-status-working" />
          {name(email)}
          <span className="text-muted-foreground">{n}</span>
        </button>
      ))}
    </div>
  );
}
