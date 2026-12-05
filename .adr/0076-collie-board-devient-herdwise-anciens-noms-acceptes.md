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

**La mise à jour migre l'install** (`scripts/migrate-herdwise.ts`, entre le build et le redémarrage) :
arrêt de l'ancienne unité, déplacement du dossier de config et des données vers les nouveaux noms avec
un lien à chaque ancien chemin, désenregistrement de l'ancien plugin lié. Idempotente ; la note
`MIGRATED-FROM-COLLIE-BOARD.md` dit comment revenir.

## What this rules out

- **Renommer ce qui est un format, pas un nom** : les tables et colonnes de la base, le `kind` des
  sauvegardes (`collie-board-backup`, sinon les anciennes ne se restaurent plus), la branche et les
  refs du journal partagé (`collie-board`, `refs/collie-board/*` — les pairs les lisent), l'id de
  l'espace herdr-app, les clés `collie:` du navigateur, `.collie/people.toml` des dépôts.
- **Réécrire l'historique** : CHANGELOG, `docs/plan/`, les ADR existants gardent l'ancien nom.
- **Réinstaller d'office une install gérée par Herdr** : la mise à jour tourne depuis la copie que
  `herdr plugin uninstall` effacerait ; elle affiche les deux commandes à lancer.
- **Retirer la compatibilité sans ADR** : elle coûte un fichier ; l'enlever casse une install pas encore
  migrée.
