import { MuxUnsupported } from "./mux/mux.ts";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  BUILD_HEADER,
  cacheControlFor,
  checkAccess,
  deviceAuth,
  guard,
  historyParams,
  isHostAllowed,
  normalizeTabLabel,
  paneReadResponse,
  parseNotifyPrefsPatch,
  resolveStaticPath,
  sendReplySteps,
  NO_TYPE_WITHOUT_ENTER,
  startupWarnings,
  withBuildHeader,
  type ReplySender,
  isPaneGone,
} from "./server.ts";
import type { Config } from "./config.ts";
import { DEFAULT_NOTIFY_PREFS } from "./notify-prefs.ts";
import type { PaneRead } from "./mux/mux.ts";

// checkAccess is the API security gate (same-origin/CSRF + optional Tailscale identity). A
// regression here silently opens remote shell access, so it gets the most direct coverage.

function req(headers: Record<string, string>): Request {
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return {
    headers: { get: (name: string) => lower[name.toLowerCase()] ?? null },
  } as unknown as Request;
}

function cfg(overrides: Partial<Config> = {}): Config {
  return {
    socketPath: "/tmp/herdr.sock",
    port: 8787,
    host: "127.0.0.1",
    pollMs: 1500,
    pollIdleMs: 12_000,
    notifyDelayMs: 30_000,
    readLines: 200,
    transcript: true,
    transcriptRoot: "/tmp/claude-projects",
    submitKeys: ["Enter"],
    trustedUser: "",
    deviceHeader: "",
    deviceAllowlist: [],
    allowedOrigins: [],
    // The hosts these tests address: an unknown Host is refused by default (S1).
    publicHosts: ["collie.example.ts.net", "h", "anything"],
    anyHost: false,
    vapidPublic: "",
    vapidPrivate: "",
    vapidSubject: "mailto:admin@example.com",
    stateDir: "/tmp/state",
    multiSession: true,
    skipServe: false,
    boardAgentKind: "claude",
    boardMaxAgents: 3,
    boardBranchPrefix: "board/",
    boardHandoffPct: 70,
    boardCtxWindow: 200_000,
    boardOpenCodeDb: "/tmp/opencode.db",
    boardModelsDev: false,
    boardCopilot: false,
    boardCopilotKind: "",
    helpModel: "sonnet",
    boardCopilotClear: "",
    boardCopilotWorkspace: "board",
    boardRepoRoots: [],
    adapterPaths: [],
    ...overrides,
  };
}

describe("checkAccess — same-origin / CSRF gate", () => {
  test("allows a request with no Origin header (same-origin GET)", () => {
    expect(checkAccess(req({ host: "collie.example.ts.net" }), cfg())).toEqual({ ok: true });
  });

  test("allows when the Origin host equals the Host header", () => {
    const r = checkAccess(
      req({ origin: "https://collie.example.ts.net", host: "collie.example.ts.net" }),
      cfg(),
    );
    expect(r).toEqual({ ok: true });
  });

  test("rejects a genuine cross-origin request", () => {
    const r = checkAccess(
      req({ origin: "https://evil.example.com", host: "collie.example.ts.net" }),
      cfg(),
    );
    expect(r).toEqual({ ok: false, reason: "cross-origin rejected" });
  });

  test("allows a loopback origin on the bridge's own port", () => {
    expect(
      checkAccess(req({ origin: "http://localhost:8787", host: "collie.example.ts.net" }), cfg()),
    ).toEqual({ ok: true });
    expect(checkAccess(req({ origin: "http://127.0.0.1:8787", host: "anything" }), cfg())).toEqual({
      ok: true,
    });
  });

  test("rejects a loopback origin on another port (a local dev server, a trap page)", () => {
    const post = (origin: string) =>
      checkAccess({ ...req({ origin, host: "127.0.0.1:8787" }), method: "POST" } as unknown as Request, cfg(), "write");
    expect(post("http://127.0.0.1:5173")).toEqual({ ok: false, reason: "cross-origin rejected" });
    expect(post("http://localhost:3000")).toEqual({ ok: false, reason: "cross-origin rejected" });
    expect(post("http://[::1]:8788")).toEqual({ ok: false, reason: "cross-origin rejected" });
    expect(post("http://localhost")).toEqual({ ok: false, reason: "cross-origin rejected" });
  });

  test("allows a loopback origin on another port when listed in allowedOrigins", () => {
    const c = cfg({ allowedOrigins: ["http://localhost:5173"] });
    expect(checkAccess(req({ origin: "http://localhost:5173", host: "127.0.0.1:8787" }), c, "write")).toEqual({
      ok: true,
    });
  });

  test("a local agent's write with no Origin (curl, MCP's x-collie-pane) is unchanged", () => {
    const r = { ...req({ host: "127.0.0.1:8787", "x-collie-pane": "w1:p1" }), method: "POST" } as unknown as Request;
    expect(checkAccess(r, cfg(), "write")).toEqual({ ok: true });
  });

  test("allows an explicitly-configured extra origin (COLLIE_BOARD_ALLOWED_ORIGINS)", () => {
    const c = cfg({ allowedOrigins: ["https://collie.example.com"] });
    const r = checkAccess(
      req({ origin: "https://collie.example.com", host: "collie.example.ts.net" }),
      c,
    );
    expect(r).toEqual({ ok: true });
  });

  test("rejects an unparseable Origin", () => {
    expect(checkAccess(req({ origin: "notaurl", host: "h" }), cfg())).toEqual({
      ok: false,
      reason: "bad origin",
    });
  });
});

