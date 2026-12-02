import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AudioLines, Loader2, PhoneOff } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { apiRequest } from "@/lib/api";
import { startLiveCall, type Line, type LiveCall } from "@/lib/voice-live";

/** The OpenAI key is configured on the bridge (never the key itself). Asked once, only for a voice-capable view. */
export function useVoiceAvailable(repo: string | undefined): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!repo) return;
    let live = true;
    apiRequest<{ keyConfigured?: boolean }>("/api/transcribe/openai").then(
      (r) => live && setOk(!!r.keyConfigured),
      () => {},
    );
    return () => void (live = false);
  }, [repo]);
  return !!repo && ok;
}

/** The pill's round « talk live » button, in place of Send while the field is empty. */
export function VoiceCallButton({ repo, disabled }: { repo: string; disabled?: boolean }) {
  const tr = useT();
  const [call, setCall] = useState<LiveCall | "connecting" | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [live, setLive] = useState(false);
  const cancelled = useRef(false);

  const start = () => {
    cancelled.current = false;
    setLines([]);
    setLive(false);
    setCall("connecting");
    startLiveCall(repo, {
      onLive: () => setLive(true),
      // Deltas of one speaker grow the last line; a change of speaker starts a new one.
      onLine: (who, delta) => setLines((ls) => (ls.at(-1)?.who === who ? [...ls.slice(0, -1), { who, text: ls.at(-1)!.text + delta }] : [...ls, { who, text: delta.trimStart() }]).slice(-8)),
      onEnd: (error) => {
        setCall(null);
        if (error) toast.error(tr("pane.voice.failed", { error }));
      },
    }).then(
      (c) => (cancelled.current ? c.hangUp() : setCall(c)),
      () => {}, // a failed start already ended through onEnd
    );
  };

  return (
    <>
      <Button
        type="button"
        variant="brand"
        className="size-11 shrink-0 rounded-full px-0"
        disabled={disabled || call !== null}
        onClick={start}
        aria-label={tr("pane.voice.call")}
        title={tr("pane.voice.call")}
      >
        <AudioLines className="size-5" />
      </Button>
      {call !== null &&
        createPortal(
          <CallView
            call={call === "connecting" ? null : call}
            live={live}
            lines={lines}
            project={repo.split(/[\\/]/).filter(Boolean).at(-1) ?? repo}
            onHangUp={() => {
              if (call !== "connecting") return call.hangUp();
              cancelled.current = true;
              setCall(null);
            }}
          />,
          document.body,
        )}
    </>
  );
}

// The wave's five bars, tallest in the middle — the AudioLines glyph, alive.
const BAR_WEIGHTS = [0.45, 0.75, 1, 0.75, 0.45];

function CallView({ call, live, lines, project, onHangUp }: { call: LiveCall | null; live: boolean; lines: Line[]; project: string; onHangUp: () => void }) {
  const tr = useT();
  const wave = useWave(call);
  return (
    <div role="dialog" aria-modal="true" aria-label={tr("pane.voice.title", { project })} className="fixed inset-0 z-50 flex flex-col bg-background px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <p className="text-center text-sm text-muted-foreground">{tr("pane.voice.title", { project })}</p>
      <p className="mt-1 text-center text-xs text-muted-foreground/70" aria-live="polite">
        {live ? tr("pane.voice.hint") : tr("pane.voice.connecting")}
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
