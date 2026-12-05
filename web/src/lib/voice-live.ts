// A live call with the project's orchestrator, or any agent (ADR 0067). The browser holds the WebRTC connection to
// OpenAI GPT-Live; the bridge only relays the SDP offer (it holds the key). A delegation the voice opens
// is sent to the bridge as text and typed into that agent's pane; its answer rides
// the app's poll tick back here and is handed to the voice — no poll of its own.

import { apiRequest } from "@/lib/api";
import { addTickPull } from "@/lib/tick";
import { holdScreen } from "@/lib/wake-lock";

/** A repo's orchestrator, or one agent's pane (`name`: what the call view calls it). */
export type VoiceTarget = { repo: string } | { pane: string; name: string };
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
  setMuted: (muted: boolean) => void;
}
interface Handlers {
  onLine: (who: Speaker, delta: string) => void;
  onLive: () => void;
  onStandby: (standby: boolean) => void;
  /** A request is with the agent and its answer is not back yet. */
  onThinking: (thinking: boolean) => void;
  /** `notice`: why the bridge ended the call. */
  onEnd: (error?: string, notice?: string) => void;
}

// shortcut: the delegation event may land before the last words of the request are transcribed; wait a
// beat before reading them. A turn-complete marker in GPT-Live would replace this.
const SETTLE_MS = 700;
/** Silence after which what the operator said is read as whole. */
const ANSWER_MS = 1500;
/** Worth asking the bridge whether the operator wants the call over; it judges the intention, not the word. */
const GOODBYE = /raccroch|\bappel\b|au revoir|[àa] (plus|bientôt|demain)\b|bonne (journée|soirée|nuit)|je te laisse|\b(ciao|tchao|bye)\b/i;
/** A yes said before the question's own transcript came. */
const EARLY_YES = /\b(oui|ouais)\b/i;
const GOODBYE_MS = 1500;
/** While an answer is owed, the voice says so: once early, then rarely. */
const FIRST_WAIT_MS = 8_000;
const WAIT_AGAIN_MS = 20_000;
/** Reminders without news before it keeps quiet. */
const MAX_QUIET = 4;

