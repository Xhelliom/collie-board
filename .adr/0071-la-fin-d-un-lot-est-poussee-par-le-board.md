# 0071 — La fin d'un lot est poussée par le board, l'orchestrateur ne pousse que ses questions

Statut : Accepté. Remplace [0040](./0040-a-lot-with-an-orchestrator-is-pushed-by-the-orchestrator.md),
amende [0019](./0019-an-agents-note-retracts-with-its-pane-or-in-ten-minutes.md) et
[0069](./0069-une-alerte-doit-demander-un-geste.md).

## Context

Sous 0040, la fin d'un lot revenait à l'orchestrateur. Dans la nuit observée, 5 de ses 6 bilans non
persistants n'ont atteint ni le téléphone ni la cloche : il finissait son tour avant les 30 s de délai,
et la note se retirait ([inventaire](../docs/dev/notifications-refonte-2026-12.md) §1). Décisions de
l'opérateur D1, D2, D3.

## Decision

- À `run.finished`, le board compose la notification depuis le journal : PR mergées avec leur numéro,
  cartes laissées bloquées et leur cause, recettes à tester. Une entrée de cloche par lot.
- Elle sonne tout de suite si une carte est bloquée. Sinon elle attend qu'aucun lot de ce pair ne
  tourne sur le dépôt (un lot arrêté ne tourne pas) et part en UN point pour tous les lots en attente.
- Elle se retire quand une carte du lot bouge ; un point pas encore parti se retire aussi si un lot
  repart, et ses lots retournent en attente.
- Pendant un lot, les cartes restent silencieuses tant que l'orchestrateur vit (réglage `lots`). La
  fin du lot ne dépend plus de lui. En mode objectif elle reste en cloche : le point d'étape parle.
- Un `done` de l'orchestrateur à `/api/board/notify` est rangé en `note` (cloche). Il ne pousse que ses
  `question`.
- Une note ne se retire plus quand son pane change d'état. Restent : pane disparu, lue ou écartée dans
  la cloche, et 10 min pour une note temporaire.

## Consequences

- Ne pas redonner le bilan à l'orchestrateur « pour qu'il soit mieux rédigé » : il se perd, et double
  celui du board.
- Les lots en attente du point sont en mémoire : un redémarrage du bridge perd le point, pas la cloche.
- Une PR mergée à la main que le board n'a jamais vue n'est pas comptée.
