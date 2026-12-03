// Who the members of a shared repo are by name ([ADR 0064](../.adr/0064-les-membres-sont-nommes-par-un-fichier-du-depot.md)):
// `.collie/people.toml`, versioned, read on the default branch's tree like the docs — never the
// working copy. Absent or unreadable, every identity keeps its email's local part.

import { defaultBranchOf, readDocOnRef, runGit, type GitRunner } from "./git.ts";

export const PEOPLE_FILE = ".collie/people.toml";

export interface Person {
  email: string;
  name: string;
  initials?: string;
  aliases: string[];
}

export interface PersonName {
  name: string;
  initials: string;
  /** The person's main email — an alias's is not itself — so a screen tells one person from two. */
  email: string;
  /** The same-origin URL of the photo the person set in « Mon profil » (profile.ts); absent: initials. */
  photo?: string;
}

/** What a person set for themselves in « Mon profil » (profile.ts), as {@link resolvePeople} reads it. */
export interface SelfProfile {
  name?: string;
  initials?: string;
  photo?: string;
}

/** `[[people]] email, name, initials?, aliases?` → the valid entries; anything malformed is skipped. Pure. */
export function parsePeople(text: string): Person[] {
  let raw: unknown;
  try {
    raw = Bun.TOML.parse(text);
  } catch {
    return [];
  }
  const list = (raw as { people?: unknown }).people;
  if (!Array.isArray(list)) return [];
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const out: Person[] = [];
  for (const p of list as Record<string, unknown>[]) {
    const email = str(p?.email);
    if (!email) continue;
    const aliases = Array.isArray(p.aliases) ? p.aliases.map(str).filter((a): a is string => !!a) : [];
    out.push({ email, name: str(p.name) ?? localPart(email), initials: str(p.initials), aliases });
  }
  return out;
}

/** What an unnamed identity is called. GitHub's masked address puts the account's number before the login: dropped, for it only. */
export const localPart = (email: string) => {
  const local = email.split("@")[0] || email;
  return /@users\.noreply\.github\.com$/i.test(email) ? local.replace(/^\d+\+/, "") : local;
};

/** « Stéphane Wetterwald » → « SW », « bob » → « BO ». Pure. */
export function initialsOf(name: string): string {
  const words = name.split(/[\s._-]+/u).filter(Boolean);
  const chars = words.length > 1 ? [words[0]![0], words.at(-1)![0]] : [...(words[0] ?? "?")].slice(0, 2);
  return chars.join("").toUpperCase();
}

/**
 * The identities seen, aliases merged into their person's main email, and a name for every one of
 * them (aliases included, so a card's raw `assignee` still finds its name). Emails compare
 * case-insensitively — git keeps whatever case the author typed. Pure.
 */
export function resolvePeople(
  emails: Iterable<string>,
  roster: Person[],
  /** An email's own profile. The file wins when it names the person; the photo, which it cannot set, always comes from here. */
  profileOf: (email: string) => SelfProfile | undefined = () => undefined,
): { people: string[]; names: Record<string, PersonName> } {
  const byEmail = new Map<string, Person>();
  for (const p of roster) for (const e of [p.email, ...p.aliases]) if (!byEmail.has(e.toLowerCase())) byEmail.set(e.toLowerCase(), p);
  const people = new Set<string>();
  const names: Record<string, PersonName> = {};
  for (const e of emails) {
    const p = byEmail.get(e.toLowerCase());
    const main = p?.email ?? e;
    people.add(main);
    const own = [main, ...(p?.aliases ?? []), e].map(profileOf).find((x) => x);
    for (const k of [e, main]) {
      const name = p?.name ?? own?.name ?? localPart(k);
      names[k] = { name, initials: (p ? p.initials : own?.initials) ?? initialsOf(name), email: main, ...(own?.photo ? { photo: own.photo } : {}) };
    }
  }
  return { people: [...people].sort(), names };
}

/** The roster on the repo's default branch; empty when the file, the branch or the TOML is missing. */
export async function peopleOnDefaultBranch(repo: string, git: GitRunner = runGit): Promise<Person[]> {
  const ref = await defaultBranchOf(repo, git).catch(() => undefined);
  if (!ref) return [];
  const doc = await readDocOnRef(repo, ref, PEOPLE_FILE, git, /\.toml$/i).catch(() => null);
  return doc && !doc.truncated ? parsePeople(doc.text) : [];
}