export async function startLiveCall(target: VoiceTarget, h: Handlers): Promise<LiveCall> {
  const to: Record<string, string> = "pane" in target ? { pane: target.pane } : { repo: target.repo };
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
  let talk = ""; // both sides of the call, so the bridge can tell what a delegation is about
  let speaker: Speaker | null = null;
  let delegation: string | null = null;
  let stopPull = () => {};
  let releaseScreen = () => {};
  // The bridge asked « Je raccroche ? »: the operator's words once the voice has spoken, in case it never delegates the yes.
  let confirm: { spoken: boolean; words: string } | null = null;
  let turn = ""; // what the operator said since the last silence or delegation
  let turnTimer: ReturnType<typeof setTimeout> | undefined;
  let delegations = 0;
  let leaving = false;
  let call = ""; // the bridge's handle on this session
  const replies = (after?: number) => `/api/voice/replies?${new URLSearchParams(to)}&call=${encodeURIComponent(call)}${after === undefined ? "" : `&after=${after}`}`;
  const send = (type: string, content: string, about = delegation) => {
    if (dc.readyState === "open") dc.send(JSON.stringify({ type, event_id: crypto.randomUUID(), delegation_id: about, content }));
  };
  const tell = ({ say, thinking }: { say?: string; thinking?: string }) => {
    // One append holds 500 tokens; a full memory drawer is more.
    for (const part of thinking?.match(/[\s\S]{1,1500}/g) ?? []) send("session.thinking.append", part);
    if (say) send("session.commentary.append", say);
  };
  const said = (who: Speaker, delta: string) => {
    talk = (talk + (who === speaker ? delta : `\n${who === "you" ? "Opérateur" : "Voix"} : ${delta.trimStart()}`)).slice(-2000);
    speaker = who;
    h.onStandby(false); // words are proof enough, should session.resumed not come
    h.onLine(who, delta);
  };
  let owed = false; // the bridge's last word on whether an answer is due
  let progress = ""; // the agent's latest `thinking`, not yet spoken of
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  const think = (on: boolean) => {
    if (on === (waitTimer !== undefined)) return;
    h.onThinking(on);
    if (!on) {
      clearTimeout(waitTimer);
      waitTimer = undefined;
      return;
    }
    progress = "";
    let quiet = 0;
    const remind = (ms: number, first: boolean) => {
      waitTimer = setTimeout(() => {
        if (first) tell({ say: "Attends, il cherche." });
        else if (progress) tell({ say: `Il cherche encore. Dis en une phrase où il en est : ${progress.slice(0, 600)}` });
        else if (quiet++ < MAX_QUIET) tell({ say: "Il cherche toujours." });
        progress = "";
        remind(WAIT_AGAIN_MS, false);
      }, ms);
    };
    remind(FIRST_WAIT_MS, true);
  };
  const hangUp = (error?: string, notice?: string) => {
    if (ended) return;
    ended = true;
    clearTimeout(turnTimer);
    think(false);
    stopPull();
    releaseScreen();
    try {
      if (dc.readyState === "open") dc.send(JSON.stringify({ type: "session.close" }));
    } catch {}
    pc.close();
    for (const t of mic.getTracks()) t.stop();
    audio.srcObject = null;
    // The bridge counts the call: tell it now rather than leave it to find the line dead.
    if (call) void apiRequest("/api/voice/hangup", { method: "POST", body: JSON.stringify({ call }) }).catch(() => {});
    h.onEnd(error, notice);
  };

  const ask = (body: { text: string; confirm?: boolean; ending?: boolean; answer?: string }) =>
    apiRequest<{ say?: string; thinking?: string; hangup?: boolean; confirm?: boolean; waiting?: boolean; ask?: boolean }>("/api/voice/ask", { method: "POST", body: JSON.stringify({ ...to, ...body, talk }) }, 25_000);
  /** Hang-up accepted: leave the voice time for its goodbye, then end like the cross does. */
  const bye = () => {
    if (leaving) return;
    leaving = true;
    think(false);
    clearTimeout(turnTimer);
    tell({ say: "À plus !" });
    setTimeout(() => hangUp(), GOODBYE_MS);
  };
  /** The voice may never delegate a request to hang up: the phone has the bridge judge it. */
  const checkEnding = (text: string) => {
    if (!GOODBYE.test(text)) return;
    const at = delegations;
    const read = heard.length;
    ask({ text, ending: true }).then(
      (r) => {
        // A delegation came meanwhile: it carries these words, and its answer the question.
        if (!r.confirm || confirm || at !== delegations || leaving || ended) return;
        if (!r.ask) heard = heard.slice(read); // dealt with: delegated late, they would ask twice
        confirm = { spoken: false, words: "" };
        if (r.say) send("session.commentary.append", r.say, null);
      },
      () => {},
    );
  };
  const turnOver = () => {
    const said = turn.trim();
    turn = "";
    if (ended || leaving) return;
    if (!confirm) return checkEnding(said);
    const text = confirm.words.trim();
    confirm.words = "";
    if (!text) return;
    const at = delegations;
    ask({ text, confirm: true }).then(
      (r) => {
        if (r.hangup) return bye();
        if (at !== delegations || !GOODBYE.test(text)) return;
        confirm = null; // not a yes, yet about leaving: maybe a new request
        checkEnding(text);
      },
      () => {},
    );
  };

  dc.onmessage = (e) => {
    let ev: { type?: string; delta?: string; delegation?: { id?: string }; error?: { message?: string } };
    try {
      ev = JSON.parse(String(e.data));
    } catch {
      return;
    }
    if (ev.type === "session.started") h.onLive();
    else if (ev.type === "session.paused" || ev.type === "session.resumed") h.onStandby(ev.type === "session.paused");
    else if (ev.type === "session.input_transcript.delta" && ev.delta) {
      heard += ev.delta;
      turn += ev.delta;
      said("you", ev.delta);
      if (confirm && EARLY_YES.test(ev.delta)) confirm.spoken = true;
      if (confirm?.spoken) confirm.words += ev.delta;
      clearTimeout(turnTimer);
      turnTimer = setTimeout(turnOver, ANSWER_MS);
    } else if (ev.type === "session.output_transcript.delta" && ev.delta) {
      if (confirm) confirm.spoken = true;
      said("voice", ev.delta);
    }
    else if (ev.type === "session.delegation.created") {
      delegation = ev.delegation?.id ?? null;
      delegations++;
      clearTimeout(turnTimer);
      setTimeout(() => {
        const text = heard.trim();
        heard = "";
        if (!text || ended || leaving) return;
        clearTimeout(turnTimer);
        turn = "";
        const answer = confirm?.words ?? "";
        confirm = null;
        think(true);
        ask({ text, answer }).then(
          (r) => {
            if (r.hangup) return bye();
            if (leaving || ended) return;
            owed = !!r.waiting;
            think(owed);
            if (r.confirm) confirm = { spoken: false, words: "" };
            tell(r);
          },
          (err: unknown) => {
            if (ended) return;
            think(owed);
            send("session.commentary.append", `Je n'ai pas pu transmettre la question à l'agent (${err instanceof Error ? err.message : "erreur"}).`);
          },
        );
      }, SETTLE_MS);
    } else if (ev.type === "session.closed")
      void apiRequest<{ ended?: string }>(replies())
        .catch(() => null)
        .then((r) => hangUp(undefined, r?.ended));
    else if (ev.type === "error") console.warn("[voice] GPT-Live", ev.error?.message);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") hangUp("connection");
  };

  releaseScreen = holdScreen(); // a sleeping screen hangs the call up
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const { sdp, call: id } = await apiRequest<{ sdp: string; call: string }>("/api/voice/session", { method: "POST", body: JSON.stringify({ ...to, sdp: offer.sdp }) }, 25_000);
    call = id;
    // Hung up while the bridge was opening the session: it still has to be told.
    if (ended) void apiRequest("/api/voice/hangup", { method: "POST", body: JSON.stringify({ call }) }).catch(() => {});
    await pc.setRemoteDescription({ type: "answer", sdp });
    // The agent's answers since the call began, on each poll tick.
    let cursor = (await apiRequest<{ cursor: number }>(replies())).cursor;
    stopPull = addTickPull(async () => {
      const r = await apiRequest<{ cursor: number; replies: { say: string; thinking: string }[]; ended?: string }>(replies(cursor)).catch(() => null);
      if (!r || ended) return undefined;
      cursor = r.cursor;
      for (const reply of r.replies) {
        if (reply.say) think((owed = false));
        else progress = reply.thinking;
        tell(reply);
      }
      if (r.ended) hangUp(undefined, r.ended);
      return undefined;
    });
  } catch (err) {
    hangUp(err instanceof Error ? err.message : "error");
    throw err;
  }
  const setMuted = (muted: boolean) => {
    for (const t of mic.getTracks()) t.enabled = !muted; // silent at once, whatever the server says
    if (dc.readyState === "open") dc.send(JSON.stringify({ type: `session.input_audio.${muted ? "mute" : "unmute"}`, event_id: crypto.randomUUID() }));
  };
  return { mic, remote, hangUp: () => hangUp(), setMuted };
}
