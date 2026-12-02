import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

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
