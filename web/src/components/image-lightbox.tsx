import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type TouchEvent } from "react";
import { useT } from "@/i18n";
import { ChevronLeft, ChevronRight, ExternalLink, Maximize, Minus, Plus, X } from "lucide-react";
import { TransformComponent, TransformWrapper, type ReactZoomPanPinchContentRef } from "react-zoom-pan-pinch";

import { GalleryImg, imageSrc } from "@/components/gallery-img";
import { useMediaQuery } from "@/hooks/use-media-query";
import { closeLightbox, imageName, useLightbox } from "@/lib/lightbox";

// Full-screen image viewer with swipe-through and per-image zoom.
//
// Two native platform features carry this, and neither is worth re-implementing:
//
//  - `<dialog showModal()>` gives Escape-to-close, a focus trap, inertness of the page behind it and
//    the top layer (so no z-index fight with the sheets or the nav) for free.
//  - CSS scroll snapping gives the swipe: a horizontal scroller with `snap-mandatory` and one
//    full-width pane per image IS the gesture, with the platform's own momentum, rubber-banding and
//    interruption. A JS drag handler would be more code and worse — Vaul owns the sheet gesture here
//    for the same reason (ADR 0003).
//
// Zoom is react-zoom-pan-pinch, one instance per pane. At scale 1 its panning is off, so a one-finger
// drag stays the scroller's swipe; past 1 the scroller is locked and the drag moves the image.
// `touch-action` on the panes keeps the browser from pinch-zooming the PAGE instead.
//
// Which image you are on is scroll position over pane width. `loading="lazy"` then means a swipe-through fetches one image at a time, not the whole set:
// these are full-size renders and this is a phone on a tailnet.

/**
 * Mounted once at the root; shows whatever lib/lightbox.ts currently holds. Nothing renders until
 * something calls openLightbox(), and the inner component is REMOUNTED per opening (keyed on the
 * first path) so its scroll position starts fresh instead of carrying over from the last set.
 */
export function ImageLightboxHost() {
  const state = useLightbox();
  if (!state) return null;
  return (
    <ImageLightbox
      key={state.images[0]}
      images={state.images}
      index={state.index}
      onClose={closeLightbox}
    />
  );
}

