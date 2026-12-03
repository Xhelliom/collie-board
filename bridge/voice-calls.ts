// What a live call lasts, and what stops it (ADR 0068). The bridge attaches to each GPT-Live session on
// its sideband socket: it counts active and standby time, hangs up a call left 5 min on standby, holds the
// day's cap, and journals the call on its repo when it closes. One-shot timers only — no poll.

import type { BoardDb } from "./db.ts";
import { samePath } from "./paths.ts";

export const VOICE_CALL_EVENT = "voice.call";
export const DEFAULT_CAP_MIN = 30;
/** USD per minute, billed per second — OpenAI pricing for gpt-live-1.1, checked 2026-12-02. */
const ACTIVE_USD = 0.05;
const STANDBY_USD = 0.02;
export const STANDBY_HANGUP_MS = 5 * 60_000;
/** Speech, or a request made of it: a session doing this is not on standby, whether or not it said it resumed. */
const ACTIVITY = new Set(["session.input_transcript.delta", "session.output_transcript.delta", "session.delegation.created"]);
/** How long before the cap the voice says it is about to hang up. */
export const WARN_MS = 15_000;
/** How long OpenAI has to answer `session.close` with the final usage before the bridge's own count stands. */
const CLOSE_WAIT_MS = 10_000;
const ATTACH_WAIT_MS = 10_000;

