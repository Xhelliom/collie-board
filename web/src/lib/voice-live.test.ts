import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addTickPull } from "@/lib/tick";
import { startLiveCall } from "@/lib/voice-live";
import { server } from "@/test/setup";

vi.mock("@/lib/tick", () => ({ addTickPull: vi.fn(() => () => {}) }));

afterEach(() => vi.unstubAllGlobals());

describe("micro coupé pendant l'appel", () => {
  it("coupe la piste et envoie session.input_audio.mute puis unmute à GPT-Live", async () => {
    const sent: { type: string; event_id: string }[] = [];
    const track = { enabled: true, stop: () => {} };
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => ({ readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) });
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd: () => {} });
    call.setMuted(true);
    expect(track.enabled).toBe(false);
    call.setMuted(false);
    expect(track.enabled).toBe(true);
    expect(sent.map((e) => e.type)).toEqual(["session.input_audio.mute", "session.input_audio.unmute"]);
    expect(sent.every((e) => e.event_id)).toBe(true);
    call.hangUp();
  });
});

describe("raccroché demandé par la voix", () => {
  it("ferme la session, coupe le micro, fait compter les minutes et signale la fin", async () => {
    const sent: { type: string }[] = [];
    const posted: unknown[] = [];
    const stop = vi.fn();
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/ask", () => HttpResponse.json({ ok: true, hangup: true })),
      http.post("*/api/voice/hangup", async ({ request }) => (posted.push(await request.json()), HttpResponse.json({}))),
    );
    const onEnd = vi.fn();
    await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd });
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "oui" }) });
    dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: "d" } }) });
    await vi.waitFor(() => expect(posted).toEqual([{ call: "c" }]), { timeout: 4000 });
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined, undefined);
    expect(stop).toHaveBeenCalled();
    expect(sent.map((e) => e.type)).toEqual(["session.commentary.append", "session.close"]);
  });
});

describe("un oui que la voix ne délègue pas", () => {
  it("est envoyé au bridge une fois la question dite, et raccroche", async () => {
    const asks: { text: string; confirm?: boolean }[] = [];
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: () => {} } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies: [] })),
      http.post("*/api/voice/ask", async ({ request }) => {
        const b = (await request.json()) as { text: string; confirm?: boolean };
        asks.push({ text: b.text, confirm: b.confirm });
        return HttpResponse.json(b.confirm ? { hangup: true } : { say: "Je raccroche ?", confirm: true });
      }),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const onEnd = vi.fn();
    await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: () => {}, onEnd });
    const event = (type: string, more: object = {}) => dc.onmessage!({ data: JSON.stringify({ type, ...more }) });
    event("session.input_transcript.delta", { delta: "raccroche" });
    event("session.delegation.created", { delegation: { id: "d" } });
    await vi.waitFor(() => expect(asks).toHaveLength(1), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 50)); // the answer lands
    event("session.input_transcript.delta", { delta: " s'il te plaît" }); // late tail of the request: not an answer
    event("session.output_transcript.delta", { delta: "Tu veux que je raccroche ?" });
    event("session.input_transcript.delta", { delta: " Oui." });
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined, undefined), { timeout: 5000 });
    expect(asks[1]).toEqual({ text: "Oui.", confirm: true });
  }, 12_000);
});

describe("pendant que l'agent cherche", () => {
  it("le dit vers 8 s, puis au plus toutes les 20 s avec l'avancement, et se tait à la réponse", async () => {
    const sent: { type: string; content: string }[] = [];
    const thought: boolean[] = [];
    let dc: { onmessage?: (e: { data: string }) => void } = {};
    let pull = async () => {};
    vi.mocked(addTickPull).mockImplementation((fn) => ((pull = async () => void (await fn())), () => {}));
    vi.stubGlobal("Audio", class {});
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ enabled: true, stop: () => {} }] }) } });
    vi.stubGlobal(
      "RTCPeerConnection",
      class {
        addTrack() {}
        createDataChannel = () => (dc = { readyState: "open", send: (s: string) => void sent.push(JSON.parse(s)) } as typeof dc);
        createOffer = async () => ({ sdp: "o" });
        setLocalDescription = async () => {};
        setRemoteDescription = async () => {};
        close() {}
      },
    );
    let replies: { say: string; thinking: string }[] = [];
    server.use(
      http.post("*/api/voice/session", () => HttpResponse.json({ sdp: "a", call: "c" })),
      http.get("*/api/voice/replies", () => HttpResponse.json({ cursor: 0, replies })),
      http.post("*/api/voice/ask", () => HttpResponse.json({ ok: true, waiting: true })),
      http.post("*/api/voice/hangup", () => HttpResponse.json({})),
    );
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onThinking: (t) => void thought.push(t), onEnd: () => {} });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const spoken = () => sent.filter((e) => e.type === "session.commentary.append").map((e) => e.content);
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "où en est le lot ?" }) });
    dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: "d" } }) });
    await vi.advanceTimersByTimeAsync(7_000);
    expect(spoken()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(spoken()).toEqual(["Attends, il cherche."]);
    replies = [{ say: "", thinking: "2 cartes sur 3" }];
    await pull();
    await vi.advanceTimersByTimeAsync(18_000);
    expect(spoken()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(spoken()[1]).toContain("2 cartes sur 3");
    replies = [{ say: "C'est fini.", thinking: "" }];
    await pull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spoken().slice(2)).toEqual(["C'est fini."]);
    expect(thought).toEqual([true, false]);
    call.hangUp();
    vi.useRealTimers();
  });
});
