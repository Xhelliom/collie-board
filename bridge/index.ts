import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { loadAdapters } from "./adapters.ts";
import { AuditLog, fileAuditAppender } from "./audit.ts";
import { AutoHandoff } from "./auto-handoff.ts";
import { IdleLanding } from "./idle-landing.ts";
import { LostAgentResumer } from "./resume-lost.ts";
import { BoardNotifier } from "./board-notify.ts";
import { reconcile, withCardFields } from "./cards.ts";
import { ReviewGuard } from "./review-guard.ts";
import { LateCommits } from "./late-commits.ts";
import { hcSocketPath, loadConfig, unreachableHerdrMessage } from "./config.ts";
import { ContextTracker } from "./context.ts";
import { CostTracker } from "./cost.ts";
import { createWindowResolver } from "./context-window.ts";
import { Copilot, CopilotCoordinator } from "./copilot.ts";
import { BoardDb, isAutoHandoffPending } from "./db.ts";
import { EventPoker } from "./event-poker.ts";
import { HandoffCoordinator } from "./handoff.ts";
import { WrapupCoordinator } from "./wrapup.ts";
import { createMux } from "./mux/mux.ts";
import {
  NotificationCoordinator,
  makeNotifySink,
  type FiredAlert,
  type NotifyClock,
} from "./notifications.ts";
import { enrichNotification, firstSubtitle, type SubtitleSources } from "./notify-subtitle.ts";
import { NotifyLog } from "./notify-log.ts";
import { NotifyPrefsStore } from "./notify-prefs.ts";
import { Push } from "./push.ts";
import { findOrchestrator, isOrchestratorAgent } from "./orchestrator.ts";
import { lotHoldsPush } from "./lot-push.ts";
import { GoalWatch, openGoalOf } from "./goal-mode.ts";
import { OrchestratorNudger } from "./orchestrator-nudge.ts";
import { HelpIdleStopper } from "./help-agent.ts";
import { HaltedWaker } from "./halted-wake.ts";
import { MentionWaker } from "./mention-wake.ts";
import { StuckCards } from "./stuck-card.ts";
import { prFollowHook } from "./pr-follow.ts";
import { isLeadPane, runHook } from "./run.ts";
import { PeerStore } from "./pairing.ts";
import { startServer } from "./server.ts";
import {
  deriveConfigRoot,
  herdTagFor,
  SessionRegistry,
  type SessionFactory,
} from "./sessions.ts";
import { sweepHeld } from "./held.ts";
import { Snooze } from "./snooze.ts";
import { StateEngine, type EngineSnapshot } from "./state-engine.ts";
import {
  bridgeStampSync,
  githubTagsFetcher,
  resolveUpdateRepo,
  UpdateMonitor,
  UpdateStateStore,
} from "./update.ts";
import { backfillBaseRefs, cardDiffStat, cardDiffSummary, diffStat } from "./git.ts";
import { ClaudeTranscriptSource, resolveWithoutSession, TranscriptStore } from "./transcript.ts";
import { processStartedAt } from "./proc.ts";
import { SWEEP_INTERVAL_MS, sweepUploads } from "./uploads.ts";
import { sweepOrphanDeliverables } from "./deliverables.ts";
import { sweepWorktrees } from "./worktree-sweep.ts";
import { Hlc, loadPairId } from "./journal.ts";
import { JournalSync } from "./journal-sync.ts";

// How often the registry rescans the filesystem for sessions that appeared/disappeared after boot.
const SESSION_REFRESH_MS = 15_000;
// Upstream release check cadence. Releases are rare, so poll every few hours; the first check is
// delayed so we never probe the network mid-boot.
const UPDATE_FIRST_DELAY_MS = 90_000;
const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

// Entry point: resolve config, wire the pieces, start polling and serving.
const cfg = loadConfig();

// Ensure the state dir exists with private (0700) perms before push/snooze/uploads write into it —
// it holds push subscription endpoints and uploaded images, so keep it owner-only.
await mkdir(cfg.stateDir, { recursive: true, mode: 0o700 });