describe("checkAccess — Tailscale identity gate", () => {
  test("with no trusted user, any identity (or none) passes", () => {
    expect(checkAccess(req({ host: "h" }), cfg())).toEqual({ ok: true });
    expect(
      checkAccess(req({ host: "h", "tailscale-user-login": "anyone@example.com" }), cfg()),
    ).toEqual({ ok: true });
  });

  test("with a trusted user set, a matching login passes", () => {
    const c = cfg({ trustedUser: "me@example.com" });
    expect(
      checkAccess(req({ host: "h", "tailscale-user-login": "me@example.com" }), c),
    ).toEqual({ ok: true });
  });

  test("with a trusted user set, a mismatching login is rejected", () => {
    const c = cfg({ trustedUser: "me@example.com" });
    expect(
      checkAccess(req({ host: "h", "tailscale-user-login": "intruder@example.com" }), c),
    ).toEqual({ ok: false, reason: "identity not trusted" });
  });

  test("with a trusted user set, a missing header is refused on a non-loopback Host", () => {
    // A tagged or shared node may reach `tailscale serve` without the identity header (S4).
    const c = cfg({ trustedUser: "me@example.com" });
    expect(checkAccess(req({ host: "h" }), c)).toEqual({ ok: false, reason: "identity not trusted" });
  });

  test("with a trusted user set, a missing header still passes on loopback (local agents)", () => {
    const c = cfg({ trustedUser: "me@example.com" });
    expect(checkAccess(req({ host: "127.0.0.1:8787" }), c, "write")).toEqual({ ok: true });
  });

  test("under skipServe the trusted user stays inert (no tailscale to inject the header)", () => {
    const c = cfg({ trustedUser: "me@example.com", skipServe: true });
    expect(checkAccess(req({ host: "h" }), c)).toEqual({ ok: true });
  });
});

describe("checkAccess — Host-header validation (COLLIE_BOARD_PUBLIC_HOSTS)", () => {
  const c = cfg({ publicHosts: ["collie.example.ts.net"] });

  test("DNS-rebinding: Origin==Host==evil host is rejected once publicHosts is set", () => {
    expect(
      checkAccess(req({ origin: "http://evil.example.com", host: "evil.example.com" }), c),
    ).toEqual({ ok: false, reason: "host not allowed" });
    // Fails closed even for a write with a matching evil Origin.
    expect(
      checkAccess(req({ origin: "http://evil.example.com", host: "evil.example.com" }), c, "write"),
    ).toEqual({ ok: false, reason: "host not allowed" });
  });

  test("a legit MagicDNS host with a matching Origin passes", () => {
    expect(
      checkAccess(
        req({ origin: "https://collie.example.ts.net", host: "collie.example.ts.net" }),
        c,
      ),
    ).toEqual({ ok: true });
  });

  test("loopback Host always passes even with publicHosts set (read and write)", () => {
    expect(checkAccess(req({ host: "127.0.0.1:8787" }), c)).toEqual({ ok: true });
    expect(checkAccess(req({ host: "localhost:8787" }), c, "write")).toEqual({ ok: true });
  });

  test("a Host derived from an allowed origin passes", () => {
    const c2 = cfg({
      publicHosts: ["collie.example.ts.net"],
      allowedOrigins: ["https://collie.example.com"],
    });
    expect(
      checkAccess(req({ origin: "https://collie.example.com", host: "collie.example.com" }), c2),
    ).toEqual({ ok: true });
  });

  test("empty publicHosts: an unknown Host is refused by default, loopback still passes", () => {
    const c0 = cfg({ publicHosts: [] });
    expect(
      checkAccess(req({ origin: "https://evil.example.com", host: "evil.example.com" }), c0),
    ).toEqual({ ok: false, reason: "host not allowed" });
    expect(checkAccess(req({ host: "127.0.0.1:8787" }), c0, "write")).toEqual({ ok: true });
  });

  test("anyHost turns the refusal off (the opt-out, not an opt-in)", () => {
    expect(
      checkAccess(
        req({ origin: "https://evil.example.com", host: "evil.example.com" }),
        cfg({ publicHosts: [], anyHost: true }),
      ),
    ).toEqual({ ok: true });
  });
});

