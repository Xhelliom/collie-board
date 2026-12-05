import type { NotifyFact } from "./notify-content";
// Frontend mirror of the bridge's domain model (bridge/types.ts). Kept as a small, deliberate
// duplicate so the web app builds independently of the Bun server's source tree.

export type AgentStatus = "idle" | "working" | "blocked" | "done" | "unknown";

export interface AgentView {
  /** `<herdr pane id>@<peer>` for an agent of a paired peer (lib/peers.ts `remoteAgents`). */
  paneId: string;
  /** The paired peer this agent runs on (ADR 0048's one herd); absent for a local pane. */
  peer?: string;
  workspaceId: string;
  workspaceLabel: string;
  workspaceNumber: number;
  tabId: string;
  agent: string;
  status: AgentStatus;
  cwd: string;
  focused: boolean;
  /** "agent" for an agent-bearing pane, "shell" for a bare shell. Absent = "agent". */
  kind?: "agent" | "shell";
  /** User-set pane label (herdr `pane.rename`), when one is set; absent when the pane is unlabelled. */
  paneLabel?: string;
  /** The engine the pane runs on — present only while the herd mixes herdr 0.9 and hc. */
  engine?: "herdr09" | "hc";
  /** hc only: the herdr-app space and tab the board filed it in — absent for a terminal it did not start. */
  appPlace?: { space: string; tab: string };
  /**
   * Claude's OWN session name (set in-agent via `/rename`), derived bridge-side from the pane text.
   * Claude-only; absent for unnamed sessions and non-claude panes. Shown below an explicit `paneLabel`
   * — see {@link paneDisplayName}. Render as text only (never markup) — same XSS boundary as paneLabel.
   */
  sessionName?: string;
  /**
   * The agent's own session id, when it reported one. Its presence is what tells the UI a transcript
   * may exist for this pane, so the History affordance shows without a speculative fetch. Opaque
   * here — the bridge re-derives it server-side and never accepts one from the client.
   */
  agentSessionId?: string;
  /** The same session as a path (herdr `agent_session.kind === "path"`, a Codex rollout) — opaque here too. */
  agentSessionPath?: string;
  /**
   * Upper bound on the lines a pane read can return (Herdr's scrollback depth + viewport). The only
   * reliable "is there more scrollback" signal — `PaneReadResponse.truncated` is always false even
   * when history was cut off, which is why "Load older" never used to render. A Claude pane reports
   * just its viewport, because the alternate screen it runs on keeps no scrollback. Absent on older
   * bridges/Herdr, which reads as "unknown" (the button then falls back to hidden).
   */
  readableLines?: number;
  /** The card's branch, present only when this pane backs an open card session (bridge `withCardFields`). */
  branch?: string;
  /** The card this pane backs, id and title — same gating and source as `branch`. */
  cardId?: string;
  cardTitle?: string;
  /** …and its status. `review` is what turns a finished pane's toast into "Review · <card>" whose tap
   *  opens the CARD instead of the terminal it ran in (lib/notify-content.ts). `string`, not
   *  lib/board.ts's `CardStatus` — board.ts already imports this file, and one literal comparison
   *  does not justify pointing the cycle back. */
  cardStatus?: string;
  /** A handoff note was written automatically before this card session's prompt cache expired, and
   *  the cache has since gone cold: the pane screen offers a fresh session from it (auto-handoff.ts).
   *  Same gating as `cardId`. */
  handoffReady?: boolean;
  /** « En main » (ADR 0058): the operator has this pane's card in hand. Same gating as `cardId`. */
  held?: boolean;
  /**
   * Context occupancy, for ANY agent pane — card-backed or launched by hand (bridge
   * `ContextTracker.enrich`, UI_AUDIT.md G3). Absent until the tracker's first successful transcript
   * read (its own 30 s cadence), and possibly forever: an agent whose transcript format we can't read
   * gets no gauge rather than a made-up one. So `branch` and `ctxPct` are NOT in lockstep — a
   * card-backed pane commonly has `branch` with no `ctxPct` yet.
   */
  ctxPct?: number;
  ctxTokens?: number;
  /** The model behind the pane's newest turn, as a short label (« Opus 5.5 »), from the same transcript
   *  read as `ctxPct`; `effort` only when that turn's row states it. Absent rather than guessed. */
  model?: string;
  effort?: string;
  /** Short descriptions of the subagents this pane's Claude session has running (bridge
   *  `subagents.ts`, overlaid at the gauge's cadence). Absent when none — or not a Claude pane. */
  subagents?: string[];
  /** The task list of this pane's Claude session (bridge `agent-work.ts`), same overlay and cadence.
   *  Absent when there is none, or when every task is done. */
  tasks?: { text: string; status: "pending" | "in_progress" | "completed" }[];
  /** Labels of the commands it left running in the background. Absent when none. */
  background?: string[];
  /** Its newest words, one line (Claude, bridge `agent-work.ts` `lastSaid`), same overlay and cadence. Absent until it has said something. */
  said?: string;
  /**
   * When the pane's CURRENT status was entered (epoch ms), tracked by the poller (state-engine.ts).
   * Set only by an observed transition: a pane already idle/done when the bridge started has no
   * known switch-over instant and so carries no field — the UI then shows no age rather than a
   * fabricated one. Runtime state, in memory only, gone when the pane goes.
   * Under hc the engine dates the word itself (`status_ms`), so it is exact even then.
   */
  statusSince?: number;
  /**
   * A LOWER BOUND, set only when `statusSince` is absent: the instant this bridge first saw the pane
   * (already in its status). The status began at or before it — never shown as exact. In memory only.
   */
  statusSinceAtLeast?: number;
}

