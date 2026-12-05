// What a live call knows of the conversation it joins (ADR 0067): the operator's messages and the
// agent's prose, as the agent view shows them, cleaned for the ear and cut to GPT-Live's startup
// budget. Cut, never summarised: no second model call.

import type { TranscriptEntry } from "./transcript.ts";

/** GPT-Live `session.input`: 128 messages, 8 192 tokens. One of each is left to the opening order. */
export const MAX_MESSAGES = 127;
/** shortcut: ~3 characters a token, on the safe side of French; count real tokens if OpenAI ever refuses. */
export const MAX_CHARS = 7800 * 3;
/** Opens the how-to-answer the bridge types after a [vocal] request (voice-live.ts): never spoken. */
export const VOCAL_HOW = " — Réponds aussi à voix haute";

/** One long brief must not evict the whole conversation. */
const MAX_PER_MESSAGE = 4000;

export interface VoiceMessage {
  type: "message";
  role: "user" | "assistant" | "developer";
  content: [{ type: "input_text" | "output_text"; text: string }];
}

export const voiceMessage = (role: VoiceMessage["role"], text: string): VoiceMessage => ({
  type: "message",
  role,
  content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
});

const NOISE: [RegExp, string][] = [
  [new RegExp(`${VOCAL_HOW}[^\\n]*`, "g"), " "],
  [/```[\s\S]*?(```|$)/g, " "],
  [/!?\[([^\]]*)\]\([^)]*\)/g, "$1"],
  [/`[^`\n]*`/g, " "],
  [/<\/?[a-z][^>\n]*>/gi, " "],
  [/\[vocal\]/g, " "],
  [/\bhttps?:\/\/\S*[^\s.,;:!?)»]/g, " "],
  // Paths: rooted, ending in a slash, two slashes, or one slash in a token that reads like a name (not « et/ou »).
  [/(?<![^\s(«"'])(?:(?:~|\.{1,2})?\/[\w@.-]+[\w@./-]*|[\w@.-]+\/(?:[\w@.-]*\/[\w@./-]*)|[\w@-]*[._-][\w@.-]*\/[\w@./-]*\w|[\w@.-]+\/[\w@-]*[._-][\w@./-]*\w|[\w@.-]+\/(?=\s|$))(?::\d+)*/g, " "],
  [/\b[\w-]+\.(?:tsx?|jsx?|json|md|toml|ya?ml|sh|py|rs|css|html|sql|lock|log)\b(?::\d+)*/g, " "],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, " "],
  [/\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,}\b/gi, " "],
  [/\b(?:w\w*:p\w+|[a-z]+_(?=\w*\d)\w{6,})\b/g, " "],
];

/** The agent's closing « rien, je gère » says nothing aloud and sounds like a goodbye: cut from the end, unless it is the whole answer. */
const NOTHING_DUE = /(?<=[.!?…\n])\s*(\**(ce qui t['’]attend|à toi)\**\s*:\s*rien(\s*[,;—–-]\s*je (gère|m['’]en occupe))?|rien\s*[,;—–-]\s*je (gère|m['’]en occupe))[\s.!…*]*$/iu;
export const unclosed = (say: string) => say.replace(NOTHING_DUE, "").trim();

export function cleanForSpeech(text: string): string {
  return NOISE.reduce((t, [re, by]) => t.replace(re, by), text)
    .replace(/^[ \t]*(?:#{1,6}|>|\|.*\|[ \t]*$)/gm, "")
    .replace(/\*\*|__/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n")
    .replace(/ ([,.)])/g, "$1")
    .trim();
}

/** The newest exchanges that fit, oldest first. Tools, thinking, notes and compaction summaries never go. */
export function voiceContext(entries: TranscriptEntry[]): VoiceMessage[] {
  const out: VoiceMessage[] = [];
  let left = MAX_CHARS;
  for (let i = entries.length - 1; i >= 0 && out.length < MAX_MESSAGES; i--) {
    const e = entries[i]!;
    if (e.role !== "user" && e.role !== "assistant") continue;
    const clean = cleanForSpeech(e.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n"));
    const text = (e.role === "assistant" ? unclosed(clean) : clean).slice(0, MAX_PER_MESSAGE);
    if (!text) continue;
    if (text.length > left) break;
    left -= text.length;
    out.unshift(voiceMessage(e.role, text));
  }
  return out;
}
