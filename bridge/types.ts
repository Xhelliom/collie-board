// Domain model for the bridge. These are OUR types, decoupled from Herdr's wire shapes
// (which live only in mux/herdr09.ts). The rest of the app talks in these terms.

import type { AgentTask } from "./agent-work.ts";
import type { TranscriptEntry } from "./transcript.ts";

// Re-exported so the wire surface has ONE import site: a consumer of PaneHistoryResponse gets the
// entry shape from here too, without reaching into the parser module.
export type { TranscriptEntry, TranscriptPart } from "./transcript.ts";
export type { ArtifactInfo, ArtifactKind } from "./artifacts.ts";

export type AgentStatus = "idle" | "working" | "blocked" | "done" | "unknown";

/**
 * A single pane the user might want to monitor or drive. Usually an agent-bearing pane (the
 * triage home), but also a bare **shell** pane (`kind:"shell"`, `agent:"shell"`) once we surface
 * those so a freshly-created tab/space is reachable and you can launch your own agent in it.
 */
export interface AgentView {
  paneId: string;
  workspaceId: string;
  workspaceLabel: string;
  workspaceNumber: number;
  tabId: string;
  agent: string;
  status: AgentStatus;
  cwd: string;
  focused: boolean;
  /** "agent" for an agent-bearing pane, "shell" for a bare shell. Defaults to "agent" when absent. */
  kind?: "agent" | "shell";
  /** User-set pane label (herdr `pane.rename`), when one is set; absent when the pane is unlabelled. */
  paneLabel?: string;
  /** The engine the pane runs on (ADR 0052 §4.2) — set only while the herd mixes engines, for the badge. */
  engine?: "herdr09" | "hc";
  /** hc only: the herdr-app space and tab the board filed it in — absent for a terminal it did not start. */
  appPlace?: { space: string; tab: string };
  /**
   * Claude's OWN session name, set in-agent via `/rename` and read out of the pane's rendered text
   * (see `extractClaudeSessionName` in state-engine.ts). Claude-only and derived, not a wire field —
   * absent for unnamed sessions and every non-claude pane. Display priority is `paneLabel` first.
   */
  sessionName?: string;
  /**
   * The agent's own session id (Herdr `agent_session.value`), present only when the agent reported
   * an id-kind session. Its presence is what tells the UI a transcript may exist for this pane, so
   * the History affordance can be offered without a speculative fetch. The history endpoint
   * re-derives this server-side from the pane id and NEVER trusts a client-supplied value.
   */
  agentSessionId?: string;
  /**
   * The agent's own session as a PATH (`agent_session.kind === "path"` — herdr's `AgentSessionRefKind`
   * is the enum `["id","path"]`, and `herdr pane report-agent` exposes both). An agent whose sessions
   * aren't filed by cwd designates one this way: a Codex rollout lives under
   * `~/.codex/sessions/YYYY/MM/DD/`, which neither the uuid lookup nor the by-cwd fallback can find
   * (AGENT_COMPAT.md §4-5). Same contract as {@link agentSessionId}: herdr's value, never a client's,
   * and the history endpoint re-derives it from the pane id — then confines it (`confinedSessionPath`)
   * before anything reads bytes.
   */
  agentSessionPath?: string;
  /**
   * Upper bound on the lines a `recent` read of this pane can return — Herdr's scrollback depth plus
   * the viewport. This is the ONLY reliable "is there more scrollback" signal: `PaneRead.truncated`
   * is always false even when a read cut history off, which is why the mirror's "Load older" button
   * never used to appear. A pane on the alternate screen (any Claude agent) reports just its viewport
   * here, because the alt screen keeps no scrollback ring at all. Absent on older Herdr servers.
   */
  readableLines?: number;
  /**
   * The card's branch — the fork's addition, present only when this pane backs an open card session
   * (see cards.ts `withCardFields`).
   */
  branch?: string;
  /** The card this pane backs, id and title — same gating as `branch`, from the same lookup. */
  cardId?: string;
  cardTitle?: string;
  /** …and its status, which is what tells the in-app surfaces a finished pane's card is now waiting
   *  to be READ: the toast then says `Review` and taps through to the card rather than the terminal
   *  (notify-content.ts, docs/dev/NOTIFY_AUDIT.md §4.1). Snapshot-fresh, so no ordering problem here — unlike
   *  the push, which has to re-read it when its debounce expires (§4.2). Deliberately `string` and
   *  not db.ts's `CardStatus`: the only reader compares it to one literal, and this file has no
   *  business importing the board's database module for it. */
  cardStatus?: string;
  /** A handoff note was written automatically before this card session's prompt cache expired, and
   *  the cache has since gone cold: the pane screen offers a fresh session from it (auto-handoff.ts).
   *  Same gating as `cardId`. */
  handoffReady?: boolean;
  /** « En main » (ADR 0058): the operator has this pane's card in hand. Same gating as `cardId`. */
  held?: boolean;
  /**
   * Context occupancy for ANY agent pane, card-backed or launched by hand (see context.ts
   * `ContextTracker.enrich` — UI_AUDIT.md G3). Held in the tracker's memory, never in the database:
   * for a pane with no card it is runtime state. Lags `branch` by design — it appears only after the
   * tracker's first successful transcript read (REFRESH_MS), and possibly never (level 3).
   */
  ctxPct?: number;
  ctxTokens?: number;
  /** The model behind the pane's newest turn, as a short label (« Opus 5.5 »), from the same transcript
   *  read as `ctxPct`; `effort` only when that turn's row states it. Absent rather than guessed. */
  model?: string;
  effort?: string;
  /** Short descriptions of the subagents this pane's Claude session has running (subagents.ts),
   *  overlaid by `ContextTracker.enrich` at its cadence. Absent when none — or not a Claude pane. */
  subagents?: string[];
  /** The task list of this pane's Claude session (agent-work.ts), same overlay and cadence. Absent
   *  when there is none, or when every task is done. */
  tasks?: AgentTask[];
  /** Labels of the commands it left running in the background (agent-work.ts). Absent when none. */
  background?: string[];
  /** Its newest words, one line (Claude, agent-work.ts `lastSaid`), same overlay and cadence. Absent until it has said something. */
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

/** A Herdr workspace ("space") — a project-scoped container of tabs. From `workspace.list`. */
export interface WorkspaceView {
  workspaceId: string;
  number: number;
  label: string;
  /** Whether this is the focused workspace in the desktop TUI (read-only; we never set focus). */
  focused: boolean;
  activeTabId: string;
  tabCount: number;
  paneCount: number;
}

/** A tab within a workspace (a layout/view holding one or more panes). From `tab.list`. */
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
 * One entry in the snapshot's `sessions` list — a herdr session this bridge fronts. Additive: a
 * single-session deployment reports exactly one (the primary), so nothing about the UI changes.
 */
export interface SessionSummary {
  /** Registry name, e.g. "default" or "collie-demo". Client passes this back as `?session=`. */
  name: string;
  /** The session cfg.socketPath points at — all pre-multi-session behaviour maps to it. */
  isPrimary: boolean;
  /** Whether this session's last poll succeeded (a stale/unreachable socket reads false). */
  reachable: boolean;
  /** Agent-pane count (0 when unreachable). */
  agents: number;
  /** Agent panes currently working / blocked (0 when unreachable). */
  working: number;
  blocked: number;
}

/**
 * Per-device authorisation state for the requesting client (see `deviceAuth()` in server.ts).
 * Reported in the snapshot so the UI can show a read-only state. Optional on the wire so an older
 * bridge (or a response from before the feature existed) simply reads as "not enforced".
 */
export interface DeviceAuth {
  /** Whether per-device authorisation is enforced at all (COLLIE_BOARD_DEVICE_HEADER is set). */
  enforced: boolean;
  /** The opaque device identifier from the trusted header, or null if absent / feature off. */
  device: string | null;
  /** Whether this device may perform sensitive (terminal-driving / structural) actions. */
  authorized: boolean;
}

// ── REST response shapes (the browser polls these; see server.ts) ──────────────

/** GET /api/snapshot — the current herd view. */
export interface SnapshotResponse {
  bridge: BridgeStatus;
  /** Per-device authorisation for the requesting client; absent when the feature is off. */
  device?: DeviceAuth;
  /** Agent-bearing panes, triage-sorted (the home list). */
  agents: AgentView[];
  /** Bare shell panes (no agent) — surfaced so freshly-created tabs/spaces are reachable. */
  shellPanes: AgentView[];
  /** All spaces (workspaces) and their tabs, for the space/tab navigator. */
  workspaces: WorkspaceView[];
  tabs: TabView[];
  /**
   * Every herdr session this bridge fronts (primary first, then alphabetical). Always present; a
   * single-session deployment lists just the primary, so the switcher UI can stay hidden.
   */
  sessions: SessionSummary[];
  /** The copilot's own pane, when it has one (primary session only) — so the client can leave its
   *  traffic out of the foreground toast, the same way the bridge already keeps it out of push and
   *  history. Optional — a bridge with the feature off, or predating it, simply omits it. */
  copilotPaneId?: string | null;
  /** The lead's pane, same reason, same posture (run.ts). */
  leadPaneId?: string | null;
  /** Notifications: the active snooze deadline (epoch ms) or null, plus how many UNREAD alerts the
   *  history holds — the bell's badge, so it needs no poll of its own. */
  notifications?: { snoozedUntil: number | null; count?: number };
  /** Update-availability signal. Optional — a stale bridge that predates the field simply omits it,
   *  which the client reads as "no info" (see bridge/update.ts). */
  update?: UpdateStatus;
  ts: number;
}

/**
 * GET /api/snapshot `update` — whether the running plugin is behind (see bridge/update.ts). Both a
 * newer upstream RELEASE (`releaseAvailable` + `latest`) and a rebuilt-but-not-restarted bridge
 * PROCESS (`bridgeStale`) surface here; the client shows one banner, `bridgeStale` taking precedence.
 */
export interface UpdateStatus {
  /** The running bridge/plugin version, captured at process start. */
  current: string;
  /** Newest upstream release (dotted `X.Y.Z`, no leading `v`), or null if unknown/none yet. */
  latest: string | null;
  /** GitHub release page for `latest` (the banner links to it), or null when `latest` is unknown. */
  latestUrl: string | null;
  /** `latest` is strictly newer than `current`. */
  releaseAvailable: boolean;
  /** The running process is behind the on-disk bridge source — needs `systemctl --user restart collie-board`. */
  bridgeStale: boolean;
  /** The restart command to show: the Herdr action, or the ctl script under herdr-core (bridge/ctl-command.ts). */
  restartCommand?: string;
  /** When the upstream check last completed (epoch ms), or null if it hasn't run yet. */
  checkedAt: number | null;
}

/** GET /api/pane/:id — recent terminal output for one agent (ANSI/SGR, rendered colored). */
export interface PaneReadResponse {
  paneId: string;
  text: string;
  truncated: boolean;
  /** Herdr's monotonic pane revision — passed through for the client's prompt-select race guard. */
  revision: number;
}

/**
 * GET /api/pane/:id/history — real conversation history for a pane, read from the agent's own
 * session log. This is NOT terminal scrollback: a Claude pane runs on the alternate screen, so no
 * scrollback exists to page (see transcript.ts). `available:false` is the normal answer for a pane
 * with no agent session (`no-session`), an agent kind whose transcript this bridge cannot read
 * (`unsupported`), a session with nothing on disk yet (`no-log`), or a bridge with the feature
 * switched off (`disabled`).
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
      /** Turns available in the parsed window. */
      total: number;
      /** The log exceeded the read cap, so only its tail was parsed. */
      fileTruncated: boolean;
      /** Messages submitted while the agent was busy, not yet taken or recalled — oldest first. */
      queued: string[];
    };

