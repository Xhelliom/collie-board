// Pendant un lot lancé, l'orchestrateur du dépôt reçoit déjà chaque fin de carte (orchestrator-nudge.ts)
// et en fait le bilan : le push revient à lui (POST /api/board/notify). Cette règle décide, pour une
// alerte qui vient de tirer, si elle part au téléphone, reste dans la cloche ou se tait (ADR 0040) : la
// cloche garde une entrée par lot, le détail des cartes est sur les cartes. Pure : le
// coordinateur la reçoit en crochet (index.ts), rien ne passe par server.ts.

import type { Alert } from "./notifications.ts";

/** Le coin de `BoardDb` lu ici. */
export interface LotPushSource {
  getCard(id: string): { runId: string | null; repoPath: string | null } | null;
  /** Les lots lancés et pas encore terminés. */
  listOpenRuns(): { id: string; createdPair: string | null }[];
  /** Un lot créé sur ce pair (ADR 0048 §7) : celui d'un autre pair, son orchestrateur ici ne le pousse pas. */
  ownsRun(run: { createdPair: string | null }): boolean;
}

export interface LotPushDeps {
  /** Le réglage « Lots : laisser l'orchestrateur notifier ». */
  enabled: () => boolean;
  db: LotPushSource;
  /** Un orchestrateur vit-il pour ce dépôt ? Lu au tir : s'il est mort, l'alerte repart en push. */
  orchestratorAlive: (repoPath: string) => boolean;
  /** Le dépôt a-t-il un objectif ouvert (goal-mode.ts) ? Alors la fin d'un lot ne sonne pas : son bilan va au journal de l'objectif. */
  goalOpen?: (repoPath: string) => boolean;
}

/**
 * Cette alerte est-elle retenue ? `false` : push ; `true` : cloche seule ; `"silent"` : ni l'un ni
 * l'autre (une carte d'un lot en cours). `key` est celle du coordinateur : `note:` est la parole
 * explicite d'un agent (celle de l'orchestrateur compris), jamais retenue ; `run:` est la fin d'un
 * lot, son entrée de cloche ; le lot arrêté (`card:` bloquée) et une mention y restent aussi.
 */
export function lotHoldsPush(key: string, alert: Alert, d: LotPushDeps): boolean | "silent" {
  if (key.startsWith("note:")) return false;
  const card = alert.cardId ? d.db.getCard(alert.cardId) : null;
  if (!card?.runId || !card.repoPath) return false;
  // Mode objectif : pas de notification par fin de lot, réglage et orchestrateur ou pas — le point d'étape la remplace.
  if (key.startsWith("run:") && d.goalOpen?.(card.repoPath)) return true;
  if (!d.enabled()) return false;
  if (!key.startsWith("run:") && !d.db.listOpenRuns().some((r) => r.id === card.runId && d.db.ownsRun(r))) return false;
  if (!d.orchestratorAlive(card.repoPath)) return false;
  return key.startsWith("run:") || key.startsWith("mention:") || (key.startsWith("card:") && alert.status === "blocked") ? true : "silent";
}
