import { describe, expect, it } from "bun:test";
import { BoardDb } from "./db.ts";
import { remainingSeconds, STANDBY_HANGUP_MS, VoiceCalls, voiceCost, WARN_MS, type Sock } from "./voice-calls.ts";

function rig() {
  let now = new Date(2026, 11, 2, 12).getTime();
  const timers: { at: number; fn: () => void; off: boolean }[] = [];
  const sent: { type: string; content?: string }[] = [];
  let sock!: Sock;
  const db = new BoardDb(":memory:", () => now);
  const calls = new VoiceCalls({
    now: () => now,
    after: (ms, fn) => {
      const t = { at: now + ms, fn, off: false };
      timers.push(t);
      return () => void (t.off = true);
    },
    connect: () => {
      sock = { send: (s: string) => void sent.push(JSON.parse(s)), close: () => {}, onopen: null, onmessage: null, onerror: null, onclose: null };
      queueMicrotask(() => sock.onopen?.());
      return sock;
    },
  });
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const t = timers.filter((t) => !t.off && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!t) break;
      t.off = true;
      now = t.at;
      t.fn();
    }
    now = end;
  };
  const emit = (ev: object) => sock.onmessage?.({ data: JSON.stringify(ev) });
  const open = (capMin = 30, id = "live_1") => calls.open({ id, repo: "/r", key: "k", db, capMin });
  return { calls, db, advance, emit, open, sent, now: () => now, types: () => sent.map((s) => s.type), drop: () => sock.onclose?.() };
}

describe("comptage des appels", () => {
  it("journalise la durée donnée par OpenAI à la fermeture, rattachée au dépôt, en dollars", async () => {
    const r = rig();
    await r.open();
    r.emit({ type: "session.closed", usage: { seconds: 180, active_seconds: 120, paused_seconds: 60 } });
    expect(voiceCost(r.db, "/r", 0)).toEqual({ activeSeconds: 120, pausedSeconds: 60, usd: 0.12 });
    expect(voiceCost(r.db, "/other", 0)).toBeNull();
  });

  it("sans usage final, compte lui-même actif et veille (un appel commence en veille)", async () => {
    const r = rig();
    await r.open();
    r.advance(10_000);
    r.emit({ type: "session.resumed" });
    r.advance(30_000);
    r.emit({ type: "session.paused" });
    r.advance(20_000);
    r.drop();
    expect(voiceCost(r.db, "/r", 0)).toMatchObject({ activeSeconds: 30, pausedSeconds: 30 });
    expect(r.calls.ended("live_1")).toBeDefined(); // the phone is told: nothing holds the cap any more
  });
});

describe("veille", () => {
  it("raccroche après 5 min de veille sans reprise, pas avant, et une reprise remet à zéro", async () => {
    const r = rig();
    await r.open();
    r.emit({ type: "session.resumed" });
    r.emit({ type: "session.paused" });
    r.advance(STANDBY_HANGUP_MS - 1000);
    r.emit({ type: "session.resumed" });
    r.advance(60_000);
    expect(r.types()).toEqual([]);
    r.emit({ type: "session.paused" });
    r.advance(STANDBY_HANGUP_MS);
    expect(r.types()).toEqual(["session.close"]);
    expect(r.calls.ended("live_1")).toContain("veille");
  });
});

describe("conversation sans session.resumed", () => {
  it("la parole prouve que l'appel est actif : pas de raccrochage, et les minutes sont actives", async () => {
    for (const type of ["session.input_transcript.delta", "session.output_transcript.delta", "session.delegation.created"]) {
      const r = rig();
      await r.open();
      for (let i = 0; i < 40; i++) {
        r.advance(10_000);
        r.emit({ type, delta: "oui" });
      }
      expect(r.types()).toEqual([]);
      r.drop();
      expect(voiceCost(r.db, "/r", 0)).toMatchObject({ activeSeconds: 390, pausedSeconds: 10 });
    }
  });

  it("5 min de vraie veille raccrochent : jamais réveillé, ou après session.paused", async () => {
    const silent = rig();
    await silent.open();
    silent.advance(STANDBY_HANGUP_MS);
    expect(silent.types()).toEqual(["session.close"]);

    const r = rig();
    await r.open();
    r.emit({ type: "session.output_transcript.delta", delta: "bonjour" });
    r.emit({ type: "session.paused" });
    r.advance(STANDBY_HANGUP_MS - 1000);
    expect(r.types()).toEqual([]);
    r.advance(1000);
    expect(r.types()).toEqual(["session.close"]);
  });
});

describe("plafond du jour", () => {
  it("la voix prévient, puis le bridge raccroche au plafond ; plus aucun appel ce jour-là", async () => {
    const r = rig();
    await r.open(2);
    r.emit({ type: "session.resumed" });
    r.advance(120_000 - WARN_MS - 1000);
    expect(r.types()).toEqual([]);
    r.advance(1000);
    expect(r.types()).toEqual(["session.commentary.append"]);
    r.advance(WARN_MS);
    expect(r.types()).toEqual(["session.commentary.append", "session.close"]);
    expect(r.calls.ended("live_1")).toContain("Plafond de 2 min");
    r.emit({ type: "session.closed", usage: { active_seconds: 120, paused_seconds: 0 } });
    expect(remainingSeconds(r.db, 2, r.now(), r.calls)).toBe(0);
    expect(remainingSeconds(r.db, 2, r.now() + 86_400_000, r.calls)).toBe(120); // the next day
  });

  it("deux appels ouverts se partagent ce qui reste", async () => {
    const r = rig();
    await r.open(2, "a");
    await r.open(2, "b");
    r.advance(60_000);
    expect(r.types()).toContain("session.close");
  });
});
