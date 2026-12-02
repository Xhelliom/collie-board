import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleVoicePreview, SAMPLE } from "./voice-preview.ts";
import { handleOpenAiRoute, openAiSpeech } from "./transcribe-openai.ts";

const dir = mkdtempSync(join(tmpdir(), "preview-"));
writeFileSync(join(dir, "openai-dictation.json"), JSON.stringify({ key: "sk-test-12345" }));
const ctx = {
  guard: () => null,
  cfg: { stateDir: dir },
  json: (d: unknown, s = 200) => Response.json(d, { status: s }),
  text: (t: string, s = 200) => new Response(t, { status: s }),
} as never;
const realFetch = globalThis.fetch;
afterAll(() => ((globalThis.fetch = realFetch), rmSync(dir, { recursive: true, force: true })));

const loud = Buffer.from(new Int16Array(2400).fill(8000).buffer).toString("base64");
let opened = 0;
let sent: any[] = [];
/** A GPT-Live socket that says `heard`, then goes quiet. */
const socket = (heard: string) => () => {
  opened++;
  const sock: any = { close: () => {}, onopen: null, onmessage: null, onerror: null, onclose: null };
  const say = (ev: object) => sock.onmessage?.({ data: JSON.stringify(ev) });
  sock.send = (raw: string) => {
    const ev = JSON.parse(raw);
    if (ev.type !== "session.input_audio.append") sent.push(ev);
    if (ev.type === "session.start") queueMicrotask(() => say({ type: "session.started" }));
    if (ev.type === "session.instructions.append")
      queueMicrotask(() => (say({ type: "session.output_transcript.delta", delta: heard }), say({ type: "session.output_audio.delta", delta: loud })));
  };
  queueMicrotask(() => sock.onopen?.());
  return sock;
};
const listen = (body: object, heard = SAMPLE) =>
  handleVoicePreview("/api/voice/preview", new Request("http://x/api/voice/preview", { method: "POST", body: JSON.stringify(body) }), ctx, { connect: socket(heard), tickMs: 2, quietMs: 10, capMs: 200 });

describe("voice preview", () => {
  it("generates a live voice once, then serves it from disk", async () => {
    const first = await listen({ kind: "live", voice: "brise" });
    expect(first!.headers.get("content-type")).toStartWith("audio/pcm");
    const bytes = (await first!.arrayBuffer()).byteLength;
    expect(bytes).toBeGreaterThanOrEqual(4800);
    expect(sent[0].session.audio.output.voice).toBe("brise");
    expect(sent.find((e) => e.type === "session.instructions.append").content).toContain(SAMPLE);
    expect(sent.at(-1).type).toBe("session.close");
    const again = await listen({ kind: "live", voice: "brise" });
    expect((await again!.arrayBuffer()).byteLength).toBe(bytes);
    expect(opened).toBe(1);
    expect(readFileSync(join(dir, "voice-previews", "live-brise.pcm")).length).toBe(bytes);
  });
  it("shares one generation between two taps", async () => {
    opened = 0;
    await Promise.all([listen({ kind: "live", voice: "sillage" }), listen({ kind: "live", voice: "sillage" })]);
    expect(opened).toBe(1);
  });
  it("does not cache a sentence that was not said", async () => {
    opened = 0;
    expect((await listen({ kind: "live", voice: "pearl" }, "Hello"))!.status).toBe(502);
    expect((await listen({ kind: "live", voice: "pearl" }))!.status).toBe(200);
    expect(opened).toBe(2);
  });
  it("caches the read-aloud sample too", async () => {
    let calls = 0;
    globalThis.fetch = (async () => (calls++, new Response("abcd"))) as never;
    await listen({ kind: "tts", voice: "cedar" });
    expect(await (await listen({ kind: "tts", voice: "cedar" }))!.text()).toBe("abcd");
    expect(calls).toBe(1);
  });
  it("refuses an unknown voice (it names a file)", async () => {
    expect((await listen({ kind: "live", voice: "../x" }))!.status).toBe(400);
    expect((await listen({ kind: "tts", voice: "brise" }))!.status).toBe(400);
  });
});

describe("live voice setting", () => {
  it("is marin by default, French first, stored apart from the read-aloud one", async () => {
    const post = (body: object) => handleOpenAiRoute("/api/transcribe/openai", new Request("http://x/api/transcribe/openai", { method: "POST", body: JSON.stringify(body) }), ctx);
    expect((await openAiSpeech(ctx)).liveVoice).toBe("marin");
    expect((await post({ liveVoice: "nova" }))!.status).toBe(400);
    const v = await (await post({ liveVoice: "sillage" }))!.json();
    expect(v).toMatchObject({ liveVoice: "sillage", voice: "marin" });
    expect(v.liveVoices.slice(0, 2).map((x: { id: string }) => x.id)).toEqual(["brise", "sillage"]);
  });
});
