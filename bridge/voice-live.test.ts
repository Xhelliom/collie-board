import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { orchestratorLabel } from "./orchestrator.ts";
import { handleVoiceRoute, liveSessionBody } from "./voice-live.ts";

const state = mkdtempSync(join(tmpdir(), "voice-"));
const repo = join(state, "app");
mkdirSync(join(repo, ".git"), { recursive: true });
const orch = { paneId: "p-orch", cwd: repo, workspaceId: "w1", workspaceLabel: orchestratorLabel(repo) };
let agents: object[] = [orch];
const typed: [string, string][] = [];
const ctx = {
  guard: () => null,
  cfg: { stateDir: state },
  engine: { current: () => ({ bridge: "connected", agents, shellPanes: [] }) },
  herdr: {},
  json: (d: unknown, s = 200) => Response.json(d, { status: s }),
  text: (t: string, s = 200) => new Response(t, { status: s }),
} as never;
const send = async (_: unknown, pane: string, text: string) => (typed.push([pane, text]), true);
const call = (path: string, body: object | null, headers: Record<string, string> = {}) =>
  handleVoiceRoute(path.split("?")[0]!, new Request(`http://x${path}`, body ? { method: "POST", body: JSON.stringify(body), headers } : { headers }), ctx, send);
const keyFile = join(state, "openai-dictation.json");
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  rmSync(state, { recursive: true, force: true });
});
beforeEach(() => {
  agents = [orch];
  typed.length = 0;
  writeFileSync(keyFile, JSON.stringify({ key: "sk-test-12345" }));
});

describe("GPT-Live session", () => {
  it("builds a French, client-delegated gpt-live-1.1 session around the browser's offer", () => {
    const b = liveSessionBody("/g/app", "v=0 offer");
    expect(b.session).toMatchObject({ model: "gpt-live-1.1", audio: { output: { voice: "marin" } }, delegation: { type: "client" } });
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
    expect(JSON.parse(text)).toEqual({ sdp: "v=0 answer" });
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
});

describe("delegation relay", () => {
  it("types the request into the repo's orchestrator, marked [vocal]", async () => {
    const r = (await call("/api/voice/ask", { repo, text: " où en est le lot ? " }))!;
    expect(r.status).toBe(200);
    expect(typed).toEqual([["p-orch", "[vocal] où en est le lot ?"]]);
  });

  it("says so when the repo has no orchestrator", async () => {
    agents = [];
    expect((await call("/api/voice/ask", { repo, text: "salut" }))!.status).toBe(409);
    expect(typed).toEqual([]);
  });

  it("takes the orchestrator's answer from its own pane and hands it to the browser once", async () => {
    const reply = await call("/api/voice/reply", { say: "Deux cartes mergées.", thinking: "lot 3 fini" }, { "x-collie-pane": "p-orch" });
    expect(reply!.status).toBe(200);
    const get = async (after: number) => (await (await call(`/api/voice/replies?repo=${encodeURIComponent(repo)}&after=${after}`, null))!.json()) as { replies: { seq: number; say: string; thinking: string }[] };
    const { replies } = await get(0);
    expect(replies.at(-1)).toMatchObject({ say: "Deux cartes mergées.", thinking: "lot 3 fini" });
    expect((await get(replies.at(-1)!.seq)).replies).toEqual([]);
  });

  it("refuses an answer from a pane that is not an orchestrator", async () => {
    expect((await call("/api/voice/reply", { say: "x" }, { "x-collie-pane": "p-other" }))!.status).toBe(403);
    expect((await call("/api/voice/reply", { say: "x" }))!.status).toBe(403);
  });
});
