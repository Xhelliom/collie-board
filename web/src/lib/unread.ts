import { useEffect, useSyncExternalStore } from "react";

// Unread comments per thread — a card id, or `repo:<path>` for a project's thread. Rides `/api/cards` like
// the identities (identities.ts): whichever fetch read it last publishes it here; no request of its own.
// « Unread » is the bridge's: a colleague's or an agent's line past this pair's last opening of the thread.
// A thread on screen counts zero at once: the bridge marks it read on that same GET, the next poll agrees.

let server: Record<string, number> = {};
let key = "{}";
let view: Record<string, number> = {};
const open = new Map<string, number>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function refresh() {
  view = Object.fromEntries(Object.entries(server).filter(([k]) => !open.get(k)));
  for (const fn of listeners) fn();
}

export function publishUnread(next: Record<string, number> | undefined): void {
  if (next === undefined) return; // an older bridge says nothing
  const k = JSON.stringify(next);
  if (k === key) return; // every poll brings it back: same content, same reference, no re-render
  key = k;
  server = next;
  refresh();
}

/** Every thread's unread count; a thread with none is absent. */
export function useUnread(): Record<string, number> {
  return useSyncExternalStore(subscribe, () => view);
}

/** The thread a `GET|POST` route reads (lib/board's `cardThread`/`projectThread`) → its key. */
export function threadKeyOf(route: string): string {
  const u = new URL(route, "http://x");
  const card = /^\/api\/cards\/([^/]+)\/comments$/.exec(u.pathname);
  return card ? decodeURIComponent(card[1]!) : `repo:${u.searchParams.get("repo") ?? ""}`;
}

/** While this thread is on screen, it has nothing unread. */
export function useThreadOnScreen(route: string): void {
  useEffect(() => {
    const k = threadKeyOf(route);
    open.set(k, (open.get(k) ?? 0) + 1);
    refresh();
    return () => {
      open.set(k, open.get(k)! - 1);
      // Read until the next poll says otherwise: the bridge marked it on the GET that opened it.
      server = Object.fromEntries(Object.entries(server).filter(([x]) => x !== k));
      key = "";
      refresh();
    };
  }, [route]);
}

/** A project's thread key — the bridge's `repo:<path>`. */
export const projectThreadKey = (repo: string): string => `repo:${repo}`;

/** Unread over every project's thread: the Projects entry's pill. */
export const projectsUnread = (unread: Record<string, number>): number =>
  Object.entries(unread).reduce((n, [k, v]) => (k.startsWith("repo:") ? n + v : n), 0);