describe("checkAccess — Origin required for writes", () => {
  test("write with no Origin from a non-loopback Host is rejected", () => {
    expect(checkAccess(req({ host: "collie.example.ts.net" }), cfg(), "write")).toEqual({
      ok: false,
      reason: "origin required",
    });
  });

  test("write with no Origin from loopback is allowed (curl on the host)", () => {
    expect(checkAccess(req({ host: "127.0.0.1:8787" }), cfg(), "write")).toEqual({ ok: true });
  });

  test("read with no Origin from a non-loopback Host still passes (the snapshot poll)", () => {
    expect(checkAccess(req({ host: "collie.example.ts.net" }), cfg(), "read")).toEqual({ ok: true });
  });

  test("write WITH a matching Origin passes (normal browser POST)", () => {
    expect(
      checkAccess(
        req({ origin: "https://collie.example.ts.net", host: "collie.example.ts.net" }),
        cfg(),
        "write",
      ),
    ).toEqual({ ok: true });
  });

  test("GET at write level with no Origin from a non-loopback Host still passes (the backup export)", () => {
    const getReq = { ...req({ host: "collie.example.ts.net" }), method: "GET" } as unknown as Request;
    expect(checkAccess(getReq, cfg(), "write")).toEqual({ ok: true });
  });
});

describe("isHostAllowed", () => {
  test("loopback forms are always allowed", () => {
    const c = cfg({ publicHosts: ["a.ts.net"] });
    expect(isHostAllowed("127.0.0.1:8787", c)).toBe(true);
    expect(isHostAllowed("localhost", c)).toBe(true);
    expect(isHostAllowed("[::1]:8787", c)).toBe(true);
  });

  test("configured public host and allowed-origin host pass; anything else fails", () => {
    const c = cfg({ publicHosts: ["a.ts.net"], allowedOrigins: ["https://b.example.com"] });
    expect(isHostAllowed("a.ts.net", c)).toBe(true);
    expect(isHostAllowed("b.example.com", c)).toBe(true);
    expect(isHostAllowed("evil.com", c)).toBe(false);
    expect(isHostAllowed("", c)).toBe(false);
  });
});

describe("resolveStaticPath — static path traversal guard", () => {
  const WEB = join("/srv/collie/web/dist"); // the native form, as WEB_DIR is

  test("resolves a normal file under the web dir", () => {
    expect(resolveStaticPath("/assets/app.js", WEB)).toEqual({
      rel: "assets/app.js",
      full: join(WEB, "assets", "app.js"),
    });
  });

  test("maps / to index.html", () => {
    expect(resolveStaticPath("/", WEB)).toEqual({
      rel: "index.html",
      full: join(WEB, "index.html"),
    });
  });

  test("rejects a .. traversal attempt", () => {
    expect(resolveStaticPath("/../../etc/passwd", WEB)).toBeNull();
  });

  test("rejects a sibling dir that merely shares the prefix (web/dist-x)", () => {
    // normalize(join(WEB, "../dist-x/evil.js")) === "/srv/collie/web/dist-x/evil.js" — a bare
    // startsWith(WEB) would accept it; the `+ sep` boundary is what rejects it.
    expect(resolveStaticPath("/../dist-x/evil.js", WEB)).toBeNull();
  });
});

