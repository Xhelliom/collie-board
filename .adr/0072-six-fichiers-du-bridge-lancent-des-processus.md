# 0072 — Six fichiers du bridge lancent des processus, en argv, et la liste est fermée

**Status:** Accepted — corrige la liste de [0009](./0009-the-usage-gauge-shells-out-to-the-cli-not-the-copilot.md),
[0020](./0020-the-gate-is-the-operators-command-run-before-the-lead.md) et
[0065](./0065-la-dictee-lance-whisper-cli-en-argv-depuis-transcribe-ts.md)
**Date:** 2026-12-05

## Context

La règle disait que seuls `git.ts`, `transcribe.ts` et `gate.ts` lancent des commandes. C'était faux :
un relevé des `Bun.spawn` de `bridge/` en trouve aussi dans `usage.ts`, `proc.ts` et `rollback.ts`,
et `deps.ts` lance `bun install` par la fonction de `gate.ts`.

## Decision

La liste complète, hors tests :

| Fichier | Lance | D'où vient la commande |
| --- | --- | --- |
| `git.ts` | `git`, `gh` | le bridge ; certaines valeurs viennent des cartes et des requêtes |
| `gate.ts` | la gate du dépôt | réglée par la route à écriture gardée, jamais lue du dépôt |
| `deps.ts` (via `spawnGate`) | `bun install` dans le worktree | fixe ; exécute les scripts d'installation du dépôt |
| `transcribe.ts` | `whisper-cli` / `whisper-cpp` | fixe ; le modèle est un nom validé |
| `usage.ts` | `claude -p /usage` | fixe |
| `proc.ts` | `ps` | fixe, plus un pid |
| `rollback.ts` | `herdr plugin …` (action de mise à jour et son journal) | fixe |

Toujours en argv, jamais par un shell. Un autre lancement, ailleurs ou d'un autre programme, demande
un nouvel ADR.

## Consequences

La liste est tenue à la main : aucun test n'échoue sur un nouveau `Bun.spawn`. Un lanceur unique avec
un tel test reste possible ; c'est un changement de code, non fait ici.
