// The copilot's rephrase of a BLOCKED agent's question — the one free text a pane alert's body may
// carry (notify-content.ts, ADR 0070). The first, buzzing push says the gesture alone; this stage is
// a serialised agent turn, seconds to minutes, so it lands as a SILENT update (`renotify:false`) on
// the same tag, and only if `NotifyPrefs.copilotSubtitle` is on. The agent's last transcript line is
// prompt material, never a body. If the alert has since resolved, or a second one joined it and the
// summary became a list, the update is dropped — nothing stale lands on a lock screen.

import { notifySubtitlePrompt, toNotifySubtitle } from "./copilot.ts";
import { notifyCardId, notifyContent, type NotifyLang } from "./notify-content.ts";
import type { NotifyLogEntry } from "./notify-log.ts";
import type { Alert, FiredAlert, NotifySink } from "./notifications.ts";
import type { TranscriptEntry } from "./transcript.ts";

/** Just the corner of `TranscriptStore` this needs — narrowed so a fake can stand in for it in tests
 *  without a real transcript on disk (the real class carries a private cache, which a plain object
 *  literal can never structurally match). */
interface TranscriptReader {
  page(sessionId: string, opts: { limit: number }): Promise<{ entries: TranscriptEntry[] } | null>;
  /** Same page, by resolved file path — the {@link enrichNotification}'s `resolvePath` fallback, for
   *  a pane herdr never gave a session id (verified live: this is common, not the rare case). */
  pageAt(path: string, opts: { limit: number }): Promise<{ entries: TranscriptEntry[] } | null>;
}

/**
 * The last assistant text turn in a transcript, single-line and capped — the freshest first-person
 * account of what the agent did or is asking, for the copilot to work from. Null on any read/parse
 * failure or empty transcript; the feature is optional, so that just means a plainer subtitle.
 */
async function lastAssistantSnippet(
  store: TranscriptReader,
  by: { sessionId: string } | { path: string },
): Promise<string | null> {
  const page = await ("sessionId" in by
    ? store.page(by.sessionId, { limit: 6 })
    : store.pageAt(by.path, { limit: 6 })
  ).catch(() => null);
  if (!page) return null;
  for (let i = page.entries.length - 1; i >= 0; i--) {
    const entry = page.entries[i]!;
    if (entry.role !== "assistant") continue;
    const text = entry.parts
      .filter((p): p is Extract<typeof p, { kind: "text" }> => p.kind === "text")
      .map((p) => p.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) return text.slice(0, 600);
  }
  return null;
}

/** What the rephrase reads the alert's story from. Every source is best-effort. */
export interface SubtitleSources {
  alert: FiredAlert;
  /** Just the corner of `BoardDb` this needs. */
  board: { getCard(id: string): { title: string; spec: string | null } | null };
  transcripts: TranscriptReader | null;
  /** `resolveWithoutSession`, bound to this session's herdr/transcript source — the same fallback
   *  ContextTracker already relies on for a pane herdr reports no `agent_session` for. Optional: a
   *  bridge with transcripts off, or a caller that doesn't need the fallback, just omits it. */
  resolvePath?: (input: { paneId: string; cwd: string }) => Promise<string | null>;
}

/** {@link SubtitleSources} plus what the copilot's later, silent update needs to land. */
export interface EnrichOpts extends SubtitleSources {
  /** Just the staleness check — see `NotificationCoordinator.currentSolo`. */
  coordinator: { currentSolo(paneId: string): Alert | undefined };
  sink: NotifySink;
  /** The language set in the app. */
  lang: NotifyLang;
  /** Just the corner of `Copilot` this needs — see {@link TranscriptReader} for why it's narrowed. */
  copilot: { enabled: boolean; ask(buildPrompt: (outPath: string) => string): Promise<unknown | null> };
  /** Patches the bell's history entry to match the live push — optional so a caller with no log (or
   *  a test) simply doesn't get it. Without this the subtitle would only ever be visible in the
   *  fleeting OS notification, never in the history you'd check after missing it. */
  notifyLog?: { enrich(paneId: string, status: NotifyLogEntry["status"], subtitle: string): void };
}

