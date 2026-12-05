// The free-text reply path's race guard.
//
// Every OTHER path that types into a live TUI (prompt-, wizard-, preview-action) refuses to send a
// key it hasn't first verified the pane is ready for — "Enter is never sent blind". The reply path
// was the one exception: it typed the text, waited a fixed 350ms, and fired the submit key with
// nothing checking what was on screen.
//
// That is issue #34, reproduced on a real pane: with a Claude permission dialog focused, the typed
// text is swallowed and the submit key ANSWERS THE DIALOG — approving whatever option was
// highlighted (Claude highlights "Yes" by default). The message is destroyed and the bridge still
// reports {ok:true}, because both Herdr RPCs genuinely succeeded: an ack means "herdr took the
// bytes" (docs/reference/HERDR_API.md), never "the TUI acted on them". So the bridge cannot detect this; only a
// client that can read the input box can.
//
// The fix makes the submit key CONDITIONAL on evidence the text reached the input box: type
// unsubmitted → poll fresh reads until the adapter sees our text on the "❯" line → only then
// submit. If it never appears, NO key is sent and the caller keeps the draft. This is the same
// choreography submitPreviewNote already uses for the note field, applied to the main input.

import { t } from "@/i18n";
import { fetchPane, sendReply } from "./api";
import { boardErrorMessage } from "./board";
import { parseAnsi } from "./ansi";
import { splitLines } from "./blocks";
import { adapterFor } from "./harness";
import { POLL_ATTEMPTS, POLL_DELAY_MS, defaultSleep, type Sleep } from "./harness/guard";

export type ReplyOutcome =
  /** Text was verified in the input box and the submit key went through. */
  | { status: "sent" }
  /** Text never reached the input box — NO submit key was sent. The caller MUST keep the draft. */
  | { status: "stalled"; error: string }
  /** Transport/RPC failure. `textDelivered` = text is in the pane but unsubmitted; don't resend. */
  | { status: "error"; error: string; textDelivered?: boolean };

/** Minimum visible characters that must match before we believe the input box holds OUR text. */
export const MIN_MATCH_CHARS = 8;