/**
 * POST /api/pane/:id/{reply,keys} — result of a send. Discriminated on `ok`: a failure always
 * carries the reason Herdr rejected it. `textDelivered` distinguishes the reply partial-failure case
 * (text was typed but the submit keypress failed) so the client knows NOT to resend — resending would
 * duplicate the already-typed text. Absent/false ⇒ nothing landed, so a resend is safe.
 */
export type ActionResponse =
  | { ok: true }
  | { ok: false; error: string; textDelivered?: boolean };

/** POST /api/pane/:id/upload — image saved to a host file; `path` is the absolute path to ref. */
export type UploadResponse = { ok: true; path: string } | { ok: false; error: string };

/** A freshly-created shell pane — enough for the client to navigate into before the next poll. */
export interface CreatedPane {
  paneId: string;
  workspaceId: string;
  workspaceLabel: string;
  tabId: string;
  cwd: string;
}

/**
 * POST /api/tab | /api/workspace — created a new tab/space with a fresh shell. On success `pane`
 * is that shell, so the client can navigate straight into it before the next poll lands.
 */
export type CreateResponse = { ok: true; pane: CreatedPane } | { ok: false; error: string };

/** GET /api/config — bridge capabilities and the build id (push setup + stale-cache detection). */
export interface BridgeConfig {
  push: boolean;
  vapidPublicKey: string;
  /** Build id of the bundle the bridge is currently serving (for stale-cache detection). */
  build?: string;
}

/** Rank for triage ordering — lower sorts first ("NEEDS YOU" at the top). */
export const STATUS_RANK: Record<AgentStatus, number> = {
  blocked: 0,
  working: 1,
  unknown: 2,
  idle: 3,
  done: 4,
};
