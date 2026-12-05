import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardDb } from "./db.ts";
import { orchestratorLabel } from "./orchestrator.ts";
import { handleVoiceRoute, liveSessionBody, vocalLine } from "./voice-live.ts";
import { changeVoiceSelf, loadVoiceSelf, MAX_DRAWER, MAX_MEMORY, type VoiceSelf } from "./voice-persona.ts";

const state = mkdtempSync(join(tmpdir(), "persona-"));
const repo = join(state, "app");
mkdirSync(join(repo, ".git"), { recursive: true });
const typed: string[] = [];
const ctx = {
  db: new BoardDb(":memory:"),
  guard: () => null,
  cfg: { stateDir: state, port: 8788 },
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
    expect(JSON.stringify(set.session.input)).toContain("Salut");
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
    expect((await call("/api/voice/persona", { memory: "z" }, { "x-herdwise-pane": "p-orch" })).status).toBe(403);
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
    expect(typed).toEqual([vocalLine("où en est le lot ?", 8788), vocalLine("et la carte ?", 8788)]);
  });
});

describe("hanging up by voice", () => {
  type Answer = { say?: string; hangup?: boolean; confirm?: boolean };
  const ask = async (text: string, talk = "", extra: object = {}) => (await (await call("/api/voice/ask", { repo, text, talk, ...extra })).json()) as Answer;
  const pending = "L'orchestrateur n'a pas encore répondu, je raccroche quand même ? Sa réponse restera dans sa vue.";
  const answered = () => call("/api/voice/reply", { say: "fait" }, { "x-herdwise-pane": "p-orch" });
  /** The operator asks to hang up: the small model calls hang_up, the bridge hands the question back. */
  const raccroche = async (text = "euh raccroche") => (model([["hang_up", {}]]), ask(text, `\nOpérateur : ${text}\nVoix : Ok, je vais le faire.`));
  /** The turn after: whatever the small model would say of it, here nothing. */
  const then = (text: string, talk = "", extra: object = {}) => (model([["ask_agent", {}]]), ask(text, talk, extra));
  beforeEach(async () => {
    await answered();
    await then("où en est le lot ?"); // drops a question left open by the previous test
    await answered();
    typed.length = 0;
  });

  it("declares the tool, and tells the voice to delegate the request at once", async () => {
    const seen = model([["ask_agent", {}]]) as unknown as { tools: { function: { name: string } }[] }[];
    await ask("où en est le lot ?");
    expect(seen[0]!.tools.map((t) => t.function.name)).toContain("hang_up");
    const text = instructions(self({}));
    for (const rule of ["délègue tout de suite", "délègue sa réponse", "il a raccroché", "À plus"]) expect(text).toContain(rule);
  });

  it("never hangs up on the first request, even one the voice already confirmed by itself", async () => {
    expect(await raccroche()).toMatchObject({ say: "Je raccroche ?", confirm: true });
    await then("autre chose");
    model([["hang_up", {}]]);
    const r = await ask("oui", "\nOpérateur : raccroche\nVoix : Je raccroche ?\nOpérateur : oui");
    expect(r.hangup).toBeUndefined();
  });

  for (const [how, talk] of [
    ["paraphrased", "\nVoix : Tu veux que je raccroche ?\nOpérateur :  Oui."],
    ["turned into a statement", "\nVoix : D'accord, je raccroche.\nOpérateur :  Oui."],
    ["cut by the operator's yes", "\nVoix : Je racc\nOpérateur : Oui.\nVoix : roche ?"],
    ["not transcribed yet", "\nOpérateur : Oui."],
  ])
    it(`hangs up on a yes to the bridge's question, ${how}`, async () => {
      await raccroche();
      expect(await then("Oui.", talk)).toMatchObject({ hangup: true });
      expect(typed).toEqual([]);
    });

  for (const said of ["ouais vas-y", "Euh, oui, tu peux raccrocher.", "d'accord", "OK merci, à plus !"])
    it(`takes « ${said} » for a yes`, async () => {
      await raccroche();
      expect(await then(said)).toMatchObject({ hangup: true });
    });

  for (const said of ["Non.", "non non, attends", "oui mais attends", "ne raccroche pas", "il a raccroché hier", "euh", "et le lot, il en est où ?"])
    it(`stays on the line after « ${said} », and a later yes asks again`, async () => {
      await raccroche();
      expect((await then(said)).hangup).toBeUndefined();
      expect((await then("oui")).hangup).toBeUndefined();
    });

  it("takes the yes the voice never delegated, from the phone, and types nothing", async () => {
    await raccroche();
    expect(await ask("euh", "", { confirm: true })).toEqual({});
    expect(await ask("euh oui", "", { confirm: true })).toEqual({ hangup: true });
    expect(await ask("oui", "", { confirm: true })).toEqual({});
    expect(typed).toEqual([]);
  });

  it("forgets the question after a minute, and never takes a pane's yes", async () => {
    const now = Date.now;
    await raccroche();
    Date.now = () => now() + 61_000;
    expect(await ask("oui", "", { confirm: true }).finally(() => (Date.now = now))).toEqual({});
    await raccroche();
    expect(await (await call("/api/voice/ask", { repo, text: "oui", confirm: true }, { "x-herdwise-pane": "p-orch" })).json()).toEqual({});
  });

  it("warns while the agent has not answered, without touching its request", async () => {
    await then("lance le lot");
    expect(await raccroche()).toMatchObject({ say: pending });
    expect(await then("oui")).toMatchObject({ hangup: true });
    expect(typed).toEqual([vocalLine("lance le lot", 8788)]);
  });

  it("asks again when a request went out after the plain question", async () => {
    model([["hang_up", {}], ["ask_agent", {}]]);
    expect(await ask("lance le lot et raccroche")).toMatchObject({ say: pending });
  });

  for (const said of ["oui au revoir", "oui, s'il te plaît", "Oui merci, bonne journée !"])
    it(`takes « ${said} » for a yes too`, async () => {
      await raccroche();
      expect(await then(said)).toMatchObject({ hangup: true });
    });

  it("judges only what was said after the question, whatever else was not delegated", async () => {
    await raccroche();
    expect(await then("tu pourrais couper maintenant oui", "", { answer: "oui" })).toMatchObject({ hangup: true });
    await raccroche();
    // The request itself, delegated late: « raccroche » answers nothing.
    expect((await then("raccroche", "", { answer: "" })).hangup).toBeUndefined();
  });

  it("asks on words the voice never delegated, logs each step without them, and types and notes nothing", async () => {
    const lines: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void lines.push(a.join(" "));
    try {
      model([["hang_up", {}], ["write_memory", { text: "secret" }]]);
      expect(await ask("bon raccroche banane", "", { ending: true })).toMatchObject({ say: "Je raccroche ?", confirm: true });
      // Again before any answer: the request is never its own yes.
      model([["hang_up", {}]]);
      expect((await ask("raccroche", "", { ending: true })).hangup).toBeUndefined();
      expect(await ask("oui", "", { confirm: true })).toEqual({ hangup: true });
      await raccroche();
      expect(await ask("non banane", "", { confirm: true })).toEqual({});
      expect(await ask("oui", "", { confirm: true })).toEqual({});
    } finally {
      console.log = log;
    }
    const all = lines.join("\n");
    for (const step of ["demande vue", "question posée", "oui reçu", "refus"]) expect(all).toContain(step);
    expect(all).not.toContain("banane");
    expect(typed).toEqual([]);
    expect((await loadVoiceSelf(state)).memory).toBe("");
  });

  it("does nothing of « il a raccroché hier »", async () => {
    model([["ask_agent", {}]]);
    expect(await ask("il a raccroché hier", "", { ending: true })).toEqual({});
    expect(await ask("oui", "", { confirm: true })).toEqual({});
    expect(typed).toEqual([]);
  });

  it("never relays the agent's « rien, je gère » to the voice, and tells judge and voice that only the operator ends a call", async () => {
    const heard = async (say: string) => {
      await call("/api/voice/reply", { say }, { "x-herdwise-pane": "p-orch" });
      const r = await handleVoiceRoute("/api/voice/replies", new Request(`http://x/api/voice/replies?repo=${encodeURIComponent(repo)}&after=0`), ctx);
      return ((await r!.json()) as { replies: { say: string }[] }).replies.at(-1)!.say;
    };
    for (const end of [" Rien, je gère.", "\nCe qui t’attend : rien.", " Ce qui t'attend : rien, je m'en occupe.", "\n**À toi** : rien, je gère"])
      expect(await heard(`La gate est verte.${end}`)).toBe("La gate est verte.");
    for (const kept of ["Rien, je gère.", "Ce qui t’attend : rien avant ta validation.", "La gate est verte. Je m'en occupe.", "Il ne manque rien."])
      expect(await heard(kept)).toBe(kept);
    const seen = model([["ask_agent", {}]]);
    await ask("et pour la gate ?", "\nVoix : La gate est verte. Rien, je gère.\nOpérateur : et pour la gate ?");
    expect(seen[0]!.messages[1]!.content).toContain("Voix : La gate est verte. Rien, je gère.");
    for (const rule of [seen[0]!.messages[0]!.content, instructions(self({}))]) expect(rule).toContain("Seule la parole de l'opérateur");
  });

  for (const refusal of [{}, { confirm: true }])
    it(`does not ask again for 2 min after a refusal${refusal.confirm ? " the voice never delegated" : ""}, unless the operator says it outright`, async () => {
      await raccroche();
      await then("non", "", refusal);
      typed.length = 0;
      model([["hang_up", {}]]);
      expect((await ask("ok merci")).confirm).toBeUndefined();
      expect(typed).toEqual([vocalLine("ok merci", 8788)]); // a request the judge misread still reaches the agent
      model([["hang_up", {}]]);
      expect(await ask("ok merci", "", { ending: true })).toEqual({});
      for (const said of ["ne raccroche pas", "il a raccroché hier"]) {
        model([["hang_up", {}]]);
        expect((await ask(said)).confirm).toBeUndefined();
      }
      for (const said of ["raccroche", "bon, j'y vais, salut", "allez, au revoir", "on arrête là"]) {
        await then("non", "", refusal);
        expect((await raccroche(said)).confirm).toBe(true);
        expect(await then("oui")).toMatchObject({ hangup: true });
        await raccroche();
        await then("non", "", refusal);
      }
      const now = Date.now;
      Date.now = () => now() + 121_000;
      expect((await raccroche("ok merci").finally(() => (Date.now = now))).confirm).toBe(true);
    });
});
