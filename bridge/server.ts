import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join, normalize, sep } from "node:path";
import { adapterFor, type AgentAdapter } from "./adapters.ts";
import type { AuditLog } from "./audit.ts";
import { handleBoardRoute, isBoardPath } from "./board-routes.ts";
import { HELD_ERROR, paneHeld, touchHeld, writerOf } from "./held.ts";
import { recordOperatorSaid } from "./operator-said.ts";
import { handleFilesRoute } from "./files-view.ts";
import { handleGalleryRoute } from "./gallery.ts";
import { withCardFields } from "./cards.ts";
import type { ContextTracker } from "./context.ts";
import type { CostTracker } from "./cost.ts";
import type { CopilotCoordinator } from "./copilot.ts";
import type { BoardDb } from "./db.ts";
import { hcSocketPath, type Config } from "./config.ts";
import { MuxUnsupported, type MachineEngine, type Mux, type PaneRead } from "./mux/mux.ts";
import { CompositeMux } from "./mux/composite.ts";
import { handleExitRoute, protocolWatch } from "./exit-criteria.ts";
import { handleAboutRoute, readService } from "./about.ts";
import { collectHealth, handleHealthRoute } from "./health.ts";
import { precompressed } from "./precompressed.ts";
import { computeEtag, conditionalJson, gzipJsonResponse, notModified } from "./http-cache.ts";
import type { NotifyLog } from "./notify-log.ts";
import { adoptLegacyPaneHeader } from "./legacy-names.ts";
import { DEFAULT_NOTIFY_PREFS, type NotifyPrefs, type NotifyPrefsStore } from "./notify-prefs.ts";
import type { Push, PushSubscription } from "./push.ts";
import { herdTagFor, type SessionRegistry } from "./sessions.ts";
import type { Snooze } from "./snooze.ts";
import type { UpdateMonitor } from "./update.ts";
import { handleRollback, handleUpdate, updateProgressFacts } from "./rollback.ts";
import type { StateEngine } from "./state-engine.ts";
import { SEEN_HEADER } from "./seen.ts";
import { redactAnsi, redactDeep } from "./redact.ts";
import { revealPane } from "./reveal.ts";
import { asPaste, stripControls } from "./paste.ts";
import { shellSplit } from "./shell-mode.ts";
import { processStartedAt } from "./proc.ts";
import { metered, routeCostSnapshot } from "./route-cost.ts";
import { handleNodeRoute, liveNodeActions, type LaunchedPane } from "./node.ts";
import { ClaudeTranscriptSource } from "./transcript.ts";
import { handlePeerRoute, PeerStore } from "./pairing.ts";
import { handleHerdRoute, PeerHerd } from "./peer-herd.ts";
import { leadPaneId } from "./run.ts";
import { RemoteIdle } from "./remote-idle.ts";
import { RemoteWrapup } from "./remote-wrapup.ts";
import { listRepos, scanRootsFor } from "./repos.ts";
import { confinedSessionPath, resolveWithoutSession, type TranscriptStore } from "./transcript.ts";
import { paneResolveOpts } from "./opencode-store.ts";
import { pageOpenCodeHistory } from "./opencode-transcript.ts";
import { handleArtifactFile, paneArtifactsResponse, worktreeForPane } from "./artifacts.ts";
import { ctlCommand } from "./ctl-command.ts";
import type {
  ActionResponse,
  AgentView,
  BridgeConfig,
  CreateResponse,
  DeviceAuth,
  PaneHistoryResponse,
  PaneReadResponse,
  SnapshotResponse,
  TranscriptEntry,
  UploadResponse,
} from "./types.ts";

// Image upload limits. Herdr's socket only carries text/keys, so we can't paste an image into the
// terminal — instead we save it to a host file and the client references its path in the message
// (the agent reads images by path). See uploadPane().
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
// Multipart wraps the file in a boundary + part headers, so a legitimately-sized image arrives a
// little over MAX_UPLOAD_BYTES on the wire. Allow a small slack for the Content-Length pre-check.
const MAX_UPLOAD_OVERHEAD = 64 * 1024; // 64 KB
// Hard cap the runtime enforces on ANY request body (Bun.serve maxRequestBodySize). Bigger than the
// upload cap + overhead so the handler's own 413 fires first for honest clients; this cuts off a
// chunked or lying client that never sends an accurate Content-Length. Sized for the largest
// handler cap, a card deliverable's 25 MB (bridge/deliverables.ts).
const MAX_REQUEST_BODY_BYTES = 26 * 1024 * 1024; // 26 MB
// Upper bound on the pane-read `lines` param — don't trust the client (or Herdr) to cap it.
const MAX_READ_LINES = 10_000;
const IMAGE_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

// The built PWA lives in web/dist (Vite output). If it's missing, the bridge still runs the API
// — only the static UI 503s with a hint to build.
const WEB_DIR = join(import.meta.dir, "..", "web", "dist");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

// Strict CSP. Scripts are external, hashed bundles (script-src 'self'); pane text is rendered by
// React as text nodes, never markup, so terminal output can't inject. 'unsafe-inline' is allowed
// for styles only (the toast library injects a <style> tag) — it can't execute code.
export const CSP =
  "default-src 'self'; connect-src 'self'; img-src 'self' data:; " +
  "style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self'; " +
  "manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'";

// Hardening headers set on EVERY response (static + API), applied centrally in the fetch wrapper.
// nosniff stops content-type confusion; no-referrer keeps the tailnet URL out of any Referer.
const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  // Dictation records from this origin only (ADR 0065); every other powerful feature stays default.
  "permissions-policy": "microphone=(self)",
};

// Loopback Host/Origin forms (with an optional port). A loopback Host is trusted — only tailscaled (or a
// co-located proxy) can reach the bridge's port; a loopback Origin only on that port (see checkAccess).
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const PANE_ROUTE = /^\/api\/pane\/([^/]+)(?:\/(reply|keys|upload|close|rename|history|reveal))?$/;
// `/api/pane/:id/artifacts` (the session-artifact LIST) and `/api/pane/:id/artifact` (one file's
// bytes). Kept out of PANE_ROUTE on purpose: the list carries a trailing `s`, and neither should be
// reachable as an action a POST could hit.
const PANE_ARTIFACTS_ROUTE = /^\/api\/pane\/([^/]+)\/artifacts$/;
const PANE_ARTIFACT_ROUTE = /^\/api\/pane\/([^/]+)\/artifact$/;
// Turns per history page. "Show entire history" means the WHOLE conversation, so the client asks for
// everything and this ceiling is a safety net against a pathological log, not the normal path — a
// 1400-turn session is ~1.4 MB raw / ~400 KB gzipped, which a tailnet link serves fine. The default
// only applies when a caller omits `limit` entirely.
const DEFAULT_HISTORY_LIMIT = 200;
const MAX_HISTORY_LIMIT = 5000;
// A tab supports rename + close — an action group like the pane route. The `/api/tab` POST above
// (create) is an exact match on `/api/tab`, so it never collides with this `/api/tab/<id>/<action>`.
const TAB_ACTION_ROUTE = /^\/api\/tab\/([^/]+)\/(rename|close)$/;
// One entry of the bell's history, by its log id — the only thing DELETE-able there.
const NOTIFY_LOG_ENTRY_ROUTE = /^\/api\/notifications\/log\/(\d+)$/;
const NOTIFY_LOG_READ_ROUTE = /^\/api\/notifications\/log\/(\d+)\/read$/;

