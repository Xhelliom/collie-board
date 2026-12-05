import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { orchestratorLabel } from "./orchestrator.ts";
import { BoardDb } from "./db.ts";
import { VoiceCalls, voiceCost } from "./voice-calls.ts";
import { handleVoiceRoute, liveSessionBody, vocalLine, voiceFollow } from "./voice-live.ts";
import { cleanForSpeech } from "./voice-context.ts";

const state = mkdtempSync(join(tmpdir(), "voice-"));
const repo = join(state, "app");
mkdirSync(join(repo, ".git"), { recursive: true });
const orch = { paneId: "p-orch", cwd: repo, workspaceId: "w1", workspaceLabel: orchestratorLabel(repo) };
let agents: object[] = [orch];
const typed: [string, string][] = [];
const db = new BoardDb(":memory:");
let sideband = "";
const calls = new VoiceCalls({
  now: Date.now,
  after: () => () => {},
  connect: (url) => {
    sideband = url;
    const sock = { send: () => {}, close: () => {}, onopen: null as null | (() => void), onmessage: null, onerror: null, onclose: null };
    queueMicrotask(() => sock.onopen?.());
    return sock;
  },
});
let history: object[] = [];
let asked = "";
const ctx = {
  history: async (pane: string) => ((asked = pane), Response.json({ available: true, entries: history })),
  db,
  guard: () => null,
  cfg: { stateDir: state, port: 8788 },
  engine: { current: () => ({ bridge: "connected", agents, shellPanes: [] }) },
  herdr: {},
  json: (d: unknown, s = 200) => Response.json(d, { status: s }),
  text: (t: string, s = 200) => new Response(t, { status: s }),
} as never;
const send = async (_: unknown, pane: string, text: string) => (typed.push([pane, text]), true);
const call = (path: string, body: object | null, headers: Record<string, string> = {}) =>
  handleVoiceRoute(path.split("?")[0]!, new Request(`http://x${path}`, body ? { method: "POST", body: JSON.stringify(body), headers } : { headers }), ctx, send, calls);
const keyFile = join(state, "openai-dictation.json");
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  rmSync(state, { recursive: true, force: true });
});
beforeEach(() => {
  agents = [orch];
  typed.length = 0;
  history = [];
  asked = "";
  writeFileSync(keyFile, JSON.stringify({ key: "sk-test-12345" }));
});

describe("GPT-Live session", () => {
  it("opens the call with the chosen voice", async () => {
    writeFileSync(keyFile, JSON.stringify({ key: "sk-test-12345", liveVoice: "brise" }));
    let sent: any;
    globalThis.fetch = (async (_: unknown, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("{}", { status: 500 }))) as never;
    await call("/api/voice/session", { repo, sdp: "v=0" });
    expect(sent.session.audio.output.voice).toBe("brise");
  });
  it("hands the session what was said with the target, and asks for a bare « Salut » with no recap", async () => {
    writeFileSync(join(state, "voice-persona.json"), JSON.stringify({ persona: { name: "Léa" } }));
    let sent: any;
    globalThis.fetch = (async (_: unknown, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("{}", { status: 500 }))) as never;
    history = [{ uuid: "1", ts: "", role: "assistant", parts: [{ kind: "text", text: "L'inventaire tourne.\n\nRien, je gère." }] }];
    await call("/api/voice/session", { repo, sdp: "v=0" });
    expect(asked).toBe("p-orch");
    expect(sent.session.input[0]).toEqual({ type: "message", role: "assistant", content: [{ type: "output_text", text: "L'inventaire tourne." }] });
    expect(sent.session.input.at(-1).role).toBe("developer");
    expect(sent.session.input.at(-1).content[0].text).toContain("« Salut »");
    expect(sent.session.instructions).toContain("sans jamais les résumer");
    expect(sent.session.instructions).not.toContain("où vous en étiez");
  });
  it("says the same « Salut » when there is nothing to read", async () => {
    writeFileSync(join(state, "voice-persona.json"), JSON.stringify({ persona: { name: "Léa" } }));
    let sent: any;
    globalThis.fetch = (async (_: unknown, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("{}", { status: 500 }))) as never;
    await call("/api/voice/session", { repo, sdp: "v=0" });
    expect(sent.session.input).toHaveLength(1);
    expect(sent.session.input[0].content[0].text).toContain("« Salut »");
    expect(sent.session.instructions).not.toContain("derniers échanges");
  });
  it("builds a French, client-delegated gpt-live-1.1 session around the browser's offer", () => {
    const b = liveSessionBody("/g/app", "v=0 offer");
    expect(b.session).toMatchObject({ model: "gpt-live-1.1", audio: { output: { voice: "marin" } }, delegation: { type: "client" }, wake_policy: { type: "speech" }, idle_timeout_s: 20 });
    expect(b.session.instructions).toContain("orchestrateur de app");
    expect(b.session.instructions).toContain("délègue");
    expect(b.transport).toEqual({ type: "webrtc", sdp: "v=0 offer" });
  });

  it("relays the offer with the key and answers the SDP only — the key never comes back", async () => {
    let seen: { url: string; auth: string | null; body: { transport: { sdp: string } } } | null = null;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen = { url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) };
      return Response.json({ session: { id: "live_1" }, transport: { type: "webrtc", sdp: "v=0 answer" } }, { status: 201 });
    }) as never;
    const r = (await call("/api/voice/session", { repo, sdp: "v=0 offer" }))!;
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(JSON.parse(text)).toEqual({ sdp: "v=0 answer", call: "live_1" });
    expect(sideband).toBe("wss://api.openai.com/v1/live/sessions/live_1/attach");
    expect(text).not.toContain("sk-test");
    expect(seen!.url).toBe("https://api.openai.com/v1/live/sessions");
    expect(seen!.auth).toBe("Bearer sk-test-12345");
    expect(seen!.body.transport.sdp).toBe("v=0 offer");
  });

  it("is refused without a key, with a clear message", async () => {
    writeFileSync(keyFile, "{}");
    const prev = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const r = (await call("/api/voice/session", { repo, sdp: "v=0" }))!;
    if (prev) process.env.OPENAI_API_KEY = prev;
    expect(r.status).toBe(503);
    expect(await r.text()).toContain("clé OpenAI");
  });

  it("refuses a call once the day's minutes are spent, without calling OpenAI", async () => {
    writeFileSync(keyFile, JSON.stringify({ key: "sk-test-12345", liveCapMin: 1 }));
    db.recordEvent(`repo:${repo}`, "voice.call", { activeSeconds: 40, pausedSeconds: 20 });
    let hit = false;
    globalThis.fetch = (async () => ((hit = true), new Response("", { status: 500 }))) as never;
    const r = (await call("/api/voice/session", { repo, sdp: "v=0" }))!;
    expect(r.status).toBe(429);
    expect(await r.text()).toContain("Plafond de 1 min");
    expect(hit).toBe(false);
    expect(voiceCost(db, repo, 0)).not.toBeNull();
  });
});