// ── Process-global services, shared across every session ─────────────────────
const push = new Push(cfg);
await push.init();

const snooze = new Snooze(cfg);
await snooze.load();

const notifyPrefs = new NotifyPrefsStore(cfg);
await notifyPrefs.load();
// What pinged, across every session — the bell's history. In memory, process-global like push and
// snooze, so an entry survives the session that produced it going away.
const notifyLog = new NotifyLog();

// Append-only audit trail of write-level actions (see audit.ts). A write failure here is swallowed
// inside record() so it can never break the user action it's auditing.
const audit = new AuditLog(fileAuditAppender(join(cfg.stateDir, "audit.log")));

// The board's durable store. Lives in the state dir next to the audit log and the push
// subscriptions, so a single `rm -rf` of that directory resets the whole plugin's state.
const board = new BoardDb(join(cfg.stateDir, "board.db"));
// Cards filed before every card had a base get their repo's default once (git.ts). Idempotent.
void backfillBaseRefs(board).catch(() => {});
// Lots planned with a phase before their cards were filed in it (Projet counted 0 sur 0). Idempotent.
board.repairLotPhases();

// Per-agent divergence, resolved once at boot: shipped adapters/agents.toml, then the operator's.
const adapters = loadAdapters(cfg.adapterPaths);

// One transcript store for the process (null when COLLIE_BOARD_TRANSCRIPT=off): it caches parsed
// session logs across requests, keyed by absolute path, so sharing it is correct across herdr
// sessions AND across its two consumers — the pane-history route (server.ts) and the copilot-authored
// notification subtitle (notify-subtitle.ts, wired into the session factory below).
const transcripts = cfg.transcript ? new TranscriptStore(new ClaudeTranscriptSource(cfg.transcriptRoot)) : null;

// The copilot: one long-lived agent in its own workspace, driven exactly like a worker. Off unless
// COLLIE_BOARD_COPILOT is set — it draws on the same subscription the cards do.
// `snapshotRef` is filled in by the primary session factory below — the copilot needs the live herd
// to adopt an existing pane, and it is constructed before the engine exists.
let snapshotRef: () => EngineSnapshot = () => ({
  agents: [],
  shellPanes: [],
  workspaces: [],
  tabs: [],
  bridge: "disconnected",
});
const copilot = new Copilot(
  createMux(cfg.socketPath, cfg),
  cfg,
  join(cfg.stateDir, "copilot"),
  () => snapshotRef(),
  adapters,
);
const copilotBoard = new CopilotCoordinator(board, copilot, cfg);
if (cfg.boardCopilot) console.log("[copilot] enabled");

// ── Update-availability monitor ───────────────────────────────────────────────
// The running plugin version, captured NOW at module load — never re-read from disk later, or a
// post-pull package.json would mask the very update we detect (same class of bug as the buildId gap).
// The bridge-source stamp is snapshotted here too, so a rebuilt-but-not-restarted process reads stale.
const bridgeDir = import.meta.dir;
const rootDir = join(bridgeDir, "..");
const currentVersion = (
  JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8")) as { version: string }
).version;

const updateStore = new UpdateStateStore(cfg);
await updateStore.load();

// The repo the release check + release links point at: COLLIE_BOARD_UPDATE_REPO, else the checkout's
// GitHub origin (`resolveUpdateRepo`). `bridgeStale` (the rebuilt-but-not-restarted detector) is
// local and keeps working either way.
const updateRepo = resolveUpdateRepo(process.env, rootDir);
console.log(updateRepo ? `[update] release check: ${updateRepo}` : "[update] release check off (no update repo)");
const updateMonitor = new UpdateMonitor({
  repo: updateRepo,
  current: currentVersion,
  startupStamp: bridgeStampSync(bridgeDir, rootDir),
  fetchTags: updateRepo ? githubTagsFetcher(updateRepo) : async () => [],
  bridgeStamp: () => bridgeStampSync(bridgeDir, rootDir),
  store: updateStore,
  now: Date.now,
  // The `updates` notify pref is the off-switch — update pushes bypass snooze, so this is their gate.
  updatesEnabled: () => notifyPrefs.current().updates,
  notify: (latest) =>
    void push.send({
      type: "update",
      tag: "collie:update",
      // No command in the body — the tap opens Settings (target below), and the update banner / linked
      // release page carry the location-independent Herdr actions. Keeps this off the cwd-dependent path.
      title: "Collie update available",
      body: `Version ${latest} is available`,
      target: "settings",
    }),
});

