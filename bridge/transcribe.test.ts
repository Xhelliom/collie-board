import { describe, expect, it } from "bun:test";
import { cleanTranscript, findModel, handleTranscribeRoute, type Transcriber } from "./transcribe.ts";

const ctx = {
  guard: () => null,
  json: (d: unknown) => Response.json(d),
  text: (t: string, s = 200) => new Response(t, { status: s }),
} as never;
const fake = (available: boolean): Transcriber => ({ id: "fake", available: () => available, transcribe: async () => "bonjour" });
const post = () => new Request("http://x/api/transcribe", { method: "POST", body: new Uint8Array(100) });

describe("transcribe", () => {
  it("cleans whisper markers", () => expect(cleanTranscript(" [BLANK_AUDIO] a  b\n")).toBe("a b"));
  it("refuses a path as model name", () => expect(findModel("../x")).toBeNull());
  it("GET reports availability", async () => {
    const r = await handleTranscribeRoute("/api/transcribe", new Request("http://x/api/transcribe"), ctx, fake(false));
    expect(await r!.json()).toEqual({ available: false, engine: "fake" });
  });
  it("POST 503 when unavailable, text when available", async () => {
    expect((await handleTranscribeRoute("/api/transcribe", post(), ctx, fake(false)))!.status).toBe(503);
    expect(await (await handleTranscribeRoute("/api/transcribe", post(), ctx, fake(true)))!.json()).toEqual({ text: "bonjour" });
  });
  it("rejects a too-short body", async () => {
    const r = new Request("http://x/api/transcribe", { method: "POST", body: new Uint8Array(3) });
    expect((await handleTranscribeRoute("/api/transcribe", r, ctx, fake(true)))!.status).toBe(400);
  });
  it("model routes: list, 403 to a pane, 400 on an unknown name", async () => {
    const list = await handleTranscribeRoute("/api/transcribe/models", new Request("http://x/api/transcribe/models"), ctx, fake(false));
    expect(((await list!.json()) as { models: unknown[] }).models.length).toBeGreaterThan(0);
    const mk = (headers: Record<string, string>, name: string) =>
      new Request("http://x/api/transcribe/models/download", { method: "POST", headers, body: JSON.stringify({ name }) });
    expect((await handleTranscribeRoute("/api/transcribe/models/download", mk({ "x-herdwise-pane": "p1" }, "tiny"), ctx))!.status).toBe(403);
    expect((await handleTranscribeRoute("/api/transcribe/models/download", mk({}, "../evil"), ctx))!.status).toBe(400);
  });
});
