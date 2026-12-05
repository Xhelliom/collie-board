import { describe, expect, it } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleOpenAiRoute } from "./transcribe-openai.ts";

const dir = mkdtempSync(join(tmpdir(), "oai-"));
const ctx = {
  guard: () => null,
  cfg: { stateDir: dir },
  json: (d: unknown, s = 200) => Response.json(d, { status: s }),
  text: (t: string, s = 200) => new Response(t, { status: s }),
} as never;
const post = (body: object, headers: Record<string, string> = {}) =>
  new Request("http://x/api/transcribe/openai", { method: "POST", body: JSON.stringify(body), headers });

describe("openai dictation settings", () => {
  it("off by default", async () => {
    const r = await handleOpenAiRoute("/api/transcribe/openai", new Request("http://x/api/transcribe/openai"), ctx);
    expect((await r!.json()).enabled).toBe(false);
  });
  it("a pane may not write", async () => {
    const r = await handleOpenAiRoute("/api/transcribe/openai", post({ enabled: true }, { "x-herdwise-pane": "p1" }), ctx);
    expect(r!.status).toBe(403);
  });
  it("stores the key 0600 and never returns it", async () => {
    const r = await handleOpenAiRoute("/api/transcribe/openai", post({ enabled: true, key: "sk-secret-key-123" }), ctx);
    const text = await r!.text();
    expect(text).not.toContain("sk-secret");
    expect(JSON.parse(text)).toMatchObject({ enabled: true, keyConfigured: true });
    expect(statSync(join(dir, "openai-dictation.json")).mode & 0o777).toBe(0o600);
    const g = await handleOpenAiRoute("/api/transcribe/openai", new Request("http://x/api/transcribe/openai"), ctx);
    expect(await g!.text()).not.toContain("sk-secret");
  });
  it("defaults to marin and refuses an unknown voice", async () => {
    const bad = await handleOpenAiRoute("/api/transcribe/openai", post({ voice: "alloy" }), ctx);
    expect(bad!.status).toBe(400);
    const g = await handleOpenAiRoute("/api/transcribe/openai", new Request("http://x/api/transcribe/openai"), ctx);
    expect((await g!.json()).voice).toBe("marin");
    const ok = await handleOpenAiRoute("/api/transcribe/openai", post({ voice: "cedar" }), ctx);
    expect((await ok!.json()).voice).toBe("cedar");
  });
  it("caps live calls at 30 min a day by default, and takes another whole number of minutes", async () => {
    const get = async () => (await (await handleOpenAiRoute("/api/transcribe/openai", new Request("http://x/api/transcribe/openai"), ctx))!.json()).liveCapMin;
    expect(await get()).toBe(30);
    expect((await handleOpenAiRoute("/api/transcribe/openai", post({ liveCapMin: -1 }), ctx))!.status).toBe(400);
    await handleOpenAiRoute("/api/transcribe/openai", post({ liveCapMin: 45 }), ctx);
    expect(await get()).toBe(45);
  });
});
