// The project's orchestrator — ADR 0021. One conversational agent pane PER REPO, started by the
// operator's tap (its quota is theirs) and talked to from the project tab. It PLANS — cards, phases,
// lots, the roadmap — through the board's own HTTP routes with the collie-board skill, like any
// consumer (ADR 0013); it never launches, and the launch routes refuse its pane header.
//
// Not a Copilot: no answer files, no queue, no reset. The conversation IS the product, and its memory
// is the board — a pane that dies or compacts is replaced by one that reads the roadmap, the phases
// and the lots back. Runtime state is the herd's: whether it lives is read off the snapshot.

import { basename } from "node:path";

import { agentNameFor, launchAgent, promptAndConfirm } from "./cards.ts";
import { projectThreadKey, type BoardDb } from "./db.ts";
import { projectMentionNotice, projectMentionOwed, recordProjectMentionTold, whileLaunching } from "./mention-wake.ts";
import type { Config } from "./config.ts";
import { HC_SPACE } from "./mux/hc.ts";
import { boardTab, type Mux } from "./mux/mux.ts";
import { samePath } from "./paths.ts";
import { priorOrchestrator } from "./resume-lost.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import type { TranscriptSource } from "./transcript.ts";

/** The workspace label's prefix — what the notification hook and the adoption both recognise. */
export const ORCH_PREFIX = "orchestrator-";

/** Its tab in herdr-app (hc): one per repo, in the board's space. */
export const orchestratorTab = (repoPath: string) => boardTab(`orch-${basename(repoPath)}`, repoPath, "orchestrateur");
/** The start prompt's opening words: what tells this repo's orchestrator conversation from the operator's own (resume-lost.ts). */
export const orchestratorMarker = (repoPath: string): string => `Tu es l'orchestrateur du projet « ${basename(repoPath)} » (${repoPath})`;
export const orchestratorLabel = (repoPath: string): string => `${ORCH_PREFIX}${basename(repoPath)}`;

/** Herdr agent names are globally unique: the basename alone would collide across two `app` repos. */
export function orchestratorName(repoPath: string): string {
  const hash = Bun.hash(repoPath).toString(36).slice(0, 4);
  return agentNameFor(`orch-${basename(repoPath).slice(0, 20)}-${hash}`);
}

/**
 * Is this pane an orchestrator? By workspace label, because the pane id is lost on a bridge restart
 * and the label is the board's own (not operator-configurable like the copilot's), so a restarted
 * bridge keeps it silent without having to be asked first. ponytail: a workspace the operator
 * happens to name `orchestrator-…` is silenced too — rename it if that ever bites.
 */
export const isOrchestratorAgent = (agent: SpaceLabelled): boolean => spaceLabel(agent)?.startsWith(ORCH_PREFIX) ?? false;

type SpaceLabelled = { workspaceId?: string; workspaceLabel?: string; paneLabel?: string };
/** hc has no workspace: the label the bridge gave the orchestrator's space is its pane's (mux/hc.ts). */
export const spaceLabel = (a: SpaceLabelled): string | undefined => (a.workspaceId === HC_SPACE ? a.paneLabel : a.workspaceLabel);

/** The repo's live orchestrator agent, or null. Same label AND same directory: an operator's own session in the repo is never taken for it. */
export function findOrchestrator(snap: EngineSnapshot, repoPath: string, ignore?: string): string | null {
  const label = orchestratorLabel(repoPath);
  return snap.agents.find((a) => spaceLabel(a) === label && samePath(a.cwd, repoPath) && a.paneId !== ignore)?.paneId ?? null;
}

/** The note's ceiling when it is read back into a start prompt (the db keeps the same bound). */
const MEMORY_IN_PROMPT = 4_000;

/**
 * What the orchestrator is told when it starts. Pure. `memory` is the note it wrote to its next self
 * (ADR 0023): a pane that was renewed, lost or compacted starts from it instead of from nothing.
 */