describe("delegation relay", () => {
  it("types the request into the repo's orchestrator, marked [vocal]", async () => {
    const r = (await call("/api/voice/ask", { repo, text: " où en est le lot ? " }))!;
    expect(r.status).toBe(200);
    expect(typed).toEqual([["p-orch", vocalLine("où en est le lot ?", 8788)]]);
  });

  it("says so when the repo has no orchestrator", async () => {
    agents = [];
    expect((await call("/api/voice/ask", { repo, text: "salut" }))!.status).toBe(409);
    expect(typed).toEqual([]);
  });

  it("takes the orchestrator's answer from its own pane and hands it to the browser once", async () => {
    const reply = await call("/api/voice/reply", { say: "Deux cartes mergées.", thinking: "lot 3 fini" }, { "x-herdwise-pane": "p-orch" });
    expect(reply!.status).toBe(200);
    const get = async (after: number) => (await (await call(`/api/voice/replies?repo=${encodeURIComponent(repo)}&after=${after}`, null))!.json()) as { replies: { seq: number; say: string; thinking: string }[] };
    const { replies } = await get(0);
    expect(replies.at(-1)).toMatchObject({ say: "Deux cartes mergées.", thinking: "lot 3 fini" });
    expect((await get(replies.at(-1)!.seq)).replies).toEqual([]);
  });

  it("refuses an answer from a pane that is no agent", async () => {
    expect((await call("/api/voice/reply", { say: "x" }, { "x-herdwise-pane": "p-other" }))!.status).toBe(403);
    expect((await call("/api/voice/reply", { say: "x" }))!.status).toBe(403);
  });
});

describe("any agent's view", () => {
  const worker = { paneId: "p-card", cwd: join(state, "wt"), workspaceId: "w2", workspaceLabel: "carte", agent: "claude", status: "working" };
  const card = db.createCard({ title: "Réparer le login", repoPath: repo });
  db.openSession({ cardId: card.id, paneId: "p-card", agentKind: "claude" });
  beforeEach(() => void (agents = [orch, worker]));

  it("names that agent and its card in the voice's instructions, and counts the call on the card's repo", async () => {
    let instructions = "";
    globalThis.fetch = (async (_: string, init: RequestInit) => {
      instructions = JSON.parse(String(init.body)).session.instructions;
      return Response.json({ session: { id: "live_2" }, transport: { sdp: "v=0 answer" } }, { status: 201 });
    }) as never;
    expect((await call("/api/voice/session", { pane: "p-card", sdp: "v=0" }))!.status).toBe(200);
    expect(instructions).toContain("l'agent claude de la carte « Réparer le login » (projet app)");
    expect(instructions).not.toContain("orchestrateur");
    calls.hangUp("live_2");
  });

  it("types the request into that agent's pane, even while it works", async () => {
    expect((await call("/api/voice/ask", { pane: "p-card", text: "où tu en es ?" }))!.status).toBe(200);
    expect(typed).toEqual([["p-card", vocalLine("où tu en es ?", 8788)]]);
  });

  it("types nothing into a gone or blocked agent", async () => {
    expect((await call("/api/voice/ask", { pane: "p-gone", text: "x" }))!.status).toBe(409);
    agents = [{ ...worker, status: "blocked" }];
    expect((await call("/api/voice/ask", { pane: "p-card", text: "x" }))!.status).toBe(409);
    expect(typed).toEqual([]);
  });

  it("takes the agent's answer for its own call only", async () => {
    const get = async (q: string) => ((await (await call(`/api/voice/replies?${q}&after=0`, null))!.json()) as { replies: { say: string }[] }).replies.map((r) => r.say);
    expect((await call("/api/voice/reply", { say: "Presque fini." }, { "x-herdwise-pane": "p-card" }))!.status).toBe(200);
    expect(await get("pane=p-card")).toEqual(["Presque fini."]);
    expect(await get(`repo=${encodeURIComponent(repo)}`)).not.toContain("Presque fini.");
  });
});

