import { useEffect, useState } from "react";

import { ActorToken } from "@/components/actor-token";
import { Panel } from "@/components/card-panel";
import { personOf } from "@/components/card-people";
import { ChatInput } from "@/components/ui/chat/chat-input";
import { SendButton } from "@/components/ui/chat/send-button";
import { useT } from "@/i18n";
import { fetchComments, postComment, type CardComment } from "@/lib/board";
import { useIdentities } from "@/lib/identities";
import { ago } from "@/lib/project-facts";
import { setStatus } from "@/lib/status";

// A card's thread: who said what, oldest first, the box to add to it at the bottom. A comment is a
// line of the card's journal, so on a shared repo a colleague's arrives with the sync (ADR 0048).

/** Read when the card opens and again when its journal shows a newer comment (`version`). */
export function CardComments({ cardId, repoPath, version }: { cardId: string; repoPath: string | null; version: number }) {
  const t = useT();
  const ids = useIdentities()[repoPath ?? ""];
  const [items, setItems] = useState<CardComment[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    fetchComments(cardId, ctl.signal).then(
      (r) => setItems(r.comments),
      () => {}, // an older bridge: the thread stays empty
    );
    return () => ctl.abort();
  }, [cardId, version]);

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const { comment } = await postComment(cardId, text);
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
            <p className="whitespace-pre-wrap break-words text-sm">{c.text}</p>
          </li>
        ))}
      </ul>
      <form
        className="flex items-end gap-2 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <ChatInput
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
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
