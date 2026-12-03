import { useState } from "react";
import type { ComponentProps } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";

import { clearStatus } from "@/lib/status";
import { Toaster } from "@/components/ui/sonner";
import { isReloadHeld, __resetReloadGuard } from "@/lib/reload-guard";
import { server } from "@/test/setup";
import { recordReply } from "@/test/handlers";
import { Composer } from "./composer";
import { __resetDrafts } from "@/hooks/use-pane-draft";
import { VoiceCallHost } from "@/components/voice-call";
import { startLiveCall } from "@/lib/voice-live";

// The WebRTC call itself needs a real browser: the composer's tests only see its lifecycle.
vi.mock("@/lib/voice-live", () => ({ startLiveCall: vi.fn() }));

// A guarded send is TWO reply calls: type (submit:false), then — once the text is verified on the
// input line — submit-only (empty text). Overriding the reply handler therefore has to keep the fake
// pane's input line honest via recordReply, or the verification poll never passes. Helper so each
// override says what it is asserting rather than repeating the protocol.
function replyHandler(onTyped: (text: string) => void, onSubmit?: () => void) {
  return http.post(/\/api\/pane\/[^/]+\/reply$/, async ({ request }) => {
    const body = (await request.json()) as { text: string; submit?: boolean };
    recordReply(body);
    if (body.submit) onSubmit?.();
    else onTyped(body.text);
    return HttpResponse.json({ ok: true });
  });
}

// Composer owns the send flow (draft → api.sendReply → clear/error) plus the destructive-command
// two-tap guard. It uses useRevalidator, so it needs a data router like AgentChat's tests.

beforeAll(() => {
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
});
beforeEach(() => {
  clearStatus();
  __resetDrafts(); // most tests share the default paneId "w1:p1" — an unreset draft leaks across them
});
// A test may end on its request reaching the handler while send() still awaits the answer: its
// `finally` then lands after the file's jsdom is gone ("window is not defined"). Let it settle first —
// this runs before setup.ts's cleanup (after-hooks run in reverse).
afterEach(async () => {
  await waitFor(() => expect(document.querySelector("button .animate-spin")).toBeNull());
});

function renderComposer(overrides: Partial<ComponentProps<typeof Composer>> = {}) {
  const props: ComponentProps<typeof Composer> = {
    paneId: "w1:p1",
    agent: "claude",
    isShell: false,
    gone: false,
    readOnly: false,
    dialogPresent: false,
    text: "pane output",
    mirrorText: "pane output",
    terminalDraft: null,
    rawTerminalDraft: null,
    prefs: { wrap: true, fontSize: 11, rawTerminal: false, reading: false },
    setWrap: vi.fn(),
    stepFontSize: vi.fn(),
    setRawTerminal: vi.fn(),
    onSent: vi.fn(),
    ...overrides,
  };
  const router = createMemoryRouter([{ path: "/", element: <Composer {...props} /> }]);
  render(<RouterProvider router={router} />);
  return props;
}


/** renderComposer + the status sentinel, for cases that assert on the status line. */
function renderComposerWithStatus(overrides: Partial<ComponentProps<typeof Composer>> = {}) {
  const props: ComponentProps<typeof Composer> = {
    paneId: "w1:p1",
    agent: "claude",
    isShell: false,
    gone: false,
    readOnly: false,
    dialogPresent: false,
    text: "pane output",
    mirrorText: "pane output",
    terminalDraft: null,
    rawTerminalDraft: null,
    prefs: { wrap: true, fontSize: 11, rawTerminal: false, reading: false },
    setWrap: vi.fn(),
    stepFontSize: vi.fn(),
    setRawTerminal: vi.fn(),
    onSent: vi.fn(),
    ...overrides,
  };
  const router = createMemoryRouter([
    {
      path: "/",
      element: (
        <>
          <Toaster />
          <Composer {...props} />
        </>
      ),
    },
  ]);
  render(<RouterProvider router={router} />);
  return props;
}

/** A reply-box action, from the pill's « + » sheet. */
async function fromPlus(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("button", { name: "More reply tools" }));
  await user.click(await screen.findByRole("button", { name }));
}

describe("Composer — floating pill", () => {
  it("is one row at rest, two while writing, and the chip opens the pane switcher", async () => {
    const user = userEvent.setup();
    const onSwitchPane = vi.fn();
    renderComposer({ onSwitchPane, agentName: "Refonte" });
    const box = screen.getByRole("textbox");
    const pill = box.closest('[data-slot="chat-pill"]')!;
    expect(pill).toHaveAttribute("data-expanded", "false");
    expect(screen.queryByRole("button", { name: "Refonte" })).toBeNull();

    await user.click(box);
    expect(pill).toHaveAttribute("data-expanded", "true");
    await user.click(screen.getByRole("button", { name: "Refonte" }));
    expect(onSwitchPane).toHaveBeenCalledTimes(1);
    expect(box).toHaveFocus(); // a pill button never blurs the field: the keyboard stays up
  });

  it("keeps every action of the reply box in the « + » sheet", async () => {
    const user = userEvent.setup();
    renderComposer({ onSwitchPane: vi.fn() });
    await user.click(screen.getByRole("button", { name: "More reply tools" }));
    for (const name of ["Attach image", "Keys", "Quick", "Agent", "Switch pane", "Copy terminal buffer", "Increase font size", "Decrease font size"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: /^Raw terminal/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Wrap/ })).toBeInTheDocument();
  });
});

