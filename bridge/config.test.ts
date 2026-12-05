import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";

import { defaultSocketPath, hcSocketPath, loadConfig, unreachableHerdrMessage } from "./config.ts";

// loadConfig is the deployment contract — env vars in, a resolved Config out. Pure (just reads
// process.env + homedir), so we drive it by mutating the environment and restoring it after.

const KEYS = [
  "HERDWISE_PORT",
  "HERDWISE_HOST",
  "HERDWISE_POLL_MS",
  "HERDWISE_POLL_IDLE_MS",
  "HERDWISE_NOTIFY_DELAY_MS",
  "HERDWISE_READ_LINES",
  "HERDWISE_TRANSCRIPT",
  "HERDWISE_TRANSCRIPT_ROOT",
  "HERDWISE_SUBMIT_KEYS",
  "HERDWISE_TRUSTED_USER",
  "HERDWISE_DEVICE_HEADER",
  "HERDWISE_DEVICE_ALLOWLIST",
  "HERDWISE_ALLOWED_ORIGINS",
  "HERDWISE_PUBLIC_HOSTS",
  "HERDWISE_VAPID_PUBLIC",
  "HERDWISE_VAPID_PRIVATE",
  "HERDWISE_VAPID_SUBJECT",
  "HERDWISE_STATE_DIR",
  "HERDWISE_MULTI_SESSION",
  "HERDWISE_SKIP_SERVE",
  "HERDR_SOCKET_PATH",
  "HERDR_PLUGIN_STATE_DIR",
  "HERDWISE_HERDR_DIAL",
  "HERDWISE_MUX",
  "HERDWISE_HC_SOCKET",
  "XDG_RUNTIME_DIR",
];

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = {};
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of KEYS) {
    const v = saved[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("loadConfig", () => {
  test("uses safe single-user defaults", () => {
    const cfg = loadConfig();
    expect(cfg.port).toBe(8788);
    expect(cfg.host).toBe("127.0.0.1");
    expect(cfg.pollMs).toBe(1500);
    expect(cfg.pollIdleMs).toBe(12_000);
    expect(cfg.readLines).toBe(200);
    // Transcript history defaults ON — it's the only scrollback a Claude pane can ever have.
    expect(cfg.transcript).toBe(true);
    expect(cfg.transcriptRoot).toEndWith(join(".claude", "projects"));
    expect(cfg.submitKeys).toEqual(["Enter"]);
    expect(cfg.trustedUser).toBe("");
    expect(cfg.allowedOrigins).toEqual([]);
    expect(cfg.notifyDelayMs).toBe(30_000);
    // Host-header validation is opt-in (empty = off, legacy behaviour).
    expect(cfg.publicHosts).toEqual([]);
    // Per-device auth is off by default (empty header = feature disabled).
    expect(cfg.deviceHeader).toBe("");
    expect(cfg.deviceAllowlist).toEqual([]);
    // Multi-session support is on by default.
    expect(cfg.multiSession).toBe(true);
    // tailscale serve is used by default (reverse-proxy bypass is opt-in).
    expect(cfg.skipServe).toBe(false);
  });

  test("parses HERDWISE_MULTI_SESSION as a boolean toggle (default on)", () => {
    // Falsey spellings turn it off (pin to the primary session only).
    for (const off of ["off", "0", "false", "no", "OFF", " False "]) {
      process.env.HERDWISE_MULTI_SESSION = off;
      expect(loadConfig().multiSession).toBe(false);
    }
    // Truthy spellings keep it on.
    for (const on of ["on", "1", "true", "yes", "ON", " True "]) {
      process.env.HERDWISE_MULTI_SESSION = on;
      expect(loadConfig().multiSession).toBe(true);
    }
    // Garbage and empty fall back to the default (on).
    process.env.HERDWISE_MULTI_SESSION = "banana";
    expect(loadConfig().multiSession).toBe(true);
    process.env.HERDWISE_MULTI_SESSION = "";
    expect(loadConfig().multiSession).toBe(true);
  });

  test("parses HERDWISE_SKIP_SERVE as a boolean toggle (default off)", () => {
    // Truthy spellings turn it on (reverse-proxy mode; bypass tailscale serve).
    for (const on of ["on", "1", "true", "yes", "ON", " True "]) {
      process.env.HERDWISE_SKIP_SERVE = on;
      expect(loadConfig().skipServe).toBe(true);
    }
    // Falsey spellings keep it off (the default tailscale serve path).
    for (const off of ["off", "0", "false", "no", "OFF", " False "]) {
      process.env.HERDWISE_SKIP_SERVE = off;
      expect(loadConfig().skipServe).toBe(false);
    }
    // Garbage and empty fall back to the default (off).
    process.env.HERDWISE_SKIP_SERVE = "banana";
    expect(loadConfig().skipServe).toBe(false);
    process.env.HERDWISE_SKIP_SERVE = "";
    expect(loadConfig().skipServe).toBe(false);
  });

  test("parses HERDWISE_TRANSCRIPT as a boolean toggle (default ON)", () => {
    for (const off of ["off", "0", "false", "no", "OFF"]) {
      process.env.HERDWISE_TRANSCRIPT = off;
      expect(loadConfig().transcript).toBe(false);
    }
    for (const on of ["on", "1", "true", "yes"]) {
      process.env.HERDWISE_TRANSCRIPT = on;
      expect(loadConfig().transcript).toBe(true);
    }
    // Garbage falls back to the default — a typo must not silently remove the only scrollback a
    // Claude pane has.
    process.env.HERDWISE_TRANSCRIPT = "banana";
    expect(loadConfig().transcript).toBe(true);
  });

  test("HERDWISE_TRANSCRIPT_ROOT relocates the transcript root", () => {
    process.env.HERDWISE_TRANSCRIPT_ROOT = "/srv/claude/projects";
    expect(loadConfig().transcriptRoot).toBe("/srv/claude/projects");
  });

  test("reads the per-device auth header and allowlist", () => {
    process.env.HERDWISE_DEVICE_HEADER = "  X-Device-Id  ";
    process.env.HERDWISE_DEVICE_ALLOWLIST = " phone , laptop ,";
    const cfg = loadConfig();
    expect(cfg.deviceHeader).toBe("X-Device-Id");
    expect(cfg.deviceAllowlist).toEqual(["phone", "laptop"]);
  });

  test("parses integer env vars and falls back to the default on garbage", () => {
    process.env.HERDWISE_PORT = "9999";
    expect(loadConfig().port).toBe(9999);
    process.env.HERDWISE_PORT = "not-a-number";
    expect(loadConfig().port).toBe(8788);
  });

  test("rejects trailing-garbage integers (parseInt would have accepted '8080abc')", () => {
    process.env.HERDWISE_PORT = "8080abc";
    expect(loadConfig().port).toBe(8788);
    // Surrounding whitespace is still fine.
    process.env.HERDWISE_READ_LINES = "  120  ";
    expect(loadConfig().readLines).toBe(120);
  });

  test("clamps out-of-range integers back to the default", () => {
    process.env.HERDWISE_PORT = "0";
    expect(loadConfig().port).toBe(8788);
    process.env.HERDWISE_PORT = "70000";
    expect(loadConfig().port).toBe(8788);
    process.env.HERDWISE_POLL_MS = "100"; // below the 250 floor
    expect(loadConfig().pollMs).toBe(1500);
    process.env.HERDWISE_POLL_IDLE_MS = "500"; // below the 1000 floor
    expect(loadConfig().pollIdleMs).toBe(12_000);
    process.env.HERDWISE_NOTIFY_DELAY_MS = "-5"; // below the 0 floor
    expect(loadConfig().notifyDelayMs).toBe(30_000);
  });

  test("accepts an in-range integer and a zero notify delay", () => {
    process.env.HERDWISE_POLL_MS = "250";
    expect(loadConfig().pollMs).toBe(250);
    process.env.HERDWISE_POLL_IDLE_MS = "30000";
    expect(loadConfig().pollIdleMs).toBe(30_000);
    process.env.HERDWISE_NOTIFY_DELAY_MS = "0";
    expect(loadConfig().notifyDelayMs).toBe(0);
  });

  test("reads the public-hosts allowlist, trimming and dropping blanks", () => {
    process.env.HERDWISE_PUBLIC_HOSTS = " collie.example.ts.net , collie.example.com:8443 ,";
    expect(loadConfig().publicHosts).toEqual([
      "collie.example.ts.net",
      "collie.example.com:8443",
    ]);
  });

  test("splits comma lists, trimming whitespace and dropping blanks", () => {
    process.env.HERDWISE_SUBMIT_KEYS = " ctrl+a , Enter ,";
    expect(loadConfig().submitKeys).toEqual(["ctrl+a", "Enter"]);
    process.env.HERDWISE_ALLOWED_ORIGINS = "https://a.example.com, https://b.example.com";
    expect(loadConfig().allowedOrigins).toEqual(["https://a.example.com", "https://b.example.com"]);
  });

  test("falls back to [Enter] when HERDWISE_SUBMIT_KEYS is empty", () => {
    process.env.HERDWISE_SUBMIT_KEYS = "";
    expect(loadConfig().submitKeys).toEqual(["Enter"]);
  });

  test("honours an explicit trusted user and host override", () => {
    process.env.HERDWISE_TRUSTED_USER = "me@example.com";
    process.env.HERDWISE_HOST = "0.0.0.0";
    const cfg = loadConfig();
    expect(cfg.trustedUser).toBe("me@example.com");
    expect(cfg.host).toBe("0.0.0.0");
  });

  test("dial mode defaults to auto and accepts a forced dialer", () => {
    expect(loadConfig().dialMode).toBe("auto");
    process.env.HERDWISE_HERDR_DIAL = "net";
    expect(loadConfig().dialMode).toBe("net");
    process.env.HERDWISE_HERDR_DIAL = "BUN"; // case-insensitive
    expect(loadConfig().dialMode).toBe("bun");
  });

  test("an unrecognised dial mode falls back to auto rather than dialling nothing", () => {
    process.env.HERDWISE_HERDR_DIAL = "carrier-pigeon";
    expect(loadConfig().dialMode).toBe("auto");
  });

  test("the mux defaults to auto (hc while it answers), and an unknown engine falls back to it", () => {
    expect(loadConfig().mux).toBe("auto");
    process.env.HERDWISE_MUX = "tmux";
    expect(loadConfig().mux).toBe("auto");
    process.env.HERDWISE_MUX = "herdr09";
    expect(loadConfig().mux).toBe("herdr09");
  });

  test("mux=hc only picks where new panes launch: socketPath stays herdr 0.9's, hc has its own", () => {
    process.env.HERDWISE_MUX = "hc";
    process.env.HERDR_SOCKET_PATH = "/x/herdr.sock";
    process.env.XDG_RUNTIME_DIR = "/run/user/7";
    const cfg = loadConfig();
    expect(cfg.mux).toBe("hc");
    expect(cfg.socketPath).toBe("/x/herdr.sock");
    // The XDG case, asked as Linux: on win32 the platform default is the named pipe just below.
    expect(hcSocketPath(process.env, "linux")).toBe(join("/run/user/7", "herdr-core", "default.sock"));
    expect(hcSocketPath({ USERNAME: "steph" }, "win32")).toBe("\\\\.\\pipe\\herdr-core-steph-default.sock");
    process.env.HERDWISE_HC_SOCKET = "/y/hc.sock";
    expect(hcSocketPath()).toBe("/y/hc.sock");
  });
});

// Pure — both platform branches are testable from any host (expectations use join() so the
// host's separator never leaks into the assertion).
describe("defaultSocketPath", () => {
  test("unix default lives under ~/.config/herdr", () => {
    expect(defaultSocketPath("linux", {}, "/home/u")).toBe(join("/home/u", ".config", "herdr", "herdr.sock"));
    expect(defaultSocketPath("darwin", {}, "/Users/u")).toBe(join("/Users/u", ".config", "herdr", "herdr.sock"));
  });

  test("win32 default honours APPDATA", () => {
    expect(defaultSocketPath("win32", { APPDATA: "C:\\Users\\u\\AppData\\Roaming" }, "C:\\Users\\u")).toBe(
      join("C:\\Users\\u\\AppData\\Roaming", "herdr", "herdr.sock"),
    );
  });

  test("win32 falls back to <home>/AppData/Roaming when APPDATA is unset", () => {
    expect(defaultSocketPath("win32", {}, "C:\\Users\\u")).toBe(
      join("C:\\Users\\u", "AppData", "Roaming", "herdr", "herdr.sock"),
    );
  });
});

test("the startup warning names the herdr-core socket it probed and how to start it", () => {
  const msg = unreachableHerdrMessage("/run/user/7/herdr-core/default.sock", "/home/u/.config/herdr/herdr.sock");
  expect(msg).toContain("herdr-core at /run/user/7/herdr-core/default.sock");
  expect(msg).toContain("hc server start");
  expect(msg).toContain("herdr 0.9 at /home/u/.config/herdr/herdr.sock");
});
