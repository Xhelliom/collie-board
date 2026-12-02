# 0066 — L'agent d'aide lit le guide et ne fait aucun geste réservé

**Status:** Accepted
**Date:** 2026-12-02

## Context

Le guide `docs/usage/guide/` répond aux questions d'usage, mais il faut le chercher. Un bouton « Aide »
ouvre une conversation avec un agent qui l'a lu. C'est une troisième sorte d'agent du board, après les
workers (une carte) et l'orchestrateur (un dépôt) : il faut dire ce qu'il peut et ce qu'il ne peut pas,
sans quoi on lui prêtera, un jour, les pouvoirs de l'orchestrateur.

## Decision

**Une instance par machine, lancée par le geste de l'opérateur, dans le dossier d'installation de Collie Board.**

- **Démarrage** : `POST /api/help` depuis « Aide » (menu « ⋯ » de l'en-tête, haut des Réglages), via
  `launchAgent()` / `promptAndConfirm()` (`bridge/help-agent.ts`). Un pane d'agent reçoit 403 : l'aide ne
  démarre pas d'aide. Deux taps rendent la même instance.
- **Dossier** : celui d'installation (`docs/usage/guide`, le skill), jamais un projet de l'utilisateur.
- **Modèle** : léger, `sonnet` par défaut, `COLLIE_BOARD_HELP_MODEL` pour en changer. Il ne code pas.
- **Arrêt** : seul, après 30 min sans échange (agent ni au travail ni bloqué), `HelpIdleStopper` accroché à
  `engine.onUpdate` — pas de boucle. Un snapshot `disconnected` est ignoré.
- **Ce qu'il peut** : lire le guide et le skill, répondre court en français, donner le chemin exact dans
  l'app et un lien vers l'écran concerné.
- **Ce qu'il ne peut pas** : les gestes réservés à l'opérateur (réglages, clés, lancement de lot,
  validation, démarrage de carte) ; modifier un fichier, une carte, un réglage. Ce cadre est son brief ;
  il n'a ni route à lui ni droit que le bridge ne refuse déjà à un pane d'agent.

## Consequences

Pas de mémoire, pas de renouvellement, pas de note : la conversation est jetable, le guide est la source.
Un brief n'est pas un sandbox : si l'on veut l'enfermer techniquement (outils en lecture seule), c'est un
autre ADR. Un nouveau sujet d'aide s'ajoute au guide, pas à ce code.
