import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PointerEvent } from "react";
import { createPortal } from "react-dom";
import { AudioLines, ChevronDown, Loader2, Mic, MicOff, PhoneOff, X } from "lucide-react";
import { toast } from "sonner";
import { KelpieAvatar } from "@/components/kelpie";

import { Button } from "@/components/ui/button";
import { t, useT } from "@/i18n";
import { apiRequest } from "@/lib/api";
import { cn } from "@/lib/utils";
import { startLiveCall, type Line, type LiveCall, type VoiceTarget } from "@/lib/voice-live";

/** The OpenAI key is configured on the bridge (never the key itself). Asked once, only for a voice-capable view. */
export function useVoiceAvailable(wanted: boolean): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    apiRequest<{ keyConfigured?: boolean }>("/api/transcribe/openai").then(
      (r) => live && setOk(!!r.keyConfigured),
      () => {},
    );
    return () => void (live = false);
  }, [wanted]);
  return wanted && ok;
}

// Hang-up cue, Android-like: two short low beeps, quiet, ramped in and out so neither clicks. [Hz, start s]
const HANG_UP_BEEPS = [[400, 0], [300, 0.2]] as const;

function hungUp() {
  navigator.vibrate?.(12); // the dictation's stop
  if (typeof AudioContext === "undefined") return;
  const ctx = new AudioContext(); // its own: the wave's context closes with the call
  for (const [hz, at] of HANG_UP_BEEPS) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = ctx.currentTime + at;
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.1, t + 0.03);
    gain.gain.setValueAtTime(0.1, t + 0.09);
    gain.gain.linearRampToValueAtTime(0, t + 0.15);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.15);
    if (at) osc.onended = () => void ctx.close();
  }
}

// The one live call, held outside React so it outlives every screen (same shape as lib/idle.ts): any
// wave button starts it, <VoiceCallHost> — mounted once in App — draws it.
interface Active {
  target: VoiceTarget;
  /** Null while connecting. */
  call: LiveCall | null;
  live: boolean;
  standby: boolean;
  thinking: boolean;
  lines: Line[];
  minimized: boolean;
  muted: boolean;
}
let active: Active | null = null;
// The attempt in flight: a connection that resolves once it is no longer the current one is hung up.
let current: object | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const getActive = () => active;
function set(next: Active | null) {
  active = next;
  listeners.forEach((l) => l());
}
const patch = (p: Partial<Active>) => active && set({ ...active, ...p });

/** One call at a time: a second start is ignored. */
export function startVoiceCall(target: VoiceTarget): void {
  if (active) return;
  const attempt = {};
  current = attempt;
  const mine = () => current === attempt;
  set({ target, call: null, live: false, standby: false, thinking: false, lines: [], minimized: false, muted: false });
  startLiveCall(target, {
    onLive: () => {
      if (!mine()) return;
      navigator.vibrate?.(30); // the dictation's start
      patch({ live: true });
    },
    onStandby: (standby) => mine() && patch({ standby }),
    onThinking: (thinking) => mine() && patch({ thinking }),
    // Deltas of one speaker grow the last line; a change of speaker starts a new one.
    onLine: (who, delta) => {
      if (!mine() || !active) return;
      const ls = active.lines;
      patch({ lines: (ls.at(-1)?.who === who ? [...ls.slice(0, -1), { who, text: ls.at(-1)!.text + delta }] : [...ls, { who, text: delta.trimStart() }]).slice(-8) });
    },
    onEnd: (error, notice) => {
      if (!mine()) return; // hung up by us: the view is already gone
      current = null;
      hungUp();
      set(null);
      if (error) toast.error(t("pane.voice.failed", { error }));
      else if (notice) toast.info(notice); // why the bridge hung up (cap, standby)
    },
  }).then(
    (call) => {
      if (!mine()) call.hangUp();
      else patch({ call });
    },
    () => {}, // a failed start already ended through onEnd
  );
}

function hangUpVoiceCall() {
  if (!active) return;
  const { call } = active;
  current = null;
  call?.hangUp();
  hungUp();
  set(null);
}

function toggleMute() {
  if (!active?.call) return;
  active.call.setMuted(!active.muted);
  patch({ muted: !active.muted });
}

