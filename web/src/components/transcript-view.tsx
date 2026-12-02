import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Info, TriangleAlert, User, Wrench } from "lucide-react";

import { getLocale, useT } from "@/i18n";
import { AgentIcon } from "@/components/agent-icon";
import { CollapsibleText } from "@/components/collapsible-text";
import { GalleryImg } from "@/components/gallery-img";
import { ButtonsPaneContext, useButtonsPane } from "@/components/action-buttons";
import { MarkdownText } from "@/components/markdown-text";
import { SpeakButton } from "@/components/speak-button";
import { collectImages, imageName, openLightbox } from "@/lib/lightbox";
import { splitHighlight } from "@/lib/transcript-search";
import type { TranscriptEntry, TranscriptPart } from "@/lib/types";

/**
 * The thread's images, so a thumbnail deep in a turn can open the viewer over ALL of them without
 * every layer between having to carry the list. Read-only and set once per render by TranscriptView.
 */
const ThreadImagesContext = createContext<string[]>([]);

// Renders an agent transcript — the conversation history a Claude pane's terminal structurally
// cannot hold (it runs on the alternate screen, which keeps no scrollback ring; see
// bridge/transcript.ts). This is a DIFFERENT representation from the terminal mirror, deliberately:
// the mirror is a faithful 51-row snapshot of a TUI, while this is the thread itself — role-tagged
// turns, timestamps, and tool calls folded together with the output they produced.
//
// XSS boundary, same rule as the mirror: every string from the log reaches the DOM as a React TEXT
// NODE, never as markup. Prose IS parsed as Markdown (lib/markdown.ts) — but that parser emits an
// AST which the renderer maps to React elements, so no HTML string is ever constructed. Do not
// "improve" this by swapping in a markdown→HTML library without re-deriving that boundary.

// One formatter each, built once: `toLocale*String` builds a fresh Intl formatter per call, and the
// orchestrator panel re-renders its 40 turns on every poll — ≈ 4 % of the main thread [4G, CPU ×4],
// docs/ui-audit/performance-percue.md #8.
const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const DAY_FMT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** Times only — the date lives on the day divider, and a phone row has no width to spare. French writes « 10 h 17 ». */
function clockTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return getLocale() === "fr" ? `${d.getHours()} h ${String(d.getMinutes()).padStart(2, "0")}` : TIME_FMT.format(d);
}

/** « Claude, 10 h 17 » — a speaker and its time, in the sentence's own case. */
const said = (who: string, time: string) => (time ? `${who}, ${time}` : who);

// Text the harness slipped into the thread under the user's name — a whole message wrapped in one
// tag (`<task-notification>…</task-notification>`, `<agent-message …>…</agent-message>`). The bridge
// drops or reduces the envelopes it knows; this catches the shape of the ones it doesn't.
const ENVELOPE = /^\s*<([a-z][\w-]*)(\s[^>]*)?>[\s\S]*<\/\1>\s*$/i;

/** Not speech: a system note, or a user turn that is only injected envelopes. Folded behind « Message système ». */
export function isInjected(entry: TranscriptEntry): boolean {
  if (entry.role === "note") return true;
  return entry.role === "user" && entry.parts.length > 0 && entry.parts.every((p) => p.kind === "text" && ENVELOPE.test(p.text));
}

function dayKey(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : DAY_FMT.format(d);
}

/** Plain text with find hits marked — for strings that are NOT Markdown (shell commands, output). */
function Highlight({ text, query }: { text: string; query: string }) {
  if (query.trim() === "") return <>{text}</>;
  const pieces = splitHighlight(text, query);
  if (pieces.length === 1 && !pieces[0]!.hit) return <>{text}</>;
  return (
    <>
      {pieces.map((piece, i) =>
        piece.hit ? (
          <mark key={i} className="rounded-sm bg-find-hit text-inherit">
            {piece.text}
          </mark>
        ) : (
          <span key={i}>{piece.text}</span>
        ),
      )}
    </>
  );
}

/**
 * A tool call that touched an image shows the PICTURE instead of the call. "Read
 * /…/scratchpad/render.png" is the one tool line whose interesting part is the file itself, and a
 * thread full of generated renders is unreadable as a list of paths.
 *
 * Tapping opens the viewer over every image in the thread (not just this one), so a session that
 * produced eight variants is eight swipes rather than eight taps in and out.
 */
