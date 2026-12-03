// One herd (decision 77740d3b point 3): the agents of the peers this machine drives, read from their
// `/api/node/snapshot` and served beside the local ones, each marked with its peer. Hung off
// `engine.onUpdate`, NO timer of its own: a peer is read at most every READ_EVERY_MS, one call in
// flight per peer. In memory only — runtime state, never persisted. Reading, answering and keys on a
// remote pane are relayed to its `/api/node/pane[/history]|reply|keys` through remote-launch's `call()`; the
// token stays in `peers.toml`, the browser only ever names the peer.

import type { OutboundPeer } from "./pairing.ts";
import type { Alert } from "./notifications.ts";
import { call, ok, peerRefusal, type Call } from "./remote-launch.ts";
import type { MachineEngine } from "./mux/mux.ts";
import type { EngineSnapshot } from "./state-engine.ts";

export const READ_EVERY_MS = 5_000;

/** One peer's herd as last read. `disconnected`: unreachable, refused, or its herdr is down — this peer only. */
export interface PeerHerdView {
  peer: string;
  state: "pending" | "connected" | "disconnected";
  error: string | null;
  /** Its panes, each with `peer` set; empty while not connected. */
  agents: Record<string, unknown>[];
  shellPanes: Record<string, unknown>[];
  /** Its pair id (ADR 0048), as its last answer gave it — kept while it is down; null before. */
  pair: string | null;
  /** Its copilot's and lead's panes: the board's own agents, never an alert here (index.ts). */
  boardPaneIds?: string[];
  /** When the last answer (or failure) came back; null before the first. */
  at: number | null;
  /** The engine it runs on, as its last answer said; null while unreachable, or a bridge too old to say. */
  engine: MachineEngine | null;
}

/** A peer's `engine` field, trusted no further than its shape. Pure. */
export function engineOf(v: unknown): MachineEngine | null {
  if (typeof v !== "object" || v === null) return null;
  const { engine, hc } = v as { engine?: unknown; hc?: { version?: unknown; generation?: unknown } | null };
  if (engine !== "hc" && engine !== "herdr09") return null;
  return { engine, hc: hc ? { version: typeof hc.version === "string" ? hc.version : null, generation: typeof hc.generation === "number" ? hc.generation : null } : null };
}

/** What one `/api/node/snapshot` call says of a peer. Pure. */
export function herdOf(peer: string, r: Call): Pick<PeerHerdView, "state" | "error" | "agents" | "shellPanes" | "engine"> & Partial<Pick<PeerHerdView, "pair" | "boardPaneIds">> {
  const down = (error: string, engine: MachineEngine | null = null) => ({ state: "disconnected" as const, error, agents: [], shellPanes: [], engine });
  if (!ok(r)) return down(peerRefusal(peer, "snapshot", r));
  const engine = engineOf(r.body.engine);
  if (r.body.bridge === "disconnected") return down(`${peer}: its herdr is disconnected`, engine);
  const tag = (v: unknown) =>
    (Array.isArray(v) ? v : []).filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null).map((p) => ({ ...p, peer }));
  const pair = typeof r.body.pair === "string" ? { pair: r.body.pair } : {};
  const boardPaneIds = (Array.isArray(r.body.boardPaneIds) ? r.body.boardPaneIds : []).filter((v): v is string => typeof v === "string");
  return { state: "connected", error: null, agents: tag(r.body.agents), shellPanes: tag(r.body.shellPanes), boardPaneIds, engine, ...pair };
}

interface Slot extends PeerHerdView {
  busy: boolean;
  lastRead: number;
}

/** The client's id for a remote pane — herdr pane ids never hold `@`, peer names never do either. */
export const herdPaneId = (peer: string, paneId: string) => `${paneId}@${peer}`;

