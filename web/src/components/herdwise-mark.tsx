import { cn } from "@/lib/utils";

interface HerdwiseMarkProps {
  /** Any CSS length for the (square) render size. Defaults to 1.5rem — the header logo size. */
  size?: string;
  /** Use the strip drawn for 22–32 px (heavier ink, a margin for the round nav badge). */
  small?: boolean;
  /** Accessible name. Omit to render the mark as decorative (aria-hidden). */
  label?: string;
  className?: string;
}

// The Herdwise mascot as the app's activity indicator: the kelpie gallops, six frames in a strip
// stepped by CSS (index.css `.herd-mark`) — no JS timer, first frame held under
// `prefers-reduced-motion`. Mounted only while loading/reconnecting — the rest state is the static
// favicon, the lost state that favicon greyed out. index.html's first-paint splash inlines a copy.
export function HerdwiseMark({ size = "1.5rem", small, label, className }: HerdwiseMarkProps) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("herd-mark", small && "herd-mark--small", className)}
      style={{ width: size, height: size }}
    />
  );
}
