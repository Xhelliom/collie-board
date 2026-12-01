import { useSearchParams } from "react-router";

import { AppHeader } from "@/components/app-header";
import { BoardTabs, RepoTitle } from "@/components/board-tabs";
import { CardComments } from "@/components/card-comments";
import { useRepoCards } from "@/components/project-thread";
import { useT } from "@/i18n";
import { loadRepoScope, projectThread, repoName } from "@/lib/board";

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
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 pb-24 lg:p-5">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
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