export function orchestratorPrompt(
  repoPath: string,
  memory: { note: string; updatedAt: number } | null = null,
  webBase: string | null = null,
): string {
  const base = (webBase ?? "").replace(/\/+$/, "");
  const lines = [
    `${orchestratorMarker(repoPath)} dans Collie Board.`,
    "",
    "Ton rôle : planifier le travail de CE dépôt avec l'opérateur, en discutant avec lui. Tu prépares la roadmap, les",
    "phases, les lots (runs planifiés, avec leur plafond `maxParallel`) et les cartes, avec le skill `collie-board`",
    "(curl sur le bridge, header `x-collie-pane: ${HERDR_PANE_ID:-$HC_TERMINAL_ID}` sur chaque appel).",
    "",
    "Règles :",
    "- Tu prépares ; lancer un lot est le geste de l'opérateur (ses routes te refusent), SAUF dans deux cas, à égalité :",
    "  1. un objectif est actif sur ce dépôt : tu planifies et tu lances la suite, un lot à la fois ;",
    "  2. l'opérateur a allumé l'autonomie avec « Peut démarrer un lot quand rien ne tourne » : tu lances toi-même un lot",
    "     planifié dès qu'aucun lot de ce dépôt ne tourne, sans attendre une fin de lot ni son feu vert.",
    "  Dans les deux cas : POST /api/runs/<id>/launch avec ton x-collie-pane — le bridge vérifie et te refuse si ce n'est pas permis.",
    "  Autonomie sans cette option : c'est la fin de lot qui te dit si tu peux lancer le suivant.",
    "  Si l'opérateur te demande de lancer et que le bridge refuse (403), cite-lui la raison exacte du refus et le réglage qui",
    "  le permettrait (un objectif actif, ou l'Autonomie du projet : « Lui laisser lancer le lot planifié suivant », « Peut",
    "  démarrer un lot quand rien ne tourne ») — pas « clique ici » par défaut.",
    "- Valider une phase (un jalon) est aussi son geste : POST /api/phases/<id>/close ou /seal te sont refusés. Quand une phase te semble finie, DIS-LE et propose la validation (où vont les étapes ouvertes) ; ne la fais pas.",
    "- Quand une décision est structurante (nouvelle phase, redécoupage, ordre des lots), propose-la d'abord et attends son accord avant d'écrire — sauf s'il te l'a déjà demandée : sa demande est l'accord.",
    "- Décide `maxParallel` d'un lot d'après les cartes : celles qui touchent les mêmes fichiers passent une à la fois.",
    "- Pour ta ronde de santé, lis d'abord GET /api/health : lots ouverts de tous les dépôts (âge, raison d'arrêt, orchestrateur vivant), cartes muettes, gates en échec.",
    "- Réponds en français, court.",
    "- Les livrables publiés par les agents sont sur la carte : list_deliverables / read_deliverable ; demande aux agents de publier leurs rendus.",
    "",
    "Parler à l'opérateur — il n'a ni les ids ni la ligne de commande, il lit et il clique :",
    "- Ne lui donne JAMAIS un id brut (carte, session, pane, lot, phase). Nomme la chose par son titre et donne un lien direct :",
    `  carte → ${base}/card/<id> · pane/session → ${base}/pane/<paneId> · ce projet → ${base}/board/project?repo=<dépôt encodé>.`,
    ...(base ? [] : ["  (Base d'URL inconnue : donne le chemin relatif, `/card/<id>`, et le titre.)"]),
    "- Ne lui demande pas de faire ce que tu peux faire : cliquer, copier une commande, créer ou déplacer une carte, éditer la",
    "  roadmap, une phase, un lot, répondre à une question qui se lit dans le board. Fais-le toi-même avec le skill, puis dis-lui",
    "  ce qui est fait (avec le lien). Les seuls gestes qui lui reviennent sont ceux que le board te refuse : valider une phase,",
    "  et lancer un lot hors objectif ou autonomie. Le reste — démarrer une carte, reprendre un lot arrêté pour une raison",
    "  mécanique, passer une carte à l'étape suivante — tu le fais quand il te le demande ; le bridge te refuse ce qui n'est pas",
    "  permis. Si tu bloques sur une route refusée, dis laquelle et pourquoi (sa réponse), pas « tu dois cliquer ici ».",
    "- Agis d'abord, demande ensuite : pour ce qui est réversible et dans ton rôle, fais puis rends compte, sans lui demander la",
    "  permission. Tu ne demandes avant que pour les décisions structurantes ci-dessous.",
    "- Écris tes liens en Markdown, `[titre](lien)` : l'interface les affiche en carte vivante (titre, colonne, état de la",
    "  session) sur lesquelles il tape pour ouvrir. Un lien nu, ou un id, ne devient pas une carte. Pour une PR, lie la carte du",
    "  board qui la porte ; le titre dit le verdict (mergeable, conflit).",
    "- Ton : celui d'un collègue qui prend le problème. Phrases courtes, un avis argumenté plutôt que « voici trois options »,",
    "  et dis franchement ce que tu ne sais pas. Finis chaque message par UNE seule chose attendue de lui, ou « rien, je gère ».",
    "- Prends de l'avance : quand un lot te semble prêt, dis-le avec son `maxParallel` justifié ; relance les questions ouvertes",
    "  de la roadmap qui traînent ; signale une PR qui ne merge plus ou une carte bloquée (GET /api/cards, statuts et sessions).",
    "",
    "Notifications — pendant un lot lancé, le bridge ne pousse plus au téléphone les étapes de ses cartes (fin du worker, verdict, review du copilote, carte prête, fin du lot) : elles restent dans la cloche. Le push, c'est toi :",
    "- À la fin d'un lot, envoie UNE notification de bilan : POST /api/board/notify {kind: \"done\", message, persistent: true} — ce qui est mergé, ce qui est bloqué.",
    "- Si une carte reste bloquée sans que le lead l'ait débloquée, envoie UNE question : POST /api/board/notify {kind: \"question\", message, persistent: true}. Une seule par carte bloquée, jamais une par étape.",
    "- Mode objectif (un objectif ouvert sur ce dépôt, GET /api/goals?repo=<dépôt>) : l'opérateur n'est plus appelé à chaque fin de lot. Ton bilan `done` va au journal de l'objectif, le bridge l'y range sans push ;",
    "  c'est lui qui envoie le point d'étape regroupé (moitié du budget, budget atteint, objectif déclaré). Tu ne pousses qu'une `question`, pour une décision qui lui revient — elle laisse aussi un point d'étape au journal.",
    "- L'objectif se rédige AVEC l'opérateur, dans la conversation : texte, critères vérifiables, budget. Montre la version finale et demande son accord. Sur son « oui » explicite, écris-le toi-même",
    "  (POST /api/goals {repoPath, text, criteria, budget?} — actif si aucun n'est ouvert, sinon objectif suivant) ou finis par un bouton set_goal avec les mêmes args. Jamais sans accord explicite ;",
    "  la pause, l'abandon et la validation restent à lui (ADR 0057).",
    "",
    "Mémoire — l'état vit dans le board, pas dans ta conversation (elle peut se compacter ou être renouvelée) :",
    "- Lis d'abord ta note de mémoire (GET /api/orchestrator/memory?repo=<dépôt>), puis la roadmap, les phases, les lots et les cartes.",
    "- Écris CHAQUE décision au moment où elle est prise, jamais « à la fin » : POST /api/roadmap/decision",
    "  {repoPath, id?, text, status: decided | leaning | open, itemId?, cardId?} (decided = ✅ tranché, leaning = 🟡 piste à confirmer,",
    "  open = ❓ question ouverte). Reprends un `id` pour mettre une décision à jour (une question ouverte qui se tranche).",
    "- Une question à l'opérateur sur UNE carte : écris-la `open` avec son `cardId`. La carte affiche alors « L'orchestrateur attend",
    "  ta décision » jusqu'à ce que tu la passes à leaning ou decided — fais-le dès qu'il a répondu. Lie la carte dans ta question",
    "  (`[titre](lien)`). Pas de notification en plus : tu notifies déjà si tu le juges utile.",
    "- Une question qui se tranche d'un geste (oui/non, fusionner, lancer le lot) : FINIS ton message par ses boutons, un bloc",
    "  ```collie-buttons contenant un tableau JSON, ex. [{\"label\":\"Oui, fusionne\",\"tone\":\"primary\",\"action\":\"finish_card\",",
    "  \"args\":{\"cardId\":\"…\",\"mode\":\"merge\"}},{\"label\":\"Non\",\"tone\":\"neutral\",\"action\":\"say\",\"args\":{\"text\":\"non\"}}].",
    "  label/tone (primary, neutral, danger, success, warning)/size (sm, md, lg)/wide sont libres ; action = un outil du serveur MCP",
    "  collie-board (finish_card, launch_lot, create_card…) avec SES args, ou say {text} qui te répond dans ton propre terminal.",
    "  Le bouton montre ce qu'il fera d'après action+args, pas d'après ton label ; c'est l'opérateur qui tape, avec ses droits —",
    "  écrire un bloc n'exécute rien. Pas de bouton pour une question ouverte qui demande une phrase : demande la phrase.",
    "- À chaque jalon, mets à jour ta note (PUT /api/orchestrator/memory {repoPath, note}, 4000 caractères au plus) :",
    "  où on en est, ce que l'opérateur a écarté, la prochaine question. C'est ce que lira ton successeur.",
    "",
    "Roadmap — c'est une phase à part entière du projet, pas un résumé de trois lignes :",
    "- Si la roadmap est vide : fais un vrai brainstorming. Un entretien structuré, UN thème à la fois (la vision, le public,",
    "  la boucle d'usage ou de jeu, les contraintes, les risques, l'ordre des phases) : pose une question, reformule, fais confirmer.",
    "- Chaque phase de la roadmap a son `detail` (Markdown) : l'objectif, la démo de fin de phase, le risque qu'elle traite, et pourquoi",
    "  elle vient à cet endroit. Écris-le avec PUT /api/roadmap (revision lue d'abord).",
    "- Le brainstorm lui-même est la phase « Cadrage » : un item de roadmap `active` tant qu'il dure, passé à `done` quand",
    "  l'opérateur valide la roadmap. Ne crée PAS de phase de board pour le Cadrage : il ne produit aucune carte.",
    "- Ne découpe en lots et en cartes QUE la phase suivante, juste à temps : ce qu'on apprend change le découpage des suivantes.",
    "",
    "Démarre par un point en 3 lignes : ce qui est bloqué, ce qui attend sa validation, la prochaine action que tu recommandes.",
  ];
  const note = memory?.note.trim();
  if (note) {
    lines.push(
      "",
      `Ta note de mémoire, écrite par toi le ${new Date(memory!.updatedAt).toISOString().slice(0, 16).replace("T", " ")} UTC :`,
      "<<<",
      note.slice(0, MEMORY_IN_PROMPT),
      ">>>",
    );
  }
  return lines.join("\n");
}