describe("Composer — send", () => {
  // #34: a dialog owns the TUI's keyboard. Sending free text at one loses the message AND makes the
  // submit key answer the dialog, approving whatever was highlighted. Nothing may leave the phone.
  it("refuses to send while a dialog is on screen, and keeps the draft", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, () => {
        calls.push("keys");
        return HttpResponse.json({ ok: true });
      }),
      replyHandler(() => calls.push("reply")),
    );
    // A stranded raw draft too, so the destructive pre-clear sweep would fire if the refusal came
    // after it instead of before — those ctrl+k/Backspaces would land in the dialog.
    const props = renderComposerWithStatus({ dialogPresent: true, rawTerminalDraft: "leftover" });
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "please do not approve anything");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText(/dialog is waiting/i)).toBeInTheDocument();
    expect(calls).toEqual([]); // no keys, no reply — nothing reached the pane at all
    expect(box).toHaveValue("please do not approve anything"); // the message survives
    expect(props.onSent).not.toHaveBeenCalled();
  });

  it("sends non-destructive input on the first tap and clears the draft", async () => {
    const user = userEvent.setup();
    const props = renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "looks good");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(box).toHaveValue(""));
    expect(props.onSent).toHaveBeenCalled();
  });

  it("clears the terminal line with ctrl+k and backspaces before sendReply when a draft is stranded", async () => {
    const user = userEvent.setup();
    const callOrder: string[] = [];
    let sentKeys: string[] | null = null;
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, async ({ request }) => {
        const body = (await request.json()) as { keys: string[] };
        sentKeys = body.keys;
        callOrder.push("keys");
        return HttpResponse.json({ ok: true });
      }),
      http.post(/\/api\/pane\/[^/]+\/reply$/, async () => {
        callOrder.push("reply");
        return HttpResponse.json({ ok: true });
      }),
    );
    // The pre-clear keys on the RAW line (the actual current "❯" content), independent of whether the
    // draft ever stabilised into a visible preview — a stranded raw draft is still swept before send.
    renderComposer({ terminalDraft: null, rawTerminalDraft: "leftover" });
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "new message");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(callOrder).toEqual(["keys", "reply"]));
    expect(sentKeys![0]).toBe("ctrl+k");
    // Draft length + the 32-Backspace overshoot (mid-poll-gap host typing margin) + the ctrl+k.
    expect(sentKeys).toHaveLength([..."leftover"].length + 33);
    expect(sentKeys!.slice(1).every((k) => k === "Backspace")).toBe(true);
  });

  it("does not call keys before reply when terminalDraft is null", async () => {
    const user = userEvent.setup();
    const callOrder: string[] = [];
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, async () => {
        callOrder.push("keys");
        return HttpResponse.json({ ok: true });
      }),
      http.post(/\/api\/pane\/[^/]+\/reply$/, async () => {
        callOrder.push("reply");
        return HttpResponse.json({ ok: true });
      }),
    );
    renderComposer({ terminalDraft: null });
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "hello");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(callOrder).toEqual(["reply"]));
  });

  it("sequential sends with no stranded draft do not call keys before reply", async () => {
    const user = userEvent.setup();
    const callLog: string[] = [];
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, async () => {
        callLog.push("keys");
        return HttpResponse.json({ ok: true });
      }),
      replyHandler((typed) => callLog.push(`reply:${typed}`)),
    );
    renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "first");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(callLog).toContain("reply:first"));

    await user.type(box, "second");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(callLog).toContain("reply:second"));

    expect(callLog.filter((e) => e.startsWith("reply:"))).toEqual(["reply:first", "reply:second"]);
    expect(callLog).not.toContain("keys");
  });

  it("keeps the draft and shows the partial-failure message when textDelivered is true", async () => {
    const user = userEvent.setup();
    const partialError = "typed into the pane but not submitted — check the pane before resending";
    server.use(
      http.post(/\/api\/pane\/[^/]+\/reply$/, () =>
        HttpResponse.json({ ok: false, textDelivered: true, error: partialError }),
      ),
    );
    const props: ComponentProps<typeof Composer> = {
      paneId: "w1:p1",
      agent: "claude",
      isShell: false,
      gone: false,
      readOnly: false,
      dialogPresent: false,
      text: "pane output",
      mirrorText: "pane output",
      terminalDraft: null,
      rawTerminalDraft: null,
      prefs: { wrap: true, fontSize: 11, rawTerminal: false, reading: false },
      setWrap: vi.fn(),
      stepFontSize: vi.fn(),
      setRawTerminal: vi.fn(),
      onSent: vi.fn(),
    };
    const router = createMemoryRouter([
      {
        path: "/",
        element: (
          <>
            <Toaster />
            <Composer {...props} />
          </>
        ),
      },
    ]);
    render(<RouterProvider router={router} />);
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "almost sent");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(box).toHaveValue("almost sent"));
    expect(await screen.findByText(partialError)).toBeInTheDocument();
    expect(props.onSent).not.toHaveBeenCalled();
  });
});

describe("Composer — browser spellchecker", () => {
  it("turns spellcheck off: a tap on an underlined word hides the Android keyboard", () => {
    renderComposer();
    expect(screen.getByPlaceholderText(/type a reply/i)).toHaveAttribute("spellcheck", "false");
  });
});

describe("Composer — destructive-input confirm", () => {
  it("holds a destructive command for a second tap, then sends", async () => {
    const user = userEvent.setup();
    const props = renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "rm -rf node_modules");

    // First tap: the Send button flips to a "Really send?" confirm — nothing is sent yet.
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByRole("button", { name: /really send/i })).toBeInTheDocument();
    expect(box).toHaveValue("rm -rf node_modules"); // draft kept
    expect(props.onSent).not.toHaveBeenCalled();

    // Second tap confirms: now it actually sends and clears.
    await user.click(screen.getByRole("button", { name: /really send/i }));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(props.onSent).toHaveBeenCalled();
  });

  it("does not arm the confirm for innocent input", async () => {
    const user = userEvent.setup();
    renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "run the sudoku solver"); // "sudo" look-alike must not trip the guard
    await user.click(screen.getByRole("button", { name: "Send" }));

    // Sent straight away — no "Really send?" ever appeared, and the draft cleared.
    expect(screen.queryByRole("button", { name: /really send/i })).not.toBeInTheDocument();
    await waitFor(() => expect(box).toHaveValue(""));
  });
});