describe("sendReplySteps — two-step send & partial-failure clarity", () => {
  // A fake client that records calls and can be told to fail either step.
  class FakeClient implements ReplySender {
    readonly calls: string[] = [];
    constructor(private readonly failOn?: "text" | "keys") {}
    sendPaneText(_paneId: string, _text: string): Promise<void> {
      this.calls.push("text");
      return this.failOn === "text" ? Promise.reject(new Error("text rejected")) : Promise.resolve();
    }
    sendPaneKeys(_paneId: string, _keys: string[]): Promise<void> {
      this.calls.push("keys");
      return this.failOn === "keys" ? Promise.reject(new Error("keys rejected")) : Promise.resolve();
    }
  }

  const noSleep = async () => {};

  test("an engine with a one-call paste+Enter (hc) takes the unframed line, forced or not", async () => {
    const lines: [string, boolean][] = [];
    const client = Object.assign(new FakeClient(), {
      sendPaneLine: async (_p: string, text: string, force: boolean) => void lines.push([text, force]),
    });
    const out = await sendReplySteps(client, "p1", "framed", true, ["Enter"], noSleep, { text: "raw", force: true });
    expect(out).toEqual({ ok: true, textDelivered: true });
    expect(lines).toEqual([["raw", true]]);
    expect(client.calls).toEqual([]);
  });

  // hc as the bridge sees it: a paste that comes with Enter, named keys, and no bare typing.
  const hcClient = () => {
    const lines: [string, boolean][] = [];
    const client = Object.assign(new FakeClient(), {
      sendPaneText: () => Promise.reject(new MuxUnsupported("hc", "sendPaneText")),
      sendPaneLine: async (_p: string, text: string, force: boolean) => void lines.push([text, force]),
    });
    return { client, lines };
  };

  test("a shell prefix is typed alone first, then the line goes as before", async () => {
    const order: string[] = [];
    const client = Object.assign(new FakeClient(), {
      typePaneText: async (_p: string, text: string) => void order.push(`type ${text}`),
      sendPaneLine: async (_p: string, text: string) => void order.push(`line ${text}`),
    });
    const out = await sendReplySteps(client, "t1", "pwd", true, ["Enter"], noSleep, { text: "pwd", force: false }, "!");
    expect(out).toEqual({ ok: true, textDelivered: true });
    expect(order).toEqual(["type !", "line pwd"]);
  });

  test("herdr (no typePaneText): the prefix is its own sendPaneText, before the text", async () => {
    const client = new FakeClient();
    await sendReplySteps(client, "p1", "pwd", true, ["Enter"], noSleep, undefined, "!");
    expect(client.calls).toEqual(["text", "text", "keys"]);
  });

  test("hc, submit with a line: one paste+Enter, nothing else", async () => {
    const { client, lines } = hcClient();
    const out = await sendReplySteps(client, "t1", "framed", true, ["Enter"], noSleep, { text: "raw", force: false });
    expect(out).toEqual({ ok: true, textDelivered: true });
    expect(lines).toEqual([["raw", false]]);
    expect(client.calls).toEqual([]);
  });

  test("hc, submit without a line: refused in plain words, never « sendPaneText is not supported »", async () => {
    const { client, lines } = hcClient();
    const out = await sendReplySteps(client, "t1", "hello", true, ["Enter"], noSleep);
    expect(out).toEqual({ ok: false, textDelivered: false, error: NO_TYPE_WITHOUT_ENTER });
    expect(lines).toEqual([]);
    expect(client.calls).toEqual([]); // no stray Enter
  });

  test("hc, submit-only (empty text): just the keys", async () => {
    const { client } = hcClient();
    const out = await sendReplySteps(client, "t1", "", true, ["Enter"], noSleep, { text: "", force: false });
    expect(out).toEqual({ ok: true, textDelivered: false });
    expect(client.calls).toEqual(["keys"]);
  });

  test("hc, no submit: refused in plain words, nothing typed", async () => {
    const { client, lines } = hcClient();
    const out = await sendReplySteps(client, "t1", "hello", false, ["Enter"], noSleep, { text: "hello", force: false });
    expect(out).toEqual({ ok: false, textDelivered: false, error: NO_TYPE_WITHOUT_ENTER });
    expect(lines).toEqual([]);
    expect(client.calls).toEqual([]);
  });

  test("an engine without it (herdr) falls back to text then keys", async () => {
    const client = Object.assign(new FakeClient(), {
      sendPaneLine: () => Promise.reject(new MuxUnsupported("herdr09", "sendPaneLine")),
    });
    const out = await sendReplySteps(client, "p1", "hello", true, ["Enter"], noSleep, { text: "hello", force: true });
    expect(out).toEqual({ ok: true, textDelivered: true });
    expect(client.calls).toEqual(["text", "keys"]);
  });

  test("types then submits on the happy path", async () => {
    const client = new FakeClient();
    const out = await sendReplySteps(client, "p1", "hello", true, ["Enter"], noSleep);
    expect(out).toEqual({ ok: true, textDelivered: true });
    expect(client.calls).toEqual(["text", "keys"]);
  });

  test("text lands but submit fails → distinguishable error + textDelivered:true (don't resend)", async () => {
    const client = new FakeClient("keys");
    const out = await sendReplySteps(client, "p1", "hello", true, ["Enter"], noSleep);
    expect(out).toEqual({
      ok: false,
      textDelivered: true,
      error: "typed into the pane but not submitted — check the pane before resending",
    });
    expect(client.calls).toEqual(["text", "keys"]);
  });

  test("text step fails → nothing delivered, surfaces Herdr's message (safe to resend)", async () => {
    const client = new FakeClient("text");
    const out = await sendReplySteps(client, "p1", "hello", true, ["Enter"], noSleep);
    expect(out).toEqual({ ok: false, textDelivered: false, error: "text rejected" });
    expect(client.calls).toEqual(["text"]); // never reached the keys step
  });

  test("submit-only (empty text) failure is a plain failure, not the partial-delivery message", async () => {
    const client = new FakeClient("keys");
    const out = await sendReplySteps(client, "p1", "", true, ["Enter"], noSleep);
    expect(out).toEqual({ ok: false, textDelivered: false, error: "keys rejected" });
    expect(client.calls).toEqual(["keys"]); // no text typed
  });

  test("no-submit reply just types the text", async () => {
    const client = new FakeClient();
    const out = await sendReplySteps(client, "p1", "hello", false, ["Enter"], noSleep);
    expect(out).toEqual({ ok: true, textDelivered: true });
    expect(client.calls).toEqual(["text"]);
  });
});

