import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

/** Unread comments on a thread: a filled pill with the figure, nothing at zero. */
export function UnreadBadge({ count, className }: { count: number | undefined; className?: string }) {
  const t = useT();
  if (!count) return null;
  const label = t("thread.unread", { count });
  return (
    <span
      role="status"
      aria-label={label}
      title={label}
      className={cn("inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold leading-none text-brand-foreground tabular-nums", className)}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