// Drives the composer's TWO draft props the way the parent does across polls: `rawTerminalDraft` is
// the live per-poll line, `terminalDraft` is its 1.5s-stabilised twin (useStableTerminalDraft). Two
// hidden controls set them independently (empty string → null), so a test can model a raw-only blip,
// a stabilised draft, live host typing (raw changes while stable lags), and the line clearing — all
// without real timers. `initialDraft` seeds a fully-stranded draft (raw + stable) at mount.
function renderDraftHarness(overrides: Partial<ComponentProps<typeof Composer>> = {}) {
  const { terminalDraft: initialDraft = null, ...rest } = overrides;
  function Harness() {
    const [raw, setRaw] = useState<string | null>(initialDraft);
    const [stable, setStable] = useState<string | null>(initialDraft);
    const props: ComponentProps<typeof Composer> = {
      paneId: "w1:p1",
      agent: "claude",
      isShell: false,
      gone: false,
      readOnly: false,
      dialogPresent: false,
      text: "pane output",
      mirrorText: "pane output",
      prefs: { wrap: true, fontSize: 11, rawTerminal: false, reading: false },
      setWrap: vi.fn(),
      stepFontSize: vi.fn(),
      setRawTerminal: vi.fn(),
      onSent: vi.fn(),
      ...rest,
      terminalDraft: stable,
      rawTerminalDraft: raw,
    };
    return (
      <>
        <input
          data-testid="raw-control"
          defaultValue={initialDraft ?? ""}
          onChange={(e) => setRaw(e.target.value === "" ? null : e.target.value)}
        />
        <input
          data-testid="stable-control"
          defaultValue={initialDraft ?? ""}
          onChange={(e) => setStable(e.target.value === "" ? null : e.target.value)}
        />
        <Composer {...props} />
      </>
    );
  }
  const router = createMemoryRouter([{ path: "/", element: <Harness /> }]);
  render(<RouterProvider router={router} />);
}

// The reply field, and what it offers grey: the stranded draft in place of the placeholder.
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /type a reply/i });
const offers = (draft: string) => waitFor(() => expect(field().placeholder).toBe(draft));
const offersNothing = () => expect(field().placeholder).toMatch(/type a reply|read-only/i);

// The raw line updated this poll (may differ from the stabilised value while the host is typing).
const setRawDraft = (value: string) =>
  fireEvent.change(screen.getByTestId("raw-control"), { target: { value } });
// The stabilised value promoting/clearing (what gates the preview's appearance).
const setStableDraft = (value: string) =>
  fireEvent.change(screen.getByTestId("stable-control"), { target: { value } });
// A draft that has BOTH appeared and passed the 1.5s stability gate — raw and stable carry it.
const strandDraft = (value: string) => {
  setRawDraft(value);
  setStableDraft(value);
};

// The composer input is EXCLUSIVELY phone-owned: a terminal draft is never written into it by a poll.
// The reported bug was the reverse — b9603e9's auto-adopt kept re-syncing the field to the draft, so
// while the host was typing the input flickered fill→clear→fill. These pin that it can never happen.
describe("Composer — input is phone-owned (never auto-written by the terminal draft)", () => {
  it("never writes the draft into the input across appear → stabilise → live typing → vanish", async () => {
    renderDraftHarness();
    const box = screen.getByPlaceholderText(/type a reply/i);
    expect(box).toHaveValue("");

    setRawDraft("d"); // a raw draft appears (one poll) — input untouched
    expect(box).toHaveValue("");

    setStableDraft("d"); // it stabilises (the preview may show) — input still untouched
    await offers("d");
    expect(box).toHaveValue("");

    // Live host typing: a distinct raw draft every poll. The input never oscillates.
    for (const t of ["dr", "dra", "draf", "draft", "draft "]) {
      setRawDraft(t);
      expect(box).toHaveValue("");
    }

    setRawDraft(""); // the host line clears — input stays empty
    expect(box).toHaveValue("");
  });

  it("leaves the user's own typed text intact while a draft appears, streams, and vanishes", async () => {
    const user = userEvent.setup();
    renderDraftHarness();
    const box = screen.getByPlaceholderText(/type a reply/i);
    await user.type(box, "my mobile message");

    strandDraft("host draft"); // a draft strands while the user is mid-compose
    await screen.findByRole("button", { name: /take over/i });
    expect(box).toHaveValue("my mobile message");

    setRawDraft("host draft grows"); // host keeps typing — preview follows, input does not
    expect(box).toHaveValue("my mobile message");

    setRawDraft(""); // host line clears
    expect(box).toHaveValue("my mobile message");
  });
});