describe("paneReadResponse — pane read → REST body", () => {
  test("a key on the screen leaves masked: the mirror and the reading mode read this body", () => {
    const key = ["ghp_", "placeholder0000000000000000000000"].join("");
    const body = paneReadResponse("w1:p1", { text: `\u001b[32m${key}\u001b[0m`, truncated: false, revision: 1 } as never);
    expect(body.text).not.toContain(key);
    expect(body.text).toContain("ghp_•");
  });

  test("passes text, truncated, and the monotonic revision through", () => {
    const read: PaneRead = { pane_id: "w1:p1", text: "hello", truncated: true, revision: 42 };
    expect(paneReadResponse("w1:p1", read)).toEqual({
      paneId: "w1:p1",
      text: "hello",
      truncated: true,
      revision: 42,
    });
  });

  test("carries a zero revision unchanged (fresh pane) rather than dropping the field", () => {
    const read: PaneRead = { pane_id: "w2:p1", text: "", truncated: false, revision: 0 };
    expect(paneReadResponse("w2:p1", read)).toEqual({
      paneId: "w2:p1",
      text: "",
      truncated: false,
      revision: 0,
    });
  });
});

describe("parseNotifyPrefsPatch — /api/notifications/prefs body validation", () => {
  test("accepts a partial patch of known boolean keys", () => {
    expect(parseNotifyPrefsPatch({ blocked: false, copilotSubtitle: true })).toEqual({
      blocked: false,
      copilotSubtitle: true,
    });
  });

  test("an empty patch is valid — a no-op that echoes current prefs", () => {
    expect(parseNotifyPrefsPatch({})).toEqual({});
  });

  test("drops unknown keys silently", () => {
    expect(parseNotifyPrefsPatch({ blocked: true, bogus: true })).toEqual({ blocked: true });
  });

  test("every preference that exists is writable — the switch and the validator cannot drift", () => {
    // This validator used to carry its own list of keys, and a preference added elsewhere was simply
    // not in it: the switch posted, the patch came back empty, and the toggle snapped back on. The
    // keys come from DEFAULT_NOTIFY_PREFS now, so the only way to fail this is to delete a default.
    const all = Object.fromEntries(Object.keys(DEFAULT_NOTIFY_PREFS).map((k) => [k, k === "lang" ? "fr" : false]));
    expect(parseNotifyPrefsPatch(all)).toEqual(all);
  });

  test("rejects a non-boolean value for a known key", () => {
    expect(parseNotifyPrefsPatch({ copilotSubtitle: "yes" })).toBeNull();
  });

  test("rejects a language the app does not speak", () => {
    expect(parseNotifyPrefsPatch({ lang: "de" })).toBeNull();
  });

  test("rejects a non-object body", () => {
    expect(parseNotifyPrefsPatch(null)).toBeNull();
    expect(parseNotifyPrefsPatch("blocked")).toBeNull();
  });
});