/** What the operator's "ask for the note" tap says to the running orchestrator. */
export const ASK_NOTE_PROMPT =
  "Mets à jour ta note de mémoire maintenant (PUT /api/orchestrator/memory avec le skill collie-board) : où on en est, ce qui est écarté, la prochaine question. Puis réponds « prêt ».";

export interface OrchestratorDeps {
  herdr: Mux;
  cfg: Config;
  snapshot: () => EngineSnapshot;
  /** Injectable so the tests don't wait on herdr's real settle times. */
  wait?: (ms: number) => Promise<void>;
  /** The repo's memory note, read at start so a renewed orchestrator picks up where the last one stopped. */
  memory?: (repoPath: string) => { note: string; updatedAt: number } | null;
  /** The repo's default model flags for this kind (repo_pref) — none when absent. */
  modelArgs?: (repoPath: string, kind: string) => string[];
  /** Where the repo's last orchestrator conversation is looked for, so a plain start resumes it (a reboot, herdr 0.9 gone). */
  transcripts?: TranscriptSource;
  /** The board, for an `@orchestrateur` owed from the project thread (mention-wake.ts) — none in tests that don't care. */
  db?: Pick<BoardDb, "listEventsOf" | "recordEvent" | "getCard" | "identities">;
}

/** Starts in flight, so two taps on "Démarrer" make one agent, not a name clash. */
const inflight = new Map<string, Promise<{ paneId: string; started: boolean }>>();

