import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DictationControl } from "@/components/dictation-control";
import { useVoiceCall } from "@/components/voice-call";
import { startLiveCall } from "@/lib/voice-live";
import { server } from "@/test/setup";

vi.mock("@/lib/voice-live", () => ({ startLiveCall: vi.fn() }));

function Harness() {
  const call = useVoiceCall();
  return (
    <>
      <button onClick={() => call.start({ repo: "/g/app" })}>go</button>
      {call.view}
    </>
  );
}

describe("appel en veille", () => {
  it("dit « en veille » à la pause et revient à la reprise", async () => {
    vi.mocked(startLiveCall).mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByText("go"));
    const h = vi.mocked(startLiveCall).mock.calls[0]![1];
    act(() => (h.onLive(), h.onStandby(true)));
    expect(screen.getByRole("dialog").textContent).toMatch(/On standby/);
    act(() => h.onStandby(false));
    expect(screen.getByRole("dialog").textContent).not.toMatch(/On standby/);
  });
});

describe("réglage du plafond d'appel", () => {
  it("montre le plafond et envoie la nouvelle valeur", async () => {
    const posted: unknown[] = [];
    const view = { enabled: false, keyConfigured: true, voice: "marin", voices: ["marin"], liveCapMin: 30 };
    server.use(
      http.get("/api/transcribe/models", () => HttpResponse.json({ models: [] })),
      http.get("/api/transcribe/openai", () => HttpResponse.json(view)),
      http.post("/api/transcribe/openai", async ({ request }) => (posted.push(await request.json()), HttpResponse.json({ ...view, liveCapMin: 45 }))),
    );
    const user = userEvent.setup();
    render(<DictationControl device={undefined} />);
    const input = await screen.findByRole("spinbutton", { name: "Live call cap (minutes per day)" });
    expect(input).toHaveValue(30);
    await user.clear(input);
    await user.type(input, "45");
    await user.tab();
    await waitFor(() => expect(posted).toEqual([{ liveCapMin: 45 }]));
  });
});

describe("choix de la voix", () => {
  it("choisit la voix de l'appel et écoute un extrait", async () => {
    const posted: unknown[] = [];
    const heard: unknown[] = [];
    const view = { enabled: false, keyConfigured: true, voice: "marin", voices: ["marin"], liveVoice: "marin", liveVoices: [{ id: "brise", lang: "fr" }, { id: "marin" }, { id: "pearl", lang: "en-AU" }], liveCapMin: 30 };
    vi.stubGlobal("AudioContext", class { state = "running"; resume = async () => {}; close = async () => {}; });
    server.use(
      http.get("/api/transcribe/models", () => HttpResponse.json({ models: [] })),
      http.get("/api/transcribe/openai", () => HttpResponse.json(view)),
      http.post("/api/transcribe/openai", async ({ request }) => (posted.push(await request.json()), HttpResponse.json({ ...view, liveVoice: "brise" }))),
      http.post("/api/voice/preview", async ({ request }) => (heard.push(await request.json()), new HttpResponse(null, { status: 502 }))),
    );
    const user = userEvent.setup();
    render(<DictationControl device={undefined} />);
    await user.click(await screen.findByRole("button", { name: "Listen to Brise" }));
    await waitFor(() => expect(heard).toEqual([{ kind: "live", voice: "brise" }]));
    expect(await screen.findByRole("alert")).toHaveTextContent(/No sample/);
    await user.click(screen.getByRole("radio", { name: /Brise/ }));
    await waitFor(() => expect(posted).toEqual([{ liveVoice: "brise" }]));
    vi.unstubAllGlobals();
  });
});

describe("retour physique de l'appel", () => {
  const vibrate = vi.fn();
  const tones: number[] = [];
  const peaks: number[] = [];
  class FakeAudio {
    currentTime = 0;
    destination = {};
    close = vi.fn(async () => {});
    createGain() {
      return { gain: { setValueAtTime: () => {}, linearRampToValueAtTime: (v: number) => void peaks.push(v) }, connect: (n: unknown) => n };
    }
    createOscillator() {
      const osc = { frequency: { value: 0 }, onended: null, connect: (n: unknown) => n, start: () => void tones.push(osc.frequency.value), stop: () => {} };
      return osc;
    }
  }
  beforeEach(() => {
    vi.mocked(startLiveCall).mockReset().mockReturnValue(new Promise(() => {}));
    vibrate.mockClear();
    tones.length = peaks.length = 0;
    vi.stubGlobal("AudioContext", FakeAudio);
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as { vibrate?: unknown }).vibrate;
  });
  const dial = async () => {
    const user = userEvent.setup();
    const view = render(<Harness />);
    await user.click(screen.getByText("go"));
    return { user, view, h: vi.mocked(startLiveCall).mock.calls[0]![1] };
  };

  it("vibre à la connexion sans son, puis vibre et bipe grave et discret au bouton, une seule fois", async () => {
    const { user, h } = await dial();
    expect(vibrate).not.toHaveBeenCalled();
    act(() => h.onLive());
    expect(vibrate.mock.calls).toEqual([[30]]);
    expect(tones).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Hang up" }));
    act(() => h.onEnd()); // the cancelled attempt's own end stays silent
    expect(vibrate.mock.calls).toEqual([[30], [12]]);
    expect(tones).toEqual([400, 300]);
    expect(Math.max(...peaks)).toBeLessThanOrEqual(0.1);
  });

  it("de même quand le serveur coupe (voix, plafond, veille)", async () => {
    const { h } = await dial();
    act(() => h.onEnd(undefined, "plafond"));
    expect(vibrate.mock.calls).toEqual([[12]]);
    expect(tones).toEqual([400, 300]);
  });

  it("de même quand on quitte la vue en plein appel", async () => {
    const { view } = await dial();
    view.unmount();
    expect(vibrate.mock.calls).toEqual([[12]]);
    expect(tones).toEqual([400, 300]);
  });
});