export function startServer(opts: {
  cfg: Config;
  registry: SessionRegistry;
  push: Push;
  snooze: Snooze;
  notifyPrefs: NotifyPrefsStore;
  /** What has pinged, across every session — read by the app header's bell. */
  notifyLog: NotifyLog;
  updateMonitor: UpdateMonitor;
  audit: AuditLog;
  /** The board's durable store (the fork's addition). */
  board: BoardDb;
  /** The copilot, for the reformulation a card creation can request. Inert when disabled. */
  copilot: CopilotCoordinator;
  /**
   * The context gauge (primary session only). Its figures live in memory rather than in the board —
   * they cover panes with no card — so the snapshot route reads them from here.
   */
  context: ContextTracker | null;
  /** Per-card token cost (cost.ts), or null when transcripts are off. */
  cost?: CostTracker | null;
  /**
   * Per-agent divergence. The history route needs it: without herdr's `agent_session` a transcript is
   * resolved by DIRECTORY, which is only sound for an agent whose format we can actually read.
   */
  adapters: Record<string, AgentAdapter>;
  /**
   * The process's one transcript store (null when `HERDWISE_TRANSCRIPT=off`) — built in index.ts
   * because notify-subtitle.ts now shares it too (a copilot-authored push subtitle reads the same
   * parsed logs this route does). Its cache is keyed by absolute path, so sharing it across herdr
   * sessions is correct (two sessions can front panes whose agents write into the same
   * ~/.claude/projects root).
   */
  transcripts: TranscriptStore | null;
  /** The paired peers — built in index.ts, which a lot's run coordinator shares. */
  peers: PeerStore;
  /** Where the built PWA is read from — a test points it at its own. */
  webDir?: string;
}) {
  const { cfg, registry, push, snooze, notifyPrefs, notifyLog, updateMonitor, audit, board, copilot, context, adapters, transcripts } =
    opts;
  // Per-session background notifications live in each session's runtime (built by the factory in
  // index.ts, wired to its StateEngine transitions). The routes here only fan preference changes and
  // snooze-clears across every live session's coordinator.
  // The peer surface (`bridge/node.ts`), read at boot and replaced by the pairing routes on write
  // (`bridge/pairing.ts`): no peer in node.toml → /api/node/* is a 404.
  const { peers } = opts;
  const nodeLaunched = new Map<string, LaunchedPane>();
  // The paired peers' herds, read on the primary engine's tick (bridge/peer-herd.ts) — no timer.
  const remoteIdle = new RemoteIdle(opts.board);
  const remoteWrapup = new RemoteWrapup({ db: opts.board, fetch, outbound: () => peers.outbound() });
  const peerHerd = new PeerHerd({ fetch, outbound: () => peers.outbound(), alerts: () => registry.get()?.notifications, onRead: async (peer, agents) => { await remoteIdle.seen(peer, agents); await remoteWrapup.seen(peer, agents); } });
  registry.get()?.engine.onUpdate((snap) => void peerHerd.update(snap).catch(() => {}), "peerHerd");
  // This machine's engine, as its mux says it (ADR 0052 §8): for the machines page, its peers, the exit criteria.
  const localEngine = (): MachineEngine | null => {
    const h = registry.get()?.herdr;
    return h instanceof CompositeMux ? h.machineEngine() : h ? { engine: "herdr09", hc: null } : null;
  };
  registry.get()?.engine.onUpdate(protocolWatch(board, () => localEngine()?.hc ?? null), "exitProtocol");
  const nodeActions = liveNodeActions(
    () => registry.get()?.herdr ?? null,
    (h, paneId, txt, submit) => {
      const snap = registry.get()?.engine.current();
      const shell = submit ? shellSplit(snap, adapters, paneId, txt) : null;
      const sent = stripControls(shell?.rest ?? txt);
      return sendReplySteps(h, paneId, asPaste(snap, paneId, sent), submit, cfg.submitKeys, undefined, { text: sent, force: false }, shell?.prefix);
    },
    async (cwd) => {
      const path = await new ClaudeTranscriptSource(cfg.transcriptRoot).resolveByCwd(cwd);
      return path ? basename(path, ".jsonl") : null;
    },
  );

  const server = Bun.serve({
    hostname: cfg.host,
    port: cfg.port,
    // Runtime cap on any request body — a chunked/lying client is cut off here even if its
    // Content-Length is absent or false. The upload handler still does its own precise check.
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    // Bun's default 10 s cuts a card start mid-launch (worktree + agent ready + prompt): a peer's
    // launch is given 120 s by its caller (remote-launch.ts), so both sides hold the request longer.
    idleTimeout: 180,

    fetch: (request) => metered(request, async (req) => {
      adoptLegacyPaneHeader(req.headers); // an agent launched before Herdwise still says x-collie-pane
      const url = new URL(req.url);
      const { pathname } = url;

      // Session-scoped routes accept an optional `?session=<name>`; absent → the primary session
      // (identical to pre-multi-session behaviour). The name is only ever a registry Map lookup — it
      // never builds a path. An unknown name is a 404. Global routes below ignore the param entirely.
      const sessionName = url.searchParams.get("session") ?? undefined;
      const unknownSession = () =>
        jsonError(`unknown session: ${sessionName ?? ""}`, 404, req.headers.get("accept-encoding"));

      const primarySnap = () => registry.get()?.engine.current() ?? { agents: [], shellPanes: [], workspaces: [], tabs: [], bridge: "disconnected" };
      // ── Peer surface: another Collie reads this one, token-gated (the fork's addition) ──
      const peerRes = await handlePeerRoute(pathname, req, {
        store: peers,
        access: (level) => guard(req, cfg, level),
        audit: (action, detail) => audit.record({ action, detail }),
        json: (data, status) => (status ? secure(Response.json(data, { status })) : json(data, req.headers.get("accept-encoding"))),
        text,
        fetch,
        knownRepos: async () =>
          (await listRepos(board, primarySnap(), scanRootsFor(cfg.boardRepoRoots, homedir(), existsSync))).map((r) => r.path),
        agents: () => Object.keys(adapters),
      });
      if (peerRes) return peerRes;
      const nodeRes = await handleNodeRoute(pathname, req, {
        node: peers.node(),
        access: () => guard(req, cfg, "read"),
        audit: (action, peer, detail) => audit.record({ action, detail: { peer, ...detail } }),
        // Its pair id rides along, so a peer can tell which of its peers a synced pane id belongs to.
        // So do the board's own panes: a peer keeps them out of its herd's alerts, as we do (index.ts).
        snapshot: () => ({ ...primarySnap(), engine: localEngine(), pair: board.pairId(), boardPaneIds: [copilot.paneId, leadPaneId()].filter(Boolean) }),
        readPane: async (paneId) => {
          const rt = registry.get();
          return rt ? readPane(rt.herdr, cfg, paneId, url, req) : unknownSession();
        },
        readHistory: async (paneId) => {
          const rt = registry.get();
          return rt ? paneHistory(cfg, transcripts, rt.engine, rt.herdr, adapters, paneId, url, req) : unknownSession();
        },
        json: (data, status) => (status ? secure(Response.json(data, { status })) : json(data, req.headers.get("accept-encoding"))),
        text,
        actions: nodeActions,
        launched: nodeLaunched,
        version: updateMonitor.status().current,
      });
      if (nodeRes) return nodeRes;
      const herdRes = await handleHerdRoute(pathname, req, {
        herd: peerHerd,
        local: () => ({ name: peers.ownName(), engine: localEngine() }),
        outbound: () => peers.outbound(),
        fetch,
        guard: (level) => guard(req, cfg, level),
        device: () => deviceAuth(req, cfg).device,
        audit: (action, paneId, device, detail) => audit.record({ action, paneId, device, detail }),
        json: (data, status, tag) => (status ? secure(Response.json(data, { status })) : secure(conditionalJson(data, req, tag))),
        text,
      });
      if (herdRes) return herdRes;
      const exitRes = await handleExitRoute(pathname, req, {
        db: board,
        machines: () => [{ name: peers.ownName(), engine: localEngine() }, ...peerHerd.view().map((p) => ({ name: p.peer, engine: p.engine }))],
        guard: (level) => guard(req, cfg, level),
        audit: (action, detail) => audit.record({ action, device: deviceAuth(req, cfg).device, detail }),
        json: (data, status) => (status ? secure(Response.json(data, { status })) : json(data, req.headers.get("accept-encoding"))),
        text,
      });
      if (exitRes) return exitRes;
      const healthRes = await handleHealthRoute(pathname, req, {
        input: () => collectHealth(board, primarySnap(), registry.get()?.engine.lastDisconnectAt ?? null),
        guard: (level) => guard(req, cfg, level),
        json: (data) => json(data, req.headers.get("accept-encoding")),
        text,
      });
      if (healthRes) return healthRes;
      const aboutRes = await handleAboutRoute(pathname, req, {
        facts: async () => {
          const snap = primarySnap();
          const h = registry.get()?.herdr;
          const live = new Set(snap.bridge === "disconnected" ? [] : [...snap.agents, ...snap.shellPanes].map((p) => p.paneId));
          const up = updateMonitor.status();
          const lead = leadPaneId();
          return {
            version: { current: up.current, build: await buildId(), latest: up.latest, releaseAvailable: up.releaseAvailable, bridgeStale: up.bridgeStale, restart: ctlCommand("restart", localEngine()), update: ctlCommand("update", localEngine()), ...updateProgressFacts() },
            engine: localEngine(),
            hc: { reachable: h instanceof CompositeMux && h.hcReachable, socket: hcSocketPath() },
            service: readService(),
            skipServe: cfg.skipServe,
            push: { enabled: push.enabled, devices: push.devices },
            copilot: { enabled: cfg.boardCopilot, alive: Boolean(copilot.paneId && live.has(copilot.paneId)) },
            lead: { paneId: lead, alive: Boolean(lead && live.has(lead)) },
            board: (() => {
              const c = opts.cost?.forBoard();
              return { known: Boolean(c?.known), tokens: c ? c.tokens.input + c.tokens.output + c.tokens.cacheWrite + c.tokens.cacheRead : 0 };
            })(),
            peers: peerHerd.view().map((p) => ({ name: p.peer, state: p.state })),
          };
        },
        guard: (level) => guard(req, cfg, level),
        json: (data) => json(data, req.headers.get("accept-encoding")),
        text,
      });
      if (aboutRes) return aboutRes;

      // ── Live state (polled by the client) ────────────────────────────────
      if (pathname === "/api/snapshot") {
        const gate = checkAccess(req, cfg);
        if (!gate.ok) return text(gate.reason, 403);
        const rt = registry.get(sessionName);
        if (!rt) return unknownSession();
        const { agents, shellPanes, workspaces, tabs, bridge } = rt.engine.current();
        const device = deviceAuth(req, cfg);
        // The board is bound to the PRIMARY session (see the /api/cards block below) — only its
        // panes can match an open card session, so a non-primary snapshot is left untouched. One
        // query, reused for both pane lists, rather than one per list.
        const openSessions = rt.isPrimary ? board.listOpenSessions() : [];
        // Context occupancy is pane-scoped, not card-scoped (UI_AUDIT.md G3), so it comes from the
        // tracker's memory rather than the card join. Agent panes only: a bare shell has no
        // transcript to read. The `isPrimary` gate is CORRECTNESS, not thrift — pane ids are only
        // unique within one herdr server, so a "w1:p1" from another session would otherwise be
        // handed the primary's percentage.
        const agentViews = withCardFields(agents, openSessions, board);
        // Tag every snapshot poll with the on-disk build id so an open client notices a live rebuild
        // between polls — the no-service-worker self-update path (web/src/lib/self-update.ts).
        const snap = {
            bridge,
            // Only report device state when the feature is on, so an off deployment sends nothing new.
            ...(device.enforced ? { device } : {}),
            agents: rt.isPrimary && context ? context.enrich(agentViews) : agentViews,
            shellPanes: withCardFields(shellPanes, openSessions, board),
            workspaces,
            tabs,
            sessions: registry.list(),
            // The copilot's own pane, when it has one — so the client can keep its notifications out
            // of the foreground toast the same way the bridge already keeps them out of push/history
            // (see notify-subtitle.ts's sibling guard in index.ts). Never the workspace LABEL
            // (operator-configurable via HERDWISE_COPILOT_WORKSPACE): a pane id can't be renamed
            // out from under this. Primary-only, like every other card/copilot fact.
            copilotPaneId: rt.isPrimary ? copilot.paneId : null,
            leadPaneId: rt.isPrimary ? leadPaneId() : null,
            notifications: { snoozedUntil: snooze.until(), count: notifyLog.count() },
            update: { ...updateMonitor.status(), restartCommand: ctlCommand("restart", localEngine()) },
          };
        // Polled on every screen: an unchanged herd costs a 304. `ts` stays out of the tag, or no poll
        // would ever match; the 304 carries the build header too (withBuildHeader), so self-update holds.
        return withBuildHeader(
          secure(conditionalJson({ ...snap, ts: Date.now() } satisfies SnapshotResponse, req, snap)),
          await buildId(),
        );
      }

      // ── Board (the fork's addition) ──────────────────────────────────────
      // Bound to the PRIMARY herdr session, deliberately: a card's pane id only means anything
      // inside the server that issued it, and the board is a single-machine, single-herd object.
      // Multi-session cards would need a session column on every row for no use case that exists.
      if (isBoardPath(pathname)) {
        const rt = registry.get();
        if (!rt) return unknownSession();
        const boardRes = await handleBoardRoute(pathname, req, {
          db: board,
          copilot,
          engine: rt.engine,
          herdr: rt.herdr,
          cfg,
          audit,
          session: rt.name,
          guard: (level) => guard(req, cfg, level),
          device: deviceAuth(req, cfg).device,
          adapters,
          peers,
          ...(opts.cost && { cardCost: (id: string) => opts.cost!.forCard(id), cost: opts.cost }),
          history: (id) =>
            paneHistory(cfg, transcripts, rt.engine, rt.herdr, adapters, id, new URL("http://voice/?limit=1000"), new Request("http://voice/")),
          paneContext: (id) =>
            context?.enrich(rt.engine.current().agents.filter((a) => a.paneId === id) as never)[0]?.ctxPct ?? null,
          paneModel: (id) => {
            const p = context?.enrich(rt.engine.current().agents.filter((a) => a.paneId === id) as never)[0];
            return { ...(p?.model && { model: p.model }), ...(p?.effort && { effort: p.effort }) };
          },
          json: (data, status) => {
            if (status !== undefined) {
              return secure(
                new Response(JSON.stringify(data), {
                  status,
                  headers: { "content-type": "application/json; charset=utf-8" },
                }),
              );
            }
            // The board's reads are POLLED — the card list on every board screen, the detail on
            // every card screen — so an unchanged one should cost a 304, exactly like a pane read.
            // Same client-managed scheme as `fetchPane`: `no-store` stands (privacy), and the
            // client keeps the (etag, body) pair itself rather than leaning on the browser cache.
            if (req.method !== "GET") return json(data, req.headers.get("accept-encoding"));
            return secure(conditionalJson(data, req));
          },
          text,
        });
        if (boardRes) return boardRes;
      }

      // ── Gallery: the images agents leave in their scratchpads (the fork's addition) ──
      // Read-only and session-agnostic — the files are keyed by the HARNESS's own project/session
      // layout, which has nothing to do with a herdr session. The whole servable set is decided
      // inside gallery.ts against one fixed root; nothing here widens it.
      if (pathname.startsWith("/api/gallery")) {
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        const res = await handleGalleryRoute(pathname, req);
        if (res) return secure(res);
      }

      // ── Structural creates: new tab / new space (each opens a fresh shell pane) ──
      if (pathname === "/api/tab" && req.method === "POST") {
        const denied = guard(req, cfg, "write");
        if (denied) return denied;
        const rt = registry.get(sessionName);
        if (!rt) return unknownSession();
        return createTab(rt.herdr, rt.engine, req, audit, deviceAuth(req, cfg).device, rt.name);
      }
      if (pathname === "/api/workspace" && req.method === "POST") {
        const denied = guard(req, cfg, "write");
        if (denied) return denied;
        const rt = registry.get(sessionName);
        if (!rt) return unknownSession();
        return createWorkspace(rt.herdr, req, audit, deviceAuth(req, cfg).device, rt.name);
      }

      // ── Tab actions: rename (set its label) / close (kill it + every pane in it) ──
      const tabMatch = pathname.match(TAB_ACTION_ROUTE);
      if (tabMatch && req.method === "POST") {
        const denied = guard(req, cfg, "write");
        if (denied) return denied;
        const rt = registry.get(sessionName);
        if (!rt) return unknownSession();
        const tabId = decodeURIComponent(tabMatch[1]!);
        const action = tabMatch[2];
        const device = deviceAuth(req, cfg).device;
        if (action === "close") return closeTab(rt.herdr, tabId, req, audit, device, rt.name);
        return renameTab(rt.herdr, tabId, req, audit, device, rt.name);
      }

      // ── Per-pane read / send ─────────────────────────────────────────────
      const paneMatch = pathname.match(PANE_ROUTE);
      if (paneMatch) {
        const paneId = decodeURIComponent(paneMatch[1]!);
        const action = paneMatch[2];
        // Reading a pane is allowed for any access-gated client; every action (reply/keys/upload/
        // close) types into or restructures a terminal, so it additionally needs an authorised device.
        // `history` is a READ despite being an action segment — it only ever reads a log off disk.
        const denied = guard(req, cfg, action && action !== "history" ? "write" : "read");
        if (denied) return denied;
        const rt = registry.get(sessionName);
        if (!rt) return unknownSession();
        const { herdr, name: session } = rt;
        // Every action is a write; attribute it to the authorised device for the audit trail.
        // `history` is a read, so it gets no device attribution (nothing is written to attribute).
        const device = action && action !== "history" ? deviceAuth(req, cfg).device : null;

        if (!action && req.method === "GET") {
          // The app's own pane screen says so with a header (bridge/seen.ts) — a finished agent you open is seen.
          if (req.headers.has(SEEN_HEADER)) rt.engine.seen.mark(paneId);
          return readPane(herdr, cfg, paneId, url, req);
        }
        if (action === "history" && req.method === "GET")
          return paneHistory(cfg, transcripts, rt.engine, herdr, adapters, paneId, url, req);
        // « En main » (ADR 0058, held.ts): the operator writing to a worker takes its card; an agent is refused.
        const operator = writerOf(req.headers) === "operator";
        if ((action === "reply" || action === "keys") && req.method === "POST") {
          if (operator) touchHeld(board, paneId);
          else if (paneHeld(board, paneId)) return text(HELD_ERROR, 409);
        }
        if (action === "reply" && req.method === "POST") return replyPane(herdr, cfg, paneId, req, audit, device, session, (txt) => operator && recordOperatorSaid(board, paneId, txt), rt.engine, adapters);
        if (action === "keys" && req.method === "POST") return keysPane(herdr, paneId, req, audit, device, session);
        if (action === "upload" && req.method === "POST") return uploadPane(cfg, paneId, req, audit, device, session);
        if (action === "close" && req.method === "POST") return closePane(herdr, paneId, req, audit, device, session);
        if (action === "rename" && req.method === "POST") return renamePane(herdr, paneId, req, audit, device, session);
        if (action === "reveal" && req.method === "POST") return secure(await revealPane(herdr, paneId, req, audit, device, session, cfg.readLines));
        return text("method not allowed", 405);
      }

      // ── Files the agent names in its prose, read-only (bridge/files-view.ts — the fork's addition) ──
      if (pathname.startsWith("/api/pane/") && /\/files?(\/exists)?$/.test(pathname)) {
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        const rt = registry.get(sessionName);
        if (!rt) return unknownSession();
        const res = await handleFilesRoute(pathname, req, (paneId) => {
          const snap = rt.engine.current();
          if (snap.bridge === "disconnected") return undefined;
          return [...snap.agents, ...snap.shellPanes].find((a) => a.paneId === paneId)?.cwd;
        });
        if (res) return secure(res);
      }

      // ── Session artifacts (the fork's addition) ──────────────────────────
      // The images/HTML/Markdown a card's session wrote or mentioned, readable from the phone. Both
      // are READ-only and both are confined to the CARD's worktree: the root is derived server-side
      // from the card backing the pane (`worktreeForPane`), never from the request — the client only
      // ever echoes back absolute paths this module itself offered (see artifacts.ts).
      if (pathname.startsWith("/api/pane/") && (pathname.endsWith("/artifact") || pathname.endsWith("/artifacts"))) {
        const artifactsMatch = pathname.match(PANE_ARTIFACTS_ROUTE);
        const fileMatch = pathname.match(PANE_ARTIFACT_ROUTE);
        if (artifactsMatch || fileMatch) {
          if (req.method !== "GET") return text("method not allowed", 405);
          const denied = guard(req, cfg, "read");
          if (denied) return denied;
          const rt = registry.get(sessionName);
          if (!rt) return unknownSession();
          const paneId = decodeURIComponent((artifactsMatch ?? fileMatch)![1]!);
          const worktree = await worktreeForPane(board, paneId);
          if (fileMatch) return secure(await handleArtifactFile(worktree?.root ?? null, req));
          // The artifact LIST also scans the conversation for files the agent MENTIONED — the same
          // conversation the history route serves, via the same resolution, so neither can drift.
          // Best-effort and on-demand (the artifacts surface opens, never the poll loop): a pane
          // with no readable transcript simply contributes no mentions.
          let entries: TranscriptEntry[] | null = null;
          if (cfg.transcript && transcripts !== null) {
            const { agents, shellPanes } = rt.engine.current();
            const pane = [...agents, ...shellPanes].find((a) => a.paneId === paneId);
            if (pane && pane.kind !== "shell") {
              // A full-window request: mention scanning wants the whole conversation, not the
              // reading view's tail. The transcript store's cache makes this one read per open.
              // Best-effort the whole way down: a transcript that can't be READ (corrupt, locked,
              // gone mid-request) contributes no mentions — the written-file list still serves.
              try {
                const page = await resolvePanePage(
                  cfg,
                  transcripts,
                  rt.herdr,
                  adapters,
                  pane,
                  new URL(`http://artifacts/?limit=${MAX_HISTORY_LIMIT}`),
                  agents,
                );
                if (page !== null) entries = page.entries;
              } catch {
                /* mentions only — the diff-derived list below stands on its own */
              }
            }
          }
          return secure(
            await paneArtifactsResponse({
              worktree,
              entries,
              acceptEncoding: req.headers.get("accept-encoding"),
            }),
          );
        }
      }

      // ── Misc API ─────────────────────────────────────────────────────────
      if (pathname === "/api/config") {
        // Read-level, like the other non-terminal endpoints. Nothing here is secret — the VAPID
        // public key is handed to every browser by design — but this was the one route that skipped
        // checkAccess entirely, so HERDWISE_PUBLIC_HOSTS didn't cover it and a rebound DNS name could
        // still read the build id. The client only ever calls this same-origin, and a refusal can't
        // be mistaken for an outage: ConnectionBanner short-circuits to AuthErrorBanner before its
        // red-state probe runs. Noted in #32.
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        return json({
          push: push.enabled,
          vapidPublicKey: push.publicKey,
          build: await buildId(),
        } satisfies BridgeConfig, req.headers.get("accept-encoding"));
      }
      if (pathname === "/api/subscribe" && req.method === "POST") {
        // Read-level: registering for push isn't terminal-driving, so a read-only device may still
        // subscribe to notifications.
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return text("bad subscription", 400);
        }
        if (!isPushSubscription(body)) return text("bad subscription", 400);
        await push.addSubscription(body);
        return secure(new Response(null, { status: 204 }));
      }
      if (pathname === "/api/notifications/snooze" && req.method === "POST") {
        // Managing your own notification quiet-hours isn't terminal-driving — read-level, like subscribe.
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return text("bad request", 400);
        }
        const until = (body as { snoozedUntil?: unknown }).snoozedUntil;
        if (until !== null && typeof until !== "number") return text("bad snoozedUntil", 400);
        await snooze.set(until);
        // Snoozing should also clear whatever's already on the lock screen — across every session,
        // since snooze is bridge-wide. Each session owns its own notification slot (tag).
        if (snooze.isMuted()) {
          for (const rt of registry.all()) {
            void push.send({ type: "clear", tag: herdTagFor(rt.isPrimary, rt.name) });
          }
        }
        return json({ snoozedUntil: snooze.until() }, req.headers.get("accept-encoding"));
      }
      if (pathname === "/api/notifications/log" && req.method === "GET") {
        // What has pinged (newest first, every session). Read-level like the rest of this block —
        // and it only ever restates alerts this bridge already pushed to the device.
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        return json({ entries: notifyLog.recent() }, req.headers.get("accept-encoding"));
      }
      if (pathname === "/api/notifications/log/read-all" && req.method === "POST") {
        // Empty the badge in one gesture, without emptying the history — same read-level, same
        // idempotence as the per-entry mark. Sits above the /(\d+)/ routes below; it can't collide
        // with them (they only match digits), it just reads in the order the bell uses them.
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        notifyLog.markAllRead();
        return secure(new Response(null, { status: 204 }));
      }
      {
        // Forget one entry. Read-level like the rest of this block — dropping your own record of a
        // ping isn't terminal-driving — and idempotent: an id that's already gone still answers 204.
        const match = pathname.match(NOTIFY_LOG_ENTRY_ROUTE);
        if (match && req.method === "DELETE") {
          const denied = guard(req, cfg, "read");
          if (denied) return denied;
          notifyLog.remove(Number(match[1]));
          return secure(new Response(null, { status: 204 }));
        }
      }
      {
        // Mark one entry read — what the badge stops counting. Same read-level, same idempotence.
        const match = pathname.match(NOTIFY_LOG_READ_ROUTE);
        if (match && req.method === "POST") {
          const denied = guard(req, cfg, "read");
          if (denied) return denied;
          notifyLog.markRead(Number(match[1]));
          return secure(new Response(null, { status: 204 }));
        }
      }
      if (pathname === "/api/notifications/prefs") {
        // Which agent statuses push (bridge-wide). Read-level like snooze — managing your own
        // notification preferences isn't terminal-driving.
        if (req.method === "GET") {
          const denied = guard(req, cfg, "read");
          if (denied) return denied;
          return json(notifyPrefs.current(), req.headers.get("accept-encoding"));
        }
        if (req.method === "POST") {
          const denied = guard(req, cfg, "read");
          if (denied) return denied;
          let body: unknown;
          try {
            body = await req.json();
          } catch {
            return text("bad request", 400);
          }
          const patch = parseNotifyPrefsPatch(body);
          if (!patch) return text("bad prefs", 400);
          const updated = await notifyPrefs.set(patch);
          // Prefs may have just disabled a kind — retract any pending/outstanding alerts of it, in
          // every live session (prefs are bridge-wide; each session has its own coordinator).
          for (const rt of registry.all()) rt.notifications.applyPrefs();
          return json(updated, req.headers.get("accept-encoding"));
        }
        return text("method not allowed", 405);
      }
      // What each route costs, since boot (route-cost.ts) — the fork's addition.
      if (pathname === "/api/diag/routes" && req.method === "GET") {
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        return json(routeCostSnapshot(), req.headers.get("accept-encoding"));
      }
      if (pathname === "/api/update/check" && req.method === "POST") {
        // Force an immediate upstream check (the "check for updates" button), instead of waiting for
        // the periodic timer. Read-level — checking a version isn't terminal-driving — and idempotent
        // (the monitor de-dupes concurrent checks). Returns the fresh status the client revalidates on.
        const denied = guard(req, cfg, "read");
        if (denied) return denied;
        await updateMonitor.checkRelease();
        return json(updateMonitor.status(), req.headers.get("accept-encoding"));
      }

      // Roll back to the previous release (bridge/rollback.ts) — fork-only.
      if (pathname === "/api/update/rollback") {
        const denied = guard(req, cfg, req.method === "GET" ? "read" : "write");
        if (denied) return denied;
        return handleRollback(req, updateMonitor.status().current);
      }
      // Update to the newest release through the same update action — fork-only, POST only.
      if (pathname === "/api/update/apply") {
        const denied = guard(req, cfg, "write");
        if (denied) return denied;
        return handleUpdate(req);
      }

      // ── Static PWA (with SPA fallback) ───────────────────────────────────
      return serveStatic(pathname, req.headers.get("accept-encoding"), opts.webDir);
    }),
  });

  console.log(`[bridge] listening on http://${cfg.host}:${cfg.port}  (poll ${cfg.pollMs}ms)`);
  if (cfg.deviceHeader) {
    console.log(
      `[bridge] per-device auth ON: trusting '${cfg.deviceHeader}', ${cfg.deviceAllowlist.length} device(s) allowlisted`,
    );
  }
  for (const w of startupWarnings(cfg)) console.warn(w);

  return server;
}