/** True while a call is on: the wave buttons stay off. */
export const useCallBusy = (): boolean => useSyncExternalStore(subscribe, () => active !== null);

/** Draws the call, full screen or reduced. Mounted once, above the router; unmounting it hangs up. */
export function VoiceCallHost() {
  const tr = useT();
  const state = useSyncExternalStore(subscribe, getActive);
  useEffect(() => hangUpVoiceCall, []);
  if (!state) return null;
  const { target } = state;
  const title =
    "pane" in target
      ? tr("pane.voice.titleAgent", { name: target.name })
      : tr("pane.voice.title", { project: target.repo.split(/[\\/]/).filter(Boolean).at(-1) ?? target.repo });
  return createPortal(
    <div data-voice-call>
      <CallView {...state} title={title} />
      {state.minimized && <CallBar {...state} title={title} />}
    </div>,
    document.body,
  );
}

/** The pill's round « talk live » button; `quiet` (the mic's tone) beside Stop. Stateless: the call lives above. */
export function VoiceCallButton({ onClick, disabled, quiet = false }: { onClick: () => void; disabled?: boolean; quiet?: boolean }) {
  const tr = useT();
  return (
    <Button type="button" variant={quiet ? "ghost" : "brand"} className={cn("size-11 shrink-0 rounded-full px-0", quiet && "bg-muted")} disabled={disabled} onClick={onClick} aria-label={tr("pane.voice.call")} title={tr("pane.voice.call")}>
      <AudioLines className="size-5" />
    </Button>
  );
}

// The wave's five bars, tallest in the middle — the AudioLines glyph, alive.
const BAR_WEIGHTS = [0.45, 0.75, 1, 0.75, 0.45];

const status = (tr: typeof t, { live, standby, muted, thinking }: Active) =>
  tr(!live ? "pane.voice.connecting" : thinking ? "pane.voice.thinking" : muted ? "pane.voice.muted" : standby ? "pane.voice.standby" : "pane.voice.hint");

// Drag down past this (px, projected from the release velocity) and the call reduces.
const REDUCE_AT = 160;

/** Swipe down to reduce: the view follows the finger, and the release lands where the flick was going. */
function useSwipeDown(onDown: () => void) {
  const drag = useRef<{ y: number; last: number; at: number; v: number } | null>(null);
  const release = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const el = e.currentTarget;
    el.style.transform = el.style.transition = ""; // the class transition takes over from here
    if (e.type === "pointerup" && e.clientY - d.y + d.v * 200 > REDUCE_AT) onDown();
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if ((e.target as Element).closest("button")) return;
      drag.current = { y: e.clientY, last: e.clientY, at: e.timeStamp, v: 0 };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      d.v = (e.clientY - d.last) / Math.max(1, e.timeStamp - d.at); // px/ms
      d.last = e.clientY;
      d.at = e.timeStamp;
      e.currentTarget.style.transition = "none";
      e.currentTarget.style.transform = `translateY(${Math.max(0, e.clientY - d.y)}px)`;
    },
    onPointerUp: release,
    onPointerCancel: release,
  };
}