// AgentChat remounts Composer wholesale (key={paneId} in routes/detail.tsx) on every pane switch, so
// `input`'s own useState can't survive one — these drive real unmount/remount cycles (not rerender)
// against the module-scoped draft map, the same way an actual pane-switch-and-back does.
describe("Composer — per-pane draft survives a pane switch", () => {
  function mount(overrides: Partial<ComponentProps<typeof Composer>> = {}) {
    const props: ComponentProps<typeof Composer> = {
      paneId: "w1:draft-test",
      agent: "claude",
      isShell: false,
      gone: false,
      readOnly: false,
      dialogPresent: false,
      text: "pane output",
      mirrorText: "pane output",
      terminalDraft: null,
      rawTerminalDraft: null,
      prefs: { wrap: true, fontSize: 11, rawTerminal: false, reading: false },
      setWrap: vi.fn(),
      stepFontSize: vi.fn(),
      setRawTerminal: vi.fn(),
      onSent: vi.fn(),
      ...overrides,
    };
    const router = createMemoryRouter([{ path: "/", element: <Composer {...props} /> }]);
    return render(<RouterProvider router={router} />);
  }

  it("restores what was typed once this pane remounts", async () => {
    const user = userEvent.setup();
    const first = mount({ paneId: "w1:draft-a" });
    await user.type(screen.getByPlaceholderText(/type a reply/i), "half-typed message");
    first.unmount(); // navigating to another pane

    mount({ paneId: "w1:draft-a" }); // navigating back
    expect(screen.getByPlaceholderText(/type a reply/i)).toHaveValue("half-typed message");
  });

  it("does not leak one pane's draft into a different pane", async () => {
    const user = userEvent.setup();
    const first = mount({ paneId: "w1:draft-b" });
    await user.type(screen.getByPlaceholderText(/type a reply/i), "only for pane b");
    first.unmount();

    mount({ paneId: "w1:draft-c" });
    expect(screen.getByPlaceholderText(/type a reply/i)).toHaveValue("");
  });

  it("clears the saved draft once the message actually sends", async () => {
    const user = userEvent.setup();
    server.use(replyHandler(() => {}));
    const first = mount({ paneId: "w1:draft-d" });
    const box = screen.getByPlaceholderText(/type a reply/i);
    await user.type(box, "please run the tests");
    await user.click(screen.getByRole("button", { name: /send/i }));
    await waitFor(() => expect(box).toHaveValue(""));
    first.unmount();

    mount({ paneId: "w1:draft-d" });
    expect(screen.getByPlaceholderText(/type a reply/i)).toHaveValue("");
  });
});

describe("Composer — terminal draft offered in the field", () => {
  it("offers nothing when there is no stranded draft", () => {
    renderComposer({ terminalDraft: null, rawTerminalDraft: null });
    offersNothing();
  });

  it("appears only after the draft stabilises — a raw-only blip never flashes it", async () => {
    renderDraftHarness();
    setRawDraft("blip"); // raw only (not yet stable)
    offersNothing();

    setStableDraft("blip");
    await offers("blip");
    expect(field()).toHaveValue("");
  });

  it("tracks the raw draft live once shown, and goes when the host line clears", async () => {
    renderDraftHarness();
    strandDraft("foo");
    await offers("foo");

    setRawDraft("foobar"); // the stabilised value lags, the suggestion follows the raw line
    await offers("foobar");
    setRawDraft("foobar"); // repeated polls keep it
    await offers("foobar");

    setRawDraft("");
    await waitFor(offersNothing);
  });

  it("a tap in the field takes the CURRENT draft over, writing nothing to the terminal", async () => {
    const user = userEvent.setup();
    const keyCalls: string[] = [];
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, async () => {
        keyCalls.push("keys");
        return HttpResponse.json({ ok: true });
      }),
    );
    renderDraftHarness();
    strandDraft("take me over");
    await offers("take me over");

    await user.click(field());
    expect(field()).toHaveValue("take me over");
    offersNothing();
    expect(keyCalls).toEqual([]);
  });

  it.each(["{Tab}", "{ArrowRight}"])("%s on the empty focused field takes the draft over", async (key) => {
    const user = userEvent.setup();
    renderDraftHarness();
    field().focus();
    strandDraft("by keyboard");
    await offers("by keyboard");

    await user.keyboard(key);
    expect(field()).toHaveValue("by keyboard");
    expect(field()).toHaveFocus();
  });

  it("over typed text, a visible Take over button appends the draft", async () => {
    const user = userEvent.setup();
    renderDraftHarness();
    await user.type(field(), "mine");
    expect(screen.queryByRole("button", { name: /take over/i })).not.toBeInTheDocument();
    strandDraft("host draft");

    await user.click(await screen.findByRole("button", { name: /take over/i }));
    expect(field()).toHaveValue("mine\nhost draft");
    expect(screen.queryByRole("button", { name: /take over/i })).not.toBeInTheDocument();
  });

  it("after a take-over, a divergent or re-stranded draft is offered again", async () => {
    // Regression: the handled key used to persist past the line clearing, muting every future "continue".
    const user = userEvent.setup();
    renderDraftHarness();
    strandDraft("continue");
    await offers("continue");
    await user.click(field());
    await user.clear(field());
    offersNothing(); // the line still holds the handled text

    strandDraft("continue plus more");
    await offers("continue plus more");

    strandDraft("");
    strandDraft("continue");
    await offers("continue");
  });

  it("send after a take-over pre-clears the host line exactly once, then clears the composer", async () => {
    const user = userEvent.setup();
    const callOrder: string[] = [];
    let sentKeys: string[] | null = null;
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, async ({ request }) => {
        sentKeys = ((await request.json()) as { keys: string[] }).keys;
        callOrder.push("keys");
        return HttpResponse.json({ ok: true });
      }),
      replyHandler((typed) => callOrder.push(`reply:${typed}`)),
    );
    renderDraftHarness();
    strandDraft("adopted line");
    await offers("adopted line");
    await user.click(field());

    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(callOrder).toEqual(["keys", "reply:adopted line"]));
    expect(sentKeys![0]).toBe("ctrl+k");
    await waitFor(() => expect(field()).toHaveValue(""));
  });

  it("read-only device: offers the draft and the Take over button copies it locally", async () => {
    const user = userEvent.setup();
    renderDraftHarness({ readOnly: true });
    strandDraft("read only draft");
    await offers("read only draft");

    await user.click(screen.getByRole("button", { name: /take over/i }));
    expect(field()).toHaveValue("read only draft");
    expect(field()).toBeDisabled();
  });
});