/**
 * The security-posture warnings emitted once at startup, as plain strings (each already prefixed
 * `[bridge] WARNING:`). Pure + exported so the exact set that fires for a given {@link Config} is
 * unit-testable without standing up Bun.serve; the bootstrap in {@link startServer} just logs each
 * via `console.warn`. The identity-gate advice forks on {@link Config.skipServe}: behind a reverse
 * proxy the `Tailscale-User-Login` header is never injected, so trustedUser is inert (nag toward
 * HERDWISE_DEVICE_HEADER instead), whereas under `tailscale serve` an empty trustedUser is the open
 * door Variant A closes.
 */
export function startupWarnings(cfg: Config): string[] {
  const warnings: string[] = [];
  if (cfg.host !== "127.0.0.1" && cfg.host !== "localhost") {
    warnings.push(
      `[bridge] WARNING: bound to ${cfg.host}, not loopback — identity checks may be bypassable`,
    );
  }
  if (cfg.deviceHeader && cfg.deviceAllowlist.length === 0) {
    warnings.push(
      `[bridge] WARNING: HERDWISE_DEVICE_HEADER set but HERDWISE_DEVICE_ALLOWLIST is empty — every device is read-only`,
    );
  }
  if (cfg.skipServe) {
    // Reverse-proxy mode: no tailscale serve injects Tailscale-User-Login, so checkAccess never has
    // an identity to enforce — trustedUser is dead config. Only nag when it's set (a likely mistake).
    if (cfg.trustedUser) {
      warnings.push(
        `[bridge] WARNING: HERDWISE_TRUSTED_USER has no effect under HERDWISE_SKIP_SERVE=1 — without tailscale serve in front, the Tailscale-User-Login header is never injected. Use HERDWISE_DEVICE_HEADER for per-device auth (see README → Variant C).`,
      );
    }
  } else if (!cfg.trustedUser) {
    warnings.push(
      `[bridge] WARNING: HERDWISE_TRUSTED_USER is empty — any tailnet device/user that reaches the bridge gets full write access. Set it to your tailnet login (see README → Variant A).`,
    );
  }
  if (cfg.anyHost) {
    warnings.push(
      `[bridge] WARNING: HERDWISE_ANY_HOST is on — Host-header validation is OFF (DNS rebinding not blocked). Unset it and list your hosts in HERDWISE_PUBLIC_HOSTS.`,
    );
  } else if (cfg.publicHosts.length === 0 && cfg.allowedOrigins.length === 0) {
    warnings.push(
      `[bridge] WARNING: HERDWISE_PUBLIC_HOSTS is empty and no tailnet name was found — only loopback is answered. Set it to the host your phone opens.`,
    );
  }
  return warnings;
}

