import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardDb } from "./db.ts";
import { orchestratorLabel } from "./orchestrator.ts";
import { handleVoiceRoute, liveSessionBody } from "./voice-live.ts";
import { changeVoiceSelf, loadVoiceSelf, MAX_DRAWER, MAX_MEMORY, type VoiceSelf } from "./voice-persona.ts";

const state = mkdtempSync(join(tmpdir(), "persona-"));
const repo = join(state, "app");
mkdirSync(join(repo, ".git"), { recursive: true });
const typed: string[] = [];
const ctx = {
  db: new BoardDb(":memory:"),
  guard: () => null,
  cfg: { stateDir: state },
  engine: { current: () => ({ bridge: "connected", agents: [{ paneId: "p-orch", cwd: repo, workspaceId: "w1", workspaceLabel: orchestratorLabel(repo) }], shellPanes: [] }) },
  herdr: {},
  json: (d: unknown, s = 200) => Response.json(d, { status: s }),
  text: (t: string, s = 200) => new Response(t, { status: s }),
} as never;
const call = async (path: string, body?: object, headers: Record<string, string> = {}) =>
  (await handleVoiceRoute(path, new Request(`http://x${path}`, body ? { method: "POST", body: JSON.stringify(body), headers } : { headers }), ctx, async (_h, _p, t) => (typed.push(t), true)))!;

const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  rmSync(state, { recursive: true, force: true });
});
beforeEach(() => {
  typed.length = 0;
  rmSync(join(state, "voice-persona.json"), { force: true });
  writeFileSync(join(state, "openai-dictation.json"), JSON.stringify({ key: "sk-test-12345" }));
});

