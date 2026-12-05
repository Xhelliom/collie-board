// A card's comment thread: `GET|POST /api/cards/<id>/comments`. A comment is a `card.comment` line of
// the card's journal (table `event`), so on a shared repo it travels as a `card.event` like the
// others (ADR 0048) — no table, no journal type of its own. The author is derived, never read from the
// body (ADR 0010): this pair's git identity, marked agent or orchestrator when an `x-herdwise-pane` sent it.

import type { BoardContext } from "./board-routes.ts";
import { gitUserEmail } from "./git.ts";
import { isOrchestratorAgent } from "./orchestrator.ts";
import { writerOf } from "./held.ts";
import { localPart, type PersonName } from "./people.ts";
import { PROJECT_COMMENT_EVENT, projectThreadKey } from "./db.ts";
import { repoPathOf } from "./paths.ts";
import { threadSync } from "./journal-sync.ts";

export const COMMENT_EVENT = "card.comment";
export const MAX_COMMENT_CHARS = 4000;
const ROUTE = /^\/api\/cards\/([^/]+)\/comments$/;
const PROJECT_ROUTE = "/api/project/comments";

export type CommentAuthor = "person" | "agent" | "orchestrator";
export interface Comment {
  id: number;
  ts: number;
  by: string | null;
  as: CommentAuthor;
  text: string;
  mentions: string[];
  /** A `person` comment with no `Origin`: curl or a script, maybe an agent without its header — not a person for the `@agent` loop guard (mention-wake.ts). */
  scripted?: true;
  /** An `agent` comment: the card whose agent wrote it, by id and title — a card's own `@agent` never wakes itself (mention-wake.ts). */
  agentCard?: string;
  agentTitle?: string;
}

/** What a pane is, as an author (ADR 0010): the repo's orchestrator, else an agent — a pane the board does not know included. */
export function paneAuthor(engine: BoardContext["engine"], pane: string): "agent" | "orchestrator" {
  const agent = engine.current().agents.find((a) => a.paneId === pane);
  return agent && isOrchestratorAgent(agent) ? "orchestrator" : "agent";
}