async function readPane(
  herdr: Mux,
  cfg: Config,
  paneId: string,
  url: URL,
  req: Request,
): Promise<Response> {
  const linesParam = Number.parseInt(url.searchParams.get("lines") ?? "", 10);
  // Clamp to a sane ceiling — don't trust the client (or Herdr) to bound an enormous read.
  const lines =
    Number.isFinite(linesParam) && linesParam > 0
      ? Math.min(linesParam, MAX_READ_LINES)
      : cfg.readLines;
  // Un-wrapped scrollback: Herdr hands back the logical lines, without the terminal's own column
  // cuts, so the mirror's CSS `pre-wrap` becomes the only wrap — at the phone's real width instead
  // of the host terminal's. Opt-in and reserved to the raw-terminal escape hatch, where every Claude
  // grammar is already bypassed: the box-drawing detectors need fixed-width lines, and this takes
  // them away. A boolean flag, not a free-form `source=`, so a client can't ask for an arbitrary one.
  const unwrapped = url.searchParams.get("unwrapped") === "1";
  try {
    // "ansi" so the client can render a faithful, colored terminal mirror.
    const read = await herdr.readPane(
      paneId,
      unwrapped ? "recent_unwrapped" : "recent",
      lines,
      "ansi",
    );
    const data = paneReadResponse(paneId, read);
    // ETag is derived from the serialised body — if content hasn't changed the client gets a 304
    // and skips the whole transfer (the big win on a cellular link).
    const bodyStr = JSON.stringify(data);
    const etag = computeEtag(bodyStr);
    // Tag pane polls too (both the 304 and the full body), so a client that only has a pane open —
    // not the home snapshot — still observes a live rebuild between polls.
    const build = await buildId();
    if (notModified(req.headers.get("if-none-match"), etag)) {
      // RFC 7232 §4.1: 304 MUST echo the ETag; body MUST be empty.
      return withBuildHeader(
        secure(
          new Response(null, {
            status: 304,
            headers: { etag, "cache-control": "no-store" },
          }),
        ),
        build,
      );
    }
    return withBuildHeader(
      secure(gzipJsonResponse(data, req.headers.get("accept-encoding"), { etag })),
      build,
    );
  } catch (err) {
    const message = (err as Error).message;
    // A pane that no longer exists is NOT an upstream failure: herdr answered perfectly, and what it
    // said is that this pane is gone (closed, or its agent finished). 502 made the client treat a
    // permanent, ordinary fact as a flaky connection and retry it every 1.5 s forever — which is how
    // a closed pane turned into a "reconnecting" banner that never stopped blinking. 404 says the
    // true thing, and it is a status the client can act on.
    if (isPaneGone(message)) return text(message, 404);
    return text(`herdr read failed: ${message}`, 502);
  }
}

