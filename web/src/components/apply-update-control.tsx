import { useCallback, useState } from "react";
import { Link } from "react-router";
import { Bot, Download, Loader2, Wrench } from "lucide-react";

import { useT } from "@/i18n";
import { Button } from "@/components/ui/button";
import { UpdateSteps, useFollowUpdate, type AboutRow } from "@/components/update-steps";
import { applyUpdate, isUpdateRefusal, repairUpdate } from "@/lib/api";
import { panePath } from "@/lib/nav";

// t("settings.updates.apply") — one tap updates plugin, UI and bridge to `latest`. The bridge hands it
// to the update action, which runs outside its unit; once the new build is served, lib/self-update.ts
// reloads the page onto it. Until then the button says it's under way, over the update's steps; a
// failure shows its reason, and offers an agent to fix it in this machine's checkout.
export function ApplyUpdateControl({ latest }: { latest: string }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "updating" | "failed">("idle");
  const [reason, setReason] = useState("");
  const [row, setRow] = useState<AboutRow>();
  // A failure only counts once this run was seen under way: before that, it's the previous run's.
  const onRows = useCallback((rows: AboutRow[]) => {
    const next = rows.find((r) => r.id === "version" && r.vars?.step);
    if (next) setRow((seen) => (seen || next.key === "updating" ? next : seen));
  }, []);
  // The request may be dropped by a proxy and the update fail afterwards: the steps say so too.
  const stopped = row?.state === "down";
  const updating = state === "updating" && !stopped;
  const failed = state === "failed" || stopped;
  useFollowUpdate(updating, onRows);

  async function go() {
    setState("updating");
    setRow(undefined);
    try {
      await applyUpdate();
    } catch (e) {
      if (!isUpdateRefusal(e)) return; // the restart dropped the request: still under way
      setReason(e.message);
      setState("failed");
    }
  }

  return (
    <>
      <Button size="sm" disabled={updating} onClick={go}>
        {updating ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        {updating ? t("settings.updates.applying", { version: latest }) : t("settings.updates.apply", { version: latest })}
      </Button>
      {row && (updating || stopped) && (
        <div className="w-full">
          <UpdateSteps current={String(row.vars?.step)} failed={stopped} />
        </div>
      )}
      {updating && <span className="text-xs text-muted-foreground">{t("settings.updates.applyingHint")}</span>}
      {failed && (
        <div className="w-full text-xs text-destructive">
          {t("settings.updates.applyFailed")}
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-muted-foreground">{stopped ? row?.vars?.reason : reason}</pre>
          <RepairControl />
        </div>
      )}
    </>
  );
}

// t("settings.updates.repair") — the operator hands the failure to an agent instead of staying stuck.
function RepairControl() {
  const t = useT();
  const [state, setState] = useState<{ s: "idle" | "busy" } | { s: "started"; paneId: string } | { s: "failed"; reason: string }>({ s: "idle" });

  async function go() {
    setState({ s: "busy" });
    try {
      const r = await repairUpdate();
      setState(r.ok ? { s: "started", paneId: r.pane.paneId } : { s: "failed", reason: r.error });
    } catch (e) {
      setState({ s: "failed", reason: (e as Error).message });
    }
  }

  if (state.s === "started")
    return (
      <Link to={panePath(state.paneId)} className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-foreground underline underline-offset-4">
        <Bot className="size-4" />
        {t("settings.updates.repairOpen")}
      </Link>
    );
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" disabled={state.s === "busy"} onClick={go}>
        {state.s === "busy" ? <Loader2 className="size-4 animate-spin" /> : <Wrench className="size-4" />}
        {state.s === "busy" ? t("settings.updates.repairing") : t("settings.updates.repair")}
      </Button>
      {state.s === "failed" && <span>{t("settings.updates.repairFailed", { reason: state.reason })}</span>}
    </div>
  );
}
