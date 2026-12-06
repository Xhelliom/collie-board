import { useCallback, useEffect, useState } from "react";
import { KelpieAvatar } from "@/components/kelpie";
import { OrchestratorPanel } from "@/components/orchestrator-panel";
import { StatusSignal } from "@/components/status-signal";
import { BottomSheet } from "@/components/ui/sheet";
import { useT } from "@/i18n";
import { fetchOrchestrator, type OrchestratorState } from "@/lib/board";
import { orchestratorConversation } from "@/lib/board-loaders";
import { addTickPull } from "@/lib/tick";
import { cn } from "@/lib/utils";

type View = Awaited<ReturnType<typeof orchestratorConversation>> & { full: boolean };

/**
 * The orchestrator beside the thread's bubble, in every board view's header: animated while it works,
 * greyed while stopped. `onPress` given (the Project page, which already holds its state from its loader):
 * the press is the page's — dock or sheet. Otherwise it reads its state on the poll tick (no timer of its
 * own) and opens the conversation in a sheet, read when it opens.
 */
export function OrchestratorButton({
  repo,
  state: given,
  onPress,
  pressed,
}: {
  repo: string;
  state?: OrchestratorState | null;
  onPress?: () => void;
  /** The docked panel is shown (Project, wide screen). */
  pressed?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const own = !onPress;
  // The state alone on each tick; the conversation too while the sheet is open.
  const pull = useCallback(async () => {
    const orchestrator = await fetchOrchestrator(repo).catch(() => null);
    const next: View = open ? { ...(await orchestratorConversation(repo, orchestrator)), full: true } : { orchestrator, orchestratorEntries: [], orchestratorMemory: null, full: false };
    return () => setView(next);
  }, [repo, open]);
  useEffect(() => {
    if (!own) return;
    let live = true;
    void pull().then((show) => live && show());
    const off = addTickPull(pull);
    return () => {
      live = false;
      off();
    };
  }, [own, pull]);
  const refresh = () => void pull().then((show) => show());

  const state = own ? view?.orchestrator : given;
  const working = Boolean(state?.working);
  const stopped = !state?.running;
  const status = working ? t("signal.working") : stopped ? t("project.chatStopped") : t("project.chatRunning");
  const label = pressed === undefined ? t("project.chatOpen") : t("project.chatDock");
  return (
    <>
      <button
        type="button"
        onClick={onPress ?? (() => setOpen(true))}
        aria-label={label}
        aria-pressed={pressed}
        title={`${t("orch.title")} — ${status}`}
        data-orch={working ? "working" : stopped ? "stopped" : "idle"}
        className={cn(
          "relative inline-flex size-9 shrink-0 items-center justify-center rounded-sm hover:bg-accent hover:text-foreground",
          stopped ? "text-muted-foreground/50" : "text-muted-foreground",
          pressed && "bg-accent text-foreground",
        )}
      >
        {/* A profile picture among line icons: round, in colour; grey only while stopped. */}
        <KelpieAvatar
          className={cn(
            "size-6 rounded-full bg-muted p-px ring-1 ring-border",
            stopped && "opacity-60 grayscale",
            working && "motion-safe:animate-pulse",
          )}
        />
        {working && <StatusSignal status="working" label={status} className="absolute bottom-1 right-0.5 scale-75" />}
      </button>
      {own && (
        <BottomSheet open={open} onClose={() => setOpen(false)} title={t("orch.title")} className="h-[94dvh] max-h-[94dvh]">
          <div className="flex h-full min-h-0 flex-col">
            {open && !view?.full && <p className="p-4 text-sm text-muted-foreground">…</p>}
            {open && view?.full && (
              <OrchestratorPanel
                repo={repo}
                state={view.orchestrator}
                entries={view.orchestratorEntries}
                memory={view.orchestratorMemory}
                onLeave={() => setOpen(false)}
                onChanged={refresh}
              />
            )}
          </div>
        </BottomSheet>
      )}
    </>
  );
}