/**
 * True when a herdr error means "no such pane" rather than "the call failed". Matched on herdr's own
 * error code, which it returns as `pane_not_found: pane <id> not found`. Pure + exported for the test.
 */
export function isPaneGone(message: string): boolean {
  return message.includes("pane_not_found");
}

/**
 * Map a Herdr pane read to the REST response body. Pure + exported so the `revision` passthrough
 * (the client's prompt-select race guard depends on it) is covered by the bridge unit tests without
 * standing up Bun.serve / the socket client.
 */
export function paneReadResponse(paneId: string, read: PaneRead): PaneReadResponse {
  return { paneId, text: redactAnsi(read.text), truncated: read.truncated, revision: read.revision };
}

/**
 * Parse the history page params. Pure + exported so the clamping is unit-tested without Bun.serve.
 * `before` (page backwards) and `after` (follow the live tail) are opaque cursors — a turn's uuid,
 * which only ever reaches an in-memory `findIndex` — so they need no validation beyond length; neither
 * ever touches the filesystem.
 */
export function historyParams(url: URL): { limit: number; before?: string; after?: string } {
  const raw = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
  const limit =
    Number.isFinite(raw) && raw > 0 ? Math.min(raw, MAX_HISTORY_LIMIT) : DEFAULT_HISTORY_LIMIT;
  const before = url.searchParams.get("before");
  const after = url.searchParams.get("after");
  // A cursor each way is contradictory; `after` wins, because a follower asking for what's new must
  // not be paged backwards by a `before` left over from the same client's archive view.
  const cursor = after && after.length <= 100
    ? { after }
    : before && before.length <= 100
      ? { before }
      : {};
  return { limit, ...cursor };
}

/**
 * GET /api/pane/:id/history — the conversation history a pane's terminal cannot provide.
 *
 * The session id is resolved HERE, from the live snapshot, keyed by pane id — the client never sends
 * one. That is the whole safety story for a route that reads files: the only client-controlled inputs
 * are a pane id (a Map lookup) and an opaque cursor (an array lookup).
 *
 * THREE RESOLUTIONS, because the first two usually aren't there. `agent_session` only exists once the
 * optional `herdr integration install <agent>` hook is in place — a plain install reports none, so
 * gating on it alone answered `no-session` for most users and made this whole feature inert. It comes
 * in either kind herdr defines: an `id` (a uuid we look up under the transcript root), or a `path`
 * naming the log outright — the only workable form for an agent whose sessions aren't filed by cwd,
 * and the one a Codex integration would report (AGENT_COMPAT.md §5). A reported path still goes
 * through `confinedSessionPath` before a byte is read. Without either we resolve the way the context
 * gauge does: the pane's foreground process, then its directory (see `resolveWithoutSession`) — or,
 * for an `opencodeDb` agent, the OpenCode session store (opencode-store.ts).
 *
 * That LAST resolution is the one that resolves BY DIRECTORY, which is only sound for an agent whose
 * transcript format we can actually read — otherwise a codex pane sitting in a directory Claude once
 * ran in would be served Claude's conversation. Hence the two guards below: never a shell, and never
 * an agent whose adapter claims no readable source — neither guard applies to a session herdr NAMED,
 * which by construction is this pane's own log. A wrong transcript is worse than no transcript.
 *
 * `unsupported` vs `no-session` is deliberate: `no-session` means the pane genuinely has no agent in
 * it (a bare shell, a vanished pane). An agent pane whose kind keeps no readable transcript answers
 * `unsupported` instead, so the phone can say WHY there is nothing to read rather than claim the
 * pane has no session.
 */
async function paneHistory(
  cfg: Config,
  transcripts: TranscriptStore | null,
  engine: StateEngine,
  herdr: {
    paneProcess(paneId: string): Promise<{ pid: number; cwd: string } | null>;
    /** The pane's terminal, used to identify WHICH log this pane is showing (see below). */
    readPane(paneId: string, source: "recent", lines: number, format: "ansi"): Promise<{ text: string }>;
  },
  adapters: Record<string, AgentAdapter>,
  paneId: string,
  url: URL,
  req: Request,
): Promise<Response> {
  const accept = req.headers.get("accept-encoding");
  const unavailable = (reason: "disabled" | "no-session" | "no-log" | "unsupported") =>
    json({ paneId, available: false, reason } satisfies PaneHistoryResponse, accept);

  if (!cfg.transcript || transcripts === null) return unavailable("disabled");

  const { agents, shellPanes } = engine.current();
  const pane = [...agents, ...shellPanes].find((a) => a.paneId === paneId);
  // No pane or a bare shell: there genuinely is no agent session. An AGENT pane whose kind keeps
  // no transcript this bridge can read is a different answer — `unsupported`, so the phone says
  // why instead of claiming the pane has no session.
  if (!pane || pane.kind === "shell") return unavailable("no-session");
  const adapter = adapterFor(adapters, pane.agent);
  if (!pane.agentSessionId && !pane.agentSessionPath && !adapter.context && !adapter.opencodeDb)
    return unavailable("unsupported");

  try {
    const page = await resolvePanePage(cfg, transcripts, herdr, adapters, pane, url, agents);
    if (page === null) return unavailable("no-log");
    // ETag on the body: a followed idle pane answers 304 (the parse is cached by size/mtime).
    return conditionalJson({ paneId, available: true, ...redactDeep(page) } satisfies PaneHistoryResponse, req);
  } catch (err) {
    return text(`transcript read failed: ${(err as Error).message}`, 502);
  }
}

/**
 * The pane-transcript type this route (and the artifact list) serves. Shared so the two can never
 * disagree about which conversation a pane owns.
 */
type PaneTranscriptPage = Omit<PaneHistoryResponse & { available: true }, "paneId" | "available">;

/**
 * One pane's parsed conversation, windowed by `url`'s `limit`, or null when nothing could be read.
 *
 * The resolution body of the history route, extracted because the session-artifact list wants the
 * SAME conversation (its "mentioned" files) and must not re-implement a four-branch resolution that
 * could drift. All four branches below are inherited unchanged from the history route, including its
 * two guards' *spirit* — the caller (paneHistory) has already refused an agent whose kind keeps no
 * readable source, so a directory-based guess never serves another agent's log.
 */
