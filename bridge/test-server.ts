// The real server on port 0, with an in-memory board and a fake herdr: what the HTTP tests talk to.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AuditLog } from "./audit.ts";
import { loadConfig, type Config } from "./config.ts";
import { BoardDb } from "./db.ts";
import { FakeHerdr } from "./fake-herdr.ts";
import type { Mux } from "./mux/mux.ts";
import { NotifyLog } from "./notify-log.ts";
import { NotifyPrefsStore } from "./notify-prefs.ts";
import { PeerStore } from "./pairing.ts";
import { Push } from "./push.ts";
import { startServer } from "./server.ts";
import { SessionRegistry } from "./sessions.ts";
import { Snooze } from "./snooze.ts";
import { StateEngine } from "./state-engine.ts";

export function startTestServer() {
  const stateDir = mkdtempSync(join(tmpdir(), "collie-http-"));
  const webDir = mkdtempSync(join(tmpdir(), "collie-web-"));
  writeFileSync(join(webDir, "index.html"), "<!doctype html>");
  // Every field the access gates read is pinned: the host's .env must not leak into the verdicts.
  const cfg: Config = {
    ...loadConfig(),
    host: "127.0.0.1",
    port: 0,
    stateDir,
    publicHosts: [],
    allowedOrigins: [],
    anyHost: false,
    trustedUser: "",
    deviceHeader: "",
    skipServe: true,
    multiSession: false,
    transcript: false,
    boardCopilot: false,
    boardRepoRoots: [],
  };
  const board = new BoardDb(":memory:");
  const herdr = new FakeHerdr() as unknown as Mux;
  // The engine is never started: no poll, no timer.
  const registry = new SessionRegistry({
    configRoot: stateDir,
    primarySocketPath: join(stateDir, "herdr.sock"),
    factory: () => ({ herdr, engine: new StateEngine(herdr, 1500), poker: {} as never, notifications: {} as never }),
    multiSession: false,
    listSessionDirs: () => [],
    exists: () => false,
  });
  const server = startServer({
    cfg,
    registry,
    board,
    webDir,
    push: new Push(cfg),
    snooze: new Snooze(cfg),
    notifyPrefs: new NotifyPrefsStore(cfg),
    notifyLog: new NotifyLog(),
    audit: new AuditLog(() => {}),
    peers: new PeerStore(stateDir),
    // Not reached by the routes these tests call.
    updateMonitor: { status: () => ({ current: "0.0.0" }) } as never,
    copilot: {} as never,
    context: null,
    adapters: {},
    transcripts: null,
  });
  return { url: `http://127.0.0.1:${server.port}`, board, stop: () => server.stop(true) };
}
