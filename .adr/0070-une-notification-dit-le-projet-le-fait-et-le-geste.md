# 0070 — Une notification dit le projet, le fait et le geste, dans la langue de l'app

Statut : Accepté. Amende [0038](./0038-settings-gallery-history-and-artifacts-join-the-catalog.md) (« Not done »).

## Context

Les titres disaient un marqueur anglais et un titre de carte ; les corps, la dernière ligne du
transcript ou une sortie `git` ([inventaire](../docs/dev/notifications-refonte-2026-12.md) §5).
Décisions de l'opérateur D4 et D6.

## Decision

- Titre `projet · ce qui s'est passé` ; corps le geste attendu, ou rien. Un seul composeur,
  `notify-content.ts` (bridge et web, copies identiques), qui porte ses phrases en `en` et `fr` : le
  bridge ne peut pas importer le catalogue du web.
- Les alertes portent un **fait** (donnée), pas une phrase : chaque surface la rend dans sa langue.
- Aucune ligne de transcript, diff ou erreur brute dans un corps. Le texte libre admis : le message
  d'une note d'agent, et la reformulation par le copilote d'une question (agent bloqué seulement).
- La langue du push est celle réglée dans l'app, envoyée au bridge (`notify-prefs.lang`). Une seule
  pour le bridge : le dernier appareil qui a choisi gagne.
- Une alerte qui ne demande rien quitte l'emplacement quand la suivante arrive.

## Consequences

- Un nouveau fait s'ajoute à `NotifyFact`, avec ses deux langues et son geste.
- Ne pas remettre « le dernier message de l'agent » en corps pour l'enrichir.
