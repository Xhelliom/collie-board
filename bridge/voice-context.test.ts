import { describe, expect, it } from "bun:test";
import type { TranscriptEntry } from "./transcript.ts";
import { cleanForSpeech, MAX_MESSAGES, MAX_CHARS, voiceContext } from "./voice-context.ts";

const say = (role: TranscriptEntry["role"], text: string): TranscriptEntry => ({ uuid: text.slice(0, 8), ts: "", role, parts: [{ kind: "text", text }] });

describe("cleanForSpeech", () => {
  it("drops code, paths, urls, ids and the [vocal] mark, keeps the sentence", () => {
    const out = cleanForSpeech(
      "[vocal] La refonte avance.\n```ts\nconst secretCode = 1;\n```\nVoir `liveSessionBody` dans bridge/voice-live.ts:34, ~/git/perso/x, /tmp/a et server.ts, " +
        "commit 586c73946, carte 8bc7ab40-47d8-4a55-9f81-58b94f2aa012, pane w1:p2, appel live_abc123, https://example.com/a. Deux cartes et/ou trois, [le plan](docs/plan.md).",
    );
    for (const gone of ["vocal", "secretCode", "liveSessionBody", "voice-live", "git/perso", "/tmp", "server.ts", "586c73946", "8bc7ab40", "w1:p2", "live_abc123", "example.com", "docs/plan"]) expect(out).not.toContain(gone);
    for (const kept of ["La refonte avance.", "Deux cartes et/ou trois", "le plan"]) expect(out).toContain(kept);
  });
  it("drops an unclosed code block", () => expect(cleanForSpeech("Voici :\n```\nrm -rf x")).toBe("Voici :"));
});

describe("voiceContext", () => {
  it("keeps only what the operator and the agent said, in GPT-Live's item shape", () => {
    const items = voiceContext([
      say("user", "On refait les notifications ?"),
      say("summary", "résumé de compaction"),
      say("note", "sortie de commande"),
      { uuid: "a", ts: "", role: "assistant", parts: [{ kind: "thinking", text: "pensée" }, { kind: "tool", name: "Bash", summary: "ls", result: { text: "sortie" } }, { kind: "text", text: "L'inventaire tourne." }] },
      { uuid: "b", ts: "", role: "assistant", parts: [{ kind: "tool", name: "Read", summary: "x" }] },
    ]);
    expect(items).toEqual([
      { type: "message", role: "user", content: [{ type: "input_text", text: "On refait les notifications ?" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "L'inventaire tourne." }] },
    ]);
  });
  it("keeps the most recent within the message and token budget, truncating a huge one", () => {
    const many = voiceContext(Array.from({ length: 300 }, (_, i) => say("user", `message ${i}`)));
    expect(many.length).toBe(MAX_MESSAGES);
    expect(many.at(-1)!.content[0]!.text).toBe("message 299");
    const big = voiceContext(Array.from({ length: 20 }, (_, i) => say("assistant", `n${i} ${"mot ".repeat(2000)}`)));
    expect(big.reduce((n, m) => n + m.content[0]!.text.length, 0)).toBeLessThanOrEqual(MAX_CHARS);
    expect(big.at(-1)!.content[0]!.text.startsWith("n19 ")).toBe(true);
    expect(big.length).toBeGreaterThan(1);
  });
});
