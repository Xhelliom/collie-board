import { cn } from "@/lib/utils";

/** The herd's tab: the kelpie's head in profile, drawn as lucide draws its neighbours (24 grid, 2px
 *  round stroke, currentColor, no fill). Pointed ears; the headset's boom is its one detail. */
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
      <path d="M6 21v-3c0-3-1-4-1-7l1-9 4 4.500L13 2l1.500 6.500 6 3a1.500 1.500 0 0 1 0 2.700L17 16" />
      <path d="M9 10v4a3.500 3.500 0 0 0 3.500 3.500h2" />
    </svg>
  );
}

/** The orchestrator's face where it speaks: the detailed head (docs/media/herdwise-mascot-head.svg,
 *  served from public/). Decorative — its name is always written beside it. Size from `className`. */
export function KelpieAvatar({ className }: { className?: string }) {
  return <img src="/herdwise-mascot-head.svg" alt="" draggable={false} className={cn("shrink-0 select-none", className)} />;
}
