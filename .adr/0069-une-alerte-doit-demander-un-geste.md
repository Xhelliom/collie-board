# 0069 — Une alerte demande un geste, et un lot n'a qu'une entrée de cloche

Statut : Accepté. Amende [0011](./0011-the-board-may-raise-an-alert-that-can-retract.md),
[0019](./0019-an-agent-can-send-the-operator-a-note.md) et
[0040](./0040-a-lot-with-an-orchestrator-is-pushed-by-the-orchestrator.md).

## Context

« Trop de notifications, pas assez factuelles ». En 8 h de nuit, la cloche a reçu 45 entrées dont 40
jamais poussées, 7 cartes y annonçaient deux fois « agent fini »
([inventaire](../docs/dev/notifications-refonte-2026-12.md)). Décisions de l'opérateur D3, D5, D7.

## Decision

- Retirées : « carte libérée » (`ready`, avec son réglage), « mise en `review` à la main », le rappel
  « en main depuis 1 h », la review copilote non conforme, la demande copilote ratée.
- La pause d'un objectif est son point d'étape, dit une fois ; plus de ligne de cloche à côté.
  « Orchestrateur arrêté » sans objectif reste en cloche : rien d'autre ne le dit.
- Une carte n'annonce « agent fini » qu'une fois.
- Pendant un lot retenu (0040), les alertes de ses cartes ne vont plus en cloche. Y restent : la fin
  du lot, le lot arrêté, une mention d'une personne.
- Une note `kind: note` va en cloche seule. `question` et `done` sonnent comme avant.
- Le réglage `done` est activé par défaut ; un `false` enregistré est respecté.

## Consequences

- Ne pas réintroduire une alerte « pour information » : un fait sans geste va sur la carte.
- Le détail d'un lot se lit sur les cartes, pas dans la cloche.
- « Une fois par carte » est tenu en mémoire : un redémarrage du bridge l'oublie, et une carte
  relancée n'annonce pas sa seconde fin.
