// The Herdwise identity: the mark is real vector art, and the rasters derived from it have the sizes
// the manifest, iOS and GitHub's social preview each expect.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const text = (rel: string) => readFileSync(resolve(root, rel), "utf8");
/** Width × height from a PNG's IHDR. */
function pngSize(rel: string): string {
  const b = readFileSync(resolve(root, rel));
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
}

describe("Herdwise identity", () => {
  it.each(["web/public/favicon.svg", "docs/media/herdwise-wordmark.svg", "docs/media/herdwise-icon-maskable.svg"])(
    "%s is vector, with no embedded raster or font dependency",
    (rel) => {
      const svg = text(rel);
      expect(svg).toContain("<path");
      expect(svg).not.toMatch(/<image|<text|base64/);
    },
  );

  it.each([
    ["web/public/favicon-96x96.png", "96x96"],
    ["web/public/apple-touch-icon.png", "180x180"],
    ["web/public/web-app-manifest-192x192.png", "192x192"],
    ["web/public/web-app-manifest-512x512.png", "512x512"],
    ["docs/media/social-preview.png", "1280x640"],
  ])("%s is %s", (rel, size) => {
    expect(pngSize(rel)).toBe(size);
  });

  it("the install icons are opaque, so a maskable crop never shows through", () => {
    // IHDR colour type 2 = RGB, no alpha channel (the old collie icons were RGBA on transparent).
    for (const rel of ["web/public/apple-touch-icon.png", "web/public/web-app-manifest-512x512.png"]) {
      expect(readFileSync(resolve(root, rel))[25]).toBe(2);
    }
  });
});
