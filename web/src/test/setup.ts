import "@testing-library/jest-dom/vitest";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import { cleanup, configure } from "@testing-library/react";
import { setupServer } from "msw/node";
import { toast } from "sonner";

import { handlers, resetTypedDraft } from "./handlers";
import { __resetConnectionHealth } from "@/lib/connection-health";
import { __setPins } from "@/lib/pins";

// findBy*/waitFor give up after 1 s by default: on a starved CPU (several agents pushing at once) a
// route that renders late reads as "element not found". Headroom only; a missing element still fails.
configure({ asyncUtilTimeout: 20_000 });

// jsdom has no scrollTo; every ChatMessageList (the card's thread among them) pins itself with it.
if (typeof Element !== "undefined" && !Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

// One MSW server for all tests; tests add per-case overrides with `server.use(...)`.
export const server = setupServer(...handlers);

beforeAll(() => server.listen({ onUnhandledRequest: "warn" }));
// The connection-health store is module-scoped and initialises its anchor to module-load time. Pin it
// to "now" before every test so a component rendered minutes after the file loaded never reads a stale
// anchor as an escalated outage. Fake-timer escalation suites re-pin AFTER vi.useFakeTimers() so the
// anchor equals the frozen clock exactly.
beforeEach(() => {
  __resetConnectionHealth();
  __setPins([]);
});
afterEach(() => {
  toast.dismiss();
  cleanup();
  server.resetHandlers();
  resetTypedDraft(); // the fake pane's input line, so a draft can't leak into the next test
});
afterAll(() => server.close());

// A library's bare setTimeout outlives the component that set it — Radix's focus scope dispatches
// its unmount event 0 ms after cleanup, Sonner removes a toast 200 ms after dismiss — and once the
// file ends, Vitest tears jsdom down before they fire: an uncaught exception ("window is not
// defined", "dispatchEvent … not of type Event") that fails a run whose tests all passed. Track
// every timeout set in the file and clear the ones still pending when it ends.
const pendingTimeouts = new Set<ReturnType<typeof setTimeout>>();
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  const id = realSetTimeout(
    (...a: unknown[]) => {
      pendingTimeouts.delete(id);
      fn(...a);
    },
    ms,
    ...args,
  );
  pendingTimeouts.add(id);
  return id;
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
  if (id !== undefined) pendingTimeouts.delete(id);
  realClearTimeout(id);
}) as typeof clearTimeout;
afterAll(() => {
  pendingTimeouts.forEach(realClearTimeout);
  pendingTimeouts.clear();
});

// Pure-logic files run under `environment: node` (no DOM to patch).
if (typeof window !== "undefined") {
// jsdom gaps that the terminal mirror / sheets touch.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}
// jsdom implements pointer EVENTS but not pointer CAPTURE, and Vaul claims the pointer on every
// pointerdown inside a sheet. Without these, any test that clicks inside a sheet throws an uncaught
// TypeError from outside the assertion path — the suite still went green while spraying 54 errors.
if (!Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = () => false;
}
// jsdom parses <dialog> but implements neither showModal() nor close(), and the image viewer opens
// itself with showModal() on mount (that call is what puts it in the top layer). The shim does what
// the real methods do to the DOM — toggle `open`, fire `close` — which is everything a test can
// observe anyway: the top layer and the backdrop have no jsdom equivalent to assert against.
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}

}

// NOT a jsdom gap — a Node one, and a confusing one. Node 24+ defines its own `localStorage` global
// that stays UNDEFINED unless the process was started with `--localstorage-file`, and it takes
// precedence over the one jsdom installs. So every display-preference test started failing on
// `localStorage.clear()` the day the machine's Node was upgraded, with nothing in this repo having
// changed. Put a real one back when it's missing, per worker, in memory.
if (!globalThis.localStorage) {
  const store = new Map<string, string>();
  const shim: Storage = {
    get length() {
      return store.size;
    },
    key: (i) => [...store.keys()][i] ?? null,
    getItem: (k) => store.get(k) ?? null,
    // Storage stringifies everything — a test storing a number must read back a string, or it
    // would pass here and fail in a browser.
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: (k) => void store.delete(k),
    clear: () => store.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: shim });
}
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
}