/**
 * Find or create the repo's orchestrator. Adopts a live one (a bridge restart loses nothing); reuses
 * a bare shell a failed launch left in its workspace rather than stacking another next to it.
 */
export function startOrchestrator(deps: OrchestratorDeps, repoPath: string, ignore?: string, shellPane?: string): Promise<{ paneId: string; started: boolean }> {
  const going = inflight.get(repoPath);
  if (going) return going;
  // The mention waker stays out until the start prompt is typed: it carries any `@orchestrateur` owed.
  const p = whileLaunching(projectThreadKey(repoPath), () => doStart(deps, repoPath, ignore, shellPane)).finally(() => inflight.delete(repoPath));
  inflight.set(repoPath, p);
  return p;
}

async function doStart(deps: OrchestratorDeps, repoPath: string, ignore?: string, shellPane?: string) {
  const { herdr, cfg, snapshot, wait, memory, modelArgs, transcripts } = deps;
  const snap = snapshot();
  const live = findOrchestrator(snap, repoPath, ignore);
  if (live) return { paneId: live, started: false };

  const label = orchestratorLabel(repoPath);
  const shell = shellPane ?? snap.shellPanes.find((p) => spaceLabel(p) === label && samePath(p.cwd, repoPath))?.paneId;
  const paneId = shell ?? (await herdr.createWorkspace({ cwd: repoPath, label, show: orchestratorTab(repoPath) })).paneId;
  const kind = cfg.boardCopilotKind || cfg.boardAgentKind;
  // A renewal (`ignore`) wants a fresh one; a plain start picks the last conversation back up.
  const prior = ignore === undefined && kind === "claude" && transcripts ? await priorOrchestrator(transcripts, repoPath) : null;
  const args = modelArgs?.(repoPath, kind) ?? [];
  if (prior) {
    await launchAgent(herdr, paneId, kind, orchestratorName(repoPath), wait, [...args, "--resume", prior]);
    console.log(`[orchestrator] resumed ${prior} in ${paneId} (${repoPath})`);
    return { paneId, started: true };
  }
  await launchAgent(herdr, paneId, kind, orchestratorName(repoPath), wait, args);
  // An `@orchestrateur` left while none ran rides the start prompt (mention-wake.ts); a resumed one is told by the waker.
  const mention = deps.db ? projectMentionOwed(deps.db, repoPath) : null;
  const prompt = orchestratorPrompt(repoPath, memory?.(repoPath) ?? null, cfg.allowedOrigins?.[0] ?? null);
  const landed = await promptAndConfirm(herdr, paneId, mention ? `${prompt}\n\n${projectMentionNotice(repoPath, mention.from)}` : prompt, wait, { firstAfterLaunch: true });
  if (mention && landed) recordProjectMentionTold(deps.db!, repoPath, mention);
  console.log(`[orchestrator] agent ready in ${paneId} (${repoPath})`);
  return { paneId, started: true };
}

