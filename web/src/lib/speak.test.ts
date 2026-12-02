import { afterEach, describe, expect, it, vi } from "vitest";
import { toggleSpeak } from "./speak";

const started: number[][] = [];
class FakeAudio {
  state = "running";
  currentTime = 0;
  destination = {};
  resume = async () => {};
  close = async () => void (this.state = "closed");
  createBuffer(_: number, n: number) {
    const data: number[] = [];
    return { duration: n / 24000, data, copyToChannel: (s: Float32Array) => void data.push(...s) };
  }
  createBufferSource() {
    const src = { buffer: null as null | { data: number[] }, onended: null, connect() {}, start: () => void started.push(src.buffer!.data) };
    return src;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("openai read-aloud", () => {
  it("plays before the download ends, and rejoins a sample split across chunks", async () => {
    let push!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (push = c) });
    vi.stubGlobal("AudioContext", FakeAudio);
    vi.stubGlobal("fetch", async () => new Response(body));
    const reading = toggleSpeak("a", "Bonjour", { code: "code", table: "table" });
    const first = new Uint8Array(9601);
    first[9600] = 0x00;
    push.enqueue(first);
    await vi.waitFor(() => expect(started).toHaveLength(1));
    push.enqueue(new Uint8Array([0x40]));
    push.close();
    await reading;
    expect(started[1]).toEqual([0.5]);
  });
});