/**
 * The name to show for a pane, in priority order: an explicit user label (herdr `pane.rename`) wins,
 * then Claude's own `/rename` session name, then the agent name (or "shell"). Both label and session
 * name are rendered only as React text nodes by callers — never markup — so they stay within the
 * pane-output XSS boundary.
 *
 * Takes just the fields it needs (not the full `AgentView`) so a board `CardRuntime` — which mirrors
 * these same names but isn't a full pane — can name itself the same way (see `card-tile.tsx`).
 */
export function paneDisplayName(pane: Pick<AgentView, "paneLabel" | "sessionName" | "kind" | "agent">): string {
  if (pane.paneLabel) return pane.paneLabel;
  if (pane.sessionName) return pane.sessionName;
  return pane.kind === "shell" ? "shell" : pane.agent;
}

/** A Herdr workspace ("space") — a project-scoped container of tabs. */
export interface WorkspaceView {
  workspaceId: string;
  number: number;
  label: string;
  focused: boolean;
  activeTabId: string;
  tabCount: number;
  paneCount: number;
}

/** A tab within a workspace (holds one or more panes). */
export interface TabView {
  tabId: string;
  workspaceId: string;
  number: number;
  label: string;
  focused: boolean;
  paneCount: number;
}

export type BridgeStatus = "connected" | "disconnected";

/**
 * Per-device authorisation for this client (mirrors DeviceAuth in bridge/types.ts). Present in the
 * snapshot only when the feature is enabled on the bridge; absent = not enforced.
 */
export interface DeviceAuth {
  /** Whether per-device authorisation is enforced at all. */
  enforced: boolean;
  /** The opaque device identifier from the trusted header, or null if absent / feature off. */
  device: string | null;
  /** Whether this device may perform sensitive (terminal-driving / structural) actions. */
  authorized: boolean;
}

/**
 * True when device auth is enforced and this device is NOT authorised — i.e. the UI should drop to
 * read-only. False when the feature is off, the device is allowlisted, or the state isn't known yet.
 */
export function isReadOnly(device: DeviceAuth | undefined): boolean {
  return !!device && device.enforced && !device.authorized;
}