/** Full screen. Stays mounted while reduced, so it shrinks into the bar and grows back from it. */
function CallView(state: Active & { title: string }) {
  const tr = useT();
  const { call, lines, minimized, target, thinking, title } = state;
  const wave = useWave(minimized ? null : call);
  const swipe = useSwipeDown(() => patch({ minimized: true }));
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      aria-hidden={minimized || undefined}
      inert={minimized}
      style={{ pointerEvents: minimized ? "none" : "auto" }}
      {...swipe}
      className={cn(
        "fixed inset-0 z-50 flex origin-bottom touch-none flex-col bg-background px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]",
        "transition-[transform,opacity,visibility] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] starting:opacity-0 motion-reduce:transition-[opacity,visibility]",
        minimized && "invisible translate-y-1/3 scale-50 opacity-0 motion-reduce:translate-y-0 motion-reduce:scale-100",
      )}
    >
      <Button type="button" variant="ghost" className="absolute top-[max(1rem,env(safe-area-inset-top))] left-3 size-11 rounded-full px-0" onClick={() => patch({ minimized: true })} aria-label={tr("pane.voice.minimize")} title={tr("pane.voice.minimize")}>
        <ChevronDown className="size-6" />
      </Button>
      <p className="px-10 text-center text-sm text-muted-foreground">{title}</p>
      <p className={cn("mt-1 px-10 text-center text-xs text-muted-foreground/70", thinking && "text-sm font-medium text-primary")} aria-live="polite">
        {status(tr, state)}
      </p>
      {/* The orchestrator has a face; an agent called by its pane keeps to the wave. */}
      {"repo" in target && <KelpieAvatar className="mx-auto mt-8 size-28" />}

      <div ref={wave} data-who="you" data-thinking={thinking || undefined} className="group flex flex-1 items-center justify-center gap-3" style={{ ["--lvl" as string]: 0 }} aria-hidden>
        {BAR_WEIGHTS.map((w, i) => (
          <span
            key={i}
            className={cn("w-4 rounded-full bg-foreground/80 transition-[height,background-color] duration-100 ease-out group-data-[who=voice]:bg-primary motion-reduce:transition-none", thinking && "voice-think bg-primary")}
            style={{ height: `calc(1rem + var(--lvl) * ${w * 9}rem)`, animationDelay: `${i * 120}ms` }}
          />
        ))}
      </div>

      {/* Live transcript, greyed: the voice on the left, you on the right. */}
      <div className="mx-auto flex min-h-[7.5rem] w-full max-w-md flex-col justify-end gap-1.5 overflow-hidden text-[15px] leading-snug" aria-live="polite">
        {lines.slice(-4).map((l, i) => (
          <p key={i} className={l.who === "you" ? "self-end text-right text-muted-foreground/70" : "text-muted-foreground"}>
            {l.text}
          </p>
        ))}
      </div>

      <div className="mt-8 flex items-center justify-center gap-6">
        <MuteButton {...state} className="size-16" />
        <HangUpButton call={call} icon={PhoneOff} className="size-16" />
      </div>
    </div>
  );
}

function MuteButton({ call, muted, className }: Active & { className: string }) {
  const tr = useT();
  const label = tr(muted ? "pane.voice.unmute" : "pane.voice.mute");
  return (
    <Button type="button" variant="ghost" className={cn("shrink-0 rounded-full bg-muted px-0", muted && "bg-foreground text-background hover:bg-foreground/90 hover:text-background", className)} disabled={!call} onClick={toggleMute} aria-label={label} title={label}>
      {muted ? <MicOff className="size-6" /> : <Mic className="size-6" />}
    </Button>
  );
}

function HangUpButton({ call, icon: Icon, className }: { call: LiveCall | null; icon: typeof X; className: string }) {
  const tr = useT();
  return (
    <Button type="button" variant="destructive" className={cn("shrink-0 rounded-full px-0", className)} onClick={hangUpVoiceCall} aria-label={tr("pane.voice.hangUp")} title={tr("pane.voice.hangUp")}>
      {call ? <Icon className="size-6" /> : <Loader2 className="size-6 animate-spin" />}
    </Button>
  );
}

/**
 * The reduced call: the last sentence, then the living pill (tap: full screen), the mic and the cross.
 * It floats over the app; only its own surfaces catch the finger.
 */
