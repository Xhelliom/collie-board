import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatInput } from "./chat-input";

// A fake mic: the test pushes frames (0.25 s at 16 kHz) at the level it wants.
let node: { onaudioprocess: ((e: unknown) => void) | null };
const stopTrack = vi.fn();
const frames = (level: number, n: number) =>
  act(() => {
    for (let i = 0; i < n; i++) node.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4000).fill(level) } });
  });

function fake(openai: boolean) {
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = 16000;
      destination = {};
      createScriptProcessor = () => (node = { onaudioprocess: null, connect() {}, disconnect() {} } as never);
      createMediaStreamSource = () => ({ connect() {} });
      close = async () => {};
    },
  );
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop: stopTrack }] }) } });
  const said = ["bonjour", "à tous"];
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/transcribe") return Response.json({ available: !openai });
    if (url === "/api/transcribe/openai") return Response.json({ ready: openai });
    if (url === "/api/transcribe/stream") return Response.json({ id: "s" });
    return Response.json({ text: url.includes("final=1") ? said.shift() : "gris" });
  });
}

function Field() {
  const [v, setV] = useState("");
  return <ChatInput aria-label="message" value={v} onChange={(e) => setV(e.target.value)} />;
}

afterEach(() => {
  vi.unstubAllGlobals();
  stopTrack.mockClear();
});

describe.each([
  ["local", false],
  ["OpenAI", true],
])("dictation, %s engine", (_, openai) => {
  it("validates at each pause, keeps listening, and cuts after a long silence", async () => {
    fake(openai);
    render(<Field />);
    const field = screen.getByLabelText<HTMLTextAreaElement>("message");
    fireEvent.click(await screen.findByRole("button", { pressed: false }));
    const mic = await screen.findByRole("button", { pressed: true });

    await frames(0.2, 4);
    await frames(0, 6); // 1.5 s
    await waitFor(() => expect(field.value).toBe("bonjour"));
    expect(mic).toHaveAttribute("aria-pressed", "true");
    expect(stopTrack).not.toHaveBeenCalled();

    await frames(0.2, 4);
    await frames(0, 32); // 8 s
    await waitFor(() => expect(mic).toHaveAttribute("aria-pressed", "false"));
    await waitFor(() => expect(field.value).toBe("bonjour à tous"));
    expect(stopTrack).toHaveBeenCalled();
  });
});
