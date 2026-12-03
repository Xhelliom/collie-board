// Read-aloud relays: OpenAI text-to-speech and the « summarise for the ear » rewrite. Like the dictation
// engine, the bridge is the only one to hold the key and to speak to OpenAI (CSP `connect-src 'self'`
// stays): the browser POSTs text here and gets audio / text back. Stateless — the key and the voice
// live where transcribe-openai.ts keeps them; the two read-aloud switches are the device's.

import type { BoardContext } from "./board-routes.ts";
import { openAiSpeech } from "./transcribe-openai.ts";

type Ctx = Pick<BoardContext, "guard" | "json" | "text" | "cfg">;
const API = "https://api.openai.com/v1";
export const ttsModel = () => process.env.COLLIE_BOARD_OPENAI_TTS_MODEL || "gpt-4o-mini-tts";
export const summaryModel = () => process.env.COLLIE_BOARD_OPENAI_SUMMARY_MODEL || "gpt-4o-mini";
const MAX_TEXT = 4000; // the TTS endpoint refuses more than 4096 characters
const TIMEOUT_MS = 30_000;
export const TTS_INSTRUCTIONS = "Parle en français naturel, ton posé et chaleureux, débit normal.";

const SUMMARY_PROMPT =
  "Réécris ce message d'un agent de code en 2 à 4 phrases courtes, faites pour être LUES À VOIX HAUTE : " +
  "pas de markdown, pas de code, pas de chemin, pas d'identifiant. Garde la langue du message. Dis l'essentiel : ce qui est fait, ce qui bloque, ce qu'on attend de l'auditeur.";

export async function handleSpeechRoute(pathname: string, req: Request, ctx: Ctx): Promise<Response | null> {
  if (pathname !== "/api/speech/tts" && pathname !== "/api/speech/summary") return null;
  if (req.method !== "POST") return null;
  const denied = ctx.guard("write"); // it spends the operator's quota: typing-into-a-pane level
  if (denied) return denied;
  const { key, enabled, voice } = await openAiSpeech(ctx);
  if (!key) return ctx.text("openai key not configured", 503);
  const body = (await req.json().catch(() => ({}))) as { text?: unknown; auto?: unknown };
  // `auto`: the device never chose a voice — OpenAI is its default only while the engine is switched on.
  if (body.auto === true && !enabled) return ctx.text("openai engine off", 503);
  const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_TEXT) : "";
  if (!text) return ctx.text("text required", 400);

  const tts = pathname === "/api/speech/tts";
  // The timeout covers the headers only: the audio then streams for as long as it takes to generate.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  const upstream = await fetch(`${API}${tts ? "/audio/speech" : "/chat/completions"}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
    signal: AbortSignal.any([abort.signal, req.signal]), // a stopped playback stops the generation
    body: JSON.stringify(
      tts
        ? { model: ttsModel(), voice, instructions: TTS_INSTRUCTIONS, input: text, response_format: "pcm" }
        : { model: summaryModel(), messages: [{ role: "system", content: SUMMARY_PROMPT }, { role: "user", content: text }] },
    ),
  }).catch(() => null);
  if (tts) clearTimeout(timer);
  if (!upstream?.ok) return ctx.text("openai failed", 502); // the client falls back to the browser's voice
  if (tts) return new Response(upstream.body, { headers: { "content-type": "audio/pcm;rate=24000", "cache-control": "no-store" } });
  const out = ((await upstream.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null)?.choices?.[0]?.message?.content?.trim();
  clearTimeout(timer);
  return out ? ctx.json({ text: out }) : ctx.text("openai failed", 502);
}
