// A live call with the project's orchestrator (ADR 0067). The browser holds the WebRTC connection to
// OpenAI GPT-Live; the bridge only relays the SDP offer (it holds the key). A delegation the voice opens
// is sent to the bridge as text and typed into the orchestrator's pane; the orchestrator's answer rides
// the app's poll tick back here and is handed to the voice — no poll of its own.

import { apiRequest } from "@/lib/api";
import { addTickPull } from "@/lib/tick";

export type Speaker = "you" | "voice";
export interface Line {
  who: Speaker;
  text: string;
}
export interface LiveCall {
  /** Mic and the voice's audio, for the wave. */
  mic: MediaStream;
  remote: Promise<MediaStream>;
  hangUp: () => void;
}
interface Handlers {
  onLine: (who: Speaker, delta: string) => void;
  onLive: () => void;
  onEnd: (error?: string) => void;
}

// shortcut: the delegation event may land before the last words of the request are transcribed; wait a
// beat before reading them. A turn-complete marker in GPT-Live would replace this.
const SETTLE_MS = 700;

export async function startLiveCall(repo: string, h: Handlers): Promise<LiveCall> {
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const pc = new RTCPeerConnection();
  for (const t of mic.getTracks()) pc.addTrack(t, mic);
  const audio = new Audio();
  audio.autoplay = true;
  const remote = new Promise<MediaStream>((resolve) => {
    pc.ontrack = (e) => {
      audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      resolve(audio.srcObject as MediaStream);
    };
  });
  const dc = pc.createDataChannel("oai-events"); // before the offer, or it is not negotiated

  let ended = false;
  let heard = ""; // what the user said since the last delegation
  let delegation: string | null = null;
  let stopPull = () => {};
  const send = (type: string, content: string) => {
    if (dc.readyState === "open") dc.send(JSON.stringify({ type, event_id: crypto.randomUUID(), delegation_id: delegation, content }));
  };
  const hangUp = (error?: string) => {
    if (ended) return;
    ended = true;
    stopPull();
    try {
      if (dc.readyState === "open") dc.send(JSON.stringify({ type: "session.close" }));
    } catch {}
    pc.close();
    for (const t of mic.getTracks()) t.stop();
    audio.srcObject = null;
    h.onEnd(error);
  };

  dc.onmessage = (e) => {
    let ev: { type?: string; delta?: string; delegation?: { id?: string }; error?: { message?: string } };
    try {
      ev = JSON.parse(String(e.data));
    } catch {
      return;
    }
    if (ev.type === "session.started") h.onLive();
    else if (ev.type === "session.input_transcript.delta" && ev.delta) {
      heard += ev.delta;
      h.onLine("you", ev.delta);
    } else if (ev.type === "session.output_transcript.delta" && ev.delta) h.onLine("voice", ev.delta);
    else if (ev.type === "session.delegation.created") {
      delegation = ev.delegation?.id ?? null;
      setTimeout(() => {
        const text = heard.trim();
        heard = "";
        if (!text || ended) return;
        apiRequest("/api/voice/ask", { method: "POST", body: JSON.stringify({ repo, text }) }).catch((err: unknown) =>
          send("session.commentary.append", `Je n'ai pas pu transmettre la question à l'orchestrateur (${err instanceof Error ? err.message : "erreur"}).`),
        );
      }, SETTLE_MS);
    } else if (ev.type === "session.closed") hangUp();
    else if (ev.type === "error") console.warn("[voice] GPT-Live", ev.error?.message);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") hangUp("connection");
  };

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const { sdp } = await apiRequest<{ sdp: string }>("/api/voice/session", { method: "POST", body: JSON.stringify({ repo, sdp: offer.sdp }) }, 25_000);
    await pc.setRemoteDescription({ type: "answer", sdp });
    // The orchestrator's answers since the call began, on each poll tick.
    const url = (after?: number) => `/api/voice/replies?repo=${encodeURIComponent(repo)}${after === undefined ? "" : `&after=${after}`}`;
    let cursor = (await apiRequest<{ cursor: number }>(url())).cursor;
    stopPull = addTickPull(async () => {
      const r = await apiRequest<{ cursor: number; replies: { say: string; thinking: string }[] }>(url(cursor)).catch(() => null);
      if (!r || ended) return undefined;
      cursor = r.cursor;
      for (const { say, thinking } of r.replies) {
        if (thinking) send("session.thinking.append", thinking);
        send("session.commentary.append", say);
      }
      return undefined;
    });
  } catch (err) {
    hangUp(err instanceof Error ? err.message : "error");
    throw err;
  }
  return { mic, remote, hangUp: () => hangUp() };
}
