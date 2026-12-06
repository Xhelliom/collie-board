// What the demo bridge cannot know without a live herdr: the herd, an orchestrator's conversation, a
// GPT Live call, the paired machines. Everything else on screen is the real bridge answering from
// its seeded demo state. A value replaces the answer; a function rewrites the bridge's own.
const json = (route, body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });

export async function install(page, overrides) {
  await page.route("**/api/**", async (route) => {
    const u = new URL(route.request().url());
    const hit = overrides[`${route.request().method()} ${decodeURIComponent(u.pathname)}`];
    if (hit === undefined) return route.fallback();
    if (typeof hit !== "function") return json(route, hit);
    // A poll still in flight when the scene closes its page has nobody left to answer.
    try {
      const res = await route.fetch();
      await json(route, hit(await res.json(), u));
    } catch {}
  });
}

/** A GPT Live call with no OpenAI behind it: the page's own call view, fed the events a real session sends. */
export async function fakeLiveCall(page) {
  await page.addInitScript(() => {
    window.RTCPeerConnection = class {
      connectionState = "connected";
      addTrack() {}
      createDataChannel() {
        return (window.__live = { readyState: "open", send() {}, close() {} });
      }
      async createOffer() {
        return { type: "offer", sdp: "demo" };
      }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      close() {}
    };
  });
}
export const liveEvent = (page, ev) => page.evaluate((e) => window.__live.onmessage?.({ data: JSON.stringify(e) }), ev);
