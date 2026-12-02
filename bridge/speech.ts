// Read-aloud relays: OpenAI text-to-speech and the « summarise for the ear » rewrite. Like the dictation
// engine, the bridge is the only one to hold the key and to speak to OpenAI (CSP `connect-src 'self'`
// stays): the browser POSTs text here and gets audio / text back. Stateless — the key and the switches
// live where transcribe-openai.ts keeps them; the voice choice and the summary switch are the device's.

import type { BoardContext } from "./board-routes.ts";
import { openAiKey } from "./transcribe-openai.ts";

type Ctx = Pick<BoardContext, "guard" | "json" | "text" | "cfg">;
const API = "https://api.openai.com/v1";
const ttsModel = () => process.env.COLLIE_BOARD_OPENAI_TTS_MODEL || "gpt-4o-mini-tts";
const summaryModel = () => process.env.COLLIE_BOARD_OPENAI_SUMMARY_MODEL || "gpt-4o-mini";
const MAX_TEXT = 4000; // the TTS endpoint refuses more than 4096 characters
const TIMEOUT_MS = 30_000;

const SUMMARY_PROMPT =
  "Réécris ce message d'un agent de code en 2 à 4 phrases courtes, faites pour être LUES À VOIX HAUTE : " +
  "pas de markdown, pas de code, pas de chemin, pas d'identifiant. Garde la langue du message. Dis l'essentiel : ce qui est fait, ce qui bloque, ce qu'on attend de l'auditeur.";

export async function handleSpeechRoute(pathname: string, req: Request, ctx: Ctx): Promise<Response | null> {
  if (pathname !== "/api/speech/tts" && pathname !== "/api/speech/summary") return null;
  if (req.method !== "POST") return null;
  const denied = ctx.guard("write"); // it spends the operator's quota: typing-into-a-pane level
  if (denied) return denied;
  const key = await openAiKey(ctx);
  if (!key) return ctx.text("openai key not configured", 503);
  const body = (await req.json().catch(() => ({}))) as { text?: unknown };
  const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_TEXT) : "";
  if (!text) return ctx.text("text required", 400);

  const tts = pathname === "/api/speech/tts";
  const upstream = await fetch(`${API}${tts ? "/audio/speech" : "/chat/completions"}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify(
      tts
        ? { model: ttsModel(), voice: "alloy", input: text, response_format: "mp3" }
        : { model: summaryModel(), messages: [{ role: "system", content: SUMMARY_PROMPT }, { role: "user", content: text }] },
    ),
  }).catch(() => null);
  if (!upstream?.ok) return ctx.text("openai failed", 502); // the client falls back to the browser's voice
  if (tts) return new Response(upstream.body, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
  const out = ((await upstream.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null)?.choices?.[0]?.message?.content?.trim();
  return out ? ctx.json({ text: out }) : ctx.text("openai failed", 502);
}