async function resolvePanePage(
  cfg: Config,
  transcripts: TranscriptStore,
  herdr: {
    paneProcess(paneId: string): Promise<{ pid: number; cwd: string } | null>;
    /** The pane's terminal, used to identify WHICH log this pane is showing (see below). */
    readPane(paneId: string, source: "recent", lines: number, format: "ansi"): Promise<{ text: string }>;
  },
  adapters: Record<string, AgentAdapter>,
  pane: AgentView,
  url: URL,
  /** Every agent pane — an opencode pane sharing its directory with another needs the mirror. */
  agents: readonly AgentView[],
): Promise<PaneTranscriptPage | null> {
  const params = historyParams(url);
  const adapter = adapterFor(adapters, pane.agent);
  const openCodePage = async () =>
    pageOpenCodeHistory(cfg.boardOpenCodeDb, {
      ...(await paneResolveOpts(pane, agents, herdr, processStartedAt)),
      ...params,
    });
  let page: PaneTranscriptPage | null;
  if (pane.agentSessionId) {
    page = await transcripts.page(pane.agentSessionId, params);
    // A reported id no JSONL log answers to can still be an opencode session (`ses_…`):
    // herdr names whatever the agent announced, and only the session store knows that shape.
    if (page === null && adapter.opencodeDb) page = await openCodePage();
  } else if (pane.agentSessionPath) {
    // herdr named the file itself — no resolution to do, just the containment every read here is
    // subject to. Null means refused or gone, which is the same answer as "no log".
    const path = await confinedSessionPath(pane.agentSessionPath);
    page = path === null ? null : await transcripts.pageAt(path, params);
  } else if (adapter.opencodeDb) {
    // OpenCode keeps its conversations in its own session store, not in JSONL logs — linked to
    // the pane by opencode-store.ts (directory, agent start, mirror), shared with the gauge.
    page = await openCodePage();
  } else {
    const path = await resolveWithoutSession({
      source: transcripts.source,
      paneProcess: (id) => herdr.paneProcess(id),
      startedAt: processStartedAt,
      paneId: pane.paneId,
      cwd: pane.cwd,
      // The mirror is ground truth — herdr returns it per PANE ID, so it can never be the wrong
      // conversation, which is the one thing the clock-based rules can get wrong. Only consulted
      // when several agents share a directory; this route is where being wrong is worst, since it
      // renders the whole thread.
      //
      // "ansi", NOT "text", and that is not a style choice: measured against herdr 0.7.5 on an
      // IDLE pane, `format:"text"` took 6541 ms where `format:"ansi"` took 1 ms — same pane, same
      // source, same line count (docs/reference/HERDR_API.md). The plain-text conversion appears to degrade
      // badly once a pane stops producing output. At 6.5 s every history poll blew the client's
      // 5 s budget, so reading mode sat at "reconnecting" on any agent that had finished. The
      // escape codes cost nothing here: mirrorFragments strips them before matching anyway.
      paneText: async (id) => (await herdr.readPane(id, "recent", 200, "ansi")).text,
    });
    page = path === null ? null : await transcripts.pageAt(path, params);
  }
  return page;
}

/** Just the two one-shot RPCs a reply needs — real Mux in the bridge, fake in tests. */
export interface ReplySender {
  sendPaneText(paneId: string, text: string): Promise<void>;
  sendPaneLine?(paneId: string, text: string, force: boolean): Promise<void>;
  sendPaneKeys(paneId: string, keys: string[]): Promise<void>;
  typePaneText?(paneId: string, text: string): Promise<void>;
}

/** Outcome of the two-step send. `textDelivered` is only meaningful on the failure branch. */
export type ReplyOutcome =
  | { ok: true; textDelivered: boolean }
  | { ok: false; error: string; textDelivered: boolean };

/**
 * The reply's two one-shot RPCs — type the text, then send the submit key(s) — as a pure function so
 * the partial-failure branch is unit-testable with a fake client. The important case: if the text
 * lands but the submit keypress fails, we surface a distinct, actionable error and `textDelivered:
 * true` so the client knows NOT to resend (which would duplicate the already-typed text). Pure +
 * exported.
 */
export type SleepFn = (ms: number) => Promise<void>;
const defaultSleep: SleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Pause between typing and Enter so the TUI accepts the submit key (preview-action polls ~350ms). */
const REPLY_SETTLE_MS = 350;
/** What the operator reads when asking an engine that cannot (hc) to type without sending. */
export const NO_TYPE_WITHOUT_ENTER = "This terminal can only receive text that is sent at once — typing without Enter is not available here";

export async function sendReplySteps(
  client: ReplySender,
  paneId: string,
  txt: string,
  submit: boolean,
  submitKeys: string[],
  sleep: SleepFn = defaultSleep,
  /** The reply unframed, for an engine whose one paste comes with Enter (hc): tried first when submitting. */
  line?: { text: string; force: boolean },
  /** Typed alone before the text, to open the agent's shell mode (shell-mode.ts). */
  shellPrefix?: string,
): Promise<ReplyOutcome> {
  let textDelivered = false;
  try {
    if (shellPrefix) {
      await (client.typePaneText ? client.typePaneText(paneId, shellPrefix) : client.sendPaneText(paneId, shellPrefix));
      await sleep(REPLY_SETTLE_MS);
    }
    if (submit && line?.text && client.sendPaneLine) {
      try {
        await client.sendPaneLine(paneId, line.text, line.force);
        return { ok: true, textDelivered: true };
      } catch (err) {
        if (!(err instanceof MuxUnsupported)) throw err; // herdr: the two calls below
      }
    }
    if (txt) {
      await client.sendPaneText(paneId, txt);
      textDelivered = true;
    }
    if (submit) {
      if (txt) await sleep(REPLY_SETTLE_MS);
      await client.sendPaneKeys(paneId, submitKeys);
    }
    return { ok: true, textDelivered };
  } catch (err) {
    if (textDelivered && submit) {
      // Text is already in the pane — only the submit failed. Tell the operator to check/submit it
      // by hand rather than resend, and flag textDelivered so a resend-on-error UI can hold off.
      return {
        ok: false,
        textDelivered: true,
        error: "typed into the pane but not submitted — check the pane before resending",
      };
    }
    // hc pastes only WITH Enter, and its keys are named keys, not text (HERDR_CORE_API.md §2).
    if (err instanceof MuxUnsupported && err.op === "sendPaneText") {
      return { ok: false, textDelivered, error: NO_TYPE_WITHOUT_ENTER };
    }
    return { ok: false, textDelivered, error: (err as Error).message };
  }
}

async function replyPane(
  herdr: Mux,
  cfg: Config,
  paneId: string,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
  onDelivered: (text: string) => void,
  engine: StateEngine,
  adapters: Record<string, AgentAdapter>,
): Promise<Response> {
  let body: { text?: string; submit?: boolean; force?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return text("bad body", 400);
  }
  const txt = body.text ?? "";
  const submit = body.submit ?? true;
  const ae = req.headers.get("accept-encoding");
  const shell = submit ? shellSplit(engine.current(), adapters, paneId, txt) : null;
  const sent = stripControls(shell?.rest ?? txt);
  const outcome = await sendReplySteps(herdr, paneId, asPaste(engine.current(), paneId, sent), submit, cfg.submitKeys, undefined, {
    text: sent,
    force: body.force === true,
  }, shell?.prefix);
  // Audit the attempt regardless of outcome — text may have landed even when the submit failed.
  audit.record({
    action: "reply",
    paneId,
    session,
    device,
    detail: { text: txt, submit, submitted: outcome.ok, textDelivered: outcome.textDelivered },
  });
  if (outcome.ok) {
    onDelivered(txt);
    return json({ ok: true } satisfies ActionResponse, ae);
  }
  return json(
    { ok: false, error: outcome.error, textDelivered: outcome.textDelivered } satisfies ActionResponse,
    ae,
  );
}

async function keysPane(
  herdr: Mux,
  paneId: string,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
): Promise<Response> {
  let body: { keys?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return text("bad body", 400);
  }
  const keys = Array.isArray(body.keys) ? body.keys.filter((k): k is string => typeof k === "string") : [];
  if (keys.length === 0) return text("no keys", 400);
  const ae = req.headers.get("accept-encoding");
  try {
    await herdr.sendPaneKeys(paneId, keys);
    audit.record({ action: "keys", paneId, session, device, detail: { keys } });
    return json({ ok: true } satisfies ActionResponse, ae);
  } catch (err) {
    return json({ ok: false, error: (err as Error).message } satisfies ActionResponse, ae);
  }
}

// Close a pane ("kill the agent"). Structural op — strictly less powerful than the text/keys
// injection the bridge already allows, so it stays within the existing remote-shell threat model.
async function closePane(
  herdr: Mux,
  paneId: string,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
): Promise<Response> {
  const ae = req.headers.get("accept-encoding");
  try {
    await herdr.closePane(paneId);
    audit.record({ action: "pane.close", paneId, session, device, detail: {} });
    return json({ ok: true } satisfies ActionResponse, ae);
  } catch (err) {
    return json({ ok: false, error: (err as Error).message } satisfies ActionResponse, ae);
  }
}

// Set or clear a pane's label. Structural metadata op — strictly less powerful than the text/keys
// injection the bridge already allows, so it stays within the existing remote-shell threat model.
// The body's `label` must be a string or null; a blank string clears (so a user can wipe a label by
// saving an empty field), which we send to Herdr as `label: null`.
async function renamePane(
  herdr: Mux,
  paneId: string,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
): Promise<Response> {
  const ae = req.headers.get("accept-encoding");
  let body: { label?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return text("bad body", 400);
  }
  if (body.label !== null && typeof body.label !== "string") return text("bad label", 400);
  const trimmed = typeof body.label === "string" ? body.label.trim() : "";
  const label = trimmed.length > 0 ? trimmed : null;
  try {
    await herdr.renamePane(paneId, label);
    audit.record({ action: "pane.rename", paneId, session, device, detail: { label } });
    return json({ ok: true } satisfies ActionResponse, ae);
  } catch (err) {
    return json({ ok: false, error: (err as Error).message } satisfies ActionResponse, ae);
  }
}

/**
 * Validate an untrusted tab-rename body's `label`. A tab label is a NON-null, NON-empty string:
 * herdr's `tab.rename` rejects `null`, and an empty string is stored literally (a blank tab chip)
 * rather than clearing to the default number — both live-verified 2026-07-19. So, unlike a pane label
 * (where a blank field clears to `null`), Collie has no "clear" for a tab and rejects a blank label.
 * Pure + exported so the rule is unit-testable without standing up Bun.serve.
 */
export function normalizeTabLabel(
  v: unknown,
): { ok: true; label: string } | { ok: false; error: string } {
  if (typeof v !== "string") return { ok: false, error: "bad label" };
  const label = v.trim();
  if (!label) return { ok: false, error: "label required" };
  return { ok: true, label };
}

