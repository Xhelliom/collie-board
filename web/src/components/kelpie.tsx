import { cn } from "@/lib/utils";

/** The herd's tab: the kelpie's head in profile, drawn as lucide draws its neighbours (24 grid, 2px
 *  round stroke, currentColor, no fill). One closed silhouette — two pointed ears, the muzzle — and an
 *  eye; no headset: at 22px it read as a stray stroke and hid the dog. */
export function KelpieIcon({ className }: { className?: string }) {
  return (
    <svg
      data-kelpie
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M6.5 21v-3c0-3-2-4-2-7.5L4 3l4.5 4.5H10L13.5 2.5 15 9l5.6 2.8a1.4 1.4 0 0 1 .2 2.4L18 16c-1.5.9-3 .9-4.5 0" />
      <path d="M12.5 11.5h.01" />
    </svg>
  );
}

/** The orchestrator's face where it speaks: the detailed head (docs/media/herdwise-mascot-head.svg,
 *  served from public/). Decorative — its name is always written beside it. Size from `className`. */
export function KelpieAvatar({ className }: { className?: string }) {
  return <img src="/herdwise-mascot-head.svg" alt="" draggable={false} className={cn("shrink-0 select-none", className)} />;
}
