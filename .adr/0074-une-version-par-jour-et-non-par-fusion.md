# 0074 — Une version par jour, et non par fusion

**Status:** Accepted — partially supersedes [0016](./0016-the-version-is-cut-on-main-by-ci.md)
**Date:** 2026-12-05

## Context

L'ADR 0016 fait couper une version après chaque CI verte de `main`. En cinq mois : 398 numéros
mineurs, 452 commits `chore(release)` sur 1 933 et un CHANGELOG de 5 700 lignes. La revue avant
publication (constat I2) : cela se lit comme du code généré à la chaîne.

## Decision

**Une fusion ne publie plus rien : son fragment attend dans `changes/`.** `release.yml` tourne une
fois par jour (04:00 UTC) et à la demande (`workflow_dispatch`, pour un correctif urgent). Il replie
tous les fragments en attente en une seule version, le bump le plus fort l'emportant. Il ne publie que
si la CI du commit de `main` est verte ; sinon le job échoue et les fragments attendent. Sans
fragment, ni commit ni tag.

Le reste de l'ADR 0016 tient : une branche ne coupe jamais de version, la CI écrit, le tag poussé à la
main devient une Release.

`CHANGELOG.md` commence à 0.390.0 ; le reste est dans `docs/archive/`.

## What this rules out

- **« Publier à chaque fusion, l'utilisateur est servi plus tôt. »** La mise à jour suit `main`
  (`git pull`), elle n'attend pas de tag ; pour la bannière, l'urgence se lance à la main.
- **« Une version par lot. »** Une carte hors lot n'en aurait pas, et le board devrait déclencher la
  CI.
- **« Publier le dernier commit vert quand le dernier est rouge. »** La release se pose au sommet de
  `main` ; viser un commit plus ancien demanderait une branche de release.

## Consequences

- La bannière de mise à jour ne voit une nouveauté qu'à la release suivante, jusqu'à un jour plus
  tard.
- Une installation mise à jour entre deux releases a du code plus récent que le numéro qu'elle
  affiche, et refait le typecheck (HEAD n'est pas un commit tagué).
- Le retour arrière vise un tag : sa granularité est désormais la journée.
- Une CI encore en cours à l'heure dite repousse la release au lendemain, ou à un lancement manuel.
- **Ce qui ferait revoir :** des releases manquées de façon répétée parce que `main` bouge ou reste
  rouge à 04:00.