function CallBar(state: Active & { title: string }) {
  const tr = useT();
  const { call, lines, muted, standby, thinking, title } = state;
  const wave = useWave<HTMLButtonElement>(call);
  const dock = useAboveComposer();
  const last = lines.at(-1);
  return (
    <div
      ref={dock}
      role="group"
      aria-label={title}
      className="pointer-events-none fixed inset-x-0 bottom-[calc(3.5rem+0.875rem+env(safe-area-inset-bottom)+0.5rem)] z-50 mx-auto flex max-w-sm flex-col items-center gap-2 px-4 transition-[translate,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] starting:translate-y-6 starting:opacity-0 motion-reduce:starting:translate-y-0 lg:bottom-4"
    >
      <p className="sr-only" role="status">{status(tr, state)}</p>
      {last && (
        <p className={cn("flex max-h-[3.75rem] w-fit max-w-full flex-col justify-end overflow-hidden rounded-3xl border border-border/60 bg-popover/85 px-4 text-[15px] leading-5 shadow-(--shadow-3) backdrop-blur-xl", last.who === "you" ? "self-end italic" : "self-start")}>
          {/* Bottom-anchored: a long sentence shows its newest words. */}
          <span className="my-2.5 block">{last.text}</span>
        </p>
      )}
      <div style={{ pointerEvents: "auto" }} className="flex items-center gap-2 rounded-full border border-border/60 bg-popover/85 p-2 shadow-(--shadow-3) backdrop-blur-xl">
        <MuteButton {...state} className="size-12" />
        <button
          type="button"
          ref={wave}
          data-who="you"
          data-thinking={thinking || undefined}
          style={{ ["--lvl" as string]: 0 }}
          onClick={() => patch({ minimized: false })}
          aria-label={tr("pane.voice.expand")}
          title={tr("pane.voice.expand")}
          className="group relative h-14 w-32 overflow-hidden rounded-full bg-muted transition-transform duration-100 active:scale-95"
        >
          {/* The glow rises from the floor of the pill with whoever is speaking; mic off or standby, it dims. */}
          {thinking ? (
            <span aria-hidden className="absolute inset-0 flex items-center justify-center gap-2">
              {[0, 1, 2].map((i) => (
                <span key={i} className="voice-think size-2.5 rounded-full bg-primary" style={{ animationDelay: `${i * 160}ms` }} />
              ))}
            </span>
          ) : <span
            aria-hidden
            className={cn("absolute inset-x-[-15%] bottom-[-55%] h-[110%] origin-bottom rounded-[50%] bg-foreground/70 blur-md group-data-[who=voice]:bg-primary", (muted || standby) && "opacity-30", !call && "motion-safe:animate-pulse")}
            style={{ transform: "scaleY(calc(0.7 + var(--lvl) * 0.8))" }}
          />}
        </button>
        <HangUpButton call={call} icon={X} className="size-12" />
      </div>
    </div>
  );
}

/** Lifts the bar above the reply pill of whatever screen is behind it; without one, the CSS (above the tab bar) holds. */
function useAboveComposer() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    // Read every frame: the pill grows as you type, rides the keyboard and changes with the route.
    const place = () => {
      const tops = [...document.querySelectorAll('[data-slot="chat-pill"]')]
        .map((p) => p.getBoundingClientRect())
        .filter((r) => r.height > 0 && r.bottom > window.innerHeight * 0.6 && r.top < window.innerHeight)
        .map((r) => r.top);
      const bottom = tops.length ? `${Math.round(window.innerHeight - Math.min(...tops) + 8)}px` : "";
      if (ref.current && ref.current.style.bottom !== bottom) ref.current.style.bottom = bottom;
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, []);
  return ref;
}

/** Drives `--lvl` (0–1) and `data-who` on the wave from the louder of the two streams, outside React. */
function useWave<E extends HTMLElement = HTMLDivElement>(call: LiveCall | null) {
  const ref = useRef<E>(null);
  useEffect(() => {
    if (!call || typeof AudioContext === "undefined") return;
    const ctx = new AudioContext();
    const buf = new Float32Array(512);
    const analyse = (s: MediaStream) => {
      const a = ctx.createAnalyser();
      a.fftSize = buf.length;
      ctx.createMediaStreamSource(s).connect(a);
      return a;
    };
    const level = (a: AnalyserNode | null) => {
      if (!a) return 0;
      a.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      return Math.min(1, Math.sqrt(sum / buf.length) * 6);
    };
    const mine = analyse(call.mic);
    let theirs: AnalyserNode | null = null;
    void call.remote.then((s) => ctx.state !== "closed" && (theirs = analyse(s)));
    let raf = 0;
    const loop = () => {
      const m = level(mine);
      const t = level(theirs);
      const el = ref.current;
      if (el) {
        el.dataset.who = t > m ? "voice" : "you";
        el.style.setProperty("--lvl", Math.max(m, t).toFixed(3));
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      void ctx.close();
    };
  }, [call]);
  return ref;
}