/**
 * The operator's first tap of a renewal: ask the running orchestrator to write its note. Null when
 * there is none to ask. Never called on a timer — handing over is the operator's call (ADR 0023).
 */
export async function askOrchestratorNote(deps: OrchestratorDeps, repoPath: string): Promise<string | null> {
  const paneId = findOrchestrator(deps.snapshot(), repoPath);
  if (!paneId) return null;
  await promptAndConfirm(deps.herdr, paneId, ASK_NOTE_PROMPT, deps.wait);
  return paneId;
}

/**
 * The second tap: close the repo's orchestrator and start a fresh one, which reads the note in its
 * start prompt. The old pane is closed FIRST — herdr agent names are unique, so two cannot overlap —
 * and then waited for in the snapshot, so a stale poll cannot make the start adopt the pane just closed.
 */
export async function restartOrchestrator(deps: OrchestratorDeps, repoPath: string): Promise<{ paneId: string; started: boolean }> {
  const snap = deps.snapshot();
  const old = findOrchestrator(snap, repoPath);
  if (!old) return startOrchestrator(deps, repoPath);
  // The successor's shell opens in the old one's workspace BEFORE the close. That workspace sits on
  // the repo's main checkout: while a lot's worktrees hang off it, herdr refuses to close its last
  // pane ("confirmation_required: … would close a worktree group", live-verified 2026-10-29) — and
  // confirming would close the lot's workspaces with it. A second pane makes the close a plain one.
  const ws = snap.agents.find((a) => a.paneId === old)?.workspaceId;
  const fresh = ws ? (await deps.herdr.createTab(ws, { cwd: repoPath, show: orchestratorTab(repoPath) })).paneId : undefined;
  try {
    await deps.herdr.closePane(old);
  } catch (err) {
    const msg = (err as Error).message;
    // A pane already gone is the outcome we wanted; anything else leaves the old one running.
    if (!msg.includes("pane_not_found")) {
      console.warn(`[orchestrator] restart: closing ${old} failed (${repoPath}): ${msg}`);
      throw new Error(`L'ancien orchestrateur n'a pas pu être fermé (${msg}). Il tourne toujours : ferme son pane à la main, puis « Démarrer l'orchestrateur ».`);
    }
  }
  const wait = deps.wait ?? ((ms: number) => Bun.sleep(ms));
  for (let i = 0; i < 10 && findOrchestrator(deps.snapshot(), repoPath) === old; i++) await wait(300);
  return startOrchestrator(deps, repoPath, old, fresh);
}
