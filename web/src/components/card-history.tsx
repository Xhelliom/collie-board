import { useState, type ReactNode } from "react";

import { useT } from "@/i18n";
import { Panel, PanelLink } from "@/components/card-panel";
import { CollapsibleText } from "@/components/collapsible-text";
import { CardJournal, describeEvent } from "@/components/card-journal";
import { historyRows, type Who } from "@/lib/card-fiche";
import { useRepoIdentities } from "@/lib/identities";
import { personOf } from "@/components/card-people";
import { ActorToken } from "@/components/actor-token";
import { ago } from "@/lib/project-facts";
import type { BoardEvent, CardView } from "@/lib/board";

// The card's history: one line per key step — when, WHO (the agent, the lead, the copilot, the
// orchestrator, the board, you), what. The raw journal (with « Restaurer ») and anything the caller
// adds (sessions, rounds with the lead) sit behind « Journal complet ». Timeline and journal in one.


export function CardHistory({
  card,
  events,
  milestoneEvents,
  count,
  onRestore,
  more,
}: {
  card: Pick<CardView, "repoPath" | "origin" | "originCardId" | "createdBy">;
  events: BoardEvent[];
  milestoneEvents?: BoardEvent[];
  count?: ReactNode;
  onRestore: (eventId: number) => Promise<void>;
  /** Shown with the full journal: the sessions, the rounds with the lead. */
  more?: ReactNode;
}) {
  const t = useT();
  const [full, setFull] = useState(false);
  const ids = useRepoIdentities(card.repoPath);
  const rows = historyRows(milestoneEvents ?? events, events, card, describeEvent, (n) => t("timeline.sentBack", { count: n }), !!ids);
  const token = (who: Who, className: string) =>
    who === null ? (
      <span className={className} />
    ) : typeof who === "string" ? (
      <ActorToken actor={who} named className={className} />
    ) : (
      <ActorToken person={personOf(who.by, ids!)} named className={className} />
    );
  return (
    <Panel
      title={t("fiche.history")}
      count={count}
      actions={
        (events.length > 0 || more) && (
          <PanelLink expanded={full} onClick={() => setFull((v) => !v)}>
            {full ? t("fiche.history.hideJournal") : t("fiche.history.journal")}
          </PanelLink>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("fiche.history.empty")}</p>
      ) : (
        <ol className="flex flex-col">
          {rows.map((r) => (
            <li key={r.id} className="grid grid-cols-[64px_128px_minmax(0,1fr)] gap-x-3 py-1.5 text-sm max-sm:grid-cols-[minmax(0,1fr)] max-sm:gap-y-0.5">
              <span className="whitespace-nowrap text-[13px] tabular-nums text-muted-foreground max-sm:hidden">{ago(r.ts)}</span>
              {token(r.actor, "text-[13px] font-medium max-sm:hidden")}
              {/* Phone: time and actor share one small line over the sentence. */}
              <span className="flex items-center gap-2 text-xs text-muted-foreground sm:hidden">
                {token(r.actor, "text-foreground")} {ago(r.ts)}
              </span>
              <CollapsibleText lines={2} className="min-w-0 whitespace-pre-wrap break-words">
                {r.text}
              </CollapsibleText>
            </li>
          ))}
        </ol>
      )}
      {full && (
        <div className="flex flex-col gap-4 border-t border-border/60 pt-3">
          {more}
          <CardJournal events={events} repo={card.repoPath} onRestore={onRestore} />
        </div>
      )}
    </Panel>
  );
}