/**
 * One entry in the snapshot's session registry — a named Herdr session the bridge is fanning out.
 * Order is primary-first, then alphabetical. An unreachable session (crashed / stale socket) reports
 * `reachable: false` with zeroed counts and renders greyed-out, non-clickable in the switcher.
 */
export interface SessionSummary {
  /** Registry name, e.g. "default", "collie-demo". */
  name: string;
  /** The `cfg.socketPath` session — all no-`?s=` requests map to it. */
  isPrimary: boolean;
  /** Whether the last poll of this session's socket succeeded. */
  reachable: boolean;
  /** Agent-pane count (0 when unreachable). */
  agents: number;
  working: number;
  blocked: number;
}

/**
 * Version / upgrade status for the running Collie (mirrors UpdateInfo in bridge/types.ts). Optional
 * on the snapshot — an older bridge omits it entirely, which the client treats as "no info" (the
 * update banner renders nothing). `latest` is null when the newest upstream release isn't known.
 */
export interface UpdateInfo {
  /** The version this bridge is running, e.g. "0.11.0". */
  current: string;
  /** Newest upstream release, e.g. "0.12.0", or null when unknown. */
  latest: string | null;
  /** GitHub release page for `latest` (the banner links to it), or null when `latest` is unknown. */
  latestUrl: string | null;
  /** A newer release than `current` exists upstream — the update action will fetch it. */
  releaseAvailable: boolean;
  /** The running bridge PROCESS is behind the on-disk code — a `systemctl restart` picks it up. */
  bridgeStale: boolean;
  /** The restart command to show — absent from an older bridge (then the Herdr action). */
  restartCommand?: string;
  /** When the upstream check last ran (epoch ms), or null if it hasn't. */
  checkedAt: number | null;
}

export interface SnapshotResponse {
  bridge: BridgeStatus;
  /** Per-device authorisation for the requesting client; absent when the feature is off. */
  device?: DeviceAuth;
  agents: AgentView[];
  shellPanes: AgentView[];
  workspaces: WorkspaceView[];
  tabs: TabView[];
  /** Notifications: the active snooze deadline (epoch ms) or null, plus how many UNREAD alerts the
   *  history holds (the bell's badge). Absent on older bridges. */
  notifications?: { snoozedUntil: number | null; count?: number };
  /** The bridge's session registry (primary-first). Absent on a single-session / older bridge. */
  sessions?: SessionSummary[];
  /** The copilot's own pane, when it has one. Absent/null on an older bridge or a disabled copilot. */
  copilotPaneId?: string | null;
  /** The lead's pane, same posture. Absent on an older bridge. */
  leadPaneId?: string | null;
  /** Version / upgrade status. Absent on an older bridge that doesn't report it. */
  update?: UpdateInfo;
  ts: number;
}

export interface PaneReadResponse {
  paneId: string;
  text: string;
  truncated: boolean;
  /** Herdr's monotonic pane revision — the prompt-select race guard checks a tapped menu against it. */
  revision: number;
  /** Set to true by the client when the server returns 304 Not Modified. Never sent over the wire. */
  notModified?: boolean;
}

/**
 * One renderable piece of a transcript turn. Mirrors `bridge/transcript.ts` (wire types are
 * hand-mirrored across the two sides, as with every other response here).
 */
export type TranscriptPart =
  | { kind: "text"; text: string; truncated?: boolean }
  | { kind: "thinking"; text: string; truncated?: boolean }
  | {
      kind: "tool";
      name: string;
      summary: string;
      result?: { text: string; truncated?: boolean; isError?: boolean };
      /**
       * An image this call touched: an absolute gallery path (rendered in place of the tool line), or a
       * `data:` URL for one the tool returned inline, like a browser screenshot (rendered under it).
       */
      image?: string;
    };

/** One image under a harness scratchpad. Mirrors `GalleryImage` in bridge/gallery.ts. */
export interface GalleryImage {
  path: string;
  name: string;
  project: string;
  session: string;
  size: number;
  mtime: number;
}

