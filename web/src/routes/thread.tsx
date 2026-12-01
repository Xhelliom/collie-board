import { useSearchParams } from "react-router";

import { AppHeader } from "@/components/app-header";
import { ABOVE_TAB_BAR } from "@/components/app-nav";
import { BoardTabs, RepoTitle } from "@/components/board-tabs";
import { CardComments } from "@/components/card-comments";
import { useRepoCards } from "@/components/project-thread";
import { useT } from "@/i18n";
import { loadRepoScope, projectThread, repoName } from "@/lib/board";
import { cn } from "@/lib/utils";

// The project's thread, a tab of the board: the same thread as a card's, on the repo (ADR 0048 on a
// shared one, local otherwise). The cards are read for the titles a comment may cite — and the identities
// the mentions need.
export function ThreadRoute() {
  const t = useT();
  const repo = useSearchParams()[0].get("repo") ?? loadRepoScope();
  const repoCards = useRepoCards(repo);

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-screen-sm flex-1 flex-col lg:max-w-none">
      <AppHeader children={<RepoTitle repos={repo ? [{ path: repo, name: repoName(repo) }] : []} />} />
      <BoardTabs />
      <h1 className="sr-only">{t("tabs.thread")}</h1>
      {/* The thread fills the tab, its box pinned at the bottom, clear of the phone's tab bar. */}
      <main className={cn("flex min-h-0 flex-1 flex-col px-3 pt-1 pb-3 lg:p-5", ABOVE_TAB_BAR)}>
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
          {repo ? (
            <CardComments thread={projectThread(repo)} repoPath={repo} cards={repoCards} poll />
          ) : (
            <p className="px-2 py-16 text-center text-sm text-muted-foreground">{t("settings.repo.pick")}</p>
          )}
        </div>
      </main>
    </div>
  );
}
