import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleHelp } from "lucide-react";

import { ButtonsPaneContext } from "@/components/action-buttons";
import { MENU_ITEM, MoreActions } from "@/components/project-more";
import { Button } from "@/components/ui/button";
import { ChatInput } from "@/components/ui/chat/chat-input";
import { SendButton } from "@/components/ui/chat/send-button";
import { BottomSheet } from "@/components/ui/sheet";
import { TranscriptView } from "@/components/transcript-view";
import { useT } from "@/i18n";
import { fetchHistory, sendKeys, sendReply } from "@/lib/api";
import { boardErrorMessage, fetchHelp, startHelp, type OrchestratorState } from "@/lib/board";
import { setStatus } from "@/lib/status";
import { addTickPull } from "@/lib/tick";
import type { TranscriptEntry } from "@/lib/types";

// The « Aide » agent (ADR 0066). One row in the header's one « ⋯ », one at the top of Settings, one sheet:
// it starts on the operator's tap, then it is a plain conversation. Its state and thread are read on the
// poll tick while the sheet is open — no timer of its own.

const TURNS = 40;

type View = { state: OrchestratorState | null; entries: TranscriptEntry[] };

function HelpSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const [view, setView] = useState<View>({ state: null, entries: [] });
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  const pull = useCallback(async () => {
    const state = await fetchHelp().catch(() => null);
    const entries = state?.paneId ? await fetchHistory(state.paneId, { limit: TURNS }).then((r) => (r.available ? r.entries : []), () => []) : [];
    return () => setView({ state, entries });
  }, []);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void pull().then((show) => live && show());
    const off = addTickPull(pull);
    return () => {
      live = false;
      off();
    };
  }, [open, pull]);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view.entries]);

  const refresh = () => void pull().then((show) => show());
  const paneId = view.state?.paneId;

  async function start() {
    setBusy(true);
    try {
      await startHelp();
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
      refresh();
    }
  }
  async function send() {
    const msg = draft.trim();
    if (!msg || !paneId) return;
    setBusy(true);
    try {
      const res = await sendReply(paneId, msg);
      if (res.ok === false) throw new Error(res.error ?? t("pane.sendFailed"));
      setDraft("");
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title={t("aide.title")} className="h-[94dvh] max-h-[94dvh]">
      <div data-vaul-no-drag className="flex h-full min-h-0 flex-col gap-2">
        {!paneId ? (
          <div className="flex flex-col gap-3 p-4">
            <p className="text-sm text-muted-foreground">{t("aide.intro")}</p>
            <Button variant="brand" className="self-start" disabled={busy} onClick={() => void start()}>
              {busy ? t("aide.starting") : t("aide.start")}
            </Button>
          </div>
        ) : (
          <>
            <div ref={scroller} className="min-h-32 flex-1 overflow-y-auto" aria-label={t("aide.thread")}>
              {view.entries.length > 0 ? (
                <div className="flex min-h-full flex-col justify-end">
                  <ButtonsPaneContext.Provider value={paneId}>
                    <TranscriptView entries={view.entries} />
                  </ButtonsPaneContext.Provider>
                </div>
              ) : (
                <p className="p-2 text-sm text-muted-foreground">{t("aide.warmingUp")}</p>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <ChatInput
                aria-label={t("aide.message")}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  void send();
                }}
                rows={1}
                placeholder={t("aide.placeholder")}
                send={
                  <SendButton
                    type="submit"
                    label={t("aide.send")}
                    stopLabel={t("pane.stop")}
                    hasContent={draft.trim() !== ""}
                    working={!!view.state?.working}
                    busy={busy}
                    onStop={() => void sendKeys(paneId, ["Escape"]).then(refresh)}
                  />
                }
              />
            </form>
          </>
        )}
      </div>
    </BottomSheet>
  );
}

/** « Aide » for a header « ⋯ »: `open` is the row's tap, `sheet` stays mounted outside the menu that closes. */
export function useHelp() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return { label: t("aide.menu"), open: () => setOpen(true), sheet: <HelpSheet open={open} onClose={() => setOpen(false)} /> };
}

/** The header's one « ⋯ »: the screen's own rows (`children`), then « Aide ». */
export function HelpMenu({ label, children }: { label?: string; children?: ReactNode }) {
  const t = useT();
  const help = useHelp();
  return (
    <>
      <MoreActions label={label ?? t("aide.more")}>
        {children}
        <button type="button" role="menuitem" className={MENU_ITEM} onClick={help.open}>
          <CircleHelp className="size-4" aria-hidden="true" />
          {help.label}
        </button>
      </MoreActions>
      {help.sheet}
    </>
  );
}

/** The top of Settings: the same sheet, one tap away. */
export function HelpEntry() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" className="self-start" onClick={() => setOpen(true)}>
        {t("aide.settings")}
      </Button>
      <HelpSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}
