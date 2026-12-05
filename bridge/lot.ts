// « Une PR pour le lot » (ADR 0041). Les cartes d'un lot réglé `integration: "lot"` partent d'une
// branche de lot, s'y fusionnent en local une fois acceptées, et le lot n'ouvre qu'une PR. Ce fichier
// est la plomberie git de ce modèle ; le coordinateur (run.ts) décide quand s'en servir.
//
// Aucun checkout pour la branche de lot : la fusion est faite en mémoire (`merge-tree`) puis posée par
// `commit-tree` + `update-ref` gardé par l'ancien sha. Le checkout principal n'est jamais touché, et
// deux fusions concurrentes ne s'écrasent pas — la perdante rend "busy" et redemande au tick suivant.

import { boardBranchPrefix } from "./config.ts";
import { doneOutsideLot, type BoardDb, type Card, type Run } from "./db.ts";
import { haltReason, haltedCount } from "./run.ts";
import { lotOverlaps } from "./lot-overlap.ts";
import { humanMessage } from "./merge-plan.ts";
import { baseOf, branchExists, isAncestor, parseMergeTree, runGit, syncBaseWithOrigin, type GitRunner } from "./git.ts";

/** `board/lot-<slug>-<id6>` : le nom aide l'œil, l'id garde deux lots du même nom distincts. Pur. */
export function lotBranchOf(run: Pick<Run, "id" | "name">): string {
  const slug = (run.name ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return `${boardBranchPrefix()}lot-${slug ? `${slug}-` : ""}${run.id.slice(0, 6)}`;
}

/**
 * La carte vue par la PR du lot : sa branche est celle du lot, sa base la vraie base. Tout ce que le
 * geste PR sait faire d'une carte (`prForCard`, `mergeWhenReady`, `prStatusFor`) marche alors tel quel,
 * et journalise sur la carte. Une carte hors lot, ou un lot pas encore démarré : la carte elle-même.
 */
export function lotPrCard(run: Pick<Run, "integration" | "lotBranch" | "lotBase"> | null | undefined, card: Card): Card {
  if (!run || run.integration !== "lot" || !run.lotBranch) return card;
  return { ...card, branch: run.lotBranch, baseRef: run.lotBase };
}

/** Crée la branche de lot depuis la base si elle n'existe pas (la base est d'abord mise au niveau d'origin). */
export async function ensureLotBranch(
  repoPath: string,
  lot: string,
  base: string,
  git: GitRunner = runGit,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (await branchExists(repoPath, lot, git)) return { ok: true };
  const synced = await syncBaseWithOrigin(repoPath, base, lot, git);
  if (!synced.ok) return synced;
  const r = await git(["branch", "--", lot, base], repoPath);
  return r.ok ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim().split("\n")[0] ?? "lot branch failed" };
}

export type FoldResult =
  | { ok: true; merged: boolean }
  | { ok: false; kind: "conflict"; files: string[]; error: string }
  | { ok: false; kind: "busy" | "other"; error: string };

/** La ligne qui, dans le message d'un commit de lot, nomme le sha de la carte qu'il pose. */
export const LOT_CARD_TRAILER = "Lot-Card";

/**
 * Pose la branche d'une carte sur la branche de lot en UN commit à parent unique (ADR 0073), sans
 * checkout : un commit lisible par carte, son fragment `changes/` dedans, que la fusion en rebase garde
 * sur la base. Rien n'est écrit en cas d'échec.
 *
 * Sans lien de parenté avec la carte, la base de la fusion est retrouvée par la ligne `Lot-Card:` des
 * commits du lot que la carte n'a pas : le plus récent qu'elle contient (une carte forkée d'une autre
 * déjà posée, ou la même carte reposée après de nouveaux commits) sert de base — sinon le fork.
 */
