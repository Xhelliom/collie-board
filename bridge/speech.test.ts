import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleSpeechRoute } from "./speech.ts";

const dir = mkdtempSync(join(tmpdir(), "tts-"));
const ctx = {
  guard: () => null,
  cfg: { stateDir: dir },
  json: (d: unknown, s = 200) => Response.json(d, { status: s }),
  text: (t: string, s = 200) => new Response(t, { status: s }),
} as never;
const tts = (body: object) => handleSpeechRoute("/api/speech/tts", new Request("http://x/api/speech/tts", { method: "POST", body: JSON.stringify(body) }), ctx);
const realFetch = globalThis.fetch;
afterAll(() => void (globalThis.fetch = realFetch));

describe("openai read-aloud", () => {
  it("sends the stored voice and the French instructions, relays pcm", async () => {
    writeFileSync(join(dir, "openai-dictation.json"), JSON.stringify({ key: "sk-test-12345", voice: "cedar" }));
    let sent: Record<string, string> = {};
    globalThis.fetch = (async (_: unknown, init: RequestInit) => ((sent = JSON.parse(String(init.body))), new Response("ab"))) as never;
    const r = await tts({ text: "Bonjour" });
    expect(r!.headers.get("content-type")).toStartWith("audio/pcm");
    expect(sent).toMatchObject({ voice: "cedar", response_format: "pcm" });
    expect(sent.instructions).toContain("français");
  });
  it("is not a default voice while the engine is off", async () => {
    expect((await tts({ text: "Bonjour", auto: true }))!.status).toBe(503);
  });
});