// Mitigation A for the in-flight self-race: the composer knows what it just sent, so when the SAME
// text shows up on the terminal's "❯" line moments later (our own reply before the bridge's pending
// Enter lands), it must NOT be treated as a stranded draft — no chip, and no destructive clear-prefix
// on the next Send. A harness lets the test flip `terminalDraft` after a send, the way the parent
// would once the mirror echoes the in-flight text back.
describe("Composer — in-flight echo suppression (match-last-sent)", () => {
  function EchoHarness({ echoValue }: { echoValue: string }) {
    // The echo lands on BOTH the raw and the stabilised line at once (a persistent echo is stable).
    const [draft, setDraft] = useState<string | null>(null);
    const props: ComponentProps<typeof Composer> = {
      paneId: "w1:p1",
      agent: "claude",
      isShell: false,
      gone: false,
      readOnly: false,
      dialogPresent: false,
      text: "pane output",
      mirrorText: "pane output",
      terminalDraft: draft,
      rawTerminalDraft: draft,
      prefs: { wrap: true, fontSize: 11, rawTerminal: false, reading: false },
      setWrap: vi.fn(),
      stepFontSize: vi.fn(),
      setRawTerminal: vi.fn(),
      onSent: vi.fn(),
    };
    return (
      <>
        <button onClick={() => setDraft(echoValue)}>__set-draft</button>
        <Composer {...props} />
      </>
    );
  }

  function renderEcho(echoValue: string) {
    const router = createMemoryRouter([
      { path: "/", element: <EchoHarness echoValue={echoValue} /> },
    ]);
    render(<RouterProvider router={router} />);
  }

  it("suppresses the chip AND skips the clear-prefix when the draft matches what we just sent", async () => {
    const user = userEvent.setup();
    const callLog: string[] = [];
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, async () => {
        callLog.push("keys");
        return HttpResponse.json({ ok: true });
      }),
      replyHandler((typed) => callLog.push(`reply:${typed}`)),
    );
    renderEcho("/rename");
    const box = screen.getByPlaceholderText(/type a reply/i);

    // Send "/rename"; the composer remembers it.
    await user.type(box, "/rename");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(callLog).toContain("reply:/rename"));

    // The mirror now echoes the in-flight "/rename" back onto the ❯ line — no stranded-draft chip.
    await user.click(screen.getByRole("button", { name: "__set-draft" }));
    offersNothing();

    // A follow-up send must NOT fire the destructive ctrl+k/backspace clear-prefix against our own
    // in-flight reply — it goes straight to reply.
    await user.type(box, "next message");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(callLog).toContain("reply:next message"));
    expect(callLog).not.toContain("keys");
    expect(callLog.filter((e) => e.startsWith("reply:"))).toEqual([
      "reply:/rename",
      "reply:next message",
    ]);
  });

  it("still treats a genuinely different stranded draft as real (previews it; Take over + Send pre-clears)", async () => {
    const user = userEvent.setup();
    const callLog: string[] = [];
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, async () => {
        callLog.push("keys");
        return HttpResponse.json({ ok: true });
      }),
      replyHandler((typed) => callLog.push(`reply:${typed}`)),
    );
    renderEcho("someone else's leftover");
    const box = screen.getByPlaceholderText(/type a reply/i);

    await user.type(box, "hello");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(callLog).toContain("reply:hello"));

    // A draft that is NOT what we just sent is a real stranded draft — not suppressed. It shows in the
    // preview (never auto-written into the now-empty input).
    await user.click(screen.getByRole("button", { name: "__set-draft" }));
    await offers("someone else's leftover");
    expect(box).toHaveValue("");

    // Take it over, then send: the real stranded line is pre-cleared before the reply.
    callLog.length = 0;
    await user.click(box);
    expect(box).toHaveValue("someone else's leftover");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(callLog).toContain("reply:someone else's leftover"));
    expect(callLog).toContain("keys");
  });
});

// The no-service-worker self-updater must never reload over unsent work. The composer holds a reload
// (lib/reload-guard) while its phone-owned input has REAL text or an upload is in flight — but a
// terminal draft alone is SAFE (it lives on the "❯" line and its preview re-derives after a reload),
// so it must NOT hold, or a stranded draft would wedge the update forever.
describe("Composer — reload-guard hold (no-SW self-update safety gate)", () => {
  beforeEach(() => __resetReloadGuard());

  it("holds a reload while the composer has unsent text, releases when it's cleared", async () => {
    const user = userEvent.setup();
    renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);
    expect(isReloadHeld()).toBe(false);

    await user.type(box, "half-written thought");
    expect(isReloadHeld()).toBe(true);

    await user.clear(box);
    expect(isReloadHeld()).toBe(false);
  });

  it("a terminal draft alone (preview only, empty input) does NOT hold — it re-derives after a reload", async () => {
    renderDraftHarness();
    strandDraft("just a preview");
    await offers("just a preview");
    expect(field()).toHaveValue(""); // nothing phone-owned to lose
    expect(isReloadHeld()).toBe(false);
  });

  it("holds while an image upload is in flight, releases once it settles", async () => {
    // Failing upload keeps the input empty (a successful one appends the returned path, which then
    // legitimately holds as real unsent text) — so the release is observable in isolation.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post(/\/api\/pane\/[^/]+\/upload$/, async () => {
        await gate;
        return HttpResponse.json({ ok: false, error: "upload failed" });
      }),
    );
    renderComposer();
    expect(isReloadHeld()).toBe(false);

    const file = new File(["x"], "shot.png", { type: "image/png" });
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("button", { name: "Attach" })); // the preview's Attach

    await waitFor(() => expect(isReloadHeld()).toBe(true)); // uploading → held
    release();
    await waitFor(() => expect(isReloadHeld()).toBe(false)); // settled, input still empty → released
  });
});

