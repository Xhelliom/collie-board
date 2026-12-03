import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { AudioLines, Loader2, PhoneOff } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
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

/**
 * The call and its view, owned by a component that stays mounted while the pill's button comes and goes
 * (a [vocal] turn flips the agent to `working`, text lands in the field…). Unmounting the owner —
 * pane switch, navigation — hangs up, even mid-connection.
 */
export function useVoiceCall(): { start: (target: VoiceTarget) => void; busy: boolean; view: ReactNode } {
  const tr = useT();
  const [call, setCall] = useState<LiveCall | "connecting" | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [live, setLive] = useState(false);
  const [title, setTitle] = useState("");
  const [standby, setStandby] = useState(false);
  // The attempt in flight: `cancelled` hangs up a connection that resolves after a hang-up or an unmount.
  const current = useRef<{ cancelled: boolean; call?: LiveCall } | null>(null);

  useEffect(
    () => () => {
      const c = current.current;
      if (!c) return;
      c.cancelled = true;
      c.call?.hangUp();
      hungUp();
    },
    [],
  );

  const start = (target: VoiceTarget) => {
    const attempt: { cancelled: boolean; call?: LiveCall } = { cancelled: false };
    current.current = attempt;
    setLines([]);
    setLive(false);
    setStandby(false);
    setTitle(
      "pane" in target
        ? tr("pane.voice.titleAgent", { name: target.name })
        : tr("pane.voice.title", { project: target.repo.split(/[\\/]/).filter(Boolean).at(-1) ?? target.repo }),
    );
    setCall("connecting");
    startLiveCall(target, {
      onLive: () => {
        if (attempt.cancelled) return;
        navigator.vibrate?.(30); // the dictation's start
        setLive(true);
      },
      onStandby: setStandby,
      // Deltas of one speaker grow the last line; a change of speaker starts a new one.
      onLine: (who, delta) => setLines((ls) => (ls.at(-1)?.who === who ? [...ls.slice(0, -1), { who, text: ls.at(-1)!.text + delta }] : [...ls, { who, text: delta.trimStart() }]).slice(-8)),
      onEnd: (error, notice) => {
        if (current.current === attempt) current.current = null;
        if (attempt.cancelled) return; // hung up by us: the view is already gone
        hungUp();
        setCall(null);
        if (error) toast.error(tr("pane.voice.failed", { error }));
        else if (notice) toast.info(notice); // why the bridge hung up (cap, standby)
      },
    }).then(
      (c) => {
        attempt.call = c;
        if (attempt.cancelled) c.hangUp();
        else setCall(c);
      },
      () => {}, // a failed start already ended through onEnd
    );
  };

  const hangUp = () => {
    const c = current.current;
    if (c) c.cancelled = true;
    current.current = null;
    c?.call?.hangUp();
    if (c) hungUp();
    setCall(null);
  };

  const view =
    call !== null && createPortal(<CallView call={call === "connecting" ? null : call} live={live} standby={standby} lines={lines} title={title} onHangUp={hangUp} />, document.body);
  return { start, busy: call !== null, view };
}

/** The pill's round « talk live » button; `quiet` (the mic's tone) beside Stop. Stateless: the call lives in useVoiceCall. */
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

function CallView({ call, live, standby, lines, title, onHangUp }: { call: LiveCall | null; live: boolean; standby: boolean; lines: Line[]; title: string; onHangUp: () => void }) {
  const tr = useT();
  const wave = useWave(call);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} style={{ pointerEvents: "auto" }} className="fixed inset-0 z-50 flex flex-col bg-background px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <p className="text-center text-sm text-muted-foreground">{title}</p>
      <p className="mt-1 text-center text-xs text-muted-foreground/70" aria-live="polite">
        {!live ? tr("pane.voice.connecting") : standby ? tr("pane.voice.standby") : tr("pane.voice.hint")}
      </p>

      <div ref={wave} data-who="you" className="group flex flex-1 items-center justify-center gap-3" style={{ ["--lvl" as string]: 0 }} aria-hidden>
        {BAR_WEIGHTS.map((w, i) => (
          <span
            key={i}
            className="w-4 rounded-full bg-foreground/80 transition-[height,background-color] duration-100 ease-out group-data-[who=voice]:bg-primary motion-reduce:transition-none"
            style={{ height: `calc(1rem + var(--lvl) * ${w * 9}rem)` }}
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

      <div className="mt-8 flex justify-center">
        <Button type="button" variant="destructive" className="size-16 rounded-full px-0" onClick={onHangUp} aria-label={tr("pane.voice.hangUp")} title={tr("pane.voice.hangUp")}>
          {call ? <PhoneOff className="size-6" /> : <Loader2 className="size-6 animate-spin" />}
        </Button>
      </div>
    </div>
  );
}

/** Drives `--lvl` (0–1) and `data-who` on the wave from the louder of the two streams, outside React. */
function useWave(call: LiveCall | null) {
  const ref = useRef<HTMLDivElement>(null);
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