/** What a session artifact is, and therefore how the client renders it. Mirrors bridge/artifacts.ts. */
export type ArtifactKind = "image" | "markdown" | "html";

/**
 * One session artifact — an image/HTML/Markdown file the card's session wrote or mentioned, served
 * FROM THE CARD'S WORKTREE (not the gallery's scratchpad). Mirrors `ArtifactInfo` in
 * bridge/artifacts.ts: `path` is the absolute in-worktree path the client echoes back to the file
 * endpoint, which the bridge confines to the server-derived worktree root.
 */
export interface ArtifactInfo {
  path: string;
  name: string;
  rel: string;
  kind: ArtifactKind;
  size: number;
  mtime: number;
}

/** One Markdown/HTML document under a harness scratchpad. Mirrors `GalleryDoc` in bridge/gallery.ts. */
export interface GalleryDoc {
  path: string;
  name: string;
  project: string;
  session: string;
  kind: Exclude<ArtifactKind, "image">;
  size: number;
  mtime: number;
}

/** GET /api/gallery — every scratchpad's images plus its Markdown/HTML documents, newest first. */
export interface GalleryListing {
  images: GalleryImage[];
  docs: GalleryDoc[];
}

/**
 * One turn. `user`/`assistant` are speech; the other two are not, and render set apart so they can't
 * be mistaken for it — `summary` is Claude's own compaction summary, `note` is machine-injected
 * content that still belongs on screen (a background task finishing, a local command's output).
 */
export interface TranscriptEntry {
  uuid: string;
  ts: string;
  role: "user" | "assistant" | "summary" | "note";
  parts: TranscriptPart[];
}

/**
 * GET /api/pane/:id/history — real conversation history, read from the agent's own session log.
 *
 * This is NOT terminal scrollback and can't be: a Claude pane runs on the terminal's alternate
 * screen, which keeps no scrollback ring, so Herdr only ever holds the visible viewport. `available:
 * false` is an ordinary answer (a shell pane, a harness with no session log, or the feature off) —
 * the UI hides the History affordance rather than showing an error.
 */
export type PaneHistoryResponse =
  | { paneId: string; available: false; reason: "disabled" | "no-session" | "no-log" | "unsupported" }
  | {
      paneId: string;
      available: true;
      /** Oldest-first, ready to render top-down. */
      entries: TranscriptEntry[];
      /** Older turns exist before `entries[0]` — page with `?before=<its uuid>`. */
      hasMore: boolean;
      total: number;
      fileTruncated: boolean;
      /** Messages submitted while the agent was busy, not yet taken or recalled — oldest first. */
      queued: string[];
    };

export type ActionResponse =
  | { ok: true }
  | { ok: false; error: string; textDelivered?: boolean };

export type UploadResponse = { ok: true; path: string } | { ok: false; error: string };

/** A freshly-created shell pane — enough to navigate into before the next poll lands. */
export interface CreatedPane {
  paneId: string;
  workspaceId: string;
  workspaceLabel: string;
  tabId: string;
  cwd: string;
}

/** Result of creating a new tab/space — on success `pane` is the fresh shell to navigate into. */
export type CreateResponse = { ok: true; pane: CreatedPane } | { ok: false; error: string };

/** Where a pane opened from a Project page landed: hc (in herdr-app) or herdr 0.9, and whether `auto` fell back to 0.9. */
export interface OpenedPlace {
  engine: "hc" | "herdr09";
  fallback: boolean;
  /** hc: herdr-app's space and tab; herdr 0.9: its workspace, no tab. */
  place: { space: string; tab: string | null };
}

export type OpenInRepoResponse = ({ ok: true; pane: CreatedPane } & OpenedPlace) | { ok: false; error: string };

export interface BridgeConfig {
  push: boolean;
  vapidPublicKey: string;
  /** Build id of the bundle the bridge is currently serving (for stale-cache detection). */
  build?: string;
}

/**
 * Notification type preferences (GET/POST /api/notifications/prefs). Which agent statuses push, set
 * bridge-wide (fans out to every device, like the snooze). Mirrors NotifyPrefs in bridge/notify-prefs.ts.
 */