// First check delayed (don't probe mid-boot); then every few hours. unref() so neither timer holds
// the process open; both cleared on shutdown. Not scheduled at all without an update repo — there'd
// be nothing to fetch.
const updateFirstCheck = setTimeout(() => void updateMonitor.checkRelease(), UPDATE_FIRST_DELAY_MS);
updateFirstCheck.unref();
const updateTimer = setInterval(() => void updateMonitor.checkRelease(), UPDATE_INTERVAL_MS);
updateTimer.unref();
if (!updateRepo) {
  clearTimeout(updateFirstCheck);
  clearInterval(updateTimer);
}

// The context gauge, primary session only (the board is). Built by the factory below, which the
// registry runs at construction — so it is set well before startServer() reads it.
let contextTracker: ContextTracker | null = null;
let costTracker: CostTracker | null = null;
// The paired peers: one store, shared by the routes (server.ts) and a lot starting a peer's card (run.ts).
const peers = new PeerStore(cfg.stateDir);

// ── Per-session runtime factory ──────────────────────────────────────────────
// One Mux + StateEngine + EventPoker + NotificationCoordinator per herdr session. The
// registry calls this for the primary at construction and for each session discovered later. Push,
// snooze, notify-prefs, the audit log and the uploads dir stay process-global (shared here).
const makeSession: SessionFactory = (name, socketPath, isPrimary) => {
  const herdr = createMux(socketPath, cfg, isPrimary);
  const engine = new StateEngine(herdr, cfg.pollMs);

  // Event-poked polling: a long-lived events.subscribe stream pokes an immediate re-poll on any herd
  // change, and while it's healthy the interval relaxes to the safety-net cadence. Events are ONLY a
  // poke — the snapshot poll stays the source of truth — so a missed event costs one interval, not
  // correctness. The fresh snapshot after any pane lifecycle change re-scopes the subscriptions.
  const poker = new EventPoker(herdr);
  poker.onPoke(() => engine.pokeNow());
  poker.onHealth((h) => engine.setCadence(h ? cfg.pollIdleMs : cfg.pollMs));
  engine.onUpdate((s) => poker.setAgentPanes(s.agents.map((a) => a.paneId)), "poker");

  // Background notifications on lifecycle transitions (foreground toasts are computed client-side by
  // diffing snapshots). Each session gets its own coordinator + notification slot: the primary keeps
  // the bare `collie:herd` tag (so pre-feature notifications don't orphan) and omits the session name
  // from the payload; every other session tags `collie:herd:<name>` and carries the name for deep-links.
  const clock: NotifyClock<ReturnType<typeof setTimeout>> = {
    schedule: (fn, ms) => setTimeout(fn, ms),
    cancel: (h) => clearTimeout(h),
  };
  const sink = makeNotifySink(push, snooze, herdTagFor(isPrimary, name), isPrimary ? undefined : name);
  // What both notification stages read the alert's story from — the same sources, so the copilot's
  // later rephrase and the body the first push already carries can never disagree about the facts.
  const subtitleSources = (alert: FiredAlert): SubtitleSources => ({
    alert,
    board,
    transcripts,
    // A pane herdr gave no `agent_session` for still usually has a real transcript on disk —
    // the same directory/process resolution ContextTracker already relies on (context.ts).
    resolvePath: transcripts
      ? ({ paneId, cwd }) =>
          resolveWithoutSession({
            source: transcripts.source,
            paneProcess: (id) => herdr.paneProcess(id),
            startedAt: processStartedAt,
            paneId,
            cwd,
          })
      : undefined,
    // The RAW stat: notify-subtitle renders it two ways — one line for the body, the full listing
    // for the copilot prompt (§3.3). A hand-launched pane has no branch to measure from, so "what
    // is uncommitted right now" is the only diff it has.
    statFor: ({ cardId, cwd }) => (cardId ? cardDiffStat(board, cardId) : diffStat(cwd, null)),
  });
  const notifications = new NotificationCoordinator(
    clock,
    sink,
    cfg.notifyDelayMs,
    (status) => notifyPrefs.isNotifiable(status),
    // Every alert also lands in the bell's history, tagged with the session it came from so the
    // deep-link scopes correctly (primary omits the name, like the push payload). The alert reaching
    // here already carries the subtitle the push went out with, so the history reads the same.
    (alert, pushed) => {
      notifyLog.add({ ...alert, pushed, ...(isPrimary ? {} : { session: name }) });
      // A held alert is bell-only: nothing pushed, so nothing for the copilot to rephrase.
      if (!pushed) return;
      // The copilot's rephrase is the ONLY second, silent push (§N10) — never awaited here, and
      // never allowed to hold up the alert it rides on. `notifications` is the coordinator being
      // constructed right now; the callback only ever runs later, once the assignment below has
      // completed.
      void enrichNotification({
        ...subtitleSources(alert),
        coordinator: notifications,
        sink,
        // `copilotSubtitle` gates the copilot's rephrase and nothing else — folding it into
        // `enabled` here is what "the pref is about the copilot" means, and it leaves the free
        // tiers below running whether or not the operator wants to spend quota on polish.
        copilot: {
          enabled: copilot.enabled && notifyPrefs.current().copilotSubtitle,
          ask: (buildPrompt) => copilot.ask(buildPrompt),
        },
        notifyLog,
      }).catch(() => {});
    },
    // Everything the alert can only learn once the debounce is up.
    //   • The subtitle's free tiers, awaited (under their own deadline) so the ONE message that
    //     buzzes is also the complete one. UNCONDITIONAL: a transcript read and a `git --stat` cost
    //     no quota and no agent turn, so their only condition is having something to read —
    //     firstSubtitle checks that itself.
    //   • The card's status NOW. `reconcile()` has run ~20 times since the transition armed this
    //     timer (a 1.5s poll against a 30s debounce), so a finished pane's card reads `review` here
    //     where it still read `working` at the transition — which is what lets the alert be about
    //     the card to read rather than the session that ended (NOTIFY_AUDIT.md §4.2). One DB read
    //     per FIRED alert, on the primary session only: elsewhere the pane backs no card at all.
    //   • …neither of which a paneless BOARD alert has: both helpers gate on that themselves, so it
    //     keeps the subtitle it was armed with (notify-subtitle.ts, board-notify.ts).
    async (alert) => ({
      subtitle: await firstSubtitle(subtitleSources(alert)),
      cardStatus: alert.cardId ? (board.getCard(alert.cardId)?.status ?? undefined) : undefined,
    }),
    // A launched lot's orchestrator speaks for its cards (ADR 0040). Primary only: cards live there.
    (key, alert) =>
      isPrimary &&
      lotHoldsPush(key, alert, {
        enabled: () => notifyPrefs.current().lots,
        db: board,
        orchestratorAlive: (repo) => findOrchestrator(engine.current(), repo) !== null,
        goalOpen: (repo) => openGoalOf(board, repo) !== null,
      }),
  );
  // The raw AgentView a transition fires with never carries card fields — withCardFields is
  // otherwise only applied in server.ts, for the /api/snapshot response. Without this, an alert's
  // cardId/cardTitle/branch are always undefined: the push body silently falls back to the bare cwd,
  // and notify-subtitle.ts has nothing card-shaped to hand the copilot. Primary session only — a
  // card's pane id is meaningless in another herdr server (see server.ts). One DB read per
  // transition (a real status change, not a poll tick), same cost class as reconcile()'s.
  engine.onTransition((agent, from, to) => {
    // The copilot is a real agent with real status transitions — every request/reset would otherwise
    // page the operator exactly like a worker's would. Its pane id, never its (renameable) workspace
    // label, so COLLIE_BOARD_COPILOT_WORKSPACE can't reopen this hole. Primary-only, same as the
    // copilot itself.
    if (isPrimary && (agent.paneId === copilot.paneId || isLeadPane(agent.paneId) || isOrchestratorAgent(agent))) return;
    // Same for the spell the board's own automatic handoff prompt causes (auto-handoff.ts) — except a
    // question, which still needs the operator whoever caused it.
    if (isPrimary && to !== "blocked") {
      const session = board.openSessionByPane(agent.paneId);
      if (session && isAutoHandoffPending(session)) return;
    }
    const withCard = isPrimary
      ? (withCardFields([agent], board.listOpenSessions(), board)[0] ?? agent)
      : agent;
    notifications.onTransition(withCard, from, to);
  });
  engine.onRemove((paneId) => notifications.onRemove(paneId));

  // Board reconciliation rides the SAME snapshot poll — no second loop, no second source of truth.
  // Primary session only: a card's pane id is meaningless in another herdr server (see server.ts).
  if (isPrimary) {
    snapshotRef = () => engine.current();
    engine.onUpdate((snap) => reconcile(board, snap), "reconcile");
    // A turn that ended without the pane ever showing `done` (ADR 0037) — after reconcile, same tick.
    const idleLanding = new IdleLanding(board);
    engine.onUpdate((snap) => idleLanding.update(snap), "idleLanding");
    // A card landing in review with an empty branch goes back, said on the card (review-guard.ts).
    const reviewGuard = new ReviewGuard(board);
    engine.onUpdate((snap) => void reviewGuard.onUpdate(snap).catch(() => {}), "reviewGuard");
    // Commits landing on a merged card's branch are said on the card and to the orchestrator (late-commits.ts).
    const lateCommits = new LateCommits(board);
    engine.onUpdate((snap) => void lateCommits.update(snap).catch(() => {}), "lateCommits");
    // Context telemetry rides it too, throttled per pane inside the tracker (a transcript read is
    // far too expensive for a 1.5s tick). Fire-and-forget: the gauge must never delay a poll.
    const context = new ContextTracker(
      board,
      herdr,
      new ClaudeTranscriptSource(cfg.transcriptRoot),
      cfg.boardCtxWindow,
      adapters,
      Date.now,
      // Per-model denominators: static table → models.dev (cached under the state dir) →
      // the configured window. Disabled wholesale with COLLIE_BOARD_MODELS_DEV=off.
      createWindowResolver({
        defaultWindow: cfg.boardCtxWindow,
        cachePath: join(cfg.stateDir, "models-dev-cache.json"),
        fetchRegistry: cfg.boardModelsDev
          ? undefined
          : async () => {
              throw new Error("models.dev disabled");
            },
      }),
      cfg.boardOpenCodeDb,
    );
    // Published so the server can overlay the figures onto the snapshot it serves — they live in the
    // tracker's memory, not in the database (see ContextTracker.enrich).
    contextTracker = context;
    engine.onUpdate((snap) => void context.update(snap), "context");
    // What each card has consumed in tokens — throttled inside, remembered on the card at session end (cost.ts).
    const costSource = new ClaudeTranscriptSource(cfg.transcriptRoot);
    const cost = new CostTracker(board, costSource, adapters, Date.now, (a) =>
      isOrchestratorAgent(a) ? { kind: "orchestrator", repo: a.cwd } : isLeadPane(a.paneId) || a.paneId === copilot.paneId ? { kind: "board" } : null,
      (paneId, cwd) => resolveWithoutSession({ source: costSource, paneProcess: (id) => herdr.paneProcess(id), startedAt: processStartedAt, paneId, cwd }),
    );
    costTracker = cost;
    engine.onUpdate((snap) => void cost.update(snap).catch(() => {}), "cost");
    // Handoffs finish here too: the request only prompts the agent, and this notices when it has
    // gone quiet and swaps the pane. Guarded against re-entry inside the coordinator.
    const handoffs = new HandoffCoordinator(board, herdr, cfg);
    engine.onUpdate((snap) => handoffs.update(snap), "handoffs");
    // …and the note taken on its own just before an idle session's prompt cache expires — asked for
    // only while the board pref is on (off by default), but always carried through once asked.
    const autoHandoff = new AutoHandoff(board, herdr);
    engine.onUpdate((snap) => autoHandoff.update(snap), "autoHandoff");
    // The closing note a card asks for when it is filed as done, collected the same way — it lands
    // before the review below reads it. Costs one file read per pending wrapup, of which there is
    // normally none.
    const wrapups = new WrapupCoordinator(board, herdr);
    engine.onUpdate((snap) => wrapups.update(snap), "wrapups");
    // Post-`done` review, and the todos it produces become the next cards. The stat is fetched
    // lazily so a disabled copilot costs no git subprocesses at all.
    engine.onUpdate((snap) => copilotBoard.update(snap, (cardId) => cardDiffSummary(board, cardId)), "copilot");
    // The board's own facts reach the bell AND the phone here: a tailer over the card journal,
    // cursored in memory from the newest id at startup. The sixth onUpdate of the list, one range
    // scan on a primary key per tick. Two of the facts it tails go through the herd's own
    // coordinator — same slot, same digest, same snooze — because each carries the predicate that
    // says when it stops being true; the rest only ever reach the bell (NOTIFY_AUDIT.md §6.6).
    // « En main » (ADR 0058): its reminder and its expiry, read off `card.held` — before the notifier tails them.
    engine.onUpdate((snap) => void (snap.bridge !== "disconnected" && sweepHeld(board)), "held");
    // hc terminals whose agent was lost (a reboot): the ones at work resumed once, one recap (resume-lost.ts).
    const resumer = new LostAgentResumer(board, herdr, new ClaudeTranscriptSource(cfg.transcriptRoot), cfg.boardCopilotKind || cfg.boardAgentKind);
    engine.onUpdate((snap) => resumer.update(snap), "resumeLost");
    const boardNotifier = new BoardNotifier(board, notifyLog, notifications, Date.now, () => copilotBoard.reviewFailures());
    engine.onUpdate((snap) => boardNotifier.update(snap), "boardNotifier");
    // Runs (ADR 0017): the operator's one gesture over a set of cards, driven from here. Its lead is
    // silenced like the copilot, above.
    engine.onUpdate(runHook(board, herdr, cfg, () => engine.current(), adapters, () => peers.outbound(), cost), "run");
    // "PR & done" (ADR 0035): its PR followed to the merge, the card filed then. Journal-driven, so a restart resumes it.
    engine.onUpdate(prFollowHook(board, herdr), "prFollow");
    // Filed cards' leftover checkouts and panes, once, on the first snapshot that has a herd to read.
    let swept = false;
    engine.onUpdate((snap) => {
      if (swept || snap.bridge === "disconnected") return;
      swept = true;
      void sweepWorktrees(board, herdr)
        .then((r) => (r.removed.length || r.reported.length) && console.log(`[worktrees] startup sweep: ${r.removed.length} removed, ${r.reported.length} kept (uncommitted changes)`))
        .catch((err) => console.warn(`[worktrees] startup sweep failed: ${(err as Error).message}`));
    }, "worktreeSweep");
    // The orchestrator hears how a lot ended (ADR 0028): a journal tailer, no timer of its own.
    const nudger = new OrchestratorNudger(board, herdr, notifyLog);
    engine.onUpdate((snap) => nudger.update(snap), "nudger");
    audit.listeners.push((e) => nudger.heard(e)); // the operator's gestures, told on the next tick
    // The « Aide » agent stops by itself after 30 min without an exchange (ADR 0066).
    const helpIdle = new HelpIdleStopper(herdr);
    engine.onUpdate((snap) => void helpIdle.update(snap), "helpIdle");
    // …and of a halted lot, until it hears it or someone resumes the lot — a restart re-announces it.
    const haltedWaker = new HaltedWaker(board, herdr);
    engine.onUpdate((snap) => haltedWaker.update(snap), "haltedWaker");
    // `@agent` in a card's thread: a notice to the card's agent at rest, never while the card is in hand.
    const mentionWaker = new MentionWaker(board, herdr);
    engine.onUpdate((snap) => mentionWaker.update(snap), "mentionWaker");
    // …and of a lot's card whose agent stalls (blocked, idle or gone for 10 min) — once per episode;
    // any card « en cours » whose agent sat idle or frozen for 1 h is asked by the board itself.
    const stuck = new StuckCards(board, herdr);
    engine.onUpdate((snap) => stuck.update(snap), "stuckCards");
    // An open objective's checkpoints (budget half spent / spent, claimed): journaled, then pushed by the tailer.
    const goalWatch = new GoalWatch(board);
    engine.onUpdate((snap) => goalWatch.update(snap), "goalWatch");
    // The shared board's journal (ADR 0048 §3): fetch/send for the repos marked shared, throttled
    // inside the consumer — one git op in flight per repo, no timer. Fire-and-forget like the gauge.
    const journalSync = new JournalSync(board, new Hlc(loadPairId(cfg.stateDir)));
    engine.onUpdate((snap) => void journalSync.update(snap), "journalSync");
  }

  engine.start();
  poker.start();
  return { herdr, engine, poker, notifications };
};