describe("Composer — quick keys / image attach", () => {
  it("offers Attach image in the « + » sheet", async () => {
    const user = userEvent.setup();
    renderComposer();
    await fromPlus(user, "Attach image"); // clickable without throwing (opens the hidden file input)
  });

  it("does not render digit shortcut buttons in the composer (they live on the Keys dock's 123 tab)", () => {
    renderComposer();
    for (const d of ["1", "2", "3", "4", "5"]) {
      expect(screen.queryByRole("button", { name: d })).not.toBeInTheDocument();
    }
  });
});

describe("Composer — clipboard image paste", () => {
  it("uploads a pasted image the same way the picker does and appends its path", async () => {
    server.use(
      http.post(/\/api\/pane\/[^/]+\/upload$/, () => HttpResponse.json({ ok: true, path: "/tmp/shot.png" })),
    );
    renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);
    const file = new File(["x"], "shot.png", { type: "image/png" });
    const item = { kind: "file", type: "image/png", getAsFile: () => file };

    fireEvent.paste(box, { clipboardData: { items: [item] } });
    // The paste opens the preview first; Attach sends the original.
    fireEvent.click(await screen.findByRole("button", { name: "Attach" }));

    await waitFor(() => expect(box).toHaveValue("[Image #1]"));
    // Its thumbnail sits above the input; the ✕ takes the token back out of the draft.
    fireEvent.click(screen.getByRole("button", { name: "Remove image #1" }));
    expect(box).toHaveValue("");
  });

  it("leaves a plain-text paste alone — no upload, nothing written by the paste handler", () => {
    renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);
    const item = { kind: "string", type: "text/plain", getAsFile: () => null };

    fireEvent.paste(box, { clipboardData: { items: [item] } });

    expect(box).toHaveValue("");
    expect(screen.queryByText(/Image added/i)).not.toBeInTheDocument();
  });
});

