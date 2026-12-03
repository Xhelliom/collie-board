import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { startLiveCall } from "@/lib/voice-live";
import { server } from "@/test/setup";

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
    const call = await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onEnd: () => {} });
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
    await startLiveCall({ repo: "/g/app" }, { onLine: () => {}, onLive: () => {}, onStandby: () => {}, onEnd });
    dc.onmessage!({ data: JSON.stringify({ type: "session.input_transcript.delta", delta: "oui" }) });
    dc.onmessage!({ data: JSON.stringify({ type: "session.delegation.created", delegation: { id: "d" } }) });
    await vi.waitFor(() => expect(posted).toEqual([{ call: "c" }]), { timeout: 3000 });
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(undefined, undefined);
    expect(stop).toHaveBeenCalled();
    expect(sent.map((e) => e.type)).toEqual(["session.close"]);
  });
});