function ImagePart({ path, images }: { path: string; images: string[] }) {
  const name = imageName(path);
  // Not in the thread's set (a turn rendered outside a TranscriptView) — open it on its own rather
  // than landing on someone else's image.
  const i = images.indexOf(path);
  return (
    <figure className="min-w-0">
      <button
        type="button"
        onClick={() => (i < 0 ? openLightbox([path]) : openLightbox(images, i))}
        className="block max-w-full rounded-md border bg-muted/40 p-1"
      >
        {/* GalleryImg, not a bare <img>: an agent still writing the file would otherwise leave a
            permanently broken thumbnail in the thread until a reload. */}
        <GalleryImg path={path} className="max-h-48 w-auto rounded object-contain" />
      </button>
      {name && (
        <figcaption className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
          {name}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * A tool call: its one-line summary always, its output behind a tap. Collapsed by default because a
 * thread is mostly tool traffic (705 of 914 turns in a real session) and expanding it all would bury
 * the prose you opened the history to read.
 */
/** Tool output longer than this many lines is folded behind « Voir tout ». */
const TOOL_OUTPUT_LINES = 12;

function ToolPart({ part, query }: { part: Extract<TranscriptPart, { kind: "tool" }>; query: string }) {
  const t = useT();
  const [tapped, setOpen] = useState(false);
  const result = part.result;
  // A find hit in the output unfolds the call AND its long-output fold: nothing matched stays hidden.
  const q = query.trim().toLowerCase();
  const hit = q !== "" && !!result && result.text.toLowerCase().includes(q);
  const open = tapped || hit;
  const isError = result?.isError === true;

  return (
    <div className="rounded-md border bg-muted/40">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={!result || hit}
        aria-expanded={result ? open : undefined}
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left disabled:opacity-100"
      >
        {isError ? (
          <TriangleAlert className="size-3.5 shrink-0 text-destructive" />
        ) : (
          <Wrench className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="shrink-0 font-mono text-xs font-semibold">{part.name}</span>
        {part.summary && (
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
            {/* A shell command, NOT prose — markdown-parsing it would eat globs and backticks. */}
            <Highlight text={part.summary} query={query} />
          </span>
        )}
        {result && (
          <ChevronRight
            className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
          />
        )}
      </button>
      {open && result && (
        <CollapsibleText lines={TOOL_OUTPUT_LINES} moreLabel={t("transcript.more")} lessLabel={t("transcript.less")} forceOpen={hit} className="border-t px-2 py-1.5">
          <pre className="overflow-x-auto font-mono text-xs leading-snug whitespace-pre-wrap">
            <Highlight text={result.text} query={query} />
            {result.truncated && <span className="text-muted-foreground">{"\n" + t("transcript.outputTruncated")}</span>}
          </pre>
        </CollapsibleText>
      )}
    </div>
  );
}

const USER_TURN_LINES = 3;

function Part({ part, query }: { part: TranscriptPart; query: string }) {
  const t = useT();
  const images = useContext(ThreadImagesContext);
  // Tool output is COMMAND output, not prose — it stays verbatim in a monospace block (see ToolPart).
  if (part.kind === "tool") {
    if (!part.image) return <ToolPart part={part} query={query} />;
    // A picture the tool RETURNED (a browser screenshot) sits under its call: the call's own text —
    // the tab it ran on, a batch's other steps — still matters. One it NAMED replaces the call.
    if (part.image.startsWith("data:")) {
      return (
        <div className="space-y-1.5">
          <ToolPart part={part} query={query} />
          <ImagePart path={part.image} images={images} />
        </div>
      );
    }
    return <ImagePart path={part.image} images={images} />;
  }
  // Thinking is folded like a tool's output: it's the agent's scratch work, not the answer you came
  // to read. A find query unfolds it, so a hit is never hidden.
  if (part.kind === "thinking") {
    return (
      <details open={query.trim() !== ""} className="group">
        <summary className="flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center gap-1 text-xs text-muted-foreground italic">
          <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
          {t("transcript.thinking")}
        </summary>
        <ButtonsPaneContext.Provider value={null}>
          <MarkdownText text={part.text} query={query} className="italic text-muted-foreground" />
        </ButtonsPaneContext.Provider>
        {part.truncated && <div className="text-xs text-muted-foreground">{t("transcript.truncated")}</div>}
      </details>
    );
  }
  // Prose is Markdown, so it renders formatted. MarkdownText emits React elements only — never
  // markup — so this keeps the same XSS boundary the raw text node had.
  return (
    <div>
      <MarkdownText text={part.text} query={query} />
      {part.truncated && <div className="text-xs text-muted-foreground">{t("transcript.truncated")}</div>}
    </div>
  );
}

// Only the agent's own words may carry buttons (ADR 0042): a user turn — the operator's, or a
// `[vocal]` message typed in for them — a compaction summary or a system note never does.
function Turn(props: Parameters<typeof TurnBody>[0]) {
  const pane = useButtonsPane();
  return (
    <ButtonsPaneContext.Provider value={props.entry.role === "assistant" ? pane : null}>
      <TurnBody {...props} />
    </ButtonsPaneContext.Provider>
  );
}

function TurnBody({
  entry,
  agent,
  showHeader,
  query,
}: {
  entry: TranscriptEntry;
  agent?: string;
  /** False for a turn continuing the same speaker's run — see the grouping note in TranscriptView. */
  showHeader: boolean;
  query: string;
}) {
  const t = useT();
  const time = clockTime(entry.ts);

  // Neither of these is speech, so both render dashed-and-muted — visibly set apart from the
  // conversation rather than attributed to the user or the agent.
  if (entry.role === "summary") {
    // Claude's compaction summary is pages long and restates what's above it — folded.
    return (
      <details open={query.trim() !== ""} className="group rounded-lg border border-dashed bg-muted/30 px-3 py-2">
        <summary className="flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center gap-1.5 text-xs text-muted-foreground">
          <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
          {said(t("transcript.compacted"), time)}
        </summary>
        <div className="mt-1">
          {entry.parts.map((part, i) => (
            <Part key={i} part={part} query={query} />
          ))}
        </div>
      </details>
    );
  }
  if (isInjected(entry)) {
    // Folded: what the harness tells the agent is not what you came to read. A find query unfolds it.
    return (
      <details open={query.trim() !== ""} className="group rounded-lg border border-dashed bg-muted/30 px-3 py-2">
        <summary className="flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center gap-1.5 text-xs text-muted-foreground">
          <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
          <Info className="size-3" />
          {said(t("transcript.systemMessage"), time)}
        </summary>
        <div className="mt-1">
          {entry.parts.map((part, i) => (
            <Part key={i} part={part} query={query} />
          ))}
        </div>
      </details>
    );
  }

  const isUser = entry.role === "user";
  // The agent's own words only — never its tool calls or thinking.
  const spoken = isUser ? "" : entry.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n\n");
  return (
    <div className={isUser ? "rounded-lg border bg-muted/50 px-3 py-2" : "px-1"}>
      {showHeader && (
        <div className="mb-1 flex items-center gap-1.5">
          {isUser ? (
            <User className="size-3.5 text-muted-foreground" />
          ) : (
            <AgentIcon agent={agent ?? "claude"} className="size-4" />
          )}
          <span className="text-xs text-muted-foreground">
            {said(isUser ? t("transcript.you") : agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : t("pane.agent"), time)}
          </span>
        </div>
      )}
      {/* What you sent — a pasted file, a loaded skill — is the long part of a thread and the part you
          already know: folded to three lines, a tap reads it all. A find query unfolds it. */}
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <CollapsibleText lines={isUser ? USER_TURN_LINES : Infinity} forceOpen={query.trim() !== ""}>
            <div className="space-y-1.5">
              {entry.parts.map((part, i) => (
                <Part key={i} part={part} query={query} />
              ))}
            </div>
          </CollapsibleText>
        </div>
        {spoken && <SpeakButton id={entry.uuid} text={spoken} />}
      </div>
    </div>
  );
}

/** An agent turn with nothing to read in it — only tool calls (no picture) and thinking. */
function isStep(entry: TranscriptEntry): boolean {
  return (
    entry.role === "assistant" &&
    entry.parts.length > 0 &&
    entry.parts.every((p) => p.kind === "thinking" || (p.kind === "tool" && !p.image))
  );
}

export function TranscriptView({
  entries,
  agent,
  query = "",
  focusedUuid,
  images,
}: {
  entries: TranscriptEntry[];
  /** The pane's agent name, for the per-turn brand icon. */
  agent?: string;
  /** Active find query — highlighted throughout. */
  query?: string;
  /** The turn a find/jump landed on; ringed so you can see where you were sent. */
  focusedUuid?: string;
  /**
   * The images to swipe through from a thumbnail. Defaults to the ones in `entries`, which is right
   * for a view that renders the whole thread; history.tsx passes the WHOLE transcript's set instead,
   * because it only renders a window of the newest turns and the viewer shouldn't be windowed too.
   */
  images?: string[];
}) {
  const t = useT();
  const derived = useMemo(() => collectImages(entries), [entries]);
  const threadImages = images ?? derived;
  // Consecutive turns from the same speaker are GROUPED — only the first of a run carries the
  // role/time header. A real thread is overwhelmingly long runs of assistant turns (892 of 914 in a
  // measured session), so repeating "Claude, 06:43 PM" above every tool call would roughly double the
  // scroll length with nothing new in it. A day divider always restarts a run.
  let lastDay = "";
  let lastRole = "";
  const rows = entries.map((entry) => {
    const day = dayKey(entry.ts);
    const newDay = day !== "" && day !== lastDay;
    if (newDay) lastDay = day;
    const role = isInjected(entry) ? "note" : entry.role;
    const showHeader = newDay || role !== lastRole;
    lastRole = role;
    return { entry, day, newDay, showHeader };
  });
  const renderRow = ({ entry, day, newDay, showHeader }: (typeof rows)[number]) => (
    <div
      key={entry.uuid}
      data-turn={entry.uuid}
      className={`${showHeader ? "space-y-3 pt-1" : "space-y-3"} ${
        entry.uuid === focusedUuid
          ? "rounded-lg ring-2 ring-primary/60 ring-offset-2 ring-offset-background"
          : ""
      }`}
    >
      {newDay && (
        <div className="flex items-center gap-2 pt-1">
          <div className="h-px flex-1 bg-border" />
          <span className="text-xs font-medium text-muted-foreground">{day}</span>
          <div className="h-px flex-1 bg-border" />
        </div>
      )}
      <Turn entry={entry} agent={agent} showHeader={showHeader} query={query} />
    </div>
  );
  // A run of agent turns that are ONLY tool calls / thinking (no prose, no picture) folds into one
  // "N steps" line — that run is most of a thread, and the prose between runs is what you read.
  // Only headerless rows join a run, so the speaker/time line and day dividers stay visible. Unfolded
  // by a find query, or when it holds the turn a find/jump landed on.
  // « 3 étapes : Bash, Read, Read » — one step per tool call, named; a run of thinking alone is counted by turn.
  const stepsLabel = (run: TranscriptEntry[]) => {
    const names = run.flatMap((e) => e.parts.flatMap((p) => (p.kind === "tool" ? [p.name] : [])));
    return names.length > 0
      ? t("transcript.stepsNamed", { count: names.length, names: names.join(", ") })
      : t("transcript.steps", { count: run.length });
  };
  const out: ReactNode[] = [];
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j < rows.length && !rows[j]!.showHeader && isStep(rows[j]!.entry)) j++;
    if (j - i >= 2) {
      const run = rows.slice(i, j);
      const open = query.trim() !== "" || run.some((r) => r.entry.uuid === focusedUuid);
      out.push(
        <details key={`steps-${run[0]!.entry.uuid}`} open={open} className="group px-1">
          <summary className="flex cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center gap-1 text-xs text-muted-foreground">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
            <Wrench className="size-3 shrink-0" />
            <span className="min-w-0 truncate">{stepsLabel(run.map((r) => r.entry))}</span>
          </summary>
          <div className="mt-2 space-y-3">{run.map(renderRow)}</div>
        </details>,
      );
      i = j;
    } else {
      out.push(renderRow(rows[i]!));
      i++;
    }
  }
  return (
    <ThreadImagesContext.Provider value={threadImages}>
    <div className="space-y-3">{out}</div>
    </ThreadImagesContext.Provider>
  );
}
