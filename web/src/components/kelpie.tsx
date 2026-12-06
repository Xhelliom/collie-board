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
      <path d="M6.500 21v-3.500c0-2.500-2-3.500-2-6.500L4 3l4.500 4h2L14 2.500l2 6 5 3.100a1.500 1.500 0 0 1 .100 2.500L17.500 16.500c-.900.600-1.500 1.300-1.500 2.500v2" />
      <path d="M12.500 11.500h.01" />
    </svg>
  );
}

/** The orchestrator's face where it speaks: the detailed head (docs/media/herdwise-mascot-head.svg,
 *  served from public/). Decorative — its name is always written beside it. Size from `className`. */
export function KelpieAvatar({ className }: { className?: string }) {
  return <img src="/herdwise-mascot-head.svg" alt="" draggable={false} className={cn("shrink-0 select-none", className)} />;
}
