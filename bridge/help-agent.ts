// The help agent — ADR 0066. A light conversational agent that answers « how do I use the app? » from
// docs/usage/guide/. One per machine, started by the operator's tap (its quota is theirs), run in
// Collie Board's own install folder (where the guide and the skill are), stopped by itself after
// HELP_IDLE_MS without an exchange. Runtime state is the herd's: whether it lives is read off the snapshot.

import { join } from "node:path";

import { agentNameFor, launchAgent, promptAndConfirm } from "./cards.ts";
import type { Config } from "./config.ts";
import { boardTab, type Mux } from "./mux/mux.ts";
import { spaceLabel } from "./orchestrator.ts";
import { samePath } from "./paths.ts";
import type { EngineSnapshot } from "./state-engine.ts";
import { modelArgs } from "./templates.ts";
import type { AgentAdapter } from "./adapters.ts";

export const HELP_LABEL = "aide-collie";
export const HELP_IDLE_MS = 30 * 60_000;
/** Where the guide and the skill live: the folder Collie Board is installed in, never a user's project. */
export const helpRoot = (): string => join(import.meta.dir, "..");

export function findHelp(snap: EngineSnapshot, root = helpRoot()): string | null {
  return snap.agents.find((a) => spaceLabel(a) === HELP_LABEL && samePath(a.cwd, root))?.paneId ?? null;
}

/** What the help agent is told when it starts. Pure. */
export function helpPrompt(root: string, webBase: string | null = null): string {
  const base = (webBase ?? "").replace(/\/+$/, "");
  return [
    "Tu es l'agent d'aide de Collie Board : tu réponds aux questions d'usage de l'app, rien d'autre.",
    "",
    `Avant toute réponse, lis le guide : ${join(root, "docs/usage/guide")}/ (un fichier par tâche, du 01 au dernier) et, au besoin, ${join(root, "skills/collie-board/SKILL.md")}.`,
    "",
    "Règles :",
    "- Réponds en français, court : quelques phrases, pas de cours.",
    "- Donne le chemin exact dans l'app (onglet, bouton, menu « ⋯ », Réglages › onglet), tel que le guide le dit.",
    `- Pour montrer un écran, donne un lien Markdown \`[nom de l'écran](${base || ""}/chemin)\` : l'interface l'ouvre d'un tap, comme « Me préparer le test ».`,
    "- Tu ne fais JAMAIS un geste réservé à l'opérateur : réglages, clés, lancement de lot, validation de phase, démarrage de carte. Tu les expliques.",
    "- Tu ne modifies aucun fichier, aucune carte, aucun réglage : tu lis seulement. Pas de code, pas de commande qui écrit.",
    "- Si le guide ne répond pas, dis-le franchement au lieu d'inventer.",
    "",
    "Dis seulement « prêt » une fois le guide lu.",
  ].join("\n");
}

export interface HelpDeps {
  herdr: Mux;
  cfg: Config;
  snapshot: () => EngineSnapshot;
  adapters?: Record<string, AgentAdapter>;
  wait?: (ms: number) => Promise<void>;
}

let inflight: Promise<{ paneId: string; started: boolean }> | null = null;

/** Find or create THE help agent. Two taps on « Aide » make one agent, not a name clash. */
export function startHelp(deps: HelpDeps, root = helpRoot()): Promise<{ paneId: string; started: boolean }> {
  inflight ??= doStart(deps, root).finally(() => (inflight = null));
  return inflight;
}

async function doStart(deps: HelpDeps, root: string) {
  const { herdr, cfg, snapshot, wait } = deps;
  const snap = snapshot();
  const live = findHelp(snap, root);
  if (live) return { paneId: live, started: false };
  // A bare shell a failed launch left behind is reused rather than stacked next to.
  const shell = snap.shellPanes.find((p) => spaceLabel(p) === HELP_LABEL && samePath(p.cwd, root))?.paneId;
  const paneId = shell ?? (await herdr.createWorkspace({ cwd: root, label: HELP_LABEL, show: boardTab("aide", root, "aide") })).paneId;
  const kind = cfg.boardAgentKind;
  await launchAgent(herdr, paneId, kind, agentNameFor("aide-collie"), wait, modelArgs(kind, cfg.helpModel, deps.adapters));
  await promptAndConfirm(herdr, paneId, helpPrompt(root, cfg.allowedOrigins?.[0] ?? null), wait, { firstAfterLaunch: true });
  console.log(`[help] agent ready in ${paneId}`);
  return { paneId, started: true };
}

/**
 * Stops the help agent once it has had no exchange for `idleMs`. Hung off `engine.onUpdate` — no timer
 * of its own. « Exchange » = the agent working or blocked on a reply; the clock starts when it is first seen.
 */
export class HelpIdleStopper {
  private last: number | null = null;
  constructor(
    private herdr: Pick<Mux, "closePane">,
    private now: () => number = Date.now,
    private idleMs = HELP_IDLE_MS,
    private root = helpRoot(),
  ) {}

  async update(snap: EngineSnapshot): Promise<void> {
    if (snap.bridge === "disconnected") return; // a socket blip is not « nobody is talking »
    const pane = findHelp(snap, this.root);
    if (!pane) {
      this.last = null;
      return;
    }
    const status = snap.agents.find((a) => a.paneId === pane)?.status;
    const t = this.now();
    if (this.last === null || status === "working" || status === "blocked") this.last = t;
    if (t - this.last < this.idleMs) return;
    this.last = null;
    try {
      await this.herdr.closePane(pane);
      console.log(`[help] stopped after ${Math.round(this.idleMs / 60_000)} min without an exchange`);
    } catch (err) {
      console.warn(`[help] stop failed: ${(err as Error).message}`);
    }
  }
}
