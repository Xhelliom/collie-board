import { useSyncExternalStore } from "react";

import type { RepoScope } from "./board";

// The repos with cards, for the project menu on every view. Rides `/api/cards` like unread.ts: whichever
// card fetch read it last publishes it here, so no route has to hand the list to the header.

let repos: RepoScope[] = [];
let key = "[]";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function publishCardRepos(next: RepoScope[]): void {
  const k = JSON.stringify(next);
  if (k === key) return; // every poll brings it back: same content, same reference, no re-render
  key = k;
  repos = next;
  for (const fn of listeners) fn();
}

export function useCardRepos(): RepoScope[] {
  return useSyncExternalStore(subscribe, () => repos);
}
