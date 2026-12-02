# Premiers pas : ajouter un projet, démarrer l'orchestrateur

**Statut :** ✅ décidé — 2026-12-02.

## Ajouter un projet
1. **Accueil** ou **Projets** → **Ajouter un projet**.
2. Dans « Chercher un dépôt, ou saisir un chemin absolu », tape le nom, ou colle le chemin (`/home/…/mon-depot`).
3. Touche la ligne **Ajouter {chemin}**.

**Ce qu'on doit voir** : le projet apparaît dans « Projets en cours » (Accueil) avec « Pas d'objectif » ; le sélecteur **Dépôt** du plateau le propose.

**Pièges**
- Seuls les dépôts git de la machine où tourne Collie sont proposés. Un dépôt d'une autre machine se pilote via un pair ([12](./12-machines-et-personnes.md)).
- Un dépôt n'apparaît aussi que s'il a déjà des cartes ou un agent ; l'ajouter à la main le garde dans la liste.

## Démarrer l'orchestrateur
L'orchestrateur est un agent dédié au projet : il lit le board, propose phases, lots et roadmap, et prépare — **il ne lance rien sans toi**.
1. Ouvre le projet → onglet **Projet** (ou **Discussion**).
2. Touche **Démarrer l'orchestrateur** (« Démarrage… » puis « Orchestrateur démarré. »).
3. Écris dans « Dis-lui ce que tu veux planifier… » puis **Envoyer**.

**Ce qu'on doit voir** : le panneau **Orchestrateur** avec son badge *actif*, une **Mémoire** (sa note) et la **Discussion avec l'orchestrateur**.

**Pièges**
- « Choisis un dépôt… » : il faut un dépôt sélectionné dans le filtre **Dépôt**, pas « Tous les projets ».
- Contexte plein : « Le contexte se remplit — renouvelle l'orchestrateur » → menu d'actions, **Lui demander de noter** puis **Repartir à neuf**.
- Les options d'autonomie (**Autonomie**, **Lots en parallèle**…) sont dans ce même panneau ; rien ne démarre seul tant qu'elles sont éteintes.
