import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_NOTIFY_PREFS, NotifyPrefsStore, coerceNotifyPrefs } from "./notify-prefs.ts";
import { loadConfig } from "./config.ts";

// Notify-type prefs own which agent statuses push. The coercion is pure; the merge + disk round-trip
// is verified through a throwaway temp state dir (mirrors snooze.test.ts / push.test.ts).

const dirs: string[] = [];
async function tempCfg() {
  const stateDir = await mkdtemp(join(tmpdir(), "collie-notify-prefs-"));
  dirs.push(stateDir);
  return { ...loadConfig(), stateDir };
}

afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
});

describe("coerceNotifyPrefs", () => {
  test("fills missing / non-boolean keys from defaults", () => {
    expect(coerceNotifyPrefs(undefined)).toEqual(DEFAULT_NOTIFY_PREFS);
    expect(coerceNotifyPrefs(null)).toEqual(DEFAULT_NOTIFY_PREFS);
    expect(coerceNotifyPrefs({})).toEqual(DEFAULT_NOTIFY_PREFS);
    expect(coerceNotifyPrefs({ blocked: false })).toEqual({ ...DEFAULT_NOTIFY_PREFS, blocked: false });
    expect(coerceNotifyPrefs({ done: true })).toEqual({ ...DEFAULT_NOTIFY_PREFS, done: true });
    // `updates` is a first-class key: an explicit false sticks, non-booleans fall back to the default.
    expect(coerceNotifyPrefs({ updates: false })).toEqual({ ...DEFAULT_NOTIFY_PREFS, updates: false });
    // Same for `copilotSubtitle` — off by default, sticks when explicitly set.
    expect(coerceNotifyPrefs({ copilotSubtitle: true })).toEqual({
      ...DEFAULT_NOTIFY_PREFS,
      copilotSubtitle: true,
    });
    expect(
      coerceNotifyPrefs({ blocked: "yes", done: 1, updates: 0, copilotSubtitle: "no" }),
    ).toEqual(DEFAULT_NOTIFY_PREFS);
  });
});

describe("NotifyPrefsStore", () => {
  test("defaults to blocked-on / done-on when nothing is saved", async () => {
    const store = new NotifyPrefsStore(await tempCfg());
    await store.load();
    expect(store.current()).toEqual(DEFAULT_NOTIFY_PREFS);
  });

  test("isNotifiable follows the current prefs; other statuses are never notifiable", async () => {
    const store = new NotifyPrefsStore(await tempCfg());
    await store.load();
    expect(store.isNotifiable("blocked")).toBe(true);
    expect(store.isNotifiable("done")).toBe(true);
    expect(store.isNotifiable("working")).toBe(false);
    expect(store.isNotifiable("idle")).toBe(false);
    expect(store.isNotifiable("stalled")).toBe(true);
    await store.set({ done: false });
    expect(store.isNotifiable("done")).toBe(false);
  });

  test("done never set takes the new default; an explicit off is kept", () => {
    expect(coerceNotifyPrefs({ blocked: true }).done).toBe(true);
    expect(coerceNotifyPrefs({ done: false }).done).toBe(false);
  });

  test("set merges a partial patch, persists, and returns the updated prefs", async () => {
    const cfg = await tempCfg();
    const store = new NotifyPrefsStore(cfg);
    const updated = await store.set({ done: true, updates: false, copilotSubtitle: true });
    expect(updated).toEqual({ blocked: true, done: true, updates: false, copilotSubtitle: true, board: true, lots: true, lang: "en" });

    // Round-trips through disk: a fresh store reloads the same values (survives a restart).
    const reloaded = new NotifyPrefsStore(cfg);
    await reloaded.load();
    expect(reloaded.current()).toEqual({ blocked: true, done: true, updates: false, copilotSubtitle: true, board: true, lots: true, lang: "en" });
  });

  test("the app's language is kept, anything else falls back to English", () => {
    expect(coerceNotifyPrefs({ lang: "fr" }).lang).toBe("fr");
    expect(coerceNotifyPrefs({ lang: "de" }).lang).toBe("en");
  });

  test("current() returns a copy — callers can't mutate the store's state", async () => {
    const store = new NotifyPrefsStore(await tempCfg());
    await store.load();
    const snap = store.current();
    snap.blocked = false;
    expect(store.current()).toEqual(DEFAULT_NOTIFY_PREFS);
  });

  // Windows has no POSIX mode: the file inherits its directory ACL and stat reports 0o666.
  test.skipIf(process.platform === "win32")("persists with owner-only (0600) permissions", async () => {
    const cfg = await tempCfg();
    const store = new NotifyPrefsStore(cfg);
    await store.set({ blocked: false });
    const mode = (await stat(join(cfg.stateDir, "notify-prefs.json"))).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  test("a partial saved file fills the missing key from defaults", async () => {
    const cfg = await tempCfg();
    await writeFile(join(cfg.stateDir, "notify-prefs.json"), JSON.stringify({ blocked: false }));
    const store = new NotifyPrefsStore(cfg);
    await store.load();
    expect(store.current()).toEqual({ ...DEFAULT_NOTIFY_PREFS, blocked: false });
  });

  test("load tolerates a missing file (keeps defaults)", async () => {
    const store = new NotifyPrefsStore(await tempCfg());
    await store.load();
    expect(store.current()).toEqual(DEFAULT_NOTIFY_PREFS);
  });
});