describe("historyParams — transcript paging params", () => {
  const params = (qs: string) => historyParams(new URL(`http://x/api/pane/w1:p1/history${qs}`));

  test("no params means the newest page at the default size", () => {
    expect(params("")).toEqual({ limit: 200 });
  });

  test("an explicit limit is honoured", () => {
    expect(params("?limit=10")).toEqual({ limit: 10 });
  });

  // "Show entire history" asks for the whole conversation, so the ceiling is a safety net against a
  // pathological log rather than a paging window.
  test("an absurd limit is clamped to the safety ceiling", () => {
    expect(params("?limit=99999")).toEqual({ limit: 5000 });
  });

  test.each([["zero", "?limit=0"], ["negative", "?limit=-5"], ["garbage", "?limit=abc"]])(
    "a %s limit falls back to the default",
    (_label, qs) => {
      expect(params(qs).limit).toBe(200);
    },
  );

  test("a cursor is carried through as an opaque string", () => {
    expect(params("?before=abc-123")).toEqual({ limit: 200, before: "abc-123" });
  });

  test("an absurdly long cursor is dropped rather than carried", () => {
    expect(params(`?before=${"x".repeat(500)}`)).toEqual({ limit: 200 });
  });

  test("an empty cursor is omitted, not passed as an empty match", () => {
    expect(params("?before=")).toEqual({ limit: 200 });
  });

  test("the forward cursor is carried the same way", () => {
    expect(params("?after=abc-123")).toEqual({ limit: 200, after: "abc-123" });
    expect(params(`?after=${"x".repeat(500)}`)).toEqual({ limit: 200 });
  });

  // A follower must never be paged backwards by a stale `before` it happens to still carry.
  test("after wins over before when both are sent", () => {
    expect(params("?before=old&after=new")).toEqual({ limit: 200, after: "new" });
  });
});

describe("deviceAuth — per-device authorisation", () => {
  const HDR = "x-device-id";

  test("feature off: not enforced, fully authorised regardless of any header", () => {
    expect(deviceAuth(req({ host: "h" }), cfg())).toEqual({
      enforced: false,
      device: null,
      authorized: true,
    });
    // A stray header value is ignored entirely when the feature is off.
    expect(deviceAuth(req({ host: "h", "x-device-id": "phone" }), cfg())).toEqual({
      enforced: false,
      device: null,
      authorized: true,
    });
  });

  test("feature on, header absent: refused", () => {
    const c = cfg({ deviceHeader: HDR, deviceAllowlist: ["phone"] });
    expect(deviceAuth(req({ host: "h" }), c)).toEqual({
      enforced: true,
      device: null,
      authorized: false,
    });
    // A blank/whitespace header value is treated as absent, not as a device named "".
    expect(deviceAuth(req({ host: "h", "x-device-id": "  " }), c)).toEqual({
      enforced: true,
      device: null,
      authorized: false,
    });
  });

  // The absent-header case has no loopback exemption, and a loopback-looking Host must not create
  // one by the back door: Host is set by the caller and rewritten by the proxy, so it attests
  // nothing. This pins that no future "but it came from localhost" shortcut sneaks in here.
  test("feature on, header absent: a loopback Host does not buy an exemption", () => {
    const c = cfg({ deviceHeader: HDR, deviceAllowlist: ["phone"] });
    for (const host of ["127.0.0.1", "127.0.0.1:8787", "localhost", "[::1]:8787"]) {
      expect(deviceAuth(req({ host }), c).authorized).toBe(false);
    }
  });
});

