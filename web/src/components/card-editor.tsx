import { useT } from "@/i18n";
import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronDown, Layers, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/sheet";
import { useHoldReload } from "@/lib/reload-guard";
import { cn } from "@/lib/utils";
import { fetchCardRemote, fetchCards, normalizeTag, tagsOf, type CardEnvironment, type CardInput, type CardView } from "@/lib/board";
import { TagField } from "@/components/tag-field";
import { AgentKindPicker } from "@/components/agent-kind-picker";
import { EnvironmentPicker } from "@/components/card-environment";
import { mainEmail, useRepoIdentities, personName } from "@/lib/identities";

// Rework a card by hand.
//
// The copilot writes a good first draft, but a spec is a thing you argue with — and until now the
// only way to change one was to delete the card and dictate it again, which also threw away its
// sessions and its journal. Editing is the cheap half of "rework a card"; `Reformulate` is the
// other half.
//
// Acceptance criteria are edited as a LIST, not as a blob of text with newlines: they are a list
// everywhere else in the system (the start prompt renders them as a checklist, the review judges
// against them), and asking someone to maintain a newline-separated convention on a phone is how
// you end up with one four-line criterion.
export function CardEditor({
  card,
  open,
  onClose,
  onSave,
}: {
  card: CardView;
  open: boolean;
  onClose: () => void;
  onSave: (patch: CardInput) => Promise<void>;
}) {
  const t = useT();
  const [title, setTitle] = useState(card.title);
  const [spec, setSpec] = useState(card.spec ?? "");
  const [acceptance, setAcceptance] = useState<string[]>(card.acceptance);
  const [baseRef, setBaseRef] = useState(card.baseRef ?? "");
  const [agentKind, setAgentKind] = useState<string | null>(card.agentKind ?? null);
  const [environment, setEnvironment] = useState<CardEnvironment | null>(card.environment ?? null);
  const [tag, setTag] = useState(card.tag ?? "");
  const [assignee, setAssignee] = useState<string | null>(card.assignee ?? null);
  // A shared repo's identities (ADR 0048 §5); undefined on an unshared one, and then no picker.
  const ids = useRepoIdentities(card.repoPath);
  const [parentId, setParentId] = useState<string | null>(card.parentId);
  const [dependsOn, setDependsOn] = useState<string | null>(card.dependsOn);
  const [others, setOthers] = useState<CardView[]>([]);
  const [saving, setSaving] = useState(false);
  // A session on a peer isn't in the card view (journal only): read once on open, like the card screen does.
  const [runningOnPeer, setRunningOnPeer] = useState(false);

  useHoldReload("card-editor", open);

  // Re-seed from the card each time the sheet opens — the poll may have moved it underneath.
  useEffect(() => {
    if (!open) return;
    setTitle(card.title);
    setSpec(card.spec ?? "");
    setAcceptance(card.acceptance);
    setBaseRef(card.baseRef ?? "");
    setAgentKind(card.agentKind ?? null);
    setEnvironment(card.environment ?? null);
    setTag(card.tag ?? "");
    setAssignee(card.assignee ?? null);
    setParentId(card.parentId);
    setDependsOn(card.dependsOn);
    // Fetched on OPEN, not polled: linking is a deliberate act, and the list only has to be right
    // at the moment you pick from it. Rides the ETag cache, so it is usually a 304.
    let cancelled = false;
    setRunningOnPeer(false);
    if (card.environment) {
      void fetchCardRemote(card.id)
        .then((r) => {
          if (!cancelled) setRunningOnPeer(Boolean(r.session));
        })
        .catch(() => {});
    }
    void fetchCards()
      .then(({ cards }) => {
        if (!cancelled) setOthers(cards.filter((c) => c.id !== card.id));
      })
      .catch(() => {
        // No list, no picker — the rest of the editor still works.
      });
    return () => {
      cancelled = true;
    };
    // card.ID, not the card: the object is new on every poll that changes anything, and re-seeding
    // then would wipe what is being typed. Opening the sheet is the moment to read the card.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on card.id: re-seeding on every poll would wipe what is being typed
  }, [open, card.id]);

  async function save() {
    const trimmed = title.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await onSave({
        title: trimmed,
        spec: spec.trim() || null,
        acceptance: acceptance.map((a) => a.trim()).filter(Boolean),
        baseRef: baseRef.trim() || null,
        agentKind,
        // null clears it — emptying the box is how a card loses its tag.
        tag: normalizeTag(tag),
        parentId,
        dependsOn,
        // Only when moved: an unchanged edit must not re-assert where a card runs.
        ...(assignee !== (card.assignee ?? null) ? { assignee } : {}),
        ...(environment?.peer !== card.environment?.peer || environment?.name !== card.environment?.name ? { environment } : {}),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title={t("editor.title")}>
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{t("editor.fieldTitle")}</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="h-11 rounded-lg border border-border bg-background px-3 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{t("editor.spec")}</span>
          <textarea
            value={spec}
            onChange={(e) => setSpec(e.target.value)}
            rows={8}
            className="rounded-lg border border-border bg-background px-3 py-2 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </label>

        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{t("editor.acceptance")}</span>
          {acceptance.map((a, i) => (
            <div key={i} className="flex items-center gap-1">
              <input
                value={a}
                onChange={(e) =>
                  setAcceptance((list) => list.map((v, j) => (j === i ? e.target.value : v)))
                }
                className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              <button
                type="button"
                aria-label={t("editor.removeCriterion")}
                onClick={() => setAcceptance((list) => list.filter((_, j) => j !== i))}
                className="p-2 text-muted-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setAcceptance((list) => [...list, ""])}
            className="flex items-center gap-1.5 self-start px-1 py-1 text-xs text-muted-foreground underline underline-offset-4"
          >
            <Plus className="size-3" />
            {t("editor.addCriterion")}
          </button>
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">{t("editor.baseRef")}</span>
          <input
            value={baseRef}
            onChange={(e) => setBaseRef(e.target.value)}
            placeholder="main"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-11 rounded-lg border border-border bg-background px-3 font-mono text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </label>
        {card.branch && (
          <p className="text-xs text-muted-foreground">
            {t("editor.branchFixed", { branch: card.branch })}
          </p>
        )}

        {/* The card itself leads the inventory: it is the most recently touched, and a tag only IT
            carries has to stay offered — otherwise editing anything else on the card would present
            its own tag as unknown. `others` rides the fetch the link pickers already do. */}
        <TagField value={tag} onChange={setTag} tags={tagsOf([card, ...others])} />

        {ids && (
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{t("people.assignee")}</span>
            <select
              value={assignee ? mainEmail(assignee, ids) : ""}
              onChange={(e) => setAssignee(e.target.value || null)}
              className="h-11 rounded-lg border border-border bg-background px-3 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <option value="">{t("people.nobody")}</option>
              {/* Me first, then everyone the journal has seen — and the current one even if it has not. One
                  option per person: an alias (mine included) shows as its main email (ADR 0064). */}
              {[...new Set([...(ids.me ? [ids.me] : []), ...ids.people, ...(assignee ? [assignee] : [])].map((e) => mainEmail(e, ids)))].map((email) => (
                <option key={email} value={email}>
                  {`${personName(email, ids)} (${email})`}
                </option>
              ))}
            </select>
          </label>
        )}

        <AgentKindPicker value={agentKind} onChange={setAgentKind} />
        {/* The bridge refuses to move a running card (environmentChangeRefusal): don't offer it. */}
        {card.repoPath && (
          <EnvironmentPicker
            repoPath={card.repoPath}
            value={environment}
            onChange={setEnvironment}
            lockedReason={card.session || runningOnPeer ? t("cardEnv.locked") : undefined}
          />
        )}

        <LinkPicker
          label={t("editor.partOf")}
          hint={t("editor.partOfHint")}
          value={parentId}
          cards={others}
          onChange={setParentId}
        />
        <LinkPicker
          label={t("editor.after")}
          hint={t("editor.afterHint")}
          value={dependsOn}
          cards={others}
          onChange={setDependsOn}
        />

        {/* Sticky: with the keyboard open the end of the form is off screen, and so was Save. */}
        <div className="sticky bottom-0 -mx-1 bg-background px-1 pb-1 pt-2">
          <Button onClick={save} disabled={!title.trim() || saving} className="h-11 w-full">
            {saving ? t("editor.saving") : t("editor.save")}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}

/**
 * Pick another card to link this one to, or none.
 *
 * Collapsed to its current value until tapped — two of these plus a spec box would otherwise fill
 * the sheet with lists you rarely touch. Same inline-scrolling-list shape as the repo picker in
 * `new-card-sheet.tsx`, rather than a nested sheet, because a sheet inside a sheet on a phone is a
 * back-button trap.
 *
 * NO client-side cycle filtering. The bridge already refuses a link that would close a loop, with a
 * message that says so, and reproducing that graph walk here would put the same rule in two places
 * for a mistake that is one tap to undo. Only the card itself is excluded, by the caller.
 */
export function LinkPicker({
  label,
  hint,
  value,
  cards,
  onChange,
}: {
  label: string;
  hint: string;
  value: string | null;
  cards: CardView[];
  onChange: (id: string | null) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const shown = q.trim() ? cards.filter((c) => c.title.toLowerCase().includes(q.trim().toLowerCase())) : cards;
  const selected = cards.find((c) => c.id === value);

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex h-11 items-center gap-2 rounded-lg border border-border bg-background px-3 text-left"
      >
        {selected ? (
          <>
            <Layers className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-sm">{selected.title}</span>
          </>
        ) : (
          /* A link this card has that isn't on the board (archived) still reads as set, not as
             nothing — silently showing "Nothing" would invite clearing it by accident. */
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {value ? t("editor.missingCard") : t("editor.nothing")}
          </span>
        )}
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-180")} />
      </button>
      <span className="text-xs text-muted-foreground/70">{hint}</span>

      {open && (
        <div className="flex max-h-44 flex-col gap-1 overflow-y-auto pt-1">
          {cards.length > 8 && (
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("editor.filterCards")}
              className="sticky top-0 h-11 shrink-0 rounded-lg border border-border bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm"
            />
          )}
          <PickerRow active={value === null} onClick={() => { onChange(null); setOpen(false); }}>
            <span className="text-muted-foreground">{t("editor.nothing")}</span>
          </PickerRow>
          {shown.map((c) => (
            <PickerRow
              key={c.id}
              active={value === c.id}
              onClick={() => { onChange(c.id); setOpen(false); }}
            >
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
            </PickerRow>
          ))}
        </div>
      )}
    </div>
  );
}

function PickerRow({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm active:scale-[0.99]",
        active ? "border-primary bg-primary/10" : "border-border bg-background",
      )}
    >
      {children}
      {active && <Check className="size-4 shrink-0 text-primary" />}
    </button>
  );
}
