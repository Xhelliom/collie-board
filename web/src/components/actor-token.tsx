import { useT } from "@/i18n";
import type { Actor } from "@/lib/card-fiche";
import { cn } from "@/lib/utils";

/** A person on a shared board: initials on a round token whose hue comes from the email. */
export interface PersonToken {
  email: string;
  initials: string;
  name: string;
  /** Same-origin URL of the photo they set in « Mon profil »; absent: the initials. */
  photo?: string;
}

/** A stable hue per email — the same person is the same colour on every screen and every pair. */
export function personHue(email: string): number {
  let h = 0;
  for (const c of email.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}

// Who did it, as the board's official token: a letter on a tinted square (A L C O B T, index.css
// § Actor token). Shared by a card's history and the Recette timeline. The name is spoken, and shown
// beside the token when `named`. A `person` instead of an `actor` is the round variant: initials on
// their own colour (the tile and the card page of a shared repo).
export function ActorToken({
  named,
  className,
  ...who
}: ({ actor: Actor; person?: never } | { person: PersonToken; actor?: never }) & { named?: boolean; className?: string }) {
  const t = useT();
  const name = who.person ? who.person.name : t(`fiche.actor.${who.actor}`);
  const token = (
    <span
      data-actor={who.actor}
      data-person={who.person ? "" : undefined}
      // Set through the CSSOM by React, so the strict CSP (no inline style attribute) lets it through.
      style={who.person ? ({ "--person-hue": personHue(who.person.email) } as React.CSSProperties) : undefined}
      className="actor-token"
      role={named ? undefined : "img"}
      aria-label={named ? undefined : name}
      title={name}
      aria-hidden={named || undefined}
    >
      {who.person?.photo ? <img src={who.person.photo} alt="" className="size-full rounded-full object-cover" /> : who.person ? who.person.initials : t(`actor.letter.${who.actor}`)}
    </span>
  );
  if (!named) return <span className={cn("inline-flex", className)}>{token}</span>;
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      {token}
      <span>{name}</span>
    </span>
  );
}