// List the session directory names under `<configRoot>/sessions` (empty if the dir doesn't exist).
const listSessionDirs = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
};

const registry = new SessionRegistry({
  configRoot: deriveConfigRoot(cfg.socketPath),
  primarySocketPath: cfg.socketPath,
  factory: makeSession,
  multiSession: cfg.multiSession,
  listSessionDirs,
  exists: (p) => existsSync(p),
  mtime: (p) => statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? -1,
});

// Fail soft with a clear message if the PRIMARY Herdr isn't reachable at startup. Other sessions come
// up lazily via refresh(); an unreachable one just reads `reachable:false` in the sessions list.
const primary = registry.get();
if (primary && !(await primary.herdr.ping())) {
  console.warn(unreachableHerdrMessage(hcSocketPath(), cfg.socketPath));
}

// Discover any already-running named sessions now, then rescan on an interval so a session
// started/stopped after boot is picked up (or disposed) within SESSION_REFRESH_MS. A no-op when
// multi-session is off. unref() so the timer never keeps the process alive; cleared on shutdown.
await registry.refresh();
const refreshTimer = setInterval(() => void registry.refresh(), SESSION_REFRESH_MS);
refreshTimer.unref();

// Prune uploaded images past their TTL: once at startup, then on an interval. Uploads are single-use
// (Herdr reads them by path when the message is sent), so nothing else reclaims them. unref() so the
// timer never keeps the process alive; it's also cleared on shutdown.
const uploadsDir = join(cfg.stateDir, "uploads");
void sweepUploads(uploadsDir).then((removed) => {
  if (removed.length) console.log(`[uploads] swept ${removed.length} expired image(s) at startup`);
});
// A card deleted outside the card route (copilot, conversion) leaves its deliverables behind: once at boot.
void sweepOrphanDeliverables(cfg.stateDir, (id) => board.getCard(id) !== null).then((gone) => {
  if (gone.length) console.log(`[deliverables] removed ${gone.length} orphaned card store(s)`);
});
const sweepTimer = setInterval(() => {
  void sweepUploads(uploadsDir).then((removed) => {
    if (removed.length) console.log(`[uploads] swept ${removed.length} expired image(s)`);
  });
}, SWEEP_INTERVAL_MS);
sweepTimer.unref();

const server = startServer({
  cfg,
  registry,
  push,
  snooze,
  notifyPrefs,
  notifyLog,
  updateMonitor,
  audit,
  board,
  copilot: copilotBoard,
  context: contextTracker,
  cost: costTracker,
  adapters,
  transcripts,
  peers,
});

const shutdown = async () => {
  console.log("\n[bridge] shutting down");
  // Stop accepting new connections and let in-flight requests drain briefly (non-forced stop)
  // before we tear down the poll loops and exit.
  await server.stop();
  clearInterval(refreshTimer);
  registry.disposeAll();
  clearInterval(sweepTimer);
  clearTimeout(updateFirstCheck);
  clearInterval(updateTimer);
  board.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
