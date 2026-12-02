import { describe, expect, it } from "vitest";

import { rms, silenceDetector } from "./dictation-vad";

const FRAME = 250;
const run = (feed: ReturnType<typeof silenceDetector>, level: number, ms: number) => {
  const events: [string, number][] = [];
  for (let t = FRAME; t <= ms; t += FRAME) {
    const { event } = feed(level, FRAME);
    if (event) events.push([event, t]);
  }
  return events;
};

describe("silenceDetector", () => {
  it("validates once after a pause, then stops after the long silence", () => {
    const feed = silenceDetector({ pause: 1.5, stop: 8 });
    expect(run(feed, 0.1, 2000)).toEqual([]);
    const quiet = run(feed, 0.001, 8000);
    expect(quiet).toEqual([["pause", 1500], ["stop", 8000]]);
  });
  it("starts over when the voice comes back", () => {
    const feed = silenceDetector({ pause: 1.5, stop: 8 });
    run(feed, 0.1, 1000);
    expect(run(feed, 0.001, 1000)).toEqual([]);
    run(feed, 0.1, 500);
    expect(run(feed, 0.001, 1500)).toEqual([["pause", 1500]]);
  });
  it("never pauses before a word, but still stops", () => {
    expect(run(silenceDetector({ pause: 1, stop: 5 }), 0, 5000)).toEqual([["stop", 5000]]);
  });
  it("learns a steady background noise as silence", () => {
    const feed = silenceDetector({ pause: 1.5, stop: 60 });
    run(feed, 0.02, 20_000);
    expect(feed(0.02, FRAME).voice).toBe(false);
    expect(feed(0.2, FRAME).voice).toBe(true);
  });
  it("measures a level", () => expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5));
});
