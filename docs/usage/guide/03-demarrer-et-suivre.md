# Démarrer une carte et suivre son avancement

**Statut :** ✅ décidé — 2026-12-02.

## Démarrer
1. Ouvre la carte (tape-la dans **Cartes**).
2. **Démarrer l'agent** (« Création du worktree et démarrage de l'agent… » puis « Agent démarré »).
3. Pour plusieurs cartes d'un coup : **Sélectionner**, coche, puis **Lancer {n} cartes** ; **Toute la phase** sélectionne une phase.

**Pièges**
- « En attente de « titre » » : la carte dépend d'une autre (champ **Après**) ; elle démarre sur sa branche.
- Une carte qui contient des sous-tâches ne démarre pas : démarre l'une d'elles.
- Au-delà de **Agents simultanés** (Réglages → Agents) le démarrage est refusé.
- **Relancer sur sa branche** reprend après une session terminée.

## Suivre
- **Accueil** : « {n} agents t'attendent / travaillent », cartes à relire, bloquées, prêtes.
- **Plateau** : la ligne d'état de chaque carte (*démarre*, *à relire*, *PR ouverte*, *bloquée : …*, *mergée*).
- **Fiche de la carte** : **Frise** (démarrée → gate verte → lead → relue → PR → terminée), journal, **Voir le diff**, **Compte rendu** (issue : Codé / Déjà présent / Partiel / Rien fait).
- **Agents** : tous les panes ; **T'attendent** en premier.

**Ce qu'on doit voir** à la fin : colonne **À relire** puis **Fini** ; PR ouverte, puis « mergée ».

**Pièges** : « son agent a disparu » (*orpheline*) → **Relancer sur sa branche**. Un agent qui reste inactif peut passer le relais (**Passer le relais à une session neuve**).