export async function foldIntoLot(
  repoPath: string,
  lot: string,
  branch: string,
  card: Pick<Card, "title" | "spec" | "category"> = { title: branch, spec: null, category: null },
  git: GitRunner = runGit,
): Promise<FoldResult> {
  const fail = (kind: "busy" | "other", r: { stderr: string; stdout: string }): FoldResult => ({ ok: false, kind, error: (r.stderr || r.stdout).trim().split("\n")[0] ?? "git failed" });
  const sha = async (ref: string) => {
    const r = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${ref}^{commit}`], repoPath);
    return r.ok ? r.stdout.trim() : null;
  };
  const [lotSha, cardSha] = [await sha(lot), await sha(branch)];
  if (!lotSha || !cardSha) return { ok: false, kind: "other", error: `no such branch: ${lotSha ? branch : lot}` };
  // Un lot d'avant l'ADR 0073 (merge --no-ff) : la carte y est déjà si elle en est un ancêtre.
  if (await isAncestor(repoPath, cardSha, lotSha, git)) return { ok: true, merged: false };

  const log = await git(["log", `--format=%(trailers:key=${LOT_CARD_TRAILER},valueonly,separator=%x20)`, lotSha, "--not", cardSha], repoPath);
  if (!log.ok) return fail("other", log);
  let base: string | null = null;
  for (const posed of log.stdout.split(/\s+/).filter((s) => /^[0-9a-f]{7,64}$/.test(s))) {
    if (await isAncestor(repoPath, cardSha, posed, git)) return { ok: true, merged: false };
    if (!base && (await isAncestor(repoPath, posed, cardSha, git))) base = posed;
  }

  const tree = await git(["merge-tree", "--write-tree", "--name-only", ...(base ? [`--merge-base=${base}`] : []), "--", lotSha, cardSha], repoPath);
  const files = parseMergeTree(tree.ok, tree.stdout);
  if (!files) return fail("other", tree);
  if (files.length) return { ok: false, kind: "conflict", files, error: `${branch} conflicts with ${lot} in ${files.join(", ")}` };
  const treeSha = tree.stdout.trim().split("\n")[0]!;
  const lotTree = await git(["rev-parse", `${lotSha}^{tree}`], repoPath);
  if (lotTree.ok && lotTree.stdout.trim() === treeSha) return { ok: true, merged: false };

  const { subject, body } = humanMessage(card);
  const message = [subject, ...(body ? ["", body] : []), "", `${LOT_CARD_TRAILER}: ${cardSha}`].join("\n");
  const commit = await git(["commit-tree", treeSha, "-p", lotSha, "-m", message], repoPath);
  if (!commit.ok) return fail("other", commit);
  // Gardé par l'ancien sha : si le lot a bougé entre-temps, rien n'est écrit et on redemande.
  const moved = await git(["update-ref", `refs/heads/${lot}`, commit.stdout.trim(), lotSha], repoPath);
  return moved.ok ? { ok: true, merged: true } : fail("busy", moved);
}

/**
 * La base où une carte doit vraiment partir : `base`, sauf si c'est la branche d'un AUTRE lot, fini —
 * alors la base de ce lot-là (remontée de lot en lot). Une carte suite hérite de la base de la carte
 * revue, donc de la branche de son lot : ce lot fini et fusionné, y forker renvoie le travail (et la PR)
 * vers une branche morte, jamais vers la branche par défaut.
 */
export function landedBase(db: Pick<BoardDb, "listRuns" | "runFinishedAt">, card: Pick<Card, "repoPath" | "runId">, base: string): string {
  const runs = card.repoPath ? db.listRuns(card.repoPath) : [];
  const seen = new Set<string>();
  for (;;) {
    const old = runs.find((r) => r.lotBranch === base && r.lotBase && r.id !== card.runId && !seen.has(r.id) && db.runFinishedAt(r.id) !== null);
    if (!old) return base;
    seen.add(old.id);
    base = old.lotBase!;
  }
}

/** Le `prepareLot` en cours par lot : les suivants l'attendent. En mémoire — un redémarrage n'a rien en vol. */
const preparing = new Map<string, Promise<unknown>>();

/**
 * Avant chaque démarrage d'une carte d'un lot `lot` : la branche de lot existe (coupée depuis la base de
 * la 1re carte) et la carte la prend pour base — c'est ce que `startCard` lit pour forker sa branche.
 *
 * Un à la fois par lot : un lot à `maxParallel` 2 démarre deux cartes dans le même tick, et deux
 * coupes concurrentes se marchaient dessus — deux `git fetch` dont l'un rate son verrou (la branche
 * part alors d'une base périmée) et deux `git branch` dont le second rend « already exists ». La
 * suivante trouve la branche déjà là et la reprend.
 */
export function prepareLot(
  db: Pick<BoardDb, "setLotBranch" | "patchCard" | "listRuns" | "runFinishedAt">,
  run: Pick<Run, "id" | "name" | "lotBranch">,
  card: Card,
  git: GitRunner = runGit,
): Promise<{ ok: true } | { ok: false; kind: "base" | "git"; error: string }> {
  const next = (preparing.get(run.id) ?? Promise.resolve()).then(() => prepareLotNow(db, run, card, git));
  const tail = next.catch(() => {}).finally(() => preparing.get(run.id) === tail && preparing.delete(run.id));
  preparing.set(run.id, tail);
  return next;
}

async function prepareLotNow(
  db: Pick<BoardDb, "setLotBranch" | "patchCard" | "listRuns" | "runFinishedAt">,
  run: Pick<Run, "id" | "name" | "lotBranch">,
  card: Card,
  git: GitRunner,
): Promise<{ ok: true } | { ok: false; kind: "base" | "git"; error: string }> {
  let lot = run.lotBranch;
  if (!lot) {
    const own = await baseOf(card, git);
    const base = own && landedBase(db, card, own);
    if (!base) return { ok: false, kind: "base", error: "no base to cut the lot branch from" };
    lot = lotBranchOf(run);
    const r = await ensureLotBranch(card.repoPath!, lot, base, git);
    if (!r.ok) return { ok: false, kind: "git", error: r.error };
    db.setLotBranch(run.id, lot, base);
  }
  if (card.baseRef !== lot) db.patchCard(card.id, { baseRef: lot }, "forks from the lot");
  return { ok: true };
}

/**
 * Un lot tel que les écrans le lisent : ses cartes, s'il est terminé (`run.finished` journalisé), et —
 * lot à une PR — l'url de cette PR, journalisée sur la dernière carte (ADR 0041). Tant que le lot tourne,
 * ses cartes disent « le lead s'en occupe » ; terminé, elles reprennent leur affichage normal. Arrêté,
 * `halted` porte la raison de l'arrêt qui tient encore.
 */
export function lotView(db: Pick<BoardDb, "runMembers" | "runFinishedAt" | "listEvents">, run: Run) {
  const members = db.runMembers(run.id);
  // The journal's `run.finished` ts: what the home's « lot X finished 2 h ago » reads.
  const finishedAt = run.launchedAt !== null ? db.runFinishedAt(run.id) : null;
  // A planned lot whose cards all got done without it reads as finished — « terminé hors lot ».
  const doneOutside = doneOutsideLot(run, members);
  const finished = finishedAt !== null || doneOutside;
  let prUrl: string | null = null;
  if (run.integration === "lot" && !finished) {
    let ts = -1;
    for (const m of members) {
      const e = db.listEvents(m.id, 200).find((e) => e.type === "card.pr_opened" || e.type === "card.pr_updated");
      const url = (e?.payload as { url?: unknown } | undefined)?.url;
      if (e && typeof url === "string" && e.ts > ts) [prUrl, ts] = [url, e.ts];
    }
  }
  // Halted: the reason sits beside the operator's « Reprendre » (POST /api/runs/<id>/resume).
  const journals = run.launchedAt !== null && !finished ? members.map((card) => ({ card, events: db.listEvents(card.id, 200) })) : null;
  const halted = journals ? haltReason(run, journals) : null;
  const haltedCards = journals ? haltedCount(run, journals) : 0;
  // Counted here, not on the client: the home's summary card list keeps only a few done cards per repo.
  const done = members.filter((c) => c.status === "done").length;
  const blocked = members.filter((c) => c.status === "blocked" || c.status === "orphaned").length;
  // Cards that may run together and cite the same file: a warning beside the lot, never a block.
  const overlaps = finished ? [] : lotOverlaps(run, members);
  return { ...run, cardIds: members.map((c) => c.id), finished, finishedAt, doneOutside, done, blocked, prUrl, halted, haltedCards, overlaps };
}