/** `@alice` / `@Stéphane` / `@bob@corp.io` in a comment, once each, in order. */
export function mentionsOf(text: string): string[] {
  // Unicode letters: `@Stéphane` is a mention of Stéphane, not of « St ».
  const found = [...text.matchAll(/(?:^|[\s(])@([\p{L}\p{N}_.+-]*[\p{L}\p{N}_](?:@[\w-]+(?:\.[\w-]+)+)?)/gu)].map((m) => m[1]!);
  return [...new Set(found)];
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * `@handle` → the main email of the ONE member it names, by email, its local part, first name, whole
 * name or initials (`.collie/people.toml`, ADR 0064), accents and case aside. Ambiguous or unknown, the
 * handle stays as written — a guess would notify the wrong colleague. Pure.
 */
export function resolveMention(handle: string, names: Record<string, PersonName>): string {
  const h = fold(handle);
  if (h === "agent" || h === "orchestrateur") return handle; // the card's agent, the repo's orchestrator (mention-wake.ts) — never a colleague named so
  const hits = new Set<string>();
  for (const [email, p] of Object.entries(names)) {
    const keys = [email, localPart(email), email.split("@")[0]!, p.name.split(/\s+/)[0]!, p.name.replace(/\s+/g, ""), p.initials];
    if (keys.some((k) => k && fold(k) === h)) hits.add(p.email);
  }
  return hits.size === 1 ? [...hits][0]! : handle;
}

/**
 * Who mentioned this pair in a comment, by name — or null when the comment does not name `me`, or
 * `me` wrote it (one's own mention notifies nobody). The handles are resolved again on the reading
 * side: an alias, or a line from a bridge that stored them raw, still finds its person. Pure.
 */
export function mentionedBy(
  payload: unknown,
  ids: { me: string | null; names: Record<string, PersonName> } | undefined,
): string | null {
  const p = (payload ?? {}) as Record<string, unknown>;
  if (!ids?.me || !Array.isArray(p.mentions)) return null;
  const main = (e: string) => (ids.names[e]?.email ?? e).toLowerCase();
  const me = main(ids.me);
  const by = typeof p.by === "string" ? p.by : null;
  if (by && main(by) === me) return null;
  const named = p.mentions.some((m) => typeof m === "string" && main(resolveMention(m, ids.names)) === me);
  return named ? (by ? (ids.names[by]?.name ?? localPart(by)) : "Quelqu'un") : null;
}

/** Card (or `repo:<path>`) → when a person last read its thread (the card page's pane-less GET). Runtime, never persisted:
 *  it is what retracts a mention's alert (board-notify.ts). */
const readAt = new Map<string, number>();
export const lastReadOf = (cardId: string): number => readAt.get(cardId) ?? 0;

/**
 * Thread (card id or `repo:<path>`) → how many comments past its read mark were not written by me: a
 * line is mine when a person wrote it here — no `by`, or this pair's identity (aliases folded). An agent's
 * line is never mine. Threads with none are absent. Pure.
 */
export function unreadCounts(
  rows: { key: string; repo: string | null; payload: unknown }[],
  idsOf: (repo: string) => { me: string | null; names: Record<string, PersonName> },
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { key, repo, payload } of rows) {
    const p = (payload ?? {}) as Record<string, unknown>;
    if (typeof p.text !== "string") continue;
    if (p.as !== "agent" && p.as !== "orchestrator") {
      if (typeof p.by !== "string") continue;
      const ids = repo ? idsOf(repo) : { me: null, names: {} };
      const main = (e: string) => (ids.names[e]?.email ?? e).toLowerCase();
      if (ids.me && main(p.by) === main(ids.me)) continue;
    }
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** The thread, oldest first. By `ts` (when it was written, on whichever pair), not by arrival: a synced line lands after newer local ones. */
export function threadOf(events: { id: number; ts: number; payload: unknown }[]): Comment[] {
  return events
    .map((e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      if (typeof p.text !== "string") return null;
      const as: CommentAuthor = p.as === "agent" || p.as === "orchestrator" ? p.as : "person";
      const mentions = Array.isArray(p.mentions) ? p.mentions.filter((m): m is string => typeof m === "string") : [];
      return {
        id: e.id,
        ts: e.ts,
        by: typeof p.by === "string" ? p.by : null,
        as,
        text: p.text,
        mentions,
        ...(p.scripted === true ? { scripted: true as const } : {}),
        ...(typeof p.agentCard === "string" ? { agentCard: p.agentCard } : {}),
        ...(typeof p.agentTitle === "string" ? { agentTitle: p.agentTitle } : {}),
      };
    })
    .filter((c): c is Comment => c !== null)
    .sort((a, b) => a.ts - b.ts || a.id - b.id);
}

/**
 * `GET|POST /api/cards/<id>/comments` and `GET|POST /api/project/comments?repo=<path>` — one thread
 * code for both: a project's thread is the same `event` lines under `repo:<path>` (db.ts), journaled
 * as `project.comment` on a shared repo, local otherwise.
 */
export async function handleCommentRoute(
  pathname: string,
  req: Request,
  ctx: Pick<BoardContext, "db" | "engine" | "guard" | "json" | "text">,
  pane: string | null,
): Promise<Response | null> {
  const m = ROUTE.exec(pathname);
  if ((!m && pathname !== PROJECT_ROUTE) || (req.method !== "GET" && req.method !== "POST")) return null;
  const denied = ctx.guard(req.method === "GET" ? "read" : "write");
  if (denied) return denied;
  let key: string, type: string, repo: string | null;
  // Only on a shared repo: where its lines stand on the way to the remote (ADR 0048).
  const shared = () => {
    const sync = repo && threadSync(ctx.db, repo, m ? `cards/${key}` : "project");
    return sync ? { sync } : {};
  };
  if (m) {
    const card = ctx.db.getCard(decodeURIComponent(m[1]!));
    if (!card) return ctx.text("no such card", 404);
    [key, type, repo] = [card.id, COMMENT_EVENT, card.repoPath];
  } else {
    repo = repoPathOf(new URL(req.url).searchParams.get("repo"));
    if (!repo) return ctx.text("repo must be an absolute path", 400);
    [key, type] = [projectThreadKey(repo), PROJECT_COMMENT_EVENT];
  }
  if (req.method === "GET") {
    // A person opened the thread (an agent reads with its pane header): that is what reading a mention is.
    if (!pane) {
      readAt.set(key, Date.now());
      ctx.db.markThreadRead(key);
    }
    return ctx.json({ comments: threadOf(ctx.db.listEventsOf(key, [type])), ...shared() });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return ctx.text("bad body", 400);
  }
  const raw = (body as { text?: unknown } | null)?.text;
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return ctx.text("text required", 400);
  if (text.length > MAX_COMMENT_CHARS) return ctx.text(`text longer than ${MAX_COMMENT_CHARS} characters`, 400);

  let by = repo ? ctx.db.peerIdentity(repo) : undefined;
  if (repo && !by) {
    by = await gitUserEmail(repo);
    ctx.db.setPeerIdentity(repo, by);
  }
  const as: CommentAuthor = pane ? paneAuthor(ctx.engine, pane) : "person";
  const scripted = as === "person" && writerOf(req.headers) === "agent";
  const names = (repo && ctx.db.identities()[repo]?.names) || {};
  const mentions = [...new Set(mentionsOf(text).map((h) => resolveMention(h, names)))];
  const own = as === "agent" ? ctx.db.openSessionByPane(pane!)?.cardId : undefined;
  const ownCard = own ? ctx.db.getCard(own) : null;
  const payload = { by: by || null, as, text, mentions, ...(scripted ? { scripted: true } : {}), ...(ownCard ? { agentCard: ownCard.id, agentTitle: ownCard.title } : {}) };
  ctx.db.recordEvent(key, type, payload);
  const mine = ctx.db.listEventsOf(key, [type]).at(-1);
  return ctx.json({ comment: mine ? threadOf([mine])[0] : null, ...shared() }, 201);
}
