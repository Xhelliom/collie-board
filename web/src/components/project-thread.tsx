import { useEffect, useState } from "react";
import { MessageCircle } from "lucide-react";

import { CardComments } from "@/components/card-comments";
import { BottomSheet } from "@/components/ui/sheet";
import { useT } from "@/i18n";
import { fetchCardsSummary, projectThread, type CardView } from "@/lib/board";
import { projectThreadKey, useUnread } from "@/lib/unread";
import { UnreadBadge } from "@/components/unread-badge";

/** The repo's cards, for the titles a project comment may cite (and the identities its mentions need). */
export function useRepoCards(repo: string | null, on = true): CardView[] {
  const [cards, setCards] = useState<CardView[]>([]);
  useEffect(() => {
    if (!on) return;
    const ac = new AbortController();
    fetchCardsSummary(ac.signal).then(
      (r) => setCards(r.cards),
      () => {},
    );
    return () => ac.abort();
  }, [on]);
  return cards.filter((c) => c.repoPath === repo);
}

/**
 * The bubble of every board view's header: the project's thread over the view, without leaving it — a
 * side panel on a wide screen, a sheet from the bottom on a phone (`BottomSheet` is both).
 */
export function ProjectThreadButton({ repo }: { repo: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const cards = useRepoCards(repo, open);
  const unread = useUnread()[projectThreadKey(repo)];
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t("project.threadOpen")}
        title={t("project.threadOpen")}
        className="relative inline-flex size-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <MessageCircle className="size-4" />
        <UnreadBadge count={unread} className="absolute -right-0.5 -top-0.5" />
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title={t("tabs.thread")} className="max-lg:h-[82dvh]">
        {open && <CardComments thread={projectThread(repo)} repoPath={repo} cards={cards} poll />}
      </BottomSheet>
    </>
  );
}