// Set a tab's label. Structural metadata op — strictly less powerful than the text/keys injection the
// bridge already allows, so it stays within the existing remote-shell threat model. A tab has no
// "clear" (see normalizeTabLabel): a blank label is a 400, not a reset to the tab number.
async function renameTab(
  herdr: Mux,
  tabId: string,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
): Promise<Response> {
  const ae = req.headers.get("accept-encoding");
  let body: { label?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return text("bad body", 400);
  }
  const parsed = normalizeTabLabel(body.label);
  if (!parsed.ok) return text(parsed.error, 400);
  try {
    await herdr.renameTab(tabId, parsed.label);
    audit.record({ action: "tab.rename", session, device, detail: { tabId, label: parsed.label } });
    return json({ ok: true } satisfies ActionResponse, ae);
  } catch (err) {
    return json({ ok: false, error: (err as Error).message } satisfies ActionResponse, ae);
  }
}

// Close a tab, killing every pane inside it (live-verified 2026-07-19: the tab's panes disappear with
// it — see docs/reference/HERDR_API.md). Structural op — no more powerful than closing those panes one-by-one, which
// the bridge already allows via pane.close — so it stays within the existing remote-shell threat
// model. No body: the tab id is in the path.
async function closeTab(
  herdr: Mux,
  tabId: string,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
): Promise<Response> {
  const ae = req.headers.get("accept-encoding");
  try {
    await herdr.closeTab(tabId);
    audit.record({ action: "tab.close", session, device, detail: { tabId } });
    return json({ ok: true } satisfies ActionResponse, ae);
  } catch (err) {
    return json({ ok: false, error: (err as Error).message } satisfies ActionResponse, ae);
  }
}

// Create a new tab in a workspace, opening a fresh shell pane (you then launch your own agent in
// it). Structural — no more privilege than typing into an existing pane (you can already spawn a
// shell that way). `cwd` omitted => inherits the workspace dir. session.* stays unexposed.
async function createTab(
  herdr: Mux,
  engine: StateEngine,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
): Promise<Response> {
  let body: { workspaceId?: string; label?: string; cwd?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return text("bad body", 400);
  }
  const workspaceId = body.workspaceId?.trim();
  const ae = req.headers.get("accept-encoding");
  if (!workspaceId) return json({ ok: false, error: "workspaceId required" } satisfies CreateResponse, ae);
  try {
    const created = await herdr.createTab(workspaceId, { label: body.label, cwd: body.cwd });
    const label =
      engine.current().workspaces.find((w) => w.workspaceId === created.workspaceId)?.label ??
      created.workspaceId;
    audit.record({
      action: "tab.create",
      paneId: created.paneId,
      session,
      device,
      detail: { workspaceId, label: body.label, cwd: body.cwd },
    });
    return json({
      ok: true,
      pane: { ...created, workspaceLabel: label },
    } satisfies CreateResponse, ae);
  } catch (err) {
    return json({ ok: false, error: (err as Error).message } satisfies CreateResponse, ae);
  }
}

// Create a new workspace ("space") with a fresh shell pane. `cwd` defaults to the user's home dir
// when the client doesn't specify one (typing a path on a phone is painful) — it's a shell, so you
// can cd from there. Same structural-only threat model as createTab.
async function createWorkspace(
  herdr: Mux,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
): Promise<Response> {
  let body: { cwd?: string; label?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return text("bad body", 400);
  }
  const cwd = body.cwd?.trim() || homedir();
  const ae = req.headers.get("accept-encoding");
  try {
    const created = await herdr.createWorkspace({ cwd, label: body.label });
    audit.record({
      action: "workspace.create",
      paneId: created.paneId,
      session,
      device,
      detail: { label: body.label, cwd },
    });
    return json({
      ok: true,
      pane: {
        paneId: created.paneId,
        workspaceId: created.workspaceId,
        workspaceLabel: created.workspaceLabel ?? created.workspaceId,
        tabId: created.tabId,
        cwd: created.cwd,
      },
    } satisfies CreateResponse, ae);
  } catch (err) {
    return json({ ok: false, error: (err as Error).message } satisfies CreateResponse, ae);
  }
}

