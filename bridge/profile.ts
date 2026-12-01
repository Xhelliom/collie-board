// « Mon profil » (ADR 0064, amended): each person sets their own name, initials and photo in the app.
// Kept locally (table `profile`, one row per email: this machine's own and every one a journal brought),
// and on each shared repo it is a `profile.set` line of the journal (entity `profiles/<pairId>`). A line
// counts only for its own writer — `fields.email` must be the line's `by` — so nobody sets another's.
// `.collie/people.toml` still wins on the name when it names the person (people.ts).

import type { BoardContext } from "./board-routes.ts";

export const PROFILE_EVENT = "profile.set";
export const PROFILE_FOLDER = "profiles";
export const PHOTO_ROUTE = "/api/people/photo";
/** The client sends a ≈128 px thumbnail; anything bigger is not one. */
export const MAX_PHOTO_BYTES = 96 * 1024;
const MAX_NAME = 80;
const MAX_INITIALS = 3;

export interface Profile {
  email: string;
  name: string | null;
  initials: string | null;
  /** Base64 of PNG / JPEG / WebP bytes, checked by {@link imageType}. */
  photo: string | null;
}

/** The content type of PNG / JPEG / WebP bytes, read from their magic number; anything else (SVG included) → null. Pure. */
export function imageType(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  return null;
}

/** A base64 photo's bytes and type, or null when it is not a capped raster image. Pure. */
export function decodePhoto(b64: string): { bytes: Uint8Array<ArrayBuffer>; type: string } | null {
  if (b64.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
  const bytes = Uint8Array.from(Buffer.from(b64, "base64"));
  const type = bytes.length <= MAX_PHOTO_BYTES ? imageType(bytes) : null;
  return type ? { bytes, type } : null;
}

/**
 * `{name, initials, photo}` (a body, or a journal line's fields) → a profile of `email`, or the reason
 * it is refused. Empty strings and null clear a field. Pure: the route and the journal apply share it.
 */
export function parseProfile(email: string, raw: unknown): { ok: true; profile: Profile } | { ok: false; error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const str = (k: string, max: number): string | null | Error => {
    const v = o[k];
    if (v === undefined || v === null) return null;
    if (typeof v !== "string") return new Error(`${k} must be a string`);
    const t = v.trim();
    return t.length > max ? new Error(`${k} longer than ${max} characters`) : t || null;
  };
  const name = str("name", MAX_NAME);
  const initials = str("initials", MAX_INITIALS);
  const photo = o.photo === undefined || o.photo === null || o.photo === "" ? null : o.photo;
  for (const v of [name, initials]) if (v instanceof Error) return { ok: false, error: v.message };
  if (photo !== null && (typeof photo !== "string" || !decodePhoto(photo))) return { ok: false, error: `photo must be a PNG, JPEG or WebP of at most ${MAX_PHOTO_BYTES / 1024} KB, in base64` };
  return { ok: true, profile: { email, name: name as string | null, initials: (initials as string | null)?.toUpperCase() ?? null, photo } };
}

/** `GET|PUT /api/profile` (this person's) and `GET /api/people/photo?email=` (anyone's, served from here: CSP `img-src 'self'`). */
export async function handleProfileRoute(
  pathname: string,
  req: Request,
  ctx: Pick<BoardContext, "db" | "guard" | "json" | "text">,
  pane: string | null,
  /** This person's emails: each shared repo's git identity, and the global one. */
  myEmails: () => Promise<string[]>,
): Promise<Response | null> {
  if (pathname === PHOTO_ROUTE && req.method === "GET") {
    const denied = ctx.guard("read");
    if (denied) return denied;
    const p = ctx.db.profileOf(new URL(req.url).searchParams.get("email") ?? "");
    const photo = p?.photo ? decodePhoto(p.photo) : null;
    if (!photo) return ctx.text("no photo", 404);
    // The URL carries the profile's version (`v`): a new photo is a new URL, so this one may be kept.
    return new Response(photo.bytes, { headers: { "content-type": photo.type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
  }
  if (pathname !== "/api/profile" || (req.method !== "GET" && req.method !== "PUT")) return null;
  const denied = ctx.guard(req.method === "GET" ? "read" : "write");
  if (denied) return denied;
  const emails = await myEmails();
  const me = emails[0];
  if (req.method === "GET") {
    const p = me ? ctx.db.profileOf(me) : null;
    return ctx.json({ email: me ?? null, name: p?.name ?? null, initials: p?.initials ?? null, photo: p?.photo ? ctx.db.photoUrl(me!) : null });
  }
  // A profile is a person's own: an agent writes none, even its operator's (ADR 0010: the header says who it is).
  if (pane) return ctx.text("an agent cannot write a profile", 403);
  if (!me) return ctx.text("no git user.email: set one to have a profile", 409);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return ctx.text("bad body", 400);
  }
  // No `photo` key: the one already set stays (the screen sends it only when it changed).
  const keep = (body as { photo?: unknown } | null)?.photo === undefined ? ctx.db.profileOf(me)?.photo : undefined;
  const r = parseProfile(me, keep ? { ...(body as object), photo: keep } : body);
  if (!r.ok) return ctx.text(r.error, 400);
  ctx.db.setOwnProfile(emails, r.profile);
  return ctx.json({ email: me, name: r.profile.name, initials: r.profile.initials, photo: r.profile.photo ? ctx.db.photoUrl(me) : null });
}
