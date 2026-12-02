# Guide d'utilisation de Collie Board

**Statut :** ✅ décidé — rédigé le 2026-12-02 d'après les libellés français de l'app (`web/src/i18n/messages/`).

Une page courte par tâche : **où appuyer**, **ce qu'on doit voir**, **pièges fréquents**. Les noms
d'écrans et de boutons sont ceux de l'app en français. L'installation et l'exploitation sont ailleurs
([`../04-install.md`](../04-install.md), [`../09-manage-update.md`](../09-manage-update.md)).

> Un agent à qui l'on demande « comment je fais X dans Collie Board ? » lit la page du tableau
> ci-dessous **avant** de répondre ([skill](../../../skills/collie-board/SKILL.md), section « Aider un utilisateur »).

| Je veux… | Page |
|---|---|
| Ajouter un projet, démarrer l'orchestrateur | [01-premiers-pas.md](./01-premiers-pas.md) |
| Créer une carte | [02-creer-une-carte.md](./02-creer-une-carte.md) |
| Démarrer une carte et suivre son avancement | [03-demarrer-et-suivre.md](./03-demarrer-et-suivre.md) |
| Répondre à un agent qui m'attend | [04-repondre-a-un-agent.md](./04-repondre-a-un-agent.md) |
| Prendre la main sur une carte | [05-prendre-la-main.md](./05-prendre-la-main.md) |
| Phases, lots, feuille de route, objectif | [06-phases-lots-roadmap.md](./06-phases-lots-roadmap.md) |
| Tester une livraison (recette), signaler un KO | [07-recette.md](./07-recette.md) |
| Discuter, mentionner quelqu'un ou un agent | [08-discussion-mentions.md](./08-discussion-mentions.md) |
| Régler les notifications | [09-notifications.md](./09-notifications.md) |
| Dicter, faire lire une réponse à voix haute | [10-dictee-lecture.md](./10-dictee-lecture.md) |
| Savoir ce que contient chaque onglet de Réglages | [11-reglages.md](./11-reglages.md) |
| Piloter plusieurs machines, travailler à plusieurs | [12-machines-et-personnes.md](./12-machines-et-personnes.md) |

**Repères de l'interface.** Barre de navigation : **Accueil** · **Projets** · **Agents** (+ **Réglages**).
Dans un projet, onglets : **Cartes** · **Projet** · **Discussion** · **PR ouvertes** · **Roadmap** ·
**Recette** · **Documents** · **Réglages** (certains sous **Plus**). Colonnes du plateau : **À faire** ·
**En cours** · **À relire** · **Fini**.

**Gestes réservés à l'opérateur.** Télécharger un modèle de dictée, enregistrer une clé OpenAI, valider
une phase ou un objectif, lancer un lot, appairer une machine : ce sont des gestes de la personne, pas
d'un agent (l'API répond `403` à un pane). L'agent explique où appuyer ; il ne le fait pas à sa place.