export function ImageLightbox({
  images,
  index,
  onClose,
}: {
  /** Absolute paths, in display order. */
  images: string[];
  /** Which one opens. */
  index: number;
  onClose: () => void;
}) {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const zooms = useRef<(ReactZoomPanPinchContentRef | null)[]>([]);
  const thumbs = useRef<(HTMLButtonElement | null)[]>([]);
  const [current, setCurrent] = useState(index);
  const [zoomed, setZoomed] = useState(false);
  const touchFirst = useMediaQuery("(pointer: coarse)");
  // Read by the panes' transform callbacks: a pane being reset after you left it must not speak for
  // the one on screen.
  const currentRef = useRef(current);
  currentRef.current = current;

  // Open it, THEN jump to the image that was tapped — one effect, in that order, because the order is
  // the whole thing. showModal() is what puts the dialog in the top layer, and a <dialog> that hasn't
  // had it called is `display: none` per the UA stylesheet: until it runs, the scroller has no width,
  // so `index * clientWidth` is `index * 0` and every opening landed on the first image.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      dialog.focus(); // not the first button: it would open wearing a focus ring
    }
    const el = scrollerRef.current;
    if (el && el.clientWidth > 0) el.scrollLeft = index * el.clientWidth;
  }, [index]);

  // A new image starts at scale 1, and so does the one just left.
  useEffect(() => {
    zooms.current.forEach((z, i) => i !== current && void z?.centerView(1, 0));
    setZoomed(false);
    thumbs.current[current]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);

  const step = (by: 1 | -1) => {
    const el = scrollerRef.current;
    el?.scrollBy?.({ left: by * el.clientWidth, behavior: "smooth" });
  };
  // A thumbnail can be far away: jump, rather than scroll through (and load) everything between.
  const jump = (i: number) => {
    const el = scrollerRef.current;
    if (el) el.scrollLeft = i * el.clientWidth;
    setCurrent(i);
  };

  const image = images[current] ?? "";
  const name = imageName(image) ?? "";
  const many = images.length > 1;
  const zoom = () => zooms.current[current];
  const drag = useSwipeDownToClose(scrollerRef, zoomed, onClose);

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      onClose={onClose}
      aria-label={t("lightbox.label")}
      // The UA stylesheet centres a dialog in a box; this one is the whole viewport.
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-black/95 p-0 text-white outline-none backdrop:bg-black/80"
      // ← / → step a pane on a desktop keyboard. Touch needs nothing: the scroller IS the gesture.
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        step(e.key === "ArrowRight" ? 1 : -1);
      }}
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center gap-1 px-3 py-2 pt-[calc(env(safe-area-inset-top)_+_0.5rem)]">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-white/70">{name}</span>
          {many && (
            <span className="mr-1 shrink-0 text-xs tabular-nums text-white/70">
              {current + 1}/{images.length}
            </span>
          )}
          <HeaderButton label={t("lightbox.zoomOut")} disabled={!zoomed} onClick={() => void zoom()?.zoomOut(ZOOM_STEP)}>
            <Minus className="size-5" />
          </HeaderButton>
          <HeaderButton label={t("lightbox.fit")} disabled={!zoomed} onClick={() => void zoom()?.centerView(1)}>
            <Maximize className="size-5" />
          </HeaderButton>
          <HeaderButton label={t("lightbox.zoomIn")} onClick={() => void zoom()?.zoomIn(ZOOM_STEP)}>
            <Plus className="size-5" />
          </HeaderButton>
          {/* Browsers refuse to navigate a tab to a `data:` URL, so an inline screenshot has no original to open. */}
          {!image.startsWith("data:") && (
            <a
              href={imageSrc(image)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("lightbox.original")}
              title={t("lightbox.original")}
              className={HEADER_BUTTON}
            >
              <ExternalLink className="size-5" />
            </a>
          )}
          <HeaderButton label={t("common.close")} onClick={onClose}>
            <X className="size-5" />
          </HeaderButton>
        </header>

        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollerRef}
            {...drag}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (el.clientWidth > 0) setCurrent(Math.round(el.scrollLeft / el.clientWidth));
            }}
            className={`flex h-full snap-x snap-mandatory overflow-y-hidden overscroll-x-contain ${zoomed ? "overflow-x-hidden" : "overflow-x-auto"}`}
          >
            {images.map((path, i) => (
              <div
                key={path}
                className={`min-w-full snap-center p-2 ${zoomed ? "touch-none" : "touch-pan-x"}`}
              >
                <TransformWrapper
                  ref={(z) => {
                    zooms.current[i] = z;
                  }}
                  maxScale={MAX_SCALE}
                  centerOnInit
                  centerZoomedOut
                  // Hard edges: no rubber band past the image, so no gap ever opens at the frame.
                  disablePadding
                  // A tap is followed by an emulated mousedown, which would cancel the double-tap's
                  // animation midway: on a touch screen, no mouse panning.
                  panning={{ disabled: !(zoomed && i === current), velocityDisabled: true, allowLeftClickPan: !touchFirst }}
                  doubleClick={{ mode: "toggle", step: 1 }}
                  wheel={{ step: 0.002 }}
                  onTransform={(_, { scale }) => {
                    if (i === currentRef.current) setZoomed(scale > 1.01);
                  }}
                >
                  {/* The content is the image's own box (not the pane), so the pan bounds are its edges. */}
                  <TransformComponent
                    wrapperStyle={{ width: "100%", height: "100%", containerType: "size" }}
                    wrapperClass={zoomed ? "cursor-grab active:cursor-grabbing" : ""}
                  >
                    <GalleryImg path={path} className="block max-h-[100cqh] max-w-[100cqw]" />
                  </TransformComponent>
                </TransformWrapper>
              </div>
            ))}
          </div>
          {many && (
            <>
              <Arrow side="left-2" label={t("lightbox.previous")} disabled={current === 0} onClick={() => step(-1)}>
                <ChevronLeft className="size-6" />
              </Arrow>
              <Arrow side="right-2" label={t("lightbox.next")} disabled={current === images.length - 1} onClick={() => step(1)}>
                <ChevronRight className="size-6" />
              </Arrow>
            </>
          )}
        </div>

        {many && (
          <div className="flex shrink-0 overflow-x-auto px-3 py-2 pb-[calc(env(safe-area-inset-bottom)_+_0.5rem)]">
            {/* mx-auto, not justify-center: a centred strip that overflows loses its first thumbnails. */}
            <div className="mx-auto flex gap-2">
              {images.map((path, i) => (
                <button
                  key={path}
                  ref={(b) => {
                    thumbs.current[i] = b;
                  }}
                  type="button"
                  onClick={() => jump(i)}
                  aria-label={t("lightbox.thumbnail", { number: i + 1 })}
                  aria-current={i === current}
                  className="size-12 shrink-0 overflow-hidden rounded-md opacity-50 outline-offset-[-2px] hover:opacity-80 aria-[current=true]:opacity-100 aria-[current=true]:outline-2 aria-[current=true]:outline-white"
                >
                  <GalleryImg path={path} alt="" className="size-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}

const MAX_SCALE = 8;
const ZOOM_STEP = 0.5;
/** How far down a finger travels before letting go closes the viewer. */
const CLOSE_DRAG_PX = 100;
const HEADER_BUTTON = "shrink-0 rounded-full p-2 text-white/80 hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent";

function HeaderButton({ label, children, ...props }: { label: string; children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} className={HEADER_BUTTON} {...props}>
      {children}
    </button>
  );
}

/** ‹ › over the image, for a mouse only — on a touch screen the swipe is the control. */
function Arrow({ side, label, children, ...props }: { side: string; label: string; children: ReactNode; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`absolute top-1/2 ${side} hidden -translate-y-1/2 rounded-full bg-black/60 p-2 text-white hover:bg-black/80 disabled:invisible pointer-fine:block`}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * One finger dragged down at scale 1 closes the viewer; the image follows the finger so the gesture
 * can be taken back. The panes are `touch-action: pan-x`, so vertical movement is ours to read while
 * horizontal movement stays the browser's swipe (which ends ours with a touchcancel).
 */
function useSwipeDownToClose(ref: { current: HTMLDivElement | null }, zoomed: boolean, onClose: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const distance = useRef(0);
  const move = (dy: number) => {
    distance.current = dy;
    const el = ref.current;
    if (!el) return;
    el.style.transform = dy ? `translateY(${dy}px)` : "";
    el.style.opacity = dy ? String(Math.max(0.4, 1 - dy / 400)) : "";
  };
  const cancel = () => {
    start.current = null;
    move(0);
  };
  return {
    onTouchStart: (e: TouchEvent) => {
      cancel();
      const touch = e.touches[0];
      if (!zoomed && e.touches.length === 1 && touch) start.current = { x: touch.clientX, y: touch.clientY };
    },
    onTouchMove: (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!start.current || !touch) return;
      if (zoomed || e.touches.length > 1) return cancel();
      const dx = Math.abs(touch.clientX - start.current.x);
      const dy = touch.clientY - start.current.y;
      move(dy > dx * 1.5 ? dy : 0);
    },
    onTouchEnd: () => {
      const close = start.current !== null && distance.current > CLOSE_DRAG_PX;
      cancel();
      if (close) onClose();
    },
    onTouchCancel: cancel,
  };
}
