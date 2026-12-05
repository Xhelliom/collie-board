# 0076 — Collie Board devient Herdwise ; les anciens noms restent acceptés

**Status:** Accepted
**Date:** 2026-12-06

## Context

Décision de l'opérateur du 05/12 : « Collie » est le nom du projet d'origine (`AltanS/collie`), et
« Board » réduit l'outil à un kanban. Tant que l'opérateur est le seul utilisateur, le renommage est
bon marché ; après l'annonce il ne le serait plus.

## Decision

**Tout ce qu'un utilisateur voit ou tape s'appelle Herdwise** : le nom public, les textes de l'app,
`HERDWISE_*`, le plugin `herdr.herdwise`, l'unité `herdwise`, `~/.local/state/herdwise`, le skill et le
serveur MCP `herdwise`, l'en-tête `x-herdwise-pane`, `scripts/herdwise-ctl.sh`.

**Les anciens noms restent acceptés**, traduits en un seul endroit (`bridge/legacy-names.ts`, et
`adopt_legacy_env` dans le script) : un `COLLIE_BOARD_X` remplit un `HERDWISE_X` absent avec un
avertissement au démarrage ; `x-collie-pane` vaut `x-herdwise-pane` — un agent lancé avant reste un
agent, sinon il passerait pour l'opérateur ; `scripts/collie-board-ctl.sh` relaie vers le nouveau
script, parce qu'une mise à jour lancée par l'ancien code ré-exécute ce chemin après le pull.

**Chaque démarrage migre l'install** (`scripts/migrate-herdwise.ts`, appelé par `start`, donc par
`restart` et `update`) : un redémarrage avant la mise à jour ne doit jamais faire tourner les deux
services sur le même port. Arrêt de l'ancienne unité, déplacement du dossier de config et des données
avec un lien à chaque ancien chemin, ancienne unité retirée en dernier et seulement si tout a bougé.
Une étape qui échoue est signalée et le démarrage continue. Idempotente ; la note
`MIGRATED-FROM-COLLIE-BOARD.md` dit comment revenir. Le dossier de données se choisit sur `board.db`,
pas sur l'existence du dossier : deux bases, la plus grosse reste en service, l'autre est mise de côté.

**Herdr, mesuré sur 0.9.5 avec un plugin jetable** : il relit le manifeste sur disque, donc après le
pull l'action ne répond plus qu'au nouvel id (`plugin_not_found` sur l'ancien) ; son registre garde
pourtant l'entrée sous l'ancien id, et un `link` à côté en ajoute une seconde. D'où : `unlink` de
l'ancien id (qui marche après le pull), puis seulement `link` ; sans serveur Herdr, `unlink` échoue
alors que `link` réussirait — le re-link attend le démarrage suivant. Un `unlink` lancé depuis une
action du même plugin ne tue pas l'action et ne supprime pas le dossier de config.

**Le hook de l'opérateur** appelle `~/.claude/skills/collie-board/since-hook.ts` : ce chemin reste,
un relais sans `SKILL.md` (sinon le skill se chargerait deux fois), et `install-skill.sh` laisse l'ancien
lien en place.

## What this rules out

- **Renommer ce qui est un format, pas un nom** : les tables et colonnes de la base, le `kind` des
  sauvegardes (`collie-board-backup`, sinon les anciennes ne se restaurent plus), la branche et les
  refs du journal partagé (`collie-board`, `refs/collie-board/*` — les pairs les lisent), l'id de
  l'espace herdr-app, les clés `collie:` du navigateur, `.collie/people.toml` des dépôts.
- **Réécrire l'historique** : CHANGELOG, `docs/plan/`, les ADR existants gardent l'ancien nom.
- **Réinstaller d'office une install gérée par Herdr** : la mise à jour tourne depuis la copie que
  `herdr plugin uninstall` effacerait ; elle affiche les deux commandes à lancer.
- **Revenir depuis l'app avant le renommage** : une version 0.x n'a pas de `herdwise-ctl.sh` pour
  finir la mise à jour ; Réglages ne la propose pas, le script la refuse, la note dit comment faire.
- **Retirer la compatibilité sans ADR** : elle coûte un fichier ; l'enlever casse une install pas encore
  migrée.
