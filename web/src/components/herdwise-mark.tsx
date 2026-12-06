import { cn } from "@/lib/utils";

interface HerdwiseMarkProps {
  /** Any CSS length for the (square) render size. Defaults to 1.5rem — the header logo size. */
  size?: string;
  /** Accessible name. Omit to render the mark as decorative (aria-hidden). */
  label?: string;
  className?: string;
}

// The Herdwise logo as the app's activity indicator: the herder's arc runs laps around the herd while
// the three of the herd breathe in turn. Same geometry as public/favicon.svg, so it reads as the logo
// coming alive; pure CSS (index.css `.herd-mark`), transform/opacity only, still under
// `prefers-reduced-motion`. Mounted only while loading/reconnecting — the rest state is the static
// favicon, the lost state that favicon greyed out. index.html's first-paint splash inlines a copy.
export function HerdwiseMark({ size = "1.5rem", label, className }: HerdwiseMarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("herd-mark", className)}
    >
      <rect width="64" height="64" rx="14" fill="#14342E" />
      <g className="herd-mark__lead">
        <path d="M48.2 46.05A21 21 0 1 1 36.44 13.72" fill="none" stroke="#F0A63A" strokeWidth="5.5" strokeLinecap="round" />
        <circle cx="36.44" cy="13.72" r="6.5" fill="#F0A63A" />
      </g>
      <g className="herd-mark__herd" fill="#F3EFE4">
        <circle cx="26.5" cy="36" r="4.4" />
        <circle cx="38" cy="30.5" r="4.4" />
        <circle cx="37" cy="42.5" r="4.4" />
      </g>
    </svg>
  );
}
