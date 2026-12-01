import { useEffect, useState } from "react";
import { Link } from "react-router";

import { ActorToken } from "@/components/actor-token";
import { Panel } from "@/components/card-panel";
import { personOf } from "@/components/card-people";
import { ChatInput } from "@/components/ui/chat/chat-input";
import { SendButton } from "@/components/ui/chat/send-button";
import { useT } from "@/i18n";
import { cardPath, fetchComments, postComment, type CardComment } from "@/lib/board";
import { useThreadOnScreen } from "@/lib/unread";
import { addTickPull } from "@/lib/tick";
import { useIdentities, type RepoIdentities } from "@/lib/identities";
import { ago } from "@/lib/project-facts";
import { setStatus } from "@/lib/status";

// A card's thread: who said what, oldest first, the box to add to it at the bottom. A comment is a
// line of the card's journal, so on a shared repo a colleague's arrives with the sync (ADR 0048).

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The `@word` being typed right before the caret, or null. Same characters as the bridge's `mentionsOf`. */
const typing = (before: string) => /(?:^|[\s(])@([\p{L}\p{N}_.+-]*)$/u.exec(before)?.[1] ?? null;

/**
 * The members a `@query` may name (`.collie/people.toml` names, ADR 0064), me aside, each with the
 * handle to insert: the first name when no other member shares it, else the email — what the bridge
 * resolves to that one person (comments.ts `resolveMention`). Pure.
 */
export function mentionChoices(query: string, ids: RepoIdentities | undefined): { email: string; name: string; handle: string }[] {
  if (!ids) return [];
  const members = ids.people
    .filter((e) => e !== ids.me && e !== ids.names?.[ids.me ?? ""]?.email)
    .map((email) => ({ email, name: ids.names?.[email]?.name ?? email.split("@")[0]! }));
  const first = (name: string) => fold(name.split(/\s+/)[0]!);
  const q = fold(query);
  return members
    .filter((m) => [m.email, ...m.name.split(/\s+/)].some((w) => fold(w).startsWith(q)))
    .map((m) => {
      const f = m.name.split(/\s+/)[0]!;
      const unique = /^[\p{L}\p{N}_.+-]+$/u.test(f) && members.filter((o) => first(o.name) === first(m.name)).length === 1;
      return { ...m, handle: unique ? f : m.email };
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
 * A thread — a card's or a project's, by its route (`cardThread`/`projectThread`): read when it opens
 * and again when `version` moves (the card's journal shows a newer comment) or, given `poll`, on each
 * poll tick (a project's, where a colleague's lands with the sync). `cards` lets a cited title link.
 */
export function CardComments({ thread, repoPath, version = 0, cards, poll = false }: { thread: string; repoPath: string | null; version?: number; cards?: { id: string; title: string }[]; poll?: boolean }) {
  const t = useT();
  const ids = useIdentities()[repoPath ?? ""];
  const [items, setItems] = useState<CardComment[]>([]);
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
      (r) => setItems(r.comments),
      () => {}, // an older bridge: the thread stays empty
    );
    return () => ctl.abort();
  }, [thread, version]);
  // Each poll tick re-reads it, inside the tick's commit (lib/tick.ts); a failed read keeps what shows.
  useEffect(() => (poll ? addTickPull(() => fetchComments(thread).then((r) => () => setItems(r.comments), () => undefined)) : undefined), [thread, poll]);

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const { comment } = await postComment(thread, text);
      if (comment) setItems((prev) => [...prev, comment]);
      setDraft("");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    } finally {
      setBusy(false);
    }
  };

  const token = (c: CardComment) =>
    c.as !== "person" ? (
      <ActorToken actor={c.as} named />
    ) : c.by && ids ? (
      <ActorToken person={personOf(c.by, ids, t("people.me"))} named />
    ) : (
      <ActorToken actor="you" named />
    );

  return (
    <Panel title={t("comments.title")} count={items.length || undefined}>
      <ul className="flex flex-col gap-3" data-vaul-no-drag>
        {items.length === 0 && <li className="text-sm text-muted-foreground">{t("comments.empty")}</li>}
        {items.map((c) => (
          <li key={c.id} className="flex flex-col gap-1">
            <div className="flex items-center gap-2 text-xs text-muted-foreground" title={c.by ?? undefined}>
              {token(c)}
              <span className="ml-auto">{ago(c.ts)}</span>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm">
              {citations(c.text, cards).map((part, i) =>
                typeof part === "string" ? (
                  part
                ) : (
                  <Link key={i} to={cardPath(part.id)} className="font-medium text-primary underline underline-offset-2">
                    {part.label}
                  </Link>
                ),
              )}
            </p>
          </li>
        ))}
      </ul>
      {choices.length > 0 && (
        <ul className="flex flex-wrap gap-2 pt-3" aria-label={t("comments.mentionList")} data-vaul-no-drag>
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
        className="flex items-end gap-2 pt-3"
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
        />
        <SendButton type="submit" label={t("comments.send")} hasContent={!!draft.trim()} busy={busy} />
      </form>
    </Panel>
  );
}