// Save an uploaded image to a host file and return its absolute path. The client then references
// that path in a message; Claude Code / Codex read images by path (the terminal can't take a
// pasted image over the socket). Validated by MIME and size; the filename is server-generated.
async function uploadPane(
  cfg: Config,
  paneId: string,
  req: Request,
  audit: AuditLog,
  device: string | null,
  session: string,
): Promise<Response> {
  const ae = req.headers.get("accept-encoding");
  // Reject an oversize upload by its declared Content-Length BEFORE buffering — req.formData()
  // reads the whole body into memory first, so a 100 MB "image" would be materialised just to fail
  // the size check below. Multipart adds a boundary + part headers, so allow a small slack.
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES + MAX_UPLOAD_OVERHEAD) {
    return secure(
      new Response(
        JSON.stringify({
          ok: false,
          error: "image too large (max 10 MB)",
        } satisfies UploadResponse),
        { status: 413, headers: { "content-type": "application/json; charset=utf-8" } },
      ),
    );
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return text("expected multipart form data", 400);
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return json({ ok: false, error: "no file" } satisfies UploadResponse, ae);
  }
  const ext = IMAGE_EXT[file.type];
  if (!ext) {
    return json({ ok: false, error: `unsupported type: ${file.type || "unknown"}` } satisfies UploadResponse, ae);
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return json({ ok: false, error: "image too large (max 10 MB)" } satisfies UploadResponse, ae);
  }
  try {
    const dir = join(cfg.stateDir, "uploads");
    // 0700 — uploads (and the state dir they live under) may hold sensitive images; keep them
    // owner-only. recursive:true applies the mode to any intermediate dirs it creates too.
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const safePane = paneId.replace(/[^A-Za-z0-9_-]/g, "_");
    const filename = `${safePane}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const fullPath = join(dir, filename);
    await Bun.write(fullPath, file);
    audit.record({
      action: "upload",
      paneId,
      session,
      device,
      detail: { filename: file.name, size: file.size, saved: filename },
    });
    return json({ ok: true, path: fullPath } satisfies UploadResponse, ae);
  } catch (err) {
    return json({ ok: false, error: (err as Error).message } satisfies UploadResponse, ae);
  }
}

/**
 * Access gate for the API:
 *  - Host allowlist (default on): the request's Host header must be a loopback form, a
 *    HERDWISE_PUBLIC_HOSTS entry (plus the tailnet name read at startup), or the host of an allowed
 *    origin — otherwise rejected, BEFORE any Origin logic (fail-closed). This defeats DNS rebinding,
 *    where a browser is tricked into sending Host==Origin==evil.example so a bare same-origin check
 *    trivially passes. HERDWISE_ANY_HOST=1 turns it off.
 *  - Same-origin only (Origin host must equal Host) — defeats cross-site requests/CSRF. Browsers
 *    omit Origin on same-origin GETs (so the snapshot poll passes); they send it on POSTs.
 *    localhost and explicitly-configured origins are also allowed.
 *  - Origin required for writes: a state-changing, non-GET (`level === "write"`) request with no
 *    Origin is trusted only from loopback (curl on the host). Browsers always send Origin on
 *    fetch/SW POSTs, so a missing Origin on a remote write is a non-browser or Origin-stripped
 *    request — reject it. GET stays exempt even at `level === "write"` (e.g. the backup export,
 *    write-gated only for its device-auth check below): browsers omit Origin on a same-origin GET.
 *  - Optional Tailscale identity: if a trusted user is configured, a non-loopback request must carry
 *    a matching `Tailscale-User-Login` — an absent one is refused too (a tagged or shared node). Loopback
 *    (local agents) and HERDWISE_SKIP_SERVE (no tailscale to inject it) stay exempt.
 */
export function checkAccess(
  req: Request,
  cfg: Config,
  level: "read" | "write" = "read",
): { ok: true } | { ok: false; reason: string } {
  const host = req.headers.get("host") ?? "";

  // Host-header allowlist, on unless the operator turned it off. Fail closed, before the Origin logic,
  // so a rebinding request (Host==Origin==evil) never reaches it.
  if (!cfg.anyHost && !isHostAllowed(host, cfg)) {
    return { ok: false, reason: "host not allowed" };
  }

  const origin = req.headers.get("origin");
  if (origin) {
    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      return { ok: false, reason: "bad origin" };
    }
    const originPort = url.port || (url.protocol === "https:" ? "443" : "80");
    // A loopback Origin is the bridge itself only on the bridge's own port: any other local page (a dev
    // server an agent started, a trap opened in the host's browser) could otherwise POST text/plain
    // — no CORS preflight — into a terminal. Upstream b4d3b01.
    const allowed =
      url.host === host ||
      (LOOPBACK_HOST.test(url.host) && originPort === String(cfg.port)) ||
      cfg.allowedOrigins.includes(origin);
    if (!allowed) return { ok: false, reason: "cross-origin rejected" };
  } else if (level === "write" && req.method !== "GET" && !LOOPBACK_HOST.test(host)) {
    // A mutating request with no Origin header from a non-loopback Host isn't a real browser request
    // — refuse. GET is exempt: browsers omit Origin on a same-origin GET even at the "write" level
    // (the backup export takes that level purely for the device-auth gate below, not because it
    // mutates), so requiring Origin here would reject the same legitimate request checkAccess("read")
    // already accepts without it.
    return { ok: false, reason: "origin required" };
  }

  if (cfg.trustedUser && !cfg.skipServe && !LOOPBACK_HOST.test(host)) {
    if (req.headers.get("tailscale-user-login") !== cfg.trustedUser) {
      return { ok: false, reason: "identity not trusted" };
    }
  }
  return { ok: true };
}

/**
 * Whether a Host header is one the bridge will answer to under the opt-in host allowlist: a loopback
 * form, an explicit HERDWISE_PUBLIC_HOSTS entry, or the host of a configured allowed origin. Pure +
 * exported for tests.
 */
export function isHostAllowed(host: string, cfg: Config): boolean {
  if (!host) return false;
  if (LOOPBACK_HOST.test(host)) return true;
  if (cfg.publicHosts.includes(host)) return true;
  return cfg.allowedOrigins.some((o) => {
    try {
      return new URL(o).host === host;
    } catch {
      return false;
    }
  });
}

/**
 * Combined API gate used by every handler. A request must always pass {@link checkAccess}
 * (same-origin / CSRF + optional Tailscale identity). A `"write"` request — one that types into a
 * terminal or creates panes — must additionally come from an authorised device (see
 * {@link deviceAuth}). Returns a 403 Response to short-circuit on denial, or null to proceed.
 *
 * Exported for tests: {@link deviceAuth} being correct in isolation proves nothing if this wiring
 * regresses, and the write/read asymmetry below is exactly what a device gate stands or falls on.
 */
export function guard(req: Request, cfg: Config, level: "read" | "write"): Response | null {
  const gate = checkAccess(req, cfg, level);
  if (!gate.ok) return text(gate.reason, 403);
  if (level === "write" && !deviceAuth(req, cfg).authorized) {
    return text("device not authorised", 403);
  }
  return null;
}

/**
 * Optional per-device authorisation, layered on top of {@link checkAccess}. Off by default; enabled
 * by setting HERDWISE_DEVICE_HEADER to the header a trusted upstream proxy injects, carrying an opaque
 * device identifier. The header is trusted only because the bridge binds loopback behind the proxy,
 * so a direct client can't forge it (the same trust basis as the Tailscale identity header). Matrix:
 *
 *   - feature off (no header configured) → not enforced, fully authorised (today's behaviour).
 *   - header absent                      → read-only, same as an unlisted device. Configuring the
 *                                          header is the operator asserting that the proxy sets it
 *                                          on every request, so a request without one did not come
 *                                          through that proxy and must not drive a terminal.
 *   - header present, value allowlisted  → authorised; the session is attributed to that device.
 *   - header present, value not listed   → read-only. The "unknown" sentinel is never authorised,
 *                                          and an empty allowlist makes every device read-only — a
 *                                          fail-closed default for a security toggle you turned on.
 *
 * "Read-only" is the whole scope of this gate, deliberately: {@link guard} consults it only for
 * `"write"`, so a header-less caller still reads panes. That is the existing design (a read-only
 * device is meant to watch), and this function does not change it. What changes is that a missing
 * header no longer counts as the operator.
 *
 * The absent-header case deliberately has no loopback exemption. It looks like the natural place for
 * one, but every supported front door is a proxy co-located with the bridge (tailscale serve and the
 * documented reverse proxies all connect to 127.0.0.1), so a loopback peer says nothing about
 * whether the caller is the operator on the host or a remote client whose proxy failed to inject the
 * header. Driving a pane from the host is still one flag away: send an allowlisted id yourself.
 */
export function deviceAuth(req: Request, cfg: Config): DeviceAuth {
  if (!cfg.deviceHeader) return { enforced: false, device: null, authorized: true };
  const raw = req.headers.get(cfg.deviceHeader);
  const device = raw?.trim() ? raw.trim() : null;
  if (!device) return { enforced: true, device: null, authorized: false };
  const authorized = device !== "unknown" && cfg.deviceAllowlist.includes(device);
  return { enforced: true, device, authorized };
}

// Apply the shared hardening headers (nosniff / no-referrer) to any response. Every response the
// bridge emits funnels through json(), text(), serveStatic(), or a handful of inline responses —
// all of which pass through here — so the headers are set exactly once, consistently.
function secure(res: Response): Response {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
  return res;
}

function json(data: unknown, acceptEncoding: string | null): Response {
  return secure(gzipJsonResponse(data, acceptEncoding));
}

/**
 * A JSON error body with a non-200 status (e.g. an unknown-session 404). The body is tiny (below the
 * gzip threshold), so a plain uncompressed JSON response is the whole story — no need for the gzip
 * path. `acceptEncoding` is accepted for call-site symmetry with {@link json} but not needed here.
 */
function jsonError(message: string, status: number, _acceptEncoding: string | null): Response {
  return secure(
    new Response(JSON.stringify({ error: message }), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    }),
  );
}

function text(body: string, status: number): Response {
  return secure(new Response(body, { status }));
}

/**
 * Validate an untrusted /api/notifications/prefs body into a partial patch. Only the known keys are
 * considered and each, if present, must be a boolean — a non-boolean value is rejected (null return
 * → 400). Unknown keys are ignored. An empty patch is valid (a no-op that echoes current prefs).
 * Pure + exported so the validation is unit-testable without Bun.serve.
 */
export function parseNotifyPrefsPatch(v: unknown): Partial<NotifyPrefs> | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const patch: Partial<NotifyPrefs> = {};
  // The KEYS COME FROM THE DEFAULTS, never a second list: this validator is the fourth place the
  // set of preferences was written out, and the fourth place is where one gets forgotten — a switch
  // that posts a key nobody whitelisted looks like it toggles and silently snaps back.
  for (const key of Object.keys(DEFAULT_NOTIFY_PREFS) as (keyof NotifyPrefs)[]) {
    if (!(key in o)) continue;
    if (key === "lang") {
      if (o.lang !== "en" && o.lang !== "fr") return null;
      patch.lang = o.lang;
      continue;
    }
    if (typeof o[key] !== "boolean") return null;
    patch[key] = o[key] as boolean;
  }
  return patch;
}

// Shape-check an untrusted /api/subscribe body before persisting it (a malformed sub would be
// stored keyed on `undefined` and silently never fire).
function isPushSubscription(v: unknown): v is PushSubscription {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  const keys = o.keys as Record<string, unknown> | undefined;
  return (
    typeof o.endpoint === "string" &&
    typeof keys === "object" &&
    keys !== null &&
    typeof keys.p256dh === "string" &&
    typeof keys.auth === "string"
  );
}

// Build id of the bundle currently on disk (written by the Vite build to dist/build-info.json).
// Surfaced via the X-Collie-Build header and /api/config so a stale, service-worker-cached client
// can tell it's behind. Cached by file mtime so a frontend rebuild (live, no restart) is picked up.
let buildCache: { id: string; mtime: number } | null = null;
async function buildId(): Promise<string> {
  try {
    const f = Bun.file(join(WEB_DIR, "build-info.json"));
    const mtime = f.lastModified;
    if (!buildCache || buildCache.mtime !== mtime) {
      const data = (await f.json()) as { id?: string };
      buildCache = { id: data.id ?? "unknown", mtime };
    }
    return buildCache.id;
  } catch {
    return "unknown";
  }
}

// The response header carrying the on-disk bundle's build id. A polling client reads it off every
// snapshot/pane response (web/src/lib/server-build.ts) to notice a live rebuild WITHOUT a service
// worker — the plain-HTTP deployments where the SW can't register, so the SW-based auto-reload never
// runs (see web/src/lib/self-update.ts). Also set on static responses (serveStatic). A named constant
// so both sides agree on the spelling.
export const BUILD_HEADER = "x-collie-build";

/**
 * Attach the current bundle's build id to a response so a polling client can observe a server-side
 * rebuild continuously, not just on a full document load. Pure given the id (the disk read stays in
 * buildId(), mtime-cached) — exported for unit tests.
 */
export function withBuildHeader(res: Response, id: string): Response {
  res.headers.set(BUILD_HEADER, id);
  return res;
}

/**
 * Resolve a request pathname to an absolute path under `webDir`, or null if it escapes. Pure +
 * exported for tests. The `full === webDir || full.startsWith(webDir + sep)` check rejects both
 * `..` traversal AND a sibling dir that merely shares the prefix (e.g. `web/dist-x` vs `web/dist`) —
 * a bare `startsWith(webDir)` would let the latter through.
 */
export function resolveStaticPath(
  pathname: string,
  webDir: string = WEB_DIR,
): { rel: string; full: string } | null {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const full = normalize(join(webDir, rel));
  if (full !== webDir && !full.startsWith(webDir + sep)) return null;
  return { rel, full };
}

async function serveStatic(pathname: string, acceptEncoding: string | null, webDir: string = WEB_DIR): Promise<Response> {
  const resolved = resolveStaticPath(pathname, webDir);
  if (!resolved) return text("forbidden", 403);
  let { rel, full } = resolved;

  let file = Bun.file(full);
  if (!(await file.exists())) {
    // SPA fallback: extension-less paths fall back to index.html; missing assets 404.
    if (extname(rel) === "") {
      rel = "index.html";
      full = join(webDir, "index.html");
      file = Bun.file(full);
      if (!(await file.exists())) {
        return text("frontend not built — run `bun run build` in web/", 503);
      }
    } else {
      return text("not found", 404);
    }
  }

  const ext = extname(full);
  const headers: Record<string, string> = {
    "content-type": CONTENT_TYPES[ext] ?? "application/octet-stream",
    [BUILD_HEADER]: await buildId(), // which bundle the server is serving (vs the client's stamp)
    "cache-control": cacheControlFor(rel),
  };
  if (ext === ".html") headers["content-security-policy"] = CSP;
  if (rel === "sw.js") headers["service-worker-allowed"] = "/";
  const sent = await precompressed(full, file, acceptEncoding);
  return secure(new Response(sent.file, { headers: { ...headers, ...sent.headers } }));
}

/**
 * Cache-Control for a served dist file, keyed by its path relative to web/dist. Hashed assets under
 * `assets/` are content-addressed, so cache them hard + immutable. EVERYTHING else — index.html,
 * sw.js, manifest.webmanifest, build-info.json, the favicons — is MUTABLE across a rebuild and must
 * always be revalidated (`no-cache`), so neither the browser NOR an intermediary reverse proxy can
 * pin a stale copy. This matters most for sw.js: a proxy that heuristically caches it (it shipped
 * with no Cache-Control before) starves `registration.update()` and wedges the whole SW update
 * pipeline — the exact failure the API-observed self-update (web/src/lib/self-update.ts) works around,
 * but which this header prevents at the source. Pure + exported for unit tests.
 */
export function cacheControlFor(rel: string): string {
  return rel.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache";
}