/**
 * Render one subtitle update, but only if the alert it's ABOUT is still the thing on screen —
 * unchanged status, still the sole outstanding one (not swallowed into a multi-agent digest). The
 * copilot's answer can arrive long after the pane moved on, which is exactly what this guards.
 */
function pushSubtitle(opts: EnrichOpts, alert: FiredAlert, paneId: string, subtitle: string): void {
  const current = opts.coordinator.currentSolo(paneId);
  if (!current || current.status !== alert.status) {
    console.log(`[notify-subtitle] dropped a stale answer for ${paneId}`);
    return;
  }
  console.log(`[notify-subtitle] ${paneId}: "${subtitle}"`);
  // Written back onto the outstanding alert, not just rendered: the coordinator re-renders that
  // summary from `Alert.subtitle` on any later change, and must not fall back to the plainer one.
  current.subtitle = subtitle;
  // Same composer as the push this replaces (notify-content.ts) — the ONLY difference between the
  // two renders is the subtitle, so an upgrade can never also rewrite the title back to a different
  // sentence about the same alert. THE DESTINATION IS RE-STAMPED TOO: `summarize` puts `cardId` on
  // the first push for a card to read (§4.1), and leaving it off here would quietly send the second,
  // silent render back to the finished terminal — the one place with nothing left to do.
  const cardId = notifyCardId(current);
  opts.sink.render({
    ...notifyContent(current, subtitle, opts.lang),
    paneId,
    renotify: false,
    ...(cardId ? { cardId } : {}),
  });
  opts.notifyLog?.enrich(paneId, alert.status, subtitle);
}

/** The agent's own last line for this pane, by reported session id or — for a pane herdr gave none
 *  for, which is common — the transcript `resolvePath` finds on disk. Null when neither answers. */
async function readLastMessage(opts: SubtitleSources): Promise<string | null> {
  const { alert } = opts;
  if (!opts.transcripts) return null;
  const by = alert.agentSessionId
    ? { sessionId: alert.agentSessionId }
    : opts.resolvePath && alert.paneId
      ? await opts.resolvePath({ paneId: alert.paneId, cwd: alert.cwd })
          .then((path) => (path ? { path } : null))
          .catch(() => null)
      : null;
  return by ? lastAssistantSnippet(opts.transcripts, by) : null;
}

/**
 * Rephrase a blocked agent's question and render it over the first push. Fire-and-forget — call from
 * the coordinator's `onFire` hook without awaiting it, and never let a failure surface.
 */
export async function enrichNotification(opts: EnrichOpts): Promise<void> {
  if (!opts.copilot.enabled) return;
  const { alert } = opts;
  // Only a question: a finished agent's closing words are not a gesture. A board or peer alert says
  // everything it has already.
  const paneId = alert.paneId;
  if (!paneId || alert.status !== "blocked" || alert.fact) return;
  // And nothing to rephrase if this alert is ALREADY not the thing on screen — the same check
  // `pushSubtitle` makes after the answer comes back, made once before spending an agent turn on it.
  // Without it a herd with two alerts outstanding pays the copilot's quota for every one of them and
  // throws every answer away.
  if (!opts.coordinator.currentSolo(paneId)) return;
  const card = alert.cardId ? opts.board.getCard(alert.cardId) : null;
  const lastMessage = await readLastMessage(opts);
  if (!lastMessage && !card?.spec) {
    console.log(`[notify-subtitle] nothing to enrich ${paneId} from — skipping`);
    return;
  }

  const parsed = await opts.copilot.ask((out) =>
    notifySubtitlePrompt({
      verb: "needs input",
      lang: opts.lang,
      cardTitle: card?.title ?? alert.cardTitle,
      cardSpec: card?.spec ?? null,
      statSummary: null,
      lastMessage,
      outPath: out,
    }),
  );
  const subtitle = toNotifySubtitle(parsed);
  if (!subtitle) {
    console.warn(`[notify-subtitle] copilot gave no usable subtitle for ${paneId}`);
    return;
  }
  pushSubtitle(opts, alert, paneId, subtitle);
}
