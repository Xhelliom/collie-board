# 0075 — Un commit lisible par carte, posé par le board, et la PR d'un lot fusionnée en rebase

Statut : Accepté. Amende [0041](./0041-a-lot-can-open-one-pr-for-all-its-cards.md) (la fusion `--no-ff` dans la branche de lot).

## Context

Demande de l'opérateur du 05/12 : l'historique de `main` doit se lire comme celui d'un vrai logiciel.
Le board fusionnait toutes ses PR en squash (`AUTO_MERGE_STRATEGY`) : une PR de lot de cinq cartes
devenait un commit, le détail était perdu. Une carte seule gardait comme message la liste des commits
de travail.

La demande d'origine voulait que le lead réorganise les commits de la branche avant la PR, puis
`push --force-with-lease`. Écarté : le lead juge et parle, il ne touche à rien
([0017](./0017-a-run-is-consent-given-once-over-a-chosen-set-of-cards.md), verrouillé par `lead.test.ts`), et
la branche de lot n'a pas de checkout ([0041](./0041-a-lot-can-open-one-pr-for-all-its-cards.md)) — rien à réorganiser.

## Decision

- **La réorganisation est faite par le board, dans `foldIntoLot`** (`bridge/lot.ts`), au moment où
  la carte entre dans le lot : un seul commit à parent unique, message conventionnel tiré de la carte
  (`type: titre` d'après sa catégorie, puis 2-3 lignes de sa spec), son fragment `changes/` dedans, et
  une ligne `Lot-Card: <sha>` qui nomme le sha de la carte posée.
- Sans parenté entre la carte et le lot, la base de la fusion est le plus récent `Lot-Card` que la
  carte contient (carte forkée d'une autre carte déjà posée, ou reposée après de nouveaux commits),
  sinon le fork. Une carte dont un `Lot-Card` contient déjà le sha, ou qui ne change pas l'arbre du
  lot, n'est pas reposée.
- **La PR d'un lot de plusieurs cartes est fusionnée en rebase** : les commits par carte arrivent
  tels quels sur la base. Une carte seule (PR de carte, lot d'une carte, « PR & done ») reste en
  squash, avec `--subject`/`--body` = ce même message humain. Choix pur : `mergePlanFor`
  (`bridge/merge-plan.ts`).
- **Rebase interdit sur le dépôt** (`mergeModesOf`, ou illisible) : squash, sujet = nom du lot, corps =
  un titre par carte, et un événement `card.merge_mode` sur la carte de la PR. Jamais une erreur :
  autoriser le rebase est un réglage du dépôt, le geste de l'opérateur.

## Consequences

- Les branches des cartes ne sont plus ancêtres du lot : le nettoyage s'appuie déjà sur
  `card.lot_merged` (pas sur la parenté), il ne change pas.
- Un lot commencé avant ce changement (fusions `--no-ff`) se termine tel quel : la parenté y suffit.
- Le message vient de la carte, pas d'un agent : un titre mal écrit donne un commit mal titré. Le
  corriger est un geste sur la carte, pas sur l'historique.
