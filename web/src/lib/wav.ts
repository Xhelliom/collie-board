/** 16 kHz mono 16-bit WAV from float samples (linear resample when the browser ignored the 16 kHz request). */
export function encodeWav(samples: Float32Array, rate: number, target = 16000): Uint8Array {
  let pcm = samples;
  if (rate !== target) {
    const n = Math.floor((samples.length * target) / rate);
    pcm = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const pos = (i * rate) / target;
      const j = Math.floor(pos);
      const a = samples[j] ?? 0;
      pcm[i] = a + ((samples[j + 1] ?? a) - a) * (pos - j);
    }
  }
  const out = new Uint8Array(44 + pcm.length * 2);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, target, true);
  v.setUint32(28, target * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, pcm[i]!)) * 32767), true);
  return out;
}