export interface PeerHerdDeps {
  fetch: typeof fetch;
  outbound: () => readonly OutboundPeer[];
  /** The primary session's coordinator: a remote agent waiting on you takes the herd's usual slot. */
  alerts?: () => Pick<{ arm(key: string, alert: Alert): void; retract(key: string): void }, "arm" | "retract"> | undefined;
  /** Each answer of a connected peer, its agents as read — a remote card's transitions (remote-idle.ts). */
  onRead?: (peer: string, agents: readonly Record<string, unknown>[]) => Promise<void>;
}

export class PeerHerd {
  private readonly slots = new Map<string, Slot>();
  /** Alert key → its peer, for every remote `blocked` armed and not yet retracted. */
  private readonly raised = new Map<string, string>();

  constructor(
    private readonly d: PeerHerdDeps,
    private readonly now: () => number = Date.now,
  ) {}

  /** The `engine.onUpdate` consumer. Resolves once the reads this tick started are back. */
  async update(snap: EngineSnapshot): Promise<void> {
    if (snap.bridge === "disconnected") return;
    const peers = this.d.outbound();
    for (const name of this.slots.keys()) {
      if (peers.some((p) => p.name === name)) continue;
      this.slots.delete(name);
      this.raise(name, []);
    }
    await Promise.all(peers.map((p) => this.read(p)));
  }

  private async read(peer: OutboundPeer): Promise<void> {
    let s = this.slots.get(peer.name);
    if (!s) this.slots.set(peer.name, (s = { peer: peer.name, state: "pending", error: null, agents: [], shellPanes: [], pair: null, at: null, engine: null, busy: false, lastRead: -Infinity }));
    const now = this.now();
    if (s.busy || now - s.lastRead < READ_EVERY_MS) return;
    s.busy = true;
    s.lastRead = now;
    try {
      Object.assign(s, herdOf(peer.name, await call(this.d, peer, "/api/node/snapshot")), { at: this.now() });
      this.raise(peer.name, s.agents, s.boardPaneIds);
      if (s.state === "connected") await this.d.onRead?.(peer.name, s.agents);
    } finally {
      s.busy = false;
    }
  }

  /**
   * The pane's own `blocked`, relayed (ADR 0011 test 3: the pane speaks, the board adds nothing): armed
   * in the herd's one slot, retracted as soon as the peer's snapshot stops saying it — a peer that no
   * longer answers says nothing, so its alerts go too rather than outlive what we can read.
   */
  private raise(peer: string, agents: readonly Record<string, unknown>[], boardPaneIds: readonly string[] = []): void {
    const alerts = this.d.alerts?.();
    if (!alerts) return;
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    const blocked = new Set<string>();
    for (const a of agents) {
      const id = str(a.paneId);
      if (a.status !== "blocked" || !id || boardPaneIds.includes(id)) continue;
      const key = herdPaneId(peer, id);
      blocked.add(key);
      if (this.raised.has(key)) continue;
      this.raised.set(key, peer);
      const cardTitle = str(a.cardTitle);
      alerts.arm(key, { paneId: key, agent: str(a.agent), workspaceLabel: str(a.workspaceLabel), cwd: str(a.cwd) ?? "", status: "blocked", ...(cardTitle ? { cardTitle } : {}), fact: { kind: "peerBlocked", peer } });
    }
    for (const [key, p] of this.raised) {
      if (p !== peer || blocked.has(key)) continue;
      this.raised.delete(key);
      alerts.retract(key);
    }
  }

  /** Every paired peer, in `peers.toml` order; one never read yet is `pending`. */
  view(): PeerHerdView[] {
    return this.d.outbound().map((p) => {
      const s = this.slots.get(p.name);
      return s
        ? { peer: s.peer, state: s.state, error: s.error, agents: s.agents, shellPanes: s.shellPanes, pair: s.pair, at: s.at, engine: s.engine }
        : { peer: p.name, state: "pending", error: null, agents: [], shellPanes: [], pair: null, at: null, engine: null };
    });
  }
}