describe("an answer is owed", () => {
  const worker = (status: string) => ({ paneId: "p-w", cwd: join(state, "w2"), workspaceId: "w3", agent: "claude", status });
  const snap = () => ({ bridge: "connected", agents }) as never;
  const heard = async () => ((await (await call("/api/voice/replies?pane=p-w&after=0", null))!.json()) as { replies: { say: string; thinking: string }[] }).replies;
  const ask = async (text: string) => (await (await call("/api/voice/ask", { pane: "p-w", text }))!.json()) as { waiting?: boolean; say?: string };
  const answer = (body: object) => call("/api/voice/reply", body, { "x-herdwise-pane": "p-w" });
  const wrote = (text: string, at = Date.now() + 1000) => ({ uuid: "u", ts: new Date(at).toISOString(), role: "assistant", parts: [{ kind: "text", text }] });
  beforeEach(async () => {
    agents = [worker("working")];
    writeFileSync(keyFile, "{}");
    await answer({ say: "ok" });
  });

  it("types a line that says how to answer, unread by the voice", () => {
    const line = vocalLine("où en est le lot ?", 9000);
    expect(line).toStartWith("[vocal] où en est le lot ?");
    expect(line).toContain('curl -s -X POST "http://127.0.0.1:${HERDWISE_PORT:-9000}/api/voice/reply"');
    expect(line).toContain('-H "x-herdwise-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}"');
    expect(line).not.toContain("\n");
    expect(cleanForSpeech(line)).toBe("où en est le lot ?");
  });

  it("speaks the pane's last message when the turn ends without a reply, once", async () => {
    expect((await ask("où en est le lot ?")).waiting).toBe(true);
    const before = (await heard()).length;
    history = [wrote("Vieux message.", Date.now() - 60_000), wrote("Deux cartes mergées, voir `bridge/x.ts`.")];
    await voiceFollow(snap());
    expect(await heard()).toHaveLength(before);
    agents = [worker("idle")];
    await voiceFollow(snap());
    await voiceFollow(snap());
    const after = (await heard()).slice(before);
    expect(after).toHaveLength(1);
    expect(after[0]!.say).toContain("Résume en 1 à 3 phrases");
    expect(after[0]!.say).toContain("Deux cartes mergées, voir.");
  });

  it("stays quiet when the route was answered, and keeps owing after progress alone", async () => {
    await ask("lance le lot");
    await answer({ thinking: "une carte sur deux" });
    expect((await ask("et alors ?")).waiting).toBe(true);
    await answer({ say: "Fini." });
    const before = (await heard()).length;
    agents = [worker("done")];
    history = [wrote("Texte du pane.")];
    await voiceFollow(snap());
    expect(await heard()).toHaveLength(before);
  });

  it("gives up with a word when the finished turn left nothing to read", async () => {
    await ask("lance le lot");
    const before = (await heard()).length;
    await voiceFollow(snap());
    agents = [worker("idle")];
    const now = Date.now();
    await voiceFollow(snap(), now);
    expect(await heard()).toHaveLength(before);
    await voiceFollow(snap(), now + 30_000);
    expect((await heard()).at(-1)!.say).toContain("sans répondre à la voix");
  });

  for (const said of ["Et alors", "Toujours pas", "Ah t'as planté", "allô ? tu es là ?"])
    it(`does not send « ${said} » on as a new question`, async () => {
      await ask("où en est le lot ?");
      typed.length = 0;
      expect(await ask(said)).toMatchObject({ waiting: true, say: expect.stringContaining("J'attends") });
      expect(typed).toEqual([]);
    });

  it("sends a real question on, and a nudge when nothing is owed", async () => {
    await ask("et alors, lance aussi le lot 2");
    await answer({ say: "ok" });
    await ask("et alors ?");
    expect(typed).toHaveLength(2);
  });
});
