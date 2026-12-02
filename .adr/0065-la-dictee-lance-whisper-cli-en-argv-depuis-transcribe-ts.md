# 0065 — La dictée lance `whisper-cli` en argv, depuis `bridge/transcribe.ts`

**Status:** Accepted
**Date:** 2026-12-02

## Context

Le bouton micro des champs de saisie transcrit en local avec whisper.cpp. Cela exige que le bridge
exécute un binaire, alors que `CLAUDE.md` réserve l'exécution à `git.ts` (et `gate.ts`).

## Decision

**`bridge/transcribe.ts` est le troisième endroit qui exécute, avec le même modèle que `git.ts` :**

- argv uniquement, jamais de shell ; le binaire est `whisper-cli` ou `whisper-cpp` trouvé dans `PATH` ;
- aucun argument ne vient de la requête : le corps est de l'audio écrit dans un répertoire temporaire
  neuf, supprimé ensuite ; le modèle est un *nom* validé (`^[\w.-]+$`), jamais un chemin ;
- derrière `guard("write")`, un calcul à la fois, délai maximal, corps plafonné ;
- aucune requête sortante : un second moteur (OpenAI) sera un autre `Transcriber`, décidé à part.

## Consequences

Le micro est autorisé pour l'origine seule (`Permissions-Policy: microphone=(self)`). Ajouter un autre
exécutable au bridge demande un nouvel ADR.