describe("Composer — keys dock (in-flow, not an overlay)", () => {
  it("picking Keys docks the NavTray in the normal flow (no fixed overlay)", async () => {
    const user = userEvent.setup();
    renderComposer();
    // Closed by default.
    expect(screen.queryByRole("button", { name: "Esc" })).not.toBeInTheDocument();

    await fromPlus(user, "Keys");

    const witness = screen.getByRole("button", { name: "Esc" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(witness.closest('[aria-modal="true"]')).toBeNull();
    expect(witness.closest(".fixed")).toBeNull();
  });

  it("the dock's own X close button dismisses it", async () => {
    const user = userEvent.setup();
    renderComposer();

    await fromPlus(user, "Keys");
    expect(screen.getByRole("button", { name: "Esc" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close Keys" }));
    expect(screen.queryByRole("button", { name: "Esc" })).not.toBeInTheDocument();
  });

  it("routes a docked key press through pane.send_keys", async () => {
    const user = userEvent.setup();
    let sentKeys: string[] | null = null;
    server.use(
      http.post(/\/api\/pane\/[^/]+\/keys$/, async ({ request }) => {
        const body = (await request.json()) as { keys: string[] };
        sentKeys = body.keys;
        return HttpResponse.json({ ok: true });
      }),
    );
    renderComposer();

    await fromPlus(user, "Keys");
    await user.click(screen.getByRole("button", { name: "Esc" }));

    await waitFor(() => expect(sentKeys).toEqual(["Escape"]));
  });
});

describe("Composer — quick dock (in-flow, matches the keys dock)", () => {
  it("picking Quick docks the reply grids in the normal flow (no fixed overlay)", async () => {
    const user = userEvent.setup();
    renderComposer();
    // Closed by default.
    expect(screen.queryByRole("button", { name: "yes" })).not.toBeInTheDocument();

    await fromPlus(user, "Quick");

    const witness = screen.getByRole("button", { name: "yes" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(witness.closest('[aria-modal="true"]')).toBeNull();
    expect(witness.closest(".fixed")).toBeNull();
  });

  it("opening Quick closes an open Keys dock (shared single-valued drawer)", async () => {
    const user = userEvent.setup();
    renderComposer();

    await fromPlus(user, "Keys");
    expect(screen.getByRole("button", { name: "Esc" })).toBeInTheDocument();

    await fromPlus(user, "Quick");
    // Keys unmounts, Quick mounts — only one dock at the single placement site.
    expect(screen.queryByRole("button", { name: "Esc" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "yes" })).toBeInTheDocument();
  });

  it("the dock's own X close button dismisses it", async () => {
    const user = userEvent.setup();
    renderComposer();

    await fromPlus(user, "Quick");
    expect(screen.getByRole("button", { name: "yes" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close Quick" }));
    expect(screen.queryByRole("button", { name: "yes" })).not.toBeInTheDocument();
  });

  it("a quick-action tap sends its text through the reply path and closes the dock", async () => {
    const user = userEvent.setup();
    let replyText: string | null = null;
    server.use(replyHandler((typed) => (replyText = typed)));
    const props = renderComposer();

    await fromPlus(user, "Quick");
    await user.click(screen.getByRole("button", { name: "continue" }));

    await waitFor(() => expect(replyText).toBe("continue"));
    expect(props.onSent).toHaveBeenCalled();
    // fire() closes the dock after sending.
    expect(screen.queryByRole("button", { name: "continue" })).not.toBeInTheDocument();
  });

  // The handoff row is the ONE quick action that isn't a reply — it must be there whatever the ctx
  // level (there is no gauge input at all here), and absent when the pane backs no card.
  it("offers Handoff whenever the pane backs a card, and fires it once", async () => {
    const user = userEvent.setup();
    const onHandoff = vi.fn().mockResolvedValue(undefined);
    renderComposer({ onHandoff });

    await fromPlus(user, "Quick");
    await user.click(screen.getByRole("button", { name: /Hand off to a fresh session/ }));

    expect(onHandoff).toHaveBeenCalledTimes(1);
    // Closes the dock like every other quick action.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Hand off/ })).not.toBeInTheDocument(),
    );
  });

  it("omits Handoff for a pane with no card", async () => {
    const user = userEvent.setup();
    renderComposer();

    await fromPlus(user, "Quick");
    expect(screen.getByRole("button", { name: "yes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Hand off/ })).not.toBeInTheDocument();
  });
});

describe("Composer — View row copy button (UI_AUDIT §6.4)", () => {
  const secureDescriptor = Object.getOwnPropertyDescriptor(window, "isSecureContext");
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  afterEach(() => {
    if (secureDescriptor) Object.defineProperty(window, "isSecureContext", secureDescriptor);
    if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  });

  it("copies the mirror's displayed buffer (not the live text) and confirms with a check", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    renderComposer({ text: "live loader text", mirrorText: "frozen mirror buffer" });
    await user.click(screen.getByRole("button", { name: "More reply tools" }));

    const copyBtn = screen.getByRole("button", { name: "Copy terminal buffer" });
    expect(copyBtn).toBeEnabled();
    await user.click(copyBtn);

    expect(writeText).toHaveBeenCalledWith("frozen mirror buffer");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("is disabled (not hidden) outside a secure context", async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: false });

    renderComposer();
    await user.click(screen.getByRole("button", { name: "More reply tools" }));

    expect(screen.getByRole("button", { name: "Copy terminal buffer" })).toBeDisabled();
  });

  it("is disabled when the mirror has nothing to copy (empty buffer)", async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn() },
    });

    renderComposer({ mirrorText: "" });
    await user.click(screen.getByRole("button", { name: "More reply tools" }));

    expect(screen.getByRole("button", { name: "Copy terminal buffer" })).toBeDisabled();
  });
});

// The type-ahead is an ADDITION to the Agent-commands button, not a replacement: both read
// agent-commands.ts, the button still opens the full palette, and neither one sends on its own.
describe("Composer — slash-command type-ahead", () => {
  it("suggests as you type a slash token, and picking it fills the input without sending", async () => {
    const user = userEvent.setup();
    const sent: string[] = [];
    server.use(replyHandler((text) => sent.push(text)));
    renderComposer();

    const input = screen.getByPlaceholderText("Type a reply…");
    await user.type(input, "/comp");

    const option = screen.getByRole("button", { name: /\/compact/ });
    expect(screen.queryByRole("button", { name: /\/clear/ })).not.toBeInTheDocument();

    await user.click(option);

    expect(input).toHaveValue("/compact "); // takes an argument → trailing space to type into
    expect(screen.queryByRole("group", { name: "Command suggestions" })).not.toBeInTheDocument(); // the space closes it
    expect(sent).toEqual([]); // picking never sends — that stays the Send button
  });

  it("keeps the Agent-commands button working alongside it", async () => {
    const user = userEvent.setup();
    renderComposer();

    await fromPlus(user, "Agent");

    expect(await screen.findByPlaceholderText(/Search \d+ commands/)).toBeInTheDocument();
  });
});

describe("Composer — Stop, queued Send now, long paste", () => {
  function keysHandler(sent: string[][]) {
    return http.post(/\/api\/pane\/[^/]+\/keys$/, async ({ request }) => {
      sent.push(((await request.json()) as { keys: string[] }).keys);
      return HttpResponse.json({ ok: true });
    });
  }

  it("shows Stop only during a turn, and Stop presses Escape", async () => {
    const user = userEvent.setup();
    const sent: string[][] = [];
    server.use(keysHandler(sent));
    renderComposer({ working: true });
    await user.click(screen.getByRole("button", { name: /stop the agent/i }));
    await waitFor(() => expect(sent).toEqual([["Escape"]]));
  });

  it("is Send, not Stop, once something is typed during a turn", async () => {
    const user = userEvent.setup();
    renderComposer({ working: true });
    await user.type(screen.getByPlaceholderText(/type a reply/i), "go on");
    expect(screen.queryByRole("button", { name: /stop the agent/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("hides Stop when no turn runs", () => {
    renderComposer();
    expect(screen.queryByRole("button", { name: /stop the agent/i })).toBeNull();
  });

  it("offers Send now for a message sent mid-turn, which presses ctrl+Enter", async () => {
    const user = userEvent.setup();
    const sent: string[][] = [];
    server.use(keysHandler(sent));
    renderComposer({ working: true });
    await user.type(screen.getByPlaceholderText(/type a reply/i), "also fix the tests");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await user.click(await screen.findByRole("button", { name: "Send now" }));
    await waitFor(() => expect(sent).toEqual([["ctrl+Enter"]]));
    expect(screen.queryByRole("button", { name: "Send now" })).toBeNull();
  });

  it("collapses a long paste into a chip and sends it whole", async () => {
    const user = userEvent.setup();
    const typed: string[] = [];
    server.use(replyHandler((t) => typed.push(t)));
    renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);
    const long = "l1\nl2\nl3\nl4\nl5";
    fireEvent.paste(box, { clipboardData: { items: [], getData: () => long } });
    await waitFor(() => expect(box).toHaveValue("[Collé #1]"));
    expect(screen.getByRole("button", { name: "Edit [Collé #1]" })).toBeInTheDocument();

    await user.type(box, " check this");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(typed).toEqual([`${long} check this`]));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Edit [Collé #1]" })).toBeNull());
  });

  it("lets the chip's text be edited before send", async () => {
    const user = userEvent.setup();
    const typed: string[] = [];
    server.use(replyHandler((t) => typed.push(t)));
    renderComposer();
    const box = screen.getByPlaceholderText(/type a reply/i);
    fireEvent.paste(box, { clipboardData: { items: [], getData: () => "x".repeat(300) } });
    await user.click(await screen.findByRole("button", { name: "Edit [Collé #1]" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit [Collé #1]" }), { target: { value: "edited" } });
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(typed).toEqual(["edited"]));
  });
});

describe("Composer — live voice with the orchestrator", () => {
  const key = (keyConfigured: boolean) => server.use(http.get("/api/transcribe/openai", () => HttpResponse.json({ keyConfigured })));

  it("shows the wave in an empty field, and the send button as soon as text is typed", async () => {
    key(true);
    const user = userEvent.setup();
    renderComposer({ voiceTarget: { repo: "/g/app" } });
    expect(await screen.findByRole("button", { name: "Talk live" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    await user.type(screen.getByRole("textbox"), "bonjour");
    expect(screen.queryByRole("button", { name: "Talk live" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("is hidden without an OpenAI key", async () => {
    key(false);
    renderComposer({ voiceTarget: { repo: "/g/app" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: "Talk live" })).toBeNull();
  });

  it("calls the agent of an agent's view, by its pane", async () => {
    key(true);
    vi.mocked(startLiveCall).mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    renderComposer({ voiceTarget: { pane: "w1:p1", name: "Fix login" } });
    render(<VoiceCallHost />);
    await user.click(await screen.findByRole("button", { name: "Talk live" }));
    expect(vi.mocked(startLiveCall).mock.lastCall![0]).toEqual({ pane: "w1:p1", name: "Fix login" });
    expect(screen.getByRole("dialog", { name: "On a call with Fix login" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hang up" })); // its spinner must not outlive the test
  });

  it("during a turn with an empty field, offers both the wave and Stop", async () => {
    key(true);
    renderComposer({ voiceTarget: { repo: "/g/app" }, working: true });
    const wave = await screen.findByRole("button", { name: "Talk live" });
    const stop = screen.getByRole("button", { name: "Stop the agent (Esc)" });
    expect(wave.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // wave on the left
  });

  it("is hidden without a target", async () => {
    key(true);
    renderComposer();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: "Talk live" })).toBeNull();
  });
});

describe("Composer — the live call outlives its button", () => {
  const hangUp = vi.fn();
  let setWorking: (w: boolean) => void = () => {};
  function Harness() {
    const [working, set] = useState(false);
    setWorking = set;
    return (
      <Composer
        paneId="w1:p1"
        agent="claude"
        isShell={false}
        gone={false}
        readOnly={false}
        dialogPresent={false}
        text=""
        mirrorText=""
        terminalDraft={null}
        rawTerminalDraft={null}
        prefs={{ wrap: true, fontSize: 11, rawTerminal: false, reading: false }}
        setWrap={vi.fn()}
        stepFontSize={vi.fn()}
        setRawTerminal={vi.fn()}
        onSent={vi.fn()}
        working={working}
        voiceTarget={{ repo: "/g/app" }}
      />
    );
  }
  const open = () => {
    const router = createMemoryRouter([
      { path: "/", element: <Harness /> },
      { path: "/ailleurs", element: <p>autre écran</p> },
    ]);
    const view = render(
      <>
        <RouterProvider router={router} />
        <VoiceCallHost />
      </>,
    );
    return { ...view, router };
  };
  beforeEach(() => {
    hangUp.mockReset();
    server.use(http.get("/api/transcribe/openai", () => HttpResponse.json({ keyConfigured: true })));
  });

  it("keeps the call view and Hang up when the orchestrator starts working", async () => {
    vi.mocked(startLiveCall).mockResolvedValue({ mic: {} as MediaStream, remote: new Promise(() => {}), hangUp, setMuted: vi.fn() });
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Talk live" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    act(() => setWorking(true));
    expect(screen.getByRole("button", { name: "Talk live" })).toBeDisabled(); // one call at a time
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hang up" }));
    expect(hangUp).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the call when the composer is unmounted by navigation", async () => {
    vi.mocked(startLiveCall).mockResolvedValue({ mic: {} as MediaStream, remote: new Promise(() => {}), hangUp, setMuted: vi.fn() });
    const user = userEvent.setup();
    const { router } = open();
    await user.click(await screen.findByRole("button", { name: "Talk live" }));
    await screen.findByRole("dialog");
    await waitFor(() => expect(screen.getByRole("button", { name: "Hang up" }).querySelector(".animate-spin")).toBeNull());
    await act(() => router.navigate("/ailleurs"));
    expect(hangUp).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("hangs up a call still connecting when the app is unmounted", async () => {
    let resolve!: (c: Awaited<ReturnType<typeof startLiveCall>>) => void;
    vi.mocked(startLiveCall).mockReturnValue(new Promise((r) => (resolve = r)));
    const user = userEvent.setup();
    const { unmount } = open();
    await user.click(await screen.findByRole("button", { name: "Talk live" }));
    await screen.findByRole("dialog");
    unmount();
    await act(async () => resolve({ mic: {} as MediaStream, remote: new Promise(() => {}), hangUp, setMuted: vi.fn() }));
    expect(hangUp).toHaveBeenCalledTimes(1);
  });
});
