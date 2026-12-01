# 0064 — Les membres d'un dépôt partagé sont nommés par un fichier du dépôt, pas par GitHub

**Status:** Accepted
**Date:** 2026-12-01

## Context

Sur un board partagé, les membres sont déduits des emails git vus (`identities()`, [ADR 0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md) §5) :
pas de nom, et une personne qui committe avec deux emails compte pour deux. Il faut un nom, des
initiales et un moyen de dire « ces emails sont la même personne ».

## Decision

- Un fichier versionné **`.collie/people.toml`** (`[[people]] email, name, initials?, aliases?`),
  lu sur l'**arbre de la branche par défaut** comme les docs — jamais la copie de travail — à
  l'activation du partage puis à chaque fetch du journal (`journal-sync`, environ une fois par
  minute, même un fetch sans ligne nouvelle), pas par une boucle à lui. Une lecture qui échoue
  garde la liste précédente et n'arrête jamais la synchro.
- `identities()` renvoie `names` (email → `{ name, initials, email }`, `email` étant l'email
  principal) pour chaque email vu, alias compris ; `people` ne garde que l'email principal de chaque
  personne. `me` reste l'email brut de ce clone, qui peut être un alias : les écrans comparent par
  l'email principal (« à moi », liste des assignés). Fichier absent : partie
  locale de l'email, initiales calculées — rien d'autre ne change.

Pas les collaborateurs GitHub : (1) l'API donne des comptes, pas les emails des commits — le lien
email ↔ compte est privé ou absent, donc on ne saurait pas qui est qui ; (2) ce serait un appel `gh`
de plus, une dépendance et un jeton là où le board n'en a pas besoin ; (3) le partage passe par
n'importe quel remote git (ADR 0048), et un dépôt hors GitHub n'aurait alors aucun nom.

## Consequences

- Le fichier fait autorité pour tous les pairs : il voyage avec le dépôt, se relit en PR.
- Un renommage ne se voit qu'une fois commité sur la branche par défaut locale et après le fetch suivant (~1 min).
- Une carte assignée à un alias garde l'email brut en `assignee` ; seul l'affichage le rattache.
