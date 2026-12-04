import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReplySendSlot } from "@/components/reply-send-slot";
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
    if (String(url).endsWith("/api/transcribe/openai")) return Response.json({ ready: openai, keyConfigured: true });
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

describe("dictation feedback", () => {
  it("vibrates once recording really starts, softer at the stop, and says it is listening", async () => {
    fake(false);
    const vibrate = vi.fn();
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
    render(<ChatInput aria-label="message" send={<button />} />);
    fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
    const mic = await screen.findByRole("button", { pressed: true });
    expect(vibrate.mock.calls).toEqual([[30]]);
    expect(mic).toHaveTextContent("Listening");
    fireEvent.click(mic);
    expect(vibrate.mock.calls).toEqual([[30], [12]]);
    await waitFor(() => expect(mic).not.toHaveTextContent("Listening"));
    delete (navigator as { vibrate?: unknown }).vibrate;
  });

  it("does not vibrate when the mic permission is refused", async () => {
    fake(false);
    const refused = vi.fn(async () => Promise.reject(new Error("NotAllowedError")));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: refused } });
    const vibrate = vi.fn();
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
    render(<Field />);
    fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
    await waitFor(() => expect(refused).toHaveBeenCalled());
    expect(vibrate).not.toHaveBeenCalled();
    delete (navigator as { vibrate?: unknown }).vibrate;
  });

  // jsdom has no layout: give the field a height past its max, and a scrollTop that sticks.
  const tall = (el: Element, height: () => number) => {
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: height });
    Object.defineProperty(el, "scrollTop", { configurable: true, writable: true, value: 0 });
  };

  it("keeps the end of a long text in sight, dictated or typed, but not while editing higher up", async () => {
    fake(false);
    render(<Field />);
    const field = screen.getByLabelText<HTMLTextAreaElement>("message");
    let height = 300;
    tall(field, () => height);
    fireEvent.change(field, { target: { value: "a\nb\nc\nd\ne\nf" } });
    expect(field.scrollTop).toBe(300);

    fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
    await screen.findByRole("button", { pressed: true });
    const overlay = field.nextElementSibling!;
    tall(overlay, () => height);
    height = 400;
    await frames(0.2, 4);
    await frames(0, 6);
    await waitFor(() => expect(field.value).toContain("bonjour"));
    expect(field.scrollTop).toBe(400);
    expect(overlay.scrollTop).toBe(400);

    fireEvent.click(screen.getByRole("button", { pressed: true }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Dictate" })).toBeEnabled());
    field.scrollTop = 0;
    // Caret in the middle: the field stays where the reader put it.
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    set.call(field, "x" + field.value);
    field.setSelectionRange(1, 1);
    fireEvent.input(field);
    expect(field.scrollTop).toBe(0);
  });
});

function Box({ onSend, working }: { onSend: (text: string) => void; working?: boolean }) {
  const [v, setV] = useState("");
  return (
    <ChatInput
      aria-label="message"
      value={v}
      onChange={(e) => setV(e.target.value)}
      send={<ReplySendSlot text={v} label="Send" stopLabel="Stop" working={working} onStop={() => {}} voiceTarget={{ repo: "r" }} onSend={() => onSend(v)} />}
    />
  );
}

describe.each([
  ["local", false],
  ["OpenAI", true],
])("send while dictating, %s engine", (_, openai) => {
  it("shows Send instead of the call wave, then sends everything said, last piece included", async () => {
    fake(openai);
    const onSend = vi.fn();
    render(<Box onSend={onSend} working />);
    await screen.findByRole("button", { name: /talk live/i });
    fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
    await screen.findByRole("button", { pressed: true });
    expect(screen.queryByRole("button", { name: /talk live/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled(); // nothing said yet

    await frames(0.2, 4);
    await frames(0, 6); // pause: "bonjour" is validated
    await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>("message").value).toContain("bonjour"));
    await frames(0.2, 4); // still being said
    fireEvent.click(send);

    await waitFor(() => expect(onSend).toHaveBeenCalledWith("bonjour à tous"));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalled();
  });
});

// Every mic the page opened, each fed the same sound, as a browser does.
function realMic() {
  fake(false);
  const open = new Set<object>();
  const nodes: (typeof node)[] = [];
  const Base = AudioContext;
  vi.stubGlobal(
    "AudioContext",
    class extends (Base as unknown as new () => { createScriptProcessor: () => typeof node }) {
      constructor() {
        super();
        const create = this.createScriptProcessor;
        this.createScriptProcessor = () => {
          const n = create();
          nodes.push(n);
          return n;
        };
      }
    },
  );
  const allow: (() => void)[] = [];
  const getUserMedia = vi.fn(async () => {
    await new Promise<void>((r) => allow.push(r)); // the device takes a moment to open
    const track = { stop: () => open.delete(track) };
    open.add(track);
    return { getTracks: () => [track] };
  });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  const hear = (level: number, n: number) =>
    act(async () => {
      for (let i = 0; i < n; i++) for (const x of nodes) x.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4000).fill(level) } });
    });
  const ready = () => act(async () => allow.splice(0).forEach((r) => r()));
  return { open, hear, ready, getUserMedia };
}
const settled = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

describe("the mic after a send (4 December)", () => {
  it.each([1, 2])("pause validated, Send, then %i click(s) on the mic: the next dictation holds", async (clicks) => {
    const mic = realMic();
    const onSend = vi.fn();
    render(<Box onSend={onSend} />);
    const dictate = async (n: number) => {
      const button = await screen.findByRole("button", { name: "Dictate" });
      await waitFor(() => expect(button).toBeEnabled());
      for (let i = 0; i < n; i++) {
        fireEvent.click(button);
        await settled();
      }
      await mic.ready();
      await screen.findByRole("button", { pressed: true });
    };
    await dictate(1);
    await mic.hear(0.2, 4);
    await mic.hear(0, 6); // the pause: its text is being validated when Send is tapped
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("bonjour"));
    expect(mic.open.size).toBe(0);

    await dictate(clicks); // the mic opens slowly: nothing shows yet, the operator may click again
    await mic.hear(0, 33); // long silence: it cuts by itself
    await waitFor(() => expect(screen.getByRole("button", { name: "Dictate" })).toBeEnabled());
    expect(mic.open.size).toBe(0);

    await dictate(1);
    await mic.hear(0, 1);
    await settled();
    expect(screen.getByRole("button", { pressed: true })).toBeInTheDocument();
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("frees a mic that opens after the box is gone", async () => {
    const mic = realMic();
    const { unmount } = render(<Box onSend={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Dictate" }));
    await waitFor(() => expect(mic.getUserMedia).toHaveBeenCalled());
    unmount();
    await mic.ready();
    expect(mic.open.size).toBe(0);
  });
});
