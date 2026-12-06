// Renders montage.html frame by frame, then encodes: demo.mp4 (with music.mp3 when present) and a
// lighter animated demo.webp for GitHub, both into docs/media/.
//   node render.mjs            the film
//   node render.mjs stills     only the seven stills (docs/media/demo-N-*.png)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const FPS = 30;
const NAMES = ["orchestrator", "project", "gpt-live", "autonomy", "batches", "collaboration", "multi-machine"];

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome-stable", args: ["--allow-file-access-from-files"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(`file://${here("./montage.html")}?still`);
await page.evaluate(() => window.film.ready);
const { DURATION, INTRO, SCENE } = await page.evaluate(() => ({ DURATION: window.film.DURATION, INTRO: window.film.INTRO, SCENE: window.film.SCENE }));
const stage = page.locator("#stage");
const frame = async (t, path) => {
  await page.evaluate((s) => window.film.seek(s), t);
  await stage.screenshot({ path });
};

// One still per feature: the scene at rest, zoomed in on its action.
for (const [i, name] of NAMES.entries()) await frame(INTRO + i * SCENE + SCENE - 0.6, here(`../demo-${i + 1}-${name}.png`));

if (process.argv[2] !== "stills") {
  const dir = here("./frames/");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const total = Math.round(DURATION * FPS);
  for (let f = 0; f < total; f++) await frame(f / FPS, `${dir}${String(f).padStart(4, "0")}.png`);
  const ff = (...args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: "inherit" });
  const frames = ["-framerate", String(FPS), "-i", `${dir}%04d.png`];
  const music = here("./music.mp3");
  const audio = existsSync(music) ? ["-i", music, "-af", `afade=t=in:d=0.4,afade=t=out:st=${DURATION - 1.5}:d=1.5`, "-c:a", "aac", "-b:a", "128k", "-shortest"] : [];
  ff(...frames, ...audio, "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-t", String(DURATION), here("../demo.mp4"));
  ff(...frames, "-vf", "fps=12,scale=800:-2:flags=lanczos", "-c:v", "libwebp", "-lossless", "0", "-q:v", "55", "-compression_level", "6", "-loop", "0", here("../demo.webp"));
  rmSync(dir, { recursive: true, force: true });
}
await browser.close();
