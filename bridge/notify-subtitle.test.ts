import { describe, expect, test } from "bun:test";

import { notifySubtitlePrompt, toNotifySubtitle } from "./copilot.ts";
import { enrichNotification, type SubtitleSources } from "./notify-subtitle.ts";
import type { Alert, FiredAlert, HerdSummary, NotifySink } from "./notifications.ts";
import type { TranscriptEntry } from "./transcript.ts";

// The copilot's silent rephrase of a blocked agent's question, and nothing else: no transcript line
// or git output ever reaches a body by itself (ADR 0070). Driven by fakes.

function baseAlert(overrides: Partial<FiredAlert> = {}): FiredAlert {
  return {
    paneId: "p1",
    agent: "claude",
    workspaceLabel: "demo",
    cwd: "/home/you/demo",
    status: "blocked",
    ...overrides,
  };
}

class RecordingSink implements NotifySink {
  readonly renders: HerdSummary[] = [];
  render(summary: HerdSummary): void {
    this.renders.push(summary);
  }
  clear(): void {}
}

function fakeCoordinator(alert: Alert | undefined) {
  return { currentSolo: (_paneId: string) => alert };
}

function fakeCopilot(answer: unknown, enabled = true) {
  let calls = 0;
  return {
    enabled,
    ask: async (buildPrompt: (outPath: string) => string) => {
      calls++;
      buildPrompt("out.json"); // exercised for its side effect (none) — mirrors the real call shape
      return answer;
    },
    get calls() {
      return calls;
    },
  };
}

function fakeBoard(card: { title: string; spec: string | null } | null) {
  return { getCard: (_id: string) => card };
}

function textEntry(role: TranscriptEntry["role"], text: string): TranscriptEntry {
  return { uuid: "u1", ts: "", role, parts: [{ kind: "text", text }] };
}

/** `byPath` entries answer `pageAt` — the resolvePath fallback for a pane with no reported session. */
function fakeTranscripts(entries: TranscriptEntry[], byPath?: TranscriptEntry[]) {
  return {
    page: async (_id: string, _opts: { limit: number }) => ({ entries }),
    pageAt: async (_path: string, _opts: { limit: number }) => ({ entries: byPath ?? entries }),
  };
}

const neverResolvePath = async (_input: { paneId: string; cwd: string }) => null;

function sources(overrides: Partial<SubtitleSources> & { alert: FiredAlert }): SubtitleSources {
  return { board: fakeBoard(null), transcripts: null, ...overrides };
}

const card = { title: "Card", spec: "do the thing" };

async function enrich(alert: FiredAlert, current: Alert | undefined, answer: unknown, enabled = true) {
  const sink = new RecordingSink();
  const copilot = fakeCopilot(answer, enabled);
  const enriched: unknown[][] = [];
  await enrichNotification({
    ...sources({ alert, board: fakeBoard(card) }),
    coordinator: fakeCoordinator(current),
    sink,
    copilot,
    lang: "fr",
    notifyLog: { enrich: (...args) => enriched.push(args) },
  });
  return { sink, copilot, enriched };
}

describe("enrichNotification", () => {
  const alert = () => baseAlert({ cardId: "c1", cardTitle: "Ship the header bell" });

  test("renders the question over the first push, silently, and patches the bell", async () => {
    const current = alert();
    const { sink, enriched } = await enrich(alert(), current, { subtitle: "quelle clé de staging ?" });
    expect(sink.renders).toEqual([
      { title: "demo · agent bloqué", body: "quelle clé de staging ? · Ship the header bell", paneId: "p1", renotify: false },
    ]);
    expect(current.subtitle).toBe("quelle clé de staging ?");
    expect(enriched).toEqual([["p1", "blocked", "quelle clé de staging ?"]]);
  });

  test("never asks when disabled, for a finished agent, or for a fact that says everything", async () => {
    expect((await enrich(alert(), alert(), {}, false)).copilot.calls).toBe(0);
    expect((await enrich(baseAlert({ status: "done", cardId: "c1" }), alert(), {})).copilot.calls).toBe(0);
    expect((await enrich(baseAlert({ fact: { kind: "peerBlocked", peer: "pc" } }), alert(), {})).copilot.calls).toBe(0);
  });

  test("skips the copilot turn when there's nothing to work with", async () => {
    const copilot = fakeCopilot({ subtitle: "never asked" });
    const a = baseAlert({ cardId: "c1" });
    await enrichNotification({
      ...sources({ alert: a, resolvePath: neverResolvePath }),
      coordinator: fakeCoordinator(a),
      sink: new RecordingSink(),
      copilot,
      lang: "en",
    });
    expect(copilot.calls).toBe(0);
  });

  test("drops an answer that is stale or unusable", async () => {
    expect((await enrich(alert(), undefined, { subtitle: "x" })).sink.renders).toEqual([]);
    expect((await enrich(alert(), baseAlert({ status: "done" }), { subtitle: "x" })).sink.renders).toEqual([]);
    expect((await enrich(alert(), alert(), null)).sink.renders).toEqual([]);
  });

  test("hands the agent's own last line to the prompt — by session id, else by resolved path — in the app's language", async () => {
    for (const by of [{ agentSessionId: "s1" }, {}]) {
      let seen = "";
      const a = baseAlert(by);
      await enrichNotification({
        ...sources({
          alert: a,
          transcripts: fakeTranscripts([textEntry("assistant", "Should I bump the changelog?"), textEntry("user", "thanks")]),
          resolvePath: async () => "/x.jsonl",
        }),
        coordinator: fakeCoordinator(a),
        sink: new RecordingSink(),
        lang: "fr",
        copilot: { enabled: true, ask: async (build) => ((seen = build("out.json")), { subtitle: "ok" }) },
      });
      expect(seen).toContain("Should I bump the changelog?");
      expect(seen).toContain("Write it in French.");
    }
  });
});

describe("notifySubtitlePrompt / toNotifySubtitle", () => {
  test("the prompt names the verb and includes every optional ingredient given", () => {
    const prompt = notifySubtitlePrompt({
      verb: "finished",
      cardTitle: "Fix the bell",
      cardSpec: "Anchor it to the header",
      statSummary: "1 file changed",
      lastMessage: "Done, moved the bell.",
      outPath: "out.json",
    });
    expect(prompt).toContain("The agent just finished.");
    expect(prompt).toContain("Fix the bell");
    expect(prompt).toContain("Anchor it to the header");
    expect(prompt).toContain("1 file changed");
    expect(prompt).toContain("Done, moved the bell.");
    expect(prompt).toContain("out.json");
  });

  test("toNotifySubtitle extracts, collapses whitespace and caps length", () => {
    expect(toNotifySubtitle({ subtitle: "  renamed   the\nbell  " })).toBe("renamed the bell");
    expect(toNotifySubtitle({ subtitle: "x".repeat(200) })).toHaveLength(140);
  });

  test("toNotifySubtitle rejects a missing/empty/malformed answer", () => {
    expect(toNotifySubtitle(null)).toBeNull();
    expect(toNotifySubtitle({})).toBeNull();
    expect(toNotifySubtitle({ subtitle: "" })).toBeNull();
    expect(toNotifySubtitle("just a string")).toBeNull();
  });
});