export interface NotifyPrefs {
  /** Push when an agent becomes blocked (waiting on your input). Default on. */
  blocked: boolean;
  /** Push when an agent finishes its task (once per card) or a run finishes. Default on. */
  done: boolean;
  /** Push when a new Collie version is available (a restart or upgrade is waiting). Default on. */
  updates: boolean;
  /** Let the copilot REPHRASE the push subtitle into one clean sentence, once it answers. Default
   *  off — an extra agent turn on the copilot's own quota, and a no-op unless the copilot itself is
   *  enabled. Off still gets a subtitle: the agent's own last line, read from the transcript. */
  copilotSubtitle: boolean;
  /** Push when the BOARD reports a card whose work has stopped and which nothing will restart — its
   *  pane vanished, or its handoff never landed. Default on. One switch for the whole family. */
  board: boolean;
  /** « Lots : taire les cartes en cours » — during a launched lot whose repo has a live orchestrator,
   *  the lot's cards stay silent; the board pushes its end, the orchestrator its questions. Default on. */
  lots: boolean;
  /** The language the push is written in — the app's own, sent by lib/notify-lang.ts. */
  lang: "en" | "fr";
}

/**
 * One past notification, as the bell's history lists it. Mirrors NotifyLogEntry in
 * bridge/notify-log.ts. In-memory on the bridge, so it resets when the bridge restarts.
 */
export interface NotifyLogEntry {
  id: number;
  /** When it fired (epoch ms). */
  ts: number;
  /** The pane that pinged, and where it lived. Absent on a BOARD entry — a fact the board journalled
   *  (bridge/board-notify.ts) has no terminal behind it. Nothing renders either one. */
  agent?: string;
  workspaceLabel?: string;
  cwd: string;
  /** `stalled` and `ready` are the board's own (bridge/board-notify.ts): a card whose work stopped
   *  and which nothing will restart, and a card a finished predecessor has just unblocked. */
  status: "blocked" | "done" | "stalled" | "note";
  /** The pane that pinged — the entry deep-links to it. ABSENT on a board entry, which is what sends
   *  its tap to the card instead. */
  paneId?: string;
  /** Registry name of the pane's session; absent for the primary. */
  session?: string;
  /** The card the alert was about — the subject of the sentence the bell recomposes. The pane's own
   *  names are not carried: no notification surface names the pane (docs/dev/NOTIFY_AUDIT.md §2.6). */
  cardTitle?: string;
  /** The card this entry's pane backed and its status when the alert fired — the bell renders the
   *  same "Review · <card>" the push sent, and taps through to the same card. */
  cardId?: string;
  cardStatus?: string;
  /** Whether it left as a push (true) or stayed in the bell only (false). */
  pushed: boolean;
  /** What happened, when the status alone does not say it — rendered in the reader's language. */
  fact?: NotifyFact;
  /** What the entry is, derived by the bridge from its source (bridge/notify-category.ts). Absent
   *  from a bridge not yet restarted: the bell then shows it as to-do, never folds it. */
  category?: "todo" | "shipped" | "info";
  /** The copilot-authored account of what actually happened, patched in after the fact once it
   *  answers — absent when the copilot subtitle is off, disabled, or hadn't answered yet when this
   *  entry aged out of the bridge's 50-entry ring. */
  subtitle?: string;
  /** Set when you tap the entry — the bell's badge only counts what is still unread. */
  read?: boolean;
}

/** Lower sorts first — "needs you" at the top. Mirrors STATUS_RANK on the server. */
export const STATUS_RANK: Record<AgentStatus, number> = {
  blocked: 0,
  working: 1,
  unknown: 2,
  idle: 3,
  done: 4,
};

export const STATUS_LABEL: Record<AgentStatus, string> = {
  blocked: "needs you",
  working: "working",
  idle: "idle",
  done: "done",
  unknown: "unknown",
};