/** extractInputDraft space-joins a wrapped draft, so compare on collapsed whitespace. */
function collapse(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

// Claude Code turns a pasted image path into "[Image #N]" in its input box, so a send carrying a
// screenshot never matched and the guard withheld Enter. Both shapes compare as one marker.
const IMAGE_MARK = "\u0001";
const SENT_IMAGE = /(?:^|(?<=\s))\/\S+\.(?:png|jpe?g|gif|webp)(?=\s|$)/gi;
const DRAFT_IMAGE = /\[Image #\d+\]/g;

/**
 * Whether the input box's visible draft is evidence that `sent` landed there. The box WINDOWS a long
 * draft and folds its wrapped lines with spaces, so exact equality is too strict — requiring the
 * visible draft to be a contiguous slice of what we typed is the strongest claim that survives
 * windowing. The length floor stops a short unrelated remnant ("y", "n", a placeholder) from passing
 * as a match; for a send shorter than the floor, the whole thing must be there.
 */
export function draftCarriesSend(sent: string, draft: string | null): boolean {
  if (draft === null) return false;
  const s = collapse(sent).replace(SENT_IMAGE, IMAGE_MARK);
  const d = collapse(draft).replace(DRAFT_IMAGE, IMAGE_MARK);
  if (d.length === 0) return false;
  return s.includes(d) && d.length >= Math.min(s.length, MIN_MATCH_CHARS);
}

export interface GuardedReplyArgs {
  paneId: string;
  text: string;
  /** The pane's agent — picks the adapter whose `extractInputDraft` can read the input box. */
  agent: string | undefined | null;
  /** The pane runs on hc, which only pastes WITH Enter: no type-then-verify, hc refuses a blocked program itself. */
  hc?: boolean;
  /** The session the pane lives in (undefined = primary) — scopes every call. */
  session?: string;
  /** Lines to request per verification read (undefined = the bridge's default tail, which is where
   *  the input box always is). */
  requestedLines?: number;
  /** Test seam for the poll pacing. */
  sleep?: Sleep;
}

export async function sendGuardedReply(args: GuardedReplyArgs): Promise<ReplyOutcome> {
  const adapter = adapterFor(args.agent ?? undefined);
  // No grammar for this harness → the input box is unreadable, so there is nothing to verify
  // against and the guard cannot run. Keep the legacy one-shot send rather than guess: a heuristic
  // over the raw mirror has a false-negative that is worse than the bug — a no-echo input (a shell's
  // sudo prompt) would never show the text, so the submit key would be withheld forever. Non-Claude
  // harnesses gain this safety exactly when they gain an adapter.
  if (!adapter || args.hc) return oneShot(args);

  let typed;
  try {
    typed = await sendReply(args.paneId, args.text, false, args.session);
  } catch (e) {
    return { status: "error", error: boardErrorMessage(e) };
  }
  if (!typed.ok) return { status: "error", error: typed.error };

  const sleep = args.sleep ?? defaultSleep;
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    // Read BEFORE the first sleep: pane.read is an on-demand live read, not a cached poll, so the
    // text is often already on screen by the time the type call returns. That saves a whole
    // POLL_DELAY_MS off the common path — the old blind flow always paid a fixed 350ms here.
    if (attempt > 0) await sleep(POLL_DELAY_MS);
    let draft: string | null = null;
    try {
      const fresh = await fetchPane(args.paneId, args.requestedLines, args.session);
      draft = adapter.extractInputDraft(splitLines(parseAnsi(fresh.text)));
    } catch {
      continue; // transient read failure — the bounded loop is the timeout
    }
    // Two shapes count as "our text is in the box": the text itself (windowed/wrapped), or the
    // harness's COLLAPSED stand-in for it. Over ~1000 characters Claude Code stops rendering the
    // draft and paints "[Pasted text #3]" instead — there is then nothing to string-match, and the
    // guard used to stall on every long prompt: the text sat in the input box and the user had to
    // walk over to the pane and press Enter by hand. The chip is evidence in its own right (the box
    // is holding a big paste, and send()'s pre-clear means the only paste there is ours).
    if (draftCarriesSend(args.text, draft) || (draft !== null && adapter.isCollapsedDraft(draft))) {
      return submitOnly(args);
    }
  }

  // The text never showed up on the input line. The likeliest cause is a dialog holding focus and
  // eating the keystrokes — and the one thing we must NOT do is send the submit key anyway, because
  // that is precisely what answers the dialog. Stop dead and let the caller keep the draft.
  //
  // If instead this is a false negative (the text IS in the box, the adapter just couldn't see it),
  // nothing is lost: the next send's pre-clear sweep removes it, and the stranded-draft preview
  // surfaces it in the meantime.
  return {
    status: "stalled",
    error: t("pane.send.stalled"),
  };
}

/** The pre-#34 behaviour: one call that types AND submits. Only for harnesses with no adapter. */
async function oneShot(args: GuardedReplyArgs): Promise<ReplyOutcome> {
  try {
    const res = await sendReply(args.paneId, args.text, true, args.session);
    return res.ok ? { status: "sent" } : { status: "error", error: res.error };
  } catch (e) {
    return { status: "error", error: boardErrorMessage(e) };
  }
}

/**
 * Empty text + submit: `sendReplySteps` skips the send_text step entirely and sends ONLY the
 * bridge's configured submit keys (COLLIE_BOARD_SUBMIT_KEYS). So the submit-key contract stays
 * server-owned and this whole guard needs no bridge change.
 */
async function submitOnly(args: GuardedReplyArgs): Promise<ReplyOutcome> {
  try {
    const res = await sendReply(args.paneId, "", true, args.session);
    if (res.ok) return { status: "sent" };
    // The text is verifiably sitting in the input box and only the submit key failed — same shape as
    // the bridge's own partial-failure case. Tell the caller not to resend.
    return {
      status: "error",
      error: t("pane.send.notSubmitted"),
      textDelivered: true,
    };
  } catch (e) {
    return { status: "error", error: boardErrorMessage(e), textDelivered: true };
  }
}
