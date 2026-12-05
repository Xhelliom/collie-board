import { afterAll, describe, expect, test } from "bun:test";

import { CSP } from "./server.ts";
import { startTestServer } from "./test-server.ts";

// checkAccess is unit-tested as a pure function; this proves the real routes call it.
const server = startTestServer();
afterAll(() => server.stop());

const setGate = (headers: Record<string, string> = {}) =>
  fetch(`${server.url}/api/repos/gate`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ path: "/g/app", gate: "bun test" }),
  });

describe("the HTTP server, for real", () => {
  test("a loopback write without Origin is accepted", async () => {
    expect((await setGate()).status).toBe(200);
    expect(server.board.repoGate("/g/app")).toBe("bun test");
  });

  test("a foreign Origin cannot write", async () => {
    const res = await setGate({ origin: "http://evil.example" });
    expect([res.status, await res.text()]).toEqual([403, "cross-origin rejected"]);
  });

  test("an unknown Host is refused", async () => {
    const res = await fetch(`${server.url}/api/snapshot`, { headers: { host: "evil.example" } });
    expect([res.status, await res.text()]).toEqual([403, "host not allowed"]);
  });

  test("a real page carries the CSP and the hardening headers; an API refusal carries the latter", async () => {
    const page = await fetch(server.url);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toBe(CSP);
    const api = await setGate({ origin: "http://evil.example" });
    for (const res of [page, api]) {
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("permissions-policy")).toBe("microphone=(self)");
    }
  });

  test("an oversize upload is refused", async () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(11 * 1024 * 1024)], "big.png", { type: "image/png" }));
    // The 413 leaves the body unread: that connection must not serve the next test.
    const res = await fetch(`${server.url}/api/pane/w1%3Ap1/upload`, { method: "POST", body: form, keepalive: false });
    expect(res.status).toBe(413);
  });

  test("an agent pane cannot set a repo's gate", async () => {
    const res = await setGate({ "x-herdwise-pane": "w1:p1" });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("operator's setting");
  });
});