/** The note-taking model, scripted: one array of tool calls (or a final sentence) per round. */
function model(...rounds: ([string, object][] | string)[]) {
  const seen: { messages: { role: string; content: string }[] }[] = [];
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    seen.push(JSON.parse(String(init.body)));
    const r = rounds.shift() ?? "";
    const message = typeof r === "string" ? { role: "assistant", content: r } : { role: "assistant", content: null, tool_calls: r.map(([name, args], i) => ({ id: `c${i}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) };
    return Response.json({ choices: [{ message }] });
  }) as never;
  return seen;
}
const self = (s: Partial<VoiceSelf>): VoiceSelf => ({ persona: { name: "", speech: "", answers: "", more: "" }, memory: "", drawers: [], ...s });
const instructions = (s: VoiceSelf) => liveSessionBody("/g/app", "v=0", undefined, "marin", [], s).session.instructions;

describe("what a call starts with", () => {
  it("puts the personality first, and the role's rules after it, above it", () => {
    const text = instructions(self({ persona: { name: "Léa", speech: "tutoiement", answers: "détaillées", more: "" } }));
    expect(text.startsWith("Ta personnalité")).toBe(true);
    expect(text).toContain("Léa");
    expect(text.indexOf("priment sur la personnalité")).toBeGreaterThan(text.indexOf("tutoiement"));
    for (const rule of ["délègue", "Ne lis jamais d'identifiant", "orchestrateur de app"]) expect(text.indexOf(rule)).toBeGreaterThan(text.indexOf("priment"));
  });

  it("offers to define an empty personality, and no longer once it is set", () => {
    const body = liveSessionBody("/g/app", "v=0", undefined, "marin", [], self({}));
    expect(JSON.stringify(body.session.input)).toContain("prénom");
    expect(body.session.instructions).toContain("esquive");
    const set = liveSessionBody("/g/app", "v=0", undefined, "marin", [], self({ persona: { name: "Léa", speech: "", answers: "", more: "" } }));
    expect(set.session.input).toBeUndefined();
    expect(set.session.instructions).not.toContain("esquive");
  });

  it("carries the memory and the drawers' names; only the called project's drawer is open", () => {
    const text = instructions(self({ memory: "préfère le matin", drawers: [{ name: "App", text: "dit « la borne »" }, { name: "Vacances", text: "part en août" }] }));
    expect(text).toContain("préfère le matin");
    expect(text).toContain("dit « la borne »");
    expect(text).toContain("Vacances");
    expect(text).not.toContain("août");
  });
});

describe("the store", () => {
  it("refuses past the caps and keeps what was there", async () => {
    expect(await changeVoiceSelf(state, { memory: "a".repeat(MAX_MEMORY) })).toBeNull();
    expect(await changeVoiceSelf(state, { memory: "b".repeat(MAX_MEMORY + 1) })).toContain("1000");
    expect((await loadVoiceSelf(state)).memory).toStartWith("aaa");
    expect(await changeVoiceSelf(state, { drawer: { name: "app", text: "x".repeat(MAX_DRAWER + 1) } })).toContain("2000");
    expect((await loadVoiceSelf(state)).drawers).toEqual([]);
  });

  it("is read and edited by the operator, never written by an agent's pane", async () => {
    expect((await call("/api/voice/persona", { persona: { name: "Léa" }, memory: "m" })).status).toBe(200);
    expect((await call("/api/voice/persona", { drawer: { name: "app", text: "t" } })).status).toBe(200);
    expect(await (await call("/api/voice/persona")).json()).toMatchObject({ persona: { name: "Léa" }, memory: "m", drawers: [{ name: "app", text: "t" }] });
    expect((await call("/api/voice/persona", { memory: "z" }, { "x-collie-pane": "p-orch" })).status).toBe(403);
    expect((await call("/api/voice/persona", { memory: "z".repeat(1001) })).status).toBe(400);
    expect((await call("/api/voice/persona", { drawer: { name: "APP", text: "" } })).status).toBe(200);
    expect((await call("/api/voice/persona", { persona: null })).status).toBe(200);
    expect(await loadVoiceSelf(state)).toEqual(self({ memory: "m" }));
  });
});

describe("what the voice writes during a call", () => {
  const ask = async (text: string) => (await (await call("/api/voice/ask", { repo, text, talk: `Opérateur : ${text}` })).json()) as { say?: string; thinking?: string };

  it("saves the personality, has it confirmed aloud, and leaves the agent alone", async () => {
    model([["set_personality", { name: "Léa", speech: "tutoiement" }]]);
    const r = await ask("appelle-toi Léa et tutoie-moi");
    expect((await loadVoiceSelf(state)).persona).toMatchObject({ name: "Léa", speech: "tutoiement" });
    expect(r.say).toContain("enregistré");
    expect(r.thinking).toContain("Léa");
    expect(typed).toEqual([]);
  });

  it("condenses when the memory is full", async () => {
    const seen = model([["write_memory", { text: "x".repeat(1500) }]], [["write_memory", { text: "aime le café" }]]);
    await ask("retiens tout ça");
    expect(seen[1]!.messages.at(-1)!.content).toContain("Refusé");
    expect((await loadVoiceSelf(state)).memory).toBe("aime le café");
  });

  it("opens a drawer on demand, and never overwrites one it has not read", async () => {
    await changeVoiceSelf(state, { drawer: { name: "Vacances", text: "part en août" } });
    const seen = model([["open_drawer", { name: "vacances" }]], "Tu pars en août.");
    expect(await ask("je pars quand ?")).toMatchObject({ say: "Tu pars en août.", thinking: expect.stringContaining("part en août") });
    expect(seen[0]!.messages[0]!.content).not.toContain("août");

    const again = model([["write_drawer", { name: "Vacances", text: "en Corse" }]], [["write_drawer", { name: "Vacances", text: "part en août, en Corse" }]]);
    await ask("retiens que c'est en Corse");
    expect(again[1]!.messages.at(-1)!.content).toContain("part en août");
    expect((await loadVoiceSelf(state)).drawers).toEqual([{ name: "Vacances", text: "part en août, en Corse" }]);
  });

  it("drops secrets, ids and code from what it keeps", async () => {
    model([["write_memory", { text: "aime `rm -rf` et 3f2b8a1c-1111-2222-3333-444455556666 sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH" }]]);
    await ask("retiens");
    expect((await loadVoiceSelf(state)).memory).not.toMatch(/rm -rf|3f2b8a1c|abcdefghij/);
  });

  it("hands the rest to the agent verbatim — also when the model is down", async () => {
    model([["ask_agent", {}]]);
    await ask("où en est le lot ?");
    globalThis.fetch = (async () => new Response("", { status: 500 })) as never;
    await ask("et la carte ?");
    expect(typed).toEqual(["[vocal] où en est le lot ?", "[vocal] et la carte ?"]);
  });
});

describe("hanging up by voice", () => {
  const ask = async (text: string, talk: string) => (await (await call("/api/voice/ask", { repo, text, talk })).json()) as { say?: string; hangup?: boolean };
  const yes = (question: string) => `\nOpérateur : raccroche\nVoix : ${question}\nOpérateur : oui`;
  const pending = "L'orchestrateur n'a pas encore répondu, je raccroche quand même ? Sa réponse restera dans sa vue.";
  const answered = () => call("/api/voice/reply", { say: "fait" }, { "x-collie-pane": "p-orch" });

  it("declares the tool, and tells the voice to confirm first", async () => {
    const seen = model([["ask_agent", {}]]) as unknown as { tools: { function: { name: string } }[] }[];
    await ask("où en est le lot ?", "");
    expect(seen[0]!.tools.map((t) => t.function.name)).toContain("hang_up");
    const text = instructions(self({}));
    for (const rule of ["« Je raccroche ? »", "oui clair", "l'appel continue", "il a raccroché", "je raccroche quand même ?"]) expect(text).toContain(rule);
  });

  it("hangs up on a yes to the voice's question, and types nothing into the agent", async () => {
    await answered();
    model([["hang_up", {}]]);
    expect(await ask("oui", yes("Je raccroche ?"))).toMatchObject({ hangup: true });
    expect(typed).toEqual([]);
  });

  it("asks instead when the voice had not asked", async () => {
    await answered();
    model([["hang_up", {}]]);
    const r = await ask("raccroche", "\nVoix : Il a raccroché.\nOpérateur : raccroche");
    expect(r.hangup).toBeUndefined();
    expect(r.say).toBe("Je raccroche ?");
  });

  it("warns while the agent has not answered, without touching its request", async () => {
    model([["ask_agent", {}]]);
    await ask("lance le lot", "");
    model([["hang_up", {}]]);
    const r = await ask("oui", yes("Je raccroche ?"));
    expect(r.hangup).toBeUndefined();
    expect(r.say).toBe(pending);
    model([["hang_up", {}]]);
    expect(await ask("oui", yes(pending))).toMatchObject({ hangup: true });
    expect(typed).toEqual(["[vocal] lance le lot"]);
    await answered();
    model([["hang_up", {}]]);
    expect(await ask("oui", yes("Je raccroche ?"))).toMatchObject({ hangup: true });
  });
});
