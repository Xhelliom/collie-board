import { useEffect, useState } from "react";
import { Bell, ChevronDown, X } from "lucide-react";
import { useNavigate, useRevalidator, useRouteLoaderData } from "react-router";

import { getLocale, useT } from "@/i18n";
import { BottomSheet } from "@/components/ui/sheet";
import { deleteNotifyLogEntry, getNotifyLog, markAllNotifyLogRead, markNotifyLogEntryRead } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { ROOT_ROUTE_ID, type HomeData } from "@/lib/loaders";
import { cardPath, projectPath } from "@/lib/board";
import { panePath } from "@/lib/nav";
import { notifyCardId, notifyContent } from "@/lib/notify-content";
import type { NotifyLogEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

// The bell, in the app header (app-header.tsx), on every screen. A push notification collapses into
// one live slot and is retracted the moment the work is handled — right for a lock screen, and the
// reason a ping you slept through leaves no trace. This is where it does: the bridge records every
// alert it fires (bridge/notify-log.ts). One short line per entry under its category (to-do first);
// a tap unfolds the detail and its links to the card, the terminal or the lot.
//
// Fetched when the sheet opens, not polled: history doesn't move while you aren't looking at it, and
// the snapshot poll runs every 1.5s — putting 50 entries in it would be a permanent tax for a list
// consulted once in a while.

/** A history row IS the notification that fired, re-rendered — same composition, plus the subtitle
 *  the copilot back-patched into the entry after the push had already gone out. */
const content = (e: NotifyLogEntry) => notifyContent(e, e.subtitle ?? null, getLocale());

type Category = NonNullable<NotifyLogEntry["category"]>;

/** In reading order. One solid colour per meaning, the board's own: orange asks, green landed. */
const CATEGORIES: readonly { key: Category; solid: string; tint: string }[] = [
  { key: "todo", solid: "bg-status-blocked", tint: "bg-status-blocked/10" },
  { key: "shipped", solid: "bg-status-done", tint: "" },
  { key: "info", solid: "bg-status-info", tint: "" },
];

const categoryOf = (e: NotifyLogEntry): Category => e.category ?? "todo";
const rank = (e: NotifyLogEntry) => CATEGORIES.findIndex((c) => c.key === categoryOf(e));

/** Where an entry can take you, most useful first. A "card to read" leads with its card, anything
 *  else with the pane (lib/notify-content.ts's `notifyCardId`, the push's own rule). */
function linksOf(e: NotifyLogEntry) {
  const links: { label: "bell.openCard" | "bell.openPane" | "bell.openLot" | "bell.openProject" | "bell.openThread"; to: string }[] = [];
  if (e.paneId) links.push({ label: "bell.openPane", to: panePath(e.paneId, e.session) });
  if (e.cardId) {
    const card = { label: "bell.openCard" as const, to: cardPath(e.cardId) };
    if (notifyCardId(e)) links.unshift(card);
    else links.push(card);
  }
  const f = e.fact;
  if (!e.cwd) return links;
  if (f?.kind === "lotDone" || f?.kind === "lotHalted") links.push({ label: "bell.openLot", to: projectPath(e.cwd) });
  else if (f?.kind === "goal" || f?.kind === "orchestratorStopped") links.push({ label: "bell.openProject", to: projectPath(e.cwd) });
  else if (f?.kind === "mention" && f.thread) links.push({ label: "bell.openThread", to: `/board/thread?repo=${encodeURIComponent(e.cwd)}` });
  return links;
}

export function NotificationBell() {
  const t = useT();
  const [open, setOpen] = useState(false);
  // The badge count rides the snapshot poll (bridge sends notifications.count — unread only) rather
  // than fetching the history: 50 entries every 1.5s to render one number.
  const root = useRouteLoaderData(ROOT_ROUTE_ID) as HomeData | undefined;
  const count = root?.notifyCount ?? 0;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={count > 0 ? t("notifications.titleCount", { count }) : t("notifications.title")}
        className="relative flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground active:bg-muted"
      >
        <Bell className="size-[18px]" />
        {count > 0 && (
          <span
            aria-hidden
            className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-sm bg-status-blocked px-1 text-[10px] font-bold tabular-nums text-white"
          >
            {count}
          </span>
        )}
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title={t("notifications.title")}>
        {open && <NotifyLogList onPick={() => setOpen(false)} />}
      </BottomSheet>
    </>
  );
}

