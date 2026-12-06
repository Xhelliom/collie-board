import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DictationControl } from "@/components/dictation-control";
import { startVoiceCall, VoiceCallButton, VoiceCallHost } from "@/components/voice-call";
import { startLiveCall } from "@/lib/voice-live";
import { server } from "@/test/setup";

vi.mock("@/lib/voice-live", () => ({ startLiveCall: vi.fn() }));

// The app's shape: the host mounted once, beside a router whose routes come and go.
function Harness() {
  const router = createMemoryRouter([
    { path: "/", element: <><VoiceCallButton onClick={() => startVoiceCall({ repo: "/g/app" })} /><Link to="/ailleurs">partir</Link></> },
    { path: "/ailleurs", element: <p>autre écran</p> },
  ]);
  return (
    <>
      <RouterProvider router={router} />
      <VoiceCallHost />
    </>
  );
}
const go = { name: "Talk live" };

describe("appel réduit", () => {
  const hangUp = vi.fn();
  const setMuted = vi.fn();
  beforeEach(() => {
    hangUp.mockReset();
    setMuted.mockReset();
    vi.mocked(startLiveCall).mockReset().mockResolvedValue({ mic: {} as MediaStream, remote: new Promise(() => {}), hangUp, setMuted });
  });
  const dialAndMinimize = async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", go));
    const h = vi.mocked(startLiveCall).mock.calls[0]![1];
    act(() => (h.onLive(), h.onLine("voice", "Vas-y.")));
    await user.click(screen.getByRole("button", { name: "Minimize the call" }));
    return { user, h };
  };

  it("réduit, reste actif quand on change de route, et la pastille rouvre le plein écran", async () => {
    const { user } = await dialAndMinimize();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByText("partir"));
    expect(screen.getByText("autre écran")).toBeInTheDocument();
    expect(hangUp).not.toHaveBeenCalled();
    const bar = screen.getByRole("group", { name: /On a call/ });
    expect(bar).toHaveTextContent("Vas-y.");
    await user.click(within(bar).getByRole("button", { name: "Show the call" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /On a call/ })).toBeNull();
    expect(startLiveCall).toHaveBeenCalledTimes(1);
  });

  it("la croix raccroche", async () => {
    const { user } = await dialAndMinimize();
    await user.click(screen.getByRole("button", { name: "Hang up" }));
    expect(hangUp).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("group", { name: /On a call/ })).toBeNull();
  });

  it("le micro se coupe et se rétablit", async () => {
    const { user } = await dialAndMinimize();
    await user.click(screen.getByRole("button", { name: "Mute the mic" }));
    await user.click(screen.getByRole("button", { name: "Unmute the mic" }));
    expect(setMuted.mock.calls).toEqual([[true], [false]]);
  });
});

describe("appel en veille", () => {
  it("dit « en veille » à la pause et revient à la reprise", async () => {
    vi.mocked(startLiveCall).mockReset().mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", go));
    const h = vi.mocked(startLiveCall).mock.calls[0]![1];
    act(() => (h.onLive(), h.onStandby(true)));
    expect(screen.getByRole("dialog").textContent).toMatch(/On standby/);
    act(() => h.onStandby(false));
    expect(screen.getByRole("dialog").textContent).not.toMatch(/On standby/);
  });
});

