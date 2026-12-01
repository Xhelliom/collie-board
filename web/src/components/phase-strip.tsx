import { Check } from "lucide-react";

import { useT } from "@/i18n";
import { toValidate, type ProjectPhase } from "@/lib/project";
import { cn } from "@/lib/utils";

// The phases at a glance, above the blocks: validated (one count when there are many), the one in
// progress, those to validate and to come. Read from what the view already holds — no fetch. It
// scrolls on its own; the page never does.

const CHIP = "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold whitespace-nowrap";
const MAX_NAMED = 2;

export function PhaseStrip({
  closed,
  currents,
  following,
  onClosed,
  onPhase,
}: {
  closed: ProjectPhase[];
  currents: ProjectPhase[];
  following: ProjectPhase[];
  onClosed: () => void;
  onPhase: (p: ProjectPhase, current: boolean) => void;
}) {
  const t = useT();
  if (closed.length + currents.length + following.length < 2) return null;
  const done = "border-status-done/40 bg-status-done/15 text-status-done";
  const named = closed.length <= MAX_NAMED;
  return (
    <nav aria-label={t("project.strip.aria")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:-mx-6 lg:px-6">
      {named ? (
        closed.map((p) => (
          <button key={p.key} type="button" onClick={onClosed} className={cn(CHIP, done)}>
            <Check aria-hidden="true" className="size-3.5" />
            {p.title}
          </button>
        ))
      ) : (
        <button type="button" onClick={onClosed} className={cn(CHIP, done)}>
          <Check aria-hidden="true" className="size-3.5" />
          {t("project.strip.closed", { count: closed.length })}
        </button>
      )}
      {currents.map((p) => (
        <button
          key={p.key}
          type="button"
          aria-current="step"
          onClick={() => onPhase(p, true)}
          className={cn(CHIP, "border-status-working bg-status-working text-background shadow-(--shadow-2)")}
        >
          {p.title || t("project.noPhase")}
        </button>
      ))}
      {following.map((p) => (
        <button
          key={p.key}
          type="button"
          onClick={() => onPhase(p, false)}
          className={cn(
            CHIP,
            toValidate(p) ? "border-status-review/50 bg-status-review/15 text-status-review" : "border-dashed text-muted-foreground",
          )}
        >
          {p.title || t("project.noPhase")}
        </button>
      ))}
    </nav>
  );
}
