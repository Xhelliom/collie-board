import { describe, expect, it } from "vitest";

import { encodeWav } from "./wav";

describe("encodeWav", () => {
  it("writes a 16 kHz mono PCM header and clamps samples", () => {
    const w = encodeWav(new Float32Array([0, 1, -2]), 16000);
    const v = new DataView(w.buffer);
    expect(String.fromCharCode(...w.slice(0, 4))).toBe("RIFF");
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint32(40, true)).toBe(6);
    expect([v.getInt16(46, true), v.getInt16(48, true)]).toEqual([32767, -32767]);
  });
  it("resamples 48 kHz down to a third of the samples", () => {
    expect(encodeWav(new Float32Array(480), 48000).length).toBe(44 + 160 * 2);
  });
});
