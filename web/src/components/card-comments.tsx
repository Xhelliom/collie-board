import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router";

import { ActorToken } from "@/components/actor-token";
import { personOf } from "@/components/card-people";
import { ChatInput } from "@/components/ui/chat/chat-input";
import { ChatMessageList } from "@/components/ui/chat/chat-message-list";
import { SendButton } from "@/components/ui/chat/send-button";
import { useT } from "@/i18n";
import { cardPath, fetchComments, postComment, type CardComment, type ThreadSync } from "@/lib/board";
import { useThreadOnScreen } from "@/lib/unread";
import { addTickPull } from "@/lib/tick";
import { mainEmail, useIdentities, type RepoIdentities } from "@/lib/identities";
import { setStatus } from "@/lib/status";
import { cn } from "@/lib/utils";

// A thread, read like a messaging app: my bubbles on the right, the others' on the left, the box to add
// to it pinned at the bottom. A comment is a
// line of the card's journal, so on a shared repo a colleague's arrives with the sync (ADR 0048).

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The `@word` being typed right before the caret, or null. Same characters as the bridge's `mentionsOf`. */
const typing = (before: string) => /(?:^|[\s(])@([\p{L}\p{N}_.+-]*)$/u.exec(before)?.[1] ?? null;

/**
 * The members a `@query` may name (`.collie/people.toml` names, ADR 0064), me aside, each with the
 * handle to insert: the first name when no other member shares it, else the whole name run together,
 * the email only as a last resort — what the bridge resolves to that one person (comments.ts
 * `resolveMention`). Pure.
 */
export function mentionChoices(query: string, ids: RepoIdentities | undefined): { email: string; name: string; handle: string }[] {
  if (!ids) return [];
  const members = ids.people
    .filter((e) => e !== ids.me && e !== ids.names?.[ids.me ?? ""]?.email)
    .map((email) => ({ email, name: ids.names?.[email]?.name ?? email.split("@")[0]! }));
  const first = (name: string) => fold(name.split(/\s+/)[0]!);
  const whole = (name: string) => fold(name.replace(/\s+/g, ""));
  const word = (h: string) => /^[\p{L}\p{N}_.+-]+$/u.test(h);
  const q = fold(query);
  return members
    .filter((m) => [m.email, ...m.name.split(/\s+/)].some((w) => fold(w).startsWith(q)))
    .map((m) => {
      const f = m.name.split(/\s+/)[0]!;
      const w = m.name.replace(/\s+/g, "");
      if (word(f) && members.filter((o) => first(o.name) === first(m.name)).length === 1) return { ...m, handle: f };
      if (word(w) && members.filter((o) => whole(o.name) === whole(m.name)).length === 1) return { ...m, handle: w };
      return { ...m, handle: m.email };
    });
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A comment's text cut into plain runs and the cards it cites — a `/card/<id>` link (bare or a full
 * URL), or the exact title of one of `cards` (4 characters at least: a shorter one is a word, not a
 * citation). Pure.
 */
export function citations(text: string, cards: { id: string; title: string }[] = []): (string | { id: string; label: string })[] {
  const titles = cards.filter((c) => c.title.trim().length >= 4).sort((a, b) => b.title.length - a.title.length);
  const re = new RegExp([String.raw`(?:https?://\S+?)?/card/([\w-]+)`, ...titles.map((c) => escape(c.title))].join("|"), "g");
  const out: (string | { id: string; label: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    const card = m[1] ? cards.find((c) => c.id === m[1]) : titles.find((c) => c.title === m[0]);
    const id = m[1] ?? card!.id;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({ id, label: m[1] ? (card?.title ?? m[0]) : m[0] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/**
 * The member a written `@handle` names, by the bridge's own keys (comments.ts `resolveMention`): its
 * email, the email's local part, first name, whole name or initials — the main email, or null when
 * unknown or ambiguous. So an old `@281423231+bob` (a noreply local part) still reads as Bob. Pure.
 */
export function mentionedEmail(handle: string, ids: RepoIdentities | undefined): string | null {
  const h = fold(handle);
  const hits = new Set<string>();
  for (const [email, p] of Object.entries(ids?.names ?? {})) {
    const keys = [email, email.split("@")[0]!, p.name.split(/\s+/)[0]!, p.name.replace(/\s+/g, ""), p.initials];
    if (keys.some((k) => k && fold(k) === h)) hits.add(p.email);
  }
  return hits.size === 1 ? [...hits][0]! : null;
}

type MessagePart = string | { id: string; label: string } | { mention: string };

/** A comment's text, its cited cards and its `@mentions` cut out — the same grammar as the bridge's `mentionsOf`. Pure. */
export function messageParts(
  text: string,
  cards: { id: string; title: string }[] = [],
): MessagePart[] {
  return citations(text, cards).flatMap((part): MessagePart[] => {
    if (typeof part !== "string") return [part];
    const out: MessagePart[] = [];
    let at = 0;
    for (const m of part.matchAll(/(^|[\s(])@([\p{L}\p{N}_.+-]*[\p{L}\p{N}_](?:@[\w-]+(?:\.[\w-]+)+)?)/gu)) {
      const start = m.index + m[1]!.length;
      if (start > at) out.push(part.slice(at, start));
      out.push({ mention: m[2]! });
      at = m.index + m[0].length;
    }
    if (at < part.length) out.push(part.slice(at));
    return out;
  });
}

/** How long ago, in the unit a reader takes in at a glance: « 40 s », « 3 min », « 2 h ». Pure. */
export function agoShort(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h`;
}

const dayKey = (ts: number) => new Date(ts).toDateString();
const SERIES_MS = 10 * 60_000;

/**
 * A thread — a card's or a project's, by its route (`cardThread`/`projectThread`): read when it opens
 * and again when `version` moves (the card's journal shows a newer comment) or, given `poll`, on each
 * poll tick (a project's, where a colleague's lands with the sync). `cards` lets a cited title link.
 * It fills its parent (a sheet, the Discussion tab); `compact` caps the list for a panel of the card's page.
 */
export function CardComments({ thread, repoPath, version = 0, cards, poll = false, compact = false }: { thread: string; repoPath: string | null; version?: number; cards?: { id: string; title: string }[]; poll?: boolean; compact?: boolean }) {
  const t = useT();
  const ids = useIdentities()[repoPath ?? ""];
  const [items, setItems] = useState<CardComment[]>([]);
  const [sync, setSync] = useState<ThreadSync | undefined>();
  const load = (r: { comments: CardComment[]; sync?: ThreadSync }) => {
    setItems(r.comments);
    setSync(r.sync);
  };
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [caret, setCaret] = useState(0);
  useThreadOnScreen(thread);
  const query = typing(draft.slice(0, caret));
  const choices = query === null ? [] : mentionChoices(query, ids);
  const pick = (handle: string) => {
    const start = caret - (query?.length ?? 0);
    const next = `${draft.slice(0, start)}${handle} ${draft.slice(caret)}`;
    setDraft(next);
    setCaret(start + handle.length + 1);
  };

  useEffect(() => {
    const ctl = new AbortController();
    fetchComments(thread, ctl.signal).then(
      load,
      () => {}, // an older bridge: the thread stays empty
    );
    return () => ctl.abort();
  }, [thread, version]);
  // Each poll tick re-reads it, inside the tick's commit (lib/tick.ts); a failed read keeps what shows.
  // A shared repo's thread rides the tick too, so « envoyé » turns « partagé » and the sync age moves.
  const pull = poll || !!sync;
  useEffect(() => (pull ? addTickPull(() => fetchComments(thread).then((r) => () => load(r), () => undefined)) : undefined), [thread, pull]);

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const { comment, sync: after } = await postComment(thread, text);
      if (comment) setItems((prev) => [...prev, comment]);
      setSync(after);
      setDraft("");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    } finally {
      setBusy(false);
    }
  };

  // Mine: a person's line written by this pair — every person's line on an unshared repo (no identities).
  const mine = (c: CardComment) => c.as === "person" && (!ids || !c.by || !ids.me || mainEmail(c.by, ids) === mainEmail(ids.me, ids));
  const author = (c: CardComment) => (c.as === "person" ? `p:${c.by ? mainEmail(c.by, ids) : ""}` : c.as);
  const token = (c: CardComment) =>
    c.as !== "person" ? <ActorToken actor={c.as} /> : c.by && ids ? <ActorToken person={personOf(c.by, ids, t("people.me"))} /> : <ActorToken actor="you" />;
  const name = (c: CardComment) =>
    c.as !== "person" ? t(`fiche.actor.${c.as}`) : c.by && ids ? personOf(c.by, ids, t("people.me")).name : t("fiche.actor.you");
  const today = dayKey(Date.now());
  const yesterday = dayKey(Date.now() - 86_400_000);
  const dayLabel = (ts: number) =>
    dayKey(ts) === today
      ? t("recette.day.today")
      : dayKey(ts) === yesterday
        ? t("recette.day.yesterday")
        : new Date(ts).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const time = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const mentionLabel = (handle: string) => {
    const h = fold(handle);
    if (h === "agent") return t("fiche.actor.agent");
    if (h === "orchestrateur" || h === "orchestrator") return t("fiche.actor.orchestrator");
    const email = mentionedEmail(handle, ids);
    // An unknown handle that is an email still never shows the address: its local part, at most.
    return email && ids ? personOf(email, ids, t("people.me")).name : handle.split("@")[0]!;
  };

  const pending = new Set(sync?.pending);
  const state = (c: CardComment) => (!pending.has(c.ts) ? t("comments.shared") : sync!.retrying ? t("comments.retrying") : t("comments.sent"));

  return (
    <div className={cn("flex min-h-0 w-full flex-col", !compact && "h-full")}>
      {sync && (
        <p className="shrink-0 px-1 pt-1 text-center text-xs text-muted-foreground" data-testid="thread-sync">
          {sync.syncedAt === null ? t("comments.syncPending") : t("comments.syncedAgo", { ago: agoShort(sync.syncedAt, Date.now()) })}
        </p>
      )}
      <div className="min-h-0 flex-1">
        <ChatMessageList dep={items.length} className={cn("px-1 py-2", compact && "max-h-[60dvh]")} data-vaul-no-drag>
          {items.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t("comments.empty")}</p>}
          <ul className="flex flex-col">
            {items.map((c, i) => {
              const prev = items[i - 1];
              const newDay = !prev || dayKey(prev.ts) !== dayKey(c.ts);
              const first = newDay || author(prev!) !== author(c) || c.ts - prev!.ts > SERIES_MS;
              const me = mine(c);
              return (
                <Fragment key={c.id}>
                  {newDay && (
                    <li role="presentation" className="my-3 flex justify-center">
                      <span className="rounded-full bg-muted px-3 py-0.5 text-xs text-muted-foreground first-letter:uppercase">{dayLabel(c.ts)}</span>
                    </li>
                  )}
                  <li
                    data-mine={me || undefined}
                    className={cn("flex min-w-0 items-start gap-2", first ? "mt-3" : "mt-0.5", me ? "justify-end pl-10" : "pr-10")}
                    title={c.by ?? undefined}
                  >
                    {!me && <span className={cn("w-7 shrink-0", first ? "mt-5" : "invisible")}>{first && token(c)}</span>}
                    <div className={cn("flex min-w-0 flex-col", me ? "items-end" : "items-start")}>
                      {!me && first && (
                        <span className={cn("mb-0.5 px-1 text-xs font-medium", c.as === "person" ? "text-muted-foreground" : "text-foreground")}>{name(c)}</span>
                      )}
                      <div
                        className={cn(
                          "min-w-0 max-w-full rounded-2xl px-3 py-1.5 text-sm shadow-xs",
                          me ? "bg-brand text-brand-foreground" : "bg-muted text-foreground",
                          c.as !== "person" && "border border-border",
                          first && (me ? "rounded-br-md" : "rounded-bl-md"),
                        )}
                      >
                        <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                          {messageParts(c.text, cards).map((part, j) =>
                            typeof part === "string" ? (
                              part
                            ) : "mention" in part ? (
                              <span
                                key={j}
                                title={`@${part.mention}`}
                                className={cn("rounded-full px-1.5 font-medium", me ? "bg-brand-foreground/20" : "bg-background/70 text-foreground")}
                              >
                                @{mentionLabel(part.mention)}
                              </span>
                            ) : (
                              <Link key={j} to={cardPath(part.id)} className={cn("font-medium underline underline-offset-2", !me && "text-primary")}>
                                {part.label}
                              </Link>
                            ),
                          )}
                          <time dateTime={new Date(c.ts).toISOString()} className="float-right ml-2 mt-1.5 text-[11px] leading-none opacity-60">
                            {time(c.ts)}
                          </time>
                        </p>
                      </div>
                      {me && sync && <span className="mt-0.5 px-1 text-[11px] text-muted-foreground">{state(c)}</span>}
                    </div>
                  </li>
                </Fragment>
              );
            })}
          </ul>
        </ChatMessageList>
      </div>
      {choices.length > 0 && (
        <ul className="flex flex-wrap gap-2 pt-2" aria-label={t("comments.mentionList")} data-vaul-no-drag>
          {choices.map((m) => (
            <li key={m.email}>
              <button
                type="button"
                className="rounded-full border px-3 py-1 text-sm hover:bg-accent"
                title={m.email}
                onMouseDown={(e) => e.preventDefault() /* keep the keyboard up */}
                onClick={() => pick(m.handle)}
              >
                @{m.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex shrink-0 items-end gap-2 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <ChatInput
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setCaret(e.target.selectionStart);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send();
          }}
          placeholder={t("comments.placeholder")}
          aria-label={t("comments.placeholder")}
          maxLength={4000}
          rows={1}
          className="rounded-3xl"
        />
        <SendButton type="submit" label={t("comments.send")} hasContent={!!draft.trim()} busy={busy} className="rounded-full" />
      </form>
    </div>
  );
}