// deviceAuth being right in isolation proves nothing if the wiring in guard() regresses, and that
// wiring is where the whole gate lives: it consults deviceAuth for "write" and deliberately not for
// "read". Both halves are asserted here, so neither the gate nor the read-only scope can drift
// silently. The write cases carry a matching Origin so checkAccess passes and the device decision is
// the only thing under test.
describe("guard applies the device gate to writes only", () => {
  const HDR = "x-device-id";
  const c = cfg({ deviceHeader: HDR, deviceAllowlist: ["phone"] });
  const write = (headers: Record<string, string>) =>
    guard(req({ host: "collie.example.ts.net", origin: "https://collie.example.ts.net", ...headers }), c, "write");
  const read = (headers: Record<string, string>) =>
    guard(req({ host: "collie.example.ts.net", ...headers }), c, "read");

  test("write with no device header is refused with 403", () => {
    const denied = write({});
    expect(denied).not.toBeNull();
    expect(denied!.status).toBe(403);
  });

  test("write with a non-allowlisted device is refused with 403", () => {
    const denied = write({ "x-device-id": "intruder" });
    expect(denied).not.toBeNull();
    expect(denied!.status).toBe(403);
  });

  test("write with an allowlisted device proceeds", () => {
    expect(write({ "x-device-id": "phone" })).toBeNull();
  });

  // The scope of the gate, stated as a test rather than only in prose: a header-less caller keeps
  // READ access (it is read-only, not rejected outright). If someone later tightens this, it should
  // be a deliberate change with this test updated, not an accident.
  test("read with no device header still proceeds (read-only, not rejected)", () => {
    expect(read({})).toBeNull();
    expect(read({ "x-device-id": "intruder" })).toBeNull();
  });

  test("with the feature off, a write with no device header proceeds", () => {
    expect(guard(req({ host: "127.0.0.1:8787" }), cfg(), "write")).toBeNull();
  });

  test("feature on, allowlisted device: authorised and attributed (header is trimmed)", () => {
    const c = cfg({ deviceHeader: HDR, deviceAllowlist: ["phone", "laptop"] });
    expect(deviceAuth(req({ host: "h", "x-device-id": " phone " }), c)).toEqual({
      enforced: true,
      device: "phone",
      authorized: true,
    });
  });

  test("feature on, non-allowlisted device: read-only (attributed but not authorised)", () => {
    const c = cfg({ deviceHeader: HDR, deviceAllowlist: ["phone"] });
    expect(deviceAuth(req({ host: "h", "x-device-id": "intruder" }), c)).toEqual({
      enforced: true,
      device: "intruder",
      authorized: false,
    });
  });

  test("the 'unknown' sentinel is never authorised, even if it appears in the allowlist", () => {
    const c = cfg({ deviceHeader: HDR, deviceAllowlist: ["unknown"] });
    expect(deviceAuth(req({ host: "h", "x-device-id": "unknown" }), c)).toEqual({
      enforced: true,
      device: "unknown",
      authorized: false,
    });
  });

  test("feature on with an empty allowlist: every header-carrying device is read-only (fail-closed)", () => {
    const c = cfg({ deviceHeader: HDR, deviceAllowlist: [] });
    expect(deviceAuth(req({ host: "h", "x-device-id": "phone" }), c)).toEqual({
      enforced: true,
      device: "phone",
      authorized: false,
    });
  });
});

describe("startupWarnings — security-posture nags", () => {
  const has = (ws: string[], needle: string) => ws.some((w) => w.includes(needle));

  test("skipServe + trustedUser: warns the identity gate is inert and points at the device header", () => {
    const ws = startupWarnings(cfg({ skipServe: true, trustedUser: "me@example.com" }));
    expect(has(ws, "COLLIE_BOARD_TRUSTED_USER has no effect")).toBe(true);
    expect(has(ws, "COLLIE_BOARD_DEVICE_HEADER")).toBe(true);
    expect(has(ws, "Variant C")).toBe(true);
    // The Variant-A empty-trustedUser nag must NOT also fire (it's meaningless behind a proxy).
    expect(has(ws, "any tailnet device/user")).toBe(false);
  });

  test("skipServe + empty trustedUser: no empty-trustedUser warning at all", () => {
    const ws = startupWarnings(cfg({ skipServe: true, trustedUser: "" }));
    expect(has(ws, "COLLIE_BOARD_TRUSTED_USER")).toBe(false);
  });

  test("no skipServe + empty trustedUser: the existing Variant-A warning still fires", () => {
    const ws = startupWarnings(cfg({ skipServe: false, trustedUser: "" }));
    expect(has(ws, "COLLIE_BOARD_TRUSTED_USER is empty")).toBe(true);
    expect(has(ws, "Variant A")).toBe(true);
  });

  test("no skipServe + trustedUser set: no identity warning (correctly configured)", () => {
    const ws = startupWarnings(cfg({ skipServe: false, trustedUser: "me@example.com" }));
    expect(has(ws, "COLLIE_BOARD_TRUSTED_USER")).toBe(false);
  });

  test("anyHost: the Host-validation warning fires", () => {
    const ws = startupWarnings(cfg({ anyHost: true }));
    expect(has(ws, "COLLIE_BOARD_ANY_HOST")).toBe(true);
  });

  test("empty publicHosts outside loopback-only: a warning says remote hosts are refused", () => {
    expect(has(startupWarnings(cfg({ publicHosts: [] })), "COLLIE_BOARD_PUBLIC_HOSTS is empty")).toBe(true);
    expect(has(startupWarnings(cfg()), "COLLIE_BOARD_PUBLIC_HOSTS")).toBe(false);
  });
});

