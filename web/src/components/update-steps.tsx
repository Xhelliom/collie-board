import { useEffect } from "react";
import { Check, Loader2, X } from "lucide-react";

import { useT, type MessageKey } from "@/i18n";
import { apiRequest } from "@/lib/api";
import { cn } from "@/lib/utils";

// Following an update, shared by Settings → About and the update button.
export interface AboutRow {
  id: string;
  state: "ok" | "todo" | "down" | "off";
  key: string;
  vars?: Record<string, string | number>;
}

// The update's steps, in order (bridge/update-progress.ts); the version row carries the current one.
const STEPS = ["fetch", "build", "restart"] as const;
const POLL_MS = 2_000;

export const fetchAbout = () => apiRequest<{ rows: AboutRow[] }>("/api/about");

/** While `active`, hand `onRows` (stable) fresh rows. A miss is the restart dropping the request: keep the last ones. */
export function useFollowUpdate(active: boolean | undefined, onRows: (rows: AboutRow[]) => void) {
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => fetchAbout().then((r) => onRows(r.rows), () => {}), POLL_MS);
    return () => clearInterval(id);
  }, [active, onRows]);
}

// Fetch → build → restart: what is behind, where it is, and — when it stopped — where.
export function UpdateSteps({ current, failed }: { current: string; failed: boolean }) {
  const t = useT();
  const at = STEPS.indexOf(current as (typeof STEPS)[number]);
  return (
    <ol aria-label={t("about.steps")} className="flex flex-wrap items-center gap-1.5 text-xs">
      {STEPS.map((step, i) => {
        const now = i === at;
        return (
          <li key={step} aria-current={now ? "step" : undefined}>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5",
                i < at && "border-transparent text-muted-foreground",
                now && !failed && "border-status-blocked/50 text-foreground",
                now && failed && "border-destructive/60 text-destructive",
                i > at && "border-dashed border-border text-muted-foreground/70",
              )}
            >
              {i < at ? (
                <Check className="size-3 text-status-done" />
              ) : now ? (
                failed ? <X className="size-3" /> : <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
              ) : null}
              {t(`about.step.${step}` as MessageKey)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