export interface HerdRouteDeps {
  herd: PeerHerd;
  /** This machine's own name and engine, beside its peers' (the machines page). */
  local: () => { name: string; engine: MachineEngine | null };
  outbound: () => readonly OutboundPeer[];
  fetch: typeof fetch;
  /** Same guard as the local pane routes: read for a read, write (+ device) for reply/keys. */
  guard: (level: "read" | "write") => Response | null;
  device: () => string | null;
  audit: (action: string, paneId: string, device: string | null, detail: Record<string, unknown>) => void;
  /** `tag`, when given, is what the GET's ETag is computed from (see `conditionalJson`). */
  json: (data: unknown, status?: number, tag?: unknown) => Response;
  text: (body: string, status: number) => Response;
}

const HERD_PANE_ROUTE = /^\/api\/herd\/([^/]+)\/pane\/([^/]+?)(?:\/(reply|keys|history))?$/;

/** `GET /api/herd` and `/api/herd/<peer>/pane/<paneId>[/reply|/keys|/history]`. Null for any other path. */
export async function handleHerdRoute(pathname: string, req: Request, d: HerdRouteDeps): Promise<Response | null> {
  if (pathname === "/api/herd") {
    const denied = d.guard("read");
    if (denied) return denied;
    if (req.method !== "GET") return d.text("method not allowed", 405);
    const view = { peers: d.herd.view(), local: d.local() };
    // `at` moves on every read of a peer (each 5 s) even when nothing in its herd did.
    return d.json(view, undefined, { ...view, peers: view.peers.map(({ at: _at, ...p }) => p) });
  }
  if (!pathname.startsWith("/api/herd/")) return null;
  const m = HERD_PANE_ROUTE.exec(pathname);
  if (!m) return d.text("not found", 404);
  // `history` is a read (its conversation, the same pane the bare route reads): no write guard.
  const history = m[3] === "history";
  const action = history ? undefined : m[3];
  const denied = d.guard(action ? "write" : "read");
  if (denied) return denied;
  const peerName = decodeURIComponent(m[1]!);
  const paneId = decodeURIComponent(m[2]!);
  const peer = d.outbound().find((p) => p.name === peerName);
  if (!peer) return d.json({ ok: false, error: `${peerName} is not a paired peer of this machine` }, 404);
  const relay = (r: Call) => ("error" in r ? d.json({ ok: false, error: peerRefusal(peer.name, "pane", r) }, 502) : d.json(r.body ?? { ok: false, error: `HTTP ${r.status}` }, r.status));

  if (!action) {
    if (req.method !== "GET") return d.text("method not allowed", 405);
    return relay(await call(d, peer, `/api/node/pane/${encodeURIComponent(paneId)}${history ? "/history" : ""}${new URL(req.url).search}`));
  }
  if (req.method !== "POST") return d.text("method not allowed", 405);
  let b: { text?: unknown; submit?: unknown; keys?: unknown };
  try {
    b = (await req.json()) as typeof b;
  } catch {
    return d.text("bad body", 400);
  }
  if (typeof b !== "object" || b === null) return d.text("bad body", 400);
  const device = d.device();
  if (action === "reply") {
    if (b.text !== undefined && typeof b.text !== "string") return d.text("text must be a string", 400);
    const body = { paneId, text: (b.text as string | undefined) ?? "", submit: b.submit !== false };
    const r = await call(d, peer, "/api/node/reply", { body });
    d.audit("herd.reply", paneId, device, { peer: peer.name, text: body.text, submit: body.submit, status: "error" in r ? "unreachable" : r.status });
    return relay(r);
  }
  const keys = Array.isArray(b.keys) ? b.keys.filter((k): k is string => typeof k === "string") : [];
  if (keys.length === 0) return d.text("no keys", 400);
  const r = await call(d, peer, "/api/node/keys", { body: { paneId, keys } });
  d.audit("herd.keys", paneId, device, { peer: peer.name, keys, status: "error" in r ? "unreachable" : r.status });
  return relay(r);
}