// A tab's label is a non-null, non-empty string (herdr rejects null and stores "" literally — no
// "clear" for a tab, unlike a pane). normalizeTabLabel is the gate that enforces that before the RPC.
describe("normalizeTabLabel", () => {
  test("accepts a non-empty string, trimming surrounding whitespace", () => {
    expect(normalizeTabLabel("deploy")).toEqual({ ok: true, label: "deploy" });
    expect(normalizeTabLabel("  deploy  ")).toEqual({ ok: true, label: "deploy" });
  });

  test("rejects a blank label (empty or whitespace-only) — a tab has no clear", () => {
    expect(normalizeTabLabel("")).toEqual({ ok: false, error: "label required" });
    expect(normalizeTabLabel("   ")).toEqual({ ok: false, error: "label required" });
  });

  test("rejects a non-string label (null / number / missing)", () => {
    expect(normalizeTabLabel(null)).toEqual({ ok: false, error: "bad label" });
    expect(normalizeTabLabel(42)).toEqual({ ok: false, error: "bad label" });
    expect(normalizeTabLabel(undefined)).toEqual({ ok: false, error: "bad label" });
  });
});

// The X-Collie-Build response header is what a no-service-worker client polls to notice a live
// rebuild (web/src/lib/server-build.ts). withBuildHeader is the pure attach helper; the handlers
// that call it (snapshot/pane) stay untested by convention (they need Bun.serve + the socket).
describe("withBuildHeader", () => {
  test("sets the build header to the given id and returns the same response", () => {
    const res = new Response("body");
    const out = withBuildHeader(res, "0.13.0+abc.123");
    expect(out).toBe(res);
    expect(out.headers.get(BUILD_HEADER)).toBe("0.13.0+abc.123");
    expect(BUILD_HEADER).toBe("x-collie-build");
  });

  test("overwrites any existing build header (last write wins)", () => {
    const res = new Response(null, { headers: { [BUILD_HEADER]: "old" } });
    withBuildHeader(res, "new");
    expect(res.headers.get(BUILD_HEADER)).toBe("new");
  });

  test("preserves a 304's empty body and status", async () => {
    const res = withBuildHeader(new Response(null, { status: 304 }), "id-1");
    expect(res.status).toBe(304);
    expect(res.headers.get(BUILD_HEADER)).toBe("id-1");
    expect(await res.text()).toBe("");
  });
});

// Cache-Control selection for served dist files. Hashed assets cache hard; every other (mutable)
// dist file — crucially sw.js, which shipped with NO Cache-Control before — must be no-cache so a
// browser or reverse proxy always revalidates it and can't wedge the update pipeline on a stale copy.
describe("cacheControlFor", () => {
  test("hashed assets under assets/ are immutable", () => {
    expect(cacheControlFor("assets/index-B7cWgJ3M.js")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(cacheControlFor("assets/index-abc.css")).toBe("public, max-age=31536000, immutable");
  });

  test("sw.js and every other mutable dist-root file are no-cache", () => {
    for (const rel of [
      "sw.js",
      "index.html",
      "manifest.webmanifest",
      "build-info.json",
      "favicon.svg",
      "favicon.ico",
      "apple-touch-icon.png",
    ]) {
      expect(cacheControlFor(rel)).toBe("no-cache");
    }
  });
});

// A herdr "pane_not_found" is not an upstream failure — herdr answered, and what it said is that the
// pane is gone. Served as 502 it made the client retry a permanent fact every 1.5 s and show a
// "reconnecting" banner that never cleared (reported 2026-08-09, on a workspace that had lost a pane).
describe("isPaneGone", () => {
  test("recognises herdr's pane_not_found code", () => {
    expect(isPaneGone("herdr pane.read: pane_not_found: pane w1F:p1 not found")).toBe(true);
  });

  test("leaves a real upstream failure alone", () => {
    expect(isPaneGone("herdr pane.read: connection refused")).toBe(false);
    expect(isPaneGone("socket timeout")).toBe(false);
  });
});
