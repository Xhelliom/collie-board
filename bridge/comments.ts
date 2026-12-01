// A card's comment thread: `GET|POST /api/cards/<id>/comments`. A comment is a `card.comment` line of
// the card's journal (table `event`), so on a shared repo it travels as a `card.event` like the
// others (ADR 0048) — no table, no journal type of its own. The author is derived, never read from the
// body (ADR 0010): this pair's git identity, marked agent or orchestrator when an `x-collie-pane` sent it.

import type { BoardContext } from "./board-routes.ts";
import { gitUserEmail } from "./git.ts";
import { isOrchestratorAgent } from "./orchestrator.ts";
import { writerOf } from "./held.ts";

export const COMMENT_EVENT = "card.comment";
export const MAX_COMMENT_CHARS = 4000;
const ROUTE = /^\/api\/cards\/([^/]+)\/comments$/;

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
}

/** `@alice` / `@bob@corp.io` in a comment, once each, in order. */
export function mentionsOf(text: string): string[] {
  // Unicode letters: `@Stéphane` is a mention of Stéphane, not of « St ».
  const found = [...text.matchAll(/(?:^|[\s(])@([\p{L}\p{N}_.+-]*[\p{L}\p{N}_](?:@[\w-]+(?:\.[\w-]+)+)?)/gu)].map((m) => m[1]!);
  return [...new Set(found)];
}

/** The thread, oldest first. By `ts` (when it was written, on whichever pair), not by arrival: a synced line lands after newer local ones. */
export function threadOf(events: { id: number; ts: number; payload: unknown }[]): Comment[] {
  return events
    .map((e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      if (typeof p.text !== "string") return null;
      const as: CommentAuthor = p.as === "agent" || p.as === "orchestrator" ? p.as : "person";
      const mentions = Array.isArray(p.mentions) ? p.mentions.filter((m): m is string => typeof m === "string") : [];
      return { id: e.id, ts: e.ts, by: typeof p.by === "string" ? p.by : null, as, text: p.text, mentions, ...(p.scripted === true ? { scripted: true as const } : {}) };
    })
    .filter((c): c is Comment => c !== null)
    .sort((a, b) => a.ts - b.ts || a.id - b.id);
}

export async function handleCommentRoute(
  pathname: string,
  req: Request,
  ctx: Pick<BoardContext, "db" | "engine" | "guard" | "json" | "text">,
  pane: string | null,
): Promise<Response | null> {
  const m = ROUTE.exec(pathname);
  if (!m || (req.method !== "GET" && req.method !== "POST")) return null;
  const denied = ctx.guard(req.method === "GET" ? "read" : "write");
  if (denied) return denied;
  const card = ctx.db.getCard(decodeURIComponent(m[1]!));
  if (!card) return ctx.text("no such card", 404);
  if (req.method === "GET") return ctx.json({ comments: threadOf(ctx.db.listEventsOf(card.id, [COMMENT_EVENT])) });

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

  const repo = card.repoPath;
  let by = repo ? ctx.db.peerIdentity(repo) : undefined;
  if (repo && !by) {
    by = await gitUserEmail(repo);
    ctx.db.setPeerIdentity(repo, by);
  }
  const agent = pane ? ctx.engine.current().agents.find((a) => a.paneId === pane) : undefined;
  const as: CommentAuthor = !pane ? "person" : agent && isOrchestratorAgent(agent) ? "orchestrator" : "agent";
  const scripted = as === "person" && writerOf(req.headers) === "agent";
  const payload = { by: by || null, as, text, mentions: mentionsOf(text), ...(scripted ? { scripted: true } : {}) };
  ctx.db.recordEvent(card.id, COMMENT_EVENT, payload);
  const mine = ctx.db.listEventsOf(card.id, [COMMENT_EVENT]).at(-1);
  return ctx.json({ comment: mine ? threadOf([mine])[0] : null }, 201);
}
