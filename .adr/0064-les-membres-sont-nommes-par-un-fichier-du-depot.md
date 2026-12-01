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

## Complément (2026-12-01) — « Mon profil » : chacun se nomme dans l'appli

Le fichier suppose quelqu'un qui le tient. Décision opérateur : chacun règle aussi **son propre**
profil dans l'appli (Réglages → « Mon profil » : nom, initiales facultatives, photo).

- Le profil est une ligne `profile.set` du journal partagé (ADR 0048), entité `profiles/<pairId>`,
  champs `{ email, name, initials, photo }`. Elle ne compte que si `email` est le `by` qui la signe :
  personne ne règle le profil d'un autre. Le `by` est l'identité git de la paire, dérivée — jamais
  le corps. Un agent (`x-collie-pane`) ne peut pas écrire de profil (403).
- Gardé localement (table `profile`, une ligne par email, la plus récente par hlc gagne, quel que
  soit le journal qui l'a portée) : un dépôt non partagé garde le profil sans rien envoyer.
- Fusion dans `identities()` : **`.collie/people.toml` l'emporte** sur le nom et les initiales quand
  il nomme la personne (alias, correction) ; sinon le profil ; sinon la partie locale de l'email.
  La photo vient toujours du profil — le fichier n'en porte pas.
- La photo est réduite **côté client** (≈128 px, WebP, JPEG à défaut), plafonnée à 96 Ko, vérifiée
  par ses octets (PNG / JPEG / WebP, jamais SVG) à l'écriture comme à l'application d'une ligne
  reçue, et servie par le bridge lui-même (`/api/people/photo`, même origine) : aucune image
  externe, la CSP `img-src 'self'` ne change pas.

Pas de champ `photo` dans `people.toml` : une image commitée dans le dépôt demandait à quelqu'un
de la commiter pour chacun, ce que le profil fait sans PR.