export interface Sock {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
}
export interface Deps {
  connect: (url: string, key: string) => Sock;
  now: () => number;
  after: (ms: number, fn: () => void) => () => void;
}
const REAL: Deps = {
  connect: (url, key) => new WebSocket(url, { headers: { Authorization: `Bearer ${key}` } } as never) as unknown as Sock,
  now: Date.now,
  after: (ms, fn) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

interface Call {
  id: string;
  repo: string;
  db: BoardDb;
  capMin: number;
  sock: Sock;
  startedAt: number;
  /** A speech-woken session starts on standby: when the current stretch began, and what the past ones add up to. */
  paused: boolean;
  since: number;
  activeMs: number;
  pausedMs: number;
  closing: boolean;
  stopStandby: () => void;
  stopCap: () => void;
}

interface Duration {
  activeSeconds: number;
  pausedSeconds: number;
}

const recorded = (db: BoardDb, since: number) =>
  db.listEventsSince(VOICE_CALL_EVENT, since).map((e) => ({ key: e.cardId ?? "", ...(e.payload as Duration) }));

const midnight = (now: number) => new Date(now).setHours(0, 0, 0, 0);

/** Seconds left today under the cap, calls still open included. */
export function remainingSeconds(db: BoardDb, capMin: number, now: number, calls: VoiceCalls): number {
  // shortcut: a call counts on the day it ends; split it at midnight if the cap must be exact across days.
  const done = recorded(db, midnight(now)).reduce((n, c) => n + c.activeSeconds + c.pausedSeconds, 0);
  return Math.max(0, capMin * 60 - done - calls.openSeconds());
}

/** The repo's calls journaled since `since` (ms): minutes and estimated dollars, null when there were none. */
export function voiceCost(db: BoardDb, repo: string, since: number): (Duration & { usd: number }) | null {
  const mine = recorded(db, since).filter((c) => samePath(c.key.slice("repo:".length), repo));
  if (!mine.length) return null;
  const activeSeconds = mine.reduce((n, c) => n + c.activeSeconds, 0);
  const pausedSeconds = mine.reduce((n, c) => n + c.pausedSeconds, 0);
  const usd = Math.round(((activeSeconds * ACTIVE_USD + pausedSeconds * STANDBY_USD) / 60) * 10_000) / 10_000;
  return { activeSeconds, pausedSeconds, usd };
}

export const capMessage = (capMin: number) => `Plafond de ${capMin} min de voix par jour atteint (Réglages › Dictée).`;

export class VoiceCalls {
  // shortcut: open calls are memory only — a bridge restart mid-call loses that call's count.
  private readonly open_ = new Map<string, Call>();
  /** call id → why the bridge ended it, for the phone to say. */
  private readonly why = new Map<string, string>();

  constructor(private readonly deps: Deps = REAL) {}

  now(): number {
    return this.deps.now();
  }

  openSeconds(): number {
    return [...this.open_.values()].reduce((n, c) => n + (this.deps.now() - c.startedAt) / 1000, 0);
  }

  ended(id: string): string | undefined {
    return this.why.get(id);
  }

  /** Attaches to the session; false when the sideband cannot be had — a call nothing counts is not opened. */
  async open({ id, repo, key, db, capMin }: { id: string; repo: string; key: string; db: BoardDb; capMin: number }): Promise<boolean> {
    const sock = this.deps.connect(`wss://api.openai.com/v1/live/sessions/${encodeURIComponent(id)}/attach`, key);
    const attached = await new Promise<boolean>((resolve) => {
      const stop = this.deps.after(ATTACH_WAIT_MS, () => resolve(false));
      const done = (ok: boolean) => (stop(), resolve(ok));
      sock.onopen = () => done(true);
      sock.onerror = sock.onclose = () => done(false);
    });
    if (!attached) {
      sock.close();
      return false;
    }
    const now = this.deps.now();
    const call: Call = { id, repo, db, capMin, sock, startedAt: now, paused: true, since: now, activeMs: 0, pausedMs: 0, closing: false, stopStandby: () => {}, stopCap: () => {} };
    this.open_.set(id, call);
    sock.onmessage = (e) => this.event(call, String(e.data));
    sock.onerror = () => {};
    sock.onclose = () => this.finish(call);
    this.armStandby(call);
    this.armCaps();
    return true;
  }

  /** Asks OpenAI to close; `why` is what the phone will say. */
  hangUp(id: string, why = ""): void {
    const call = this.open_.get(id);
    if (!call) return;
    if (why) this.why.set(id, why);
    call.closing = true;
    call.stopStandby();
    call.stopCap();
    this.send(call, { type: "session.close" });
    call.stopCap = this.deps.after(CLOSE_WAIT_MS, () => this.finish(call));
  }

  private send(call: Call, ev: object): void {
    try {
      call.sock.send(JSON.stringify(ev));
    } catch {}
  }

  private event(call: Call, raw: string): void {
    let ev: { type?: string; usage?: { active_seconds?: number; paused_seconds?: number } };
    try {
      ev = JSON.parse(raw);
    } catch {
      return;
    }
    if (ev.type === "session.paused") this.standby(call, true);
    else if (ev.type === "session.resumed" || (call.paused && ACTIVITY.has(ev.type ?? ""))) this.standby(call, false);
    else if (ev.type === "session.closed") this.finish(call, ev.usage);
  }

  private standby(call: Call, paused: boolean): void {
    this.stretch(call);
    call.paused = paused;
    if (!call.closing) this.armStandby(call);
  }

  private stretch(call: Call): void {
    const now = this.deps.now();
    if (call.paused) call.pausedMs += now - call.since;
    else call.activeMs += now - call.since;
    call.since = now;
  }

  private armStandby(call: Call): void {
    call.stopStandby();
    call.stopStandby = call.paused ? this.deps.after(STANDBY_HANGUP_MS, () => this.hangUp(call.id, "Appel raccroché après 5 min en veille.")) : () => {};
  }

  /** The calls open at once share what is left of the day: re-armed whenever one opens or closes. */
  private armCaps(): void {
    const live = [...this.open_.values()].filter((c) => !c.closing);
    for (const call of live) {
      call.stopCap();
      const left = (remainingSeconds(call.db, call.capMin, this.deps.now(), this) * 1000) / live.length;
      call.stopCap = this.deps.after(Math.max(0, left - WARN_MS), () => {
        call.closing = true;
        // shortcut: a session on standby may not speak this; the phone shows the reason either way.
        this.send(call, { type: "session.commentary.append", delegation_id: null, content: "Préviens maintenant : le plafond de minutes du jour est atteint, tu vas raccrocher." });
        call.stopCap = this.deps.after(Math.min(left, WARN_MS), () => this.hangUp(call.id, capMessage(call.capMin)));
      });
    }
  }

  private finish(call: Call, usage?: { active_seconds?: number; paused_seconds?: number }): void {
    if (this.open_.get(call.id) !== call) return;
    this.open_.delete(call.id);
    call.stopStandby();
    call.stopCap();
    this.stretch(call);
    const seconds = (given: number | undefined, mine: number) => Math.round(given ?? mine / 1000);
    call.db.recordEvent(`repo:${call.repo}`, VOICE_CALL_EVENT, {
      activeSeconds: seconds(usage?.active_seconds, call.activeMs),
      pausedSeconds: seconds(usage?.paused_seconds, call.pausedMs),
    });
    if (!this.why.has(call.id)) this.why.set(call.id, "Appel terminé.");
    try {
      call.sock.close();
    } catch {}
    this.armCaps();
  }
}

export const voiceCalls = new VoiceCalls();