/** Mounted only while the sheet is open, so its fetch runs on open and its state resets on close. */
function NotifyLogList({ onPick }: { onPick: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const [entries, setEntries] = useState<NotifyLogEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Category | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  // Entries tapped during this visit: read from now on, but not folded from under the thumb.
  const [tapped, setTapped] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    let live = true;
    getNotifyLog()
      .then((e) => live && setEntries(e))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  if (failed) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{t("notifications.failed")}</p>;
  }
  if (entries === null) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{t("common.loading")}</p>;
  }
  if (entries.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {t("notifications.empty")}
      </p>
    );
  }

  // Dismiss is optimistic — the row leaves under your thumb — but the bridge is what makes it stick
  // across a close/reopen, so a failed DELETE puts the entry back where it was (newest id first)
  // rather than pretending it's gone until the next fetch says otherwise.
  const dismiss = (entry: NotifyLogEntry) => {
    setEntries((prev) => prev?.filter((e) => e.id !== entry.id) ?? prev);
    deleteNotifyLogEntry(entry.id).catch(() =>
      setEntries((prev) => (prev ? [...prev, entry].sort((a, b) => b.id - a.id) : prev)),
    );
  };

  // Marking is not dismissing: every row stays, it just stops counting. Optimistic like the dismiss
  // above, and rolled back to what was on screen if the bridge refuses — the bridge is what holds
  // the read state, so a client-only mark would walk right back in on the next open.
  const markAllRead = () => {
    const before = entries;
    setEntries((prev) => prev?.map((e) => (e.read ? e : { ...e, read: true })) ?? prev);
    markAllNotifyLogRead().then(
      () => revalidator.revalidate(),
      () => setEntries(before),
    );
  };

  // Tapping IS reading: the badge counts unread, so revalidate once the bridge has taken the mark.
  const toggle = (entry: NotifyLogEntry) => {
    setOpenId((id) => (id === entry.id ? null : entry.id));
    if (entry.read) return;
    setTapped((prev) => new Set(prev).add(entry.id));
    setEntries((prev) => prev?.map((e) => (e.id === entry.id ? { ...e, read: true } : e)) ?? prev);
    markNotifyLogEntryRead(entry.id).then(
      () => revalidator.revalidate(),
      () => setEntries((prev) => prev?.map((e) => (e.id === entry.id ? { ...e, read: false } : e)) ?? prev),
    );
  };

  const go = (to: string) => {
    onPick();
    navigate(to);
  };

  // Stable sort: newest first inside each category.
  const shown = entries.filter((e) => !filter || categoryOf(e) === filter).sort((a, b) => rank(a) - rank(b));
  const folds = (e: NotifyLogEntry) => categoryOf(e) === "info" && e.read === true && !tapped.has(e.id);
  const listed = shown.filter((e) => !folds(e));
  const folded = shown.filter(folds);

  const row = (e: NotifyLogEntry) => {
    const category = CATEGORIES[rank(e)]!;
    const { title, body } = content(e);
    const expanded = openId === e.id;
    return (
      <li key={e.id} data-testid="bell-row" className={cn("rounded-sm", !e.read && category.tint, e.read && !expanded && "opacity-60")}>
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => toggle(e)}
            aria-expanded={expanded}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-sm pl-2 pr-1 text-left transition-colors hover:bg-muted/60 active:bg-muted"
          >
            <span className={cn("w-14 shrink-0 rounded-sm py-0.5 text-center text-[11px] font-bold text-status-chip-foreground", category.solid)}>
              {t(`bell.cat.${category.key}`)}
            </span>
            {/* The push's own title (lib/notify-content.ts): project · what happened. */}
            <span className={cn("min-w-0 flex-1 text-sm font-medium", expanded ? "py-2" : "truncate")}>{title}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{timeAgo(e.ts)}</span>
          </button>
          <button
            type="button"
            onClick={() => dismiss(e)}
            aria-label={t("bell.delete", { title })}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-70 transition-opacity hover:opacity-100 active:bg-muted/60"
          >
            <X className="size-3.5" />
          </button>
        </div>
        {expanded && (
          <div className="flex flex-col gap-2 pb-2 pl-[4.5rem] pr-2">
            {body && <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{body}</p>}
            {e.cardTitle && !body.includes(e.cardTitle) && <p className="break-words text-xs text-muted-foreground">{e.cardTitle}</p>}
            <div className="flex flex-wrap gap-2">
              {linksOf(e).map((link) => (
                <button
                  key={link.label}
                  type="button"
                  onClick={() => go(link.to)}
                  className="min-h-11 rounded-lg border border-border px-3 text-sm font-medium transition-colors hover:bg-muted/60 active:bg-muted"
                >
                  {t(link.label)}
                </button>
              ))}
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <div role="group" aria-label={t("bell.filters")} className="flex gap-1.5 pb-2">
        {[...CATEGORIES, null].map((c) => {
          const key = c?.key ?? null;
          const active = filter === key;
          const n = c ? entries.filter((e) => categoryOf(e) === c.key).length : entries.length;
          return (
            <button
              key={key ?? "all"}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(active ? null : key)}
              className={cn(
                "flex min-h-11 flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-sm font-semibold transition-colors",
                active && c && `${c.solid} text-status-chip-foreground`,
                active && !c && "bg-primary text-primary-foreground",
                !active && "bg-muted text-muted-foreground hover:bg-muted/70",
                // To-do stands out even unselected, as long as there is something in it.
                !active && c?.key === "todo" && n > 0 && "bg-status-blocked/15 text-status-blocked ring-1 ring-inset ring-status-blocked",
              )}
            >
              {c && !active && <span aria-hidden className={cn("size-2 shrink-0 rounded-xs", c.solid)} />}
              {c ? t(`bell.cat.${c.key}`) : t("bell.cat.all")} {c && <span className="tabular-nums">{n}</span>}
            </button>
          );
        })}
      </div>
      {/* Only while something is unread — with the badge already empty, this would be a button whose
          job is done. */}
      {entries.some((e) => !e.read) && (
        <div className="flex justify-end pb-1">
          <button
            type="button"
            onClick={markAllRead}
            className="rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground active:bg-muted"
          >
            {t("bell.markAllRead")}
          </button>
        </div>
      )}
      {shown.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("bell.emptyFilter")}</p>}
      <ul className="flex flex-col gap-1 overflow-y-auto">
        {listed.map(row)}
        {folded.length > 0 && (
          <li>
            <button
              type="button"
              onClick={() => setUnfolded((v) => !v)}
              aria-expanded={unfolded}
              className="flex min-h-11 w-full items-center justify-center gap-1 rounded-lg text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 active:bg-muted"
            >
              {t("bell.readInfo", { count: folded.length })}
              <ChevronDown aria-hidden className={cn("size-3.5", unfolded && "rotate-180")} />
            </button>
          </li>
        )}
        {unfolded && folded.map(row)}
      </ul>
    </>
  );
}