describe("appel qui réfléchit", () => {
  it("montre « Thinking » en plein écran et en réduit tant que la réponse manque, puis le retire", async () => {
    vi.mocked(startLiveCall).mockReset().mockResolvedValue({ mic: {} as MediaStream, remote: new Promise(() => {}), hangUp: () => {}, setMuted: () => {} });
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", go));
    const h = vi.mocked(startLiveCall).mock.calls[0]![1];
    act(() => (h.onLive(), h.onStandby(true), h.onThinking(true)));
    expect(screen.getByRole("dialog").textContent).toMatch(/Thinking/);
    expect(screen.getByRole("dialog").textContent).not.toMatch(/On standby/);
    await user.click(screen.getByRole("button", { name: "Minimize the call" }));
    expect(screen.getByRole("status")).toHaveTextContent("Thinking");
    expect(screen.getByRole("button", { name: "Show the call" })).toHaveAttribute("data-thinking");
    act(() => h.onThinking(false));
    expect(screen.getByRole("status")).not.toHaveTextContent("Thinking");
    expect(screen.getByRole("button", { name: "Show the call" })).not.toHaveAttribute("data-thinking");
    await user.click(screen.getByRole("button", { name: "Hang up" }));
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
      http.get("/api/voice/persona", () => new Promise<never>(() => {})),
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

describe("personnalité et mémoire de la voix", () => {
  const limits = { name: 40, speech: 300, answers: 300, more: 600, memory: 1000, drawer: 2000 };
  const blank = { name: "", speech: "", answers: "", more: "" };
  const setup = async (stored: object) => {
    const posted: Record<string, unknown>[] = [];
    let self = { persona: blank, memory: "", drawers: [] as object[], limits, ...stored };
    server.use(
      http.get("/api/transcribe/models", () => HttpResponse.json({ models: [] })),
      http.get("/api/transcribe/openai", () => HttpResponse.json({ enabled: false, keyConfigured: true, voice: "marin", voices: ["marin"], liveCapMin: 30 })),
      http.get("/api/voice/persona", () => HttpResponse.json(self)),
      http.post("/api/voice/persona", async ({ request }) => {
        const b = (await request.json()) as Record<string, unknown>;
        posted.push(b);
        self = { ...self, ...b, persona: (b.persona === null ? blank : (b.persona ?? self.persona)) as typeof blank };
        return HttpResponse.json(self);
      }),
    );
    render(<DictationControl device={undefined} />);
    await screen.findByLabelText("First name");
    return { posted, user: userEvent.setup() };
  };

  it("définit la personnalité, puis la réinitialise en deux touches", async () => {
    const { posted, user } = await setup({});
    expect(screen.getByText(/Not defined yet/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("First name"), "Léa");
    await user.type(screen.getByLabelText("How it speaks"), "tutoiement{Enter}");
    await user.click(screen.getAllByRole("button", { name: "Save" }).find((b) => b.getAttribute("type") === "submit")!);
    const reset = await screen.findByRole("button", { name: "Reset" });
    expect(posted).toEqual([{ persona: { ...blank, name: "Léa", speech: "tutoiement\n" } }]);
    await user.click(reset);
    expect(posted).toHaveLength(1);
    await user.click(reset);
    await waitFor(() => expect(posted[1]).toEqual({ persona: null }));
    await waitFor(() => expect(screen.getByLabelText("First name")).toHaveValue(""));
  });

  it("montre la mémoire et les tiroirs, vide l'une et édite les autres", async () => {
    const { posted, user } = await setup({ memory: "préfère le matin", drawers: [{ name: "Vacances", text: "août" }] });
    expect(screen.getByLabelText("Voice memory")).toHaveValue("préfère le matin");
    const empty = screen.getByRole("button", { name: "Empty" });
    await user.click(empty);
    await user.click(empty);
    await waitFor(() => expect(posted).toEqual([{ memory: "" }]));
    const drawer = screen.getByLabelText("Vacances");
    await user.type(drawer, " en Corse");
    await user.click(within(drawer.closest("li")!).getByText("Save"));
    await waitFor(() => expect(posted[1]).toEqual({ drawer: { name: "Vacances", text: "août en Corse" } }));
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
    await user.click(screen.getByRole("button", go));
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

  // The voice's own hang-up ends through the lib's common path, which calls onEnd without error nor notice.
  it("de même quand la voix raccroche à la demande", async () => {
    const { h } = await dial();
    act(() => h.onEnd());
    expect(vibrate.mock.calls).toEqual([[12]]);
    expect(tones).toEqual([400, 300]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("de même quand l'app se démonte en plein appel", async () => {
    const { view } = await dial();
    view.unmount();
    expect(vibrate.mock.calls).toEqual([[12]]);
    expect(tones).toEqual([400, 300]);
  });
});

describe("l'avatar de l'appel", () => {
  beforeEach(() => {
    vi.mocked(startLiveCall).mockReset().mockResolvedValue({ mic: {} as MediaStream, remote: new Promise(() => {}), hangUp: vi.fn(), setMuted: vi.fn() });
  });
  const head = () => screen.getByRole("dialog").querySelector('img[src="/herdwise-mascot-head.svg"]');

  it("l'orchestrateur parle avec la tête du kelpie", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", go));
    expect(head()).not.toBeNull();
  });

  it("un autre agent n'en a pas", () => {
    render(<VoiceCallHost />);
    act(() => startVoiceCall({ pane: "w1:p1", name: "claude" }));
    expect(head()).toBeNull();
  });
});
