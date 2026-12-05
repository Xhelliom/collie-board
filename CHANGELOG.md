# Changelog

All notable changes to Collie Board are recorded here. Entries at 0.17.0 and below are
inherited from upstream Collie (AltanS/collie); the fork starts at 0.18.0. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project uses
[Semantic Versioning](https://semver.org/). The newest `## [x.y.z]` heading **must** match the
`version` in `herdr-plugin.toml`, `package.json`, and `web/package.json` (enforced by
`scripts/check-version.sh`). Entries are now cut on `main` by CI, at most once a day, from the fragments in
[`changes/`](./changes/) — a branch never cuts an entry here ([ADR 0074](./.adr/0074-une-version-par-jour-et-non-par-fusion.md)).
See [`CLAUDE.md`](./CLAUDE.md) → *Versioning* for the bump policy.

## [0.398.2] - 2026-12-05

### Added

- Tests des frontières : miroir (XSS), nettoyage HTML, variantes du masquage des secrets (43c072c)

### Changed

- ESLint tourne sur `web/` (typescript-eslint et règles des hooks React), en local et en CI (c9d8fbf)
- CI : build web, couverture des deux côtés (sans seuil), audit des dépendances de production, actions épinglées par SHA, `contents: read` (78d5335)
- Reference and audit documents moved from the root to `docs/`; comments point to the new paths (da440dc)
- Le serveur HTTP est testé par de vraies requêtes (accès, en-têtes de sécurité, upload, gate). (eee7065)

### Fixed

- Nettoyage HTML : un guillemet isolé, `<!-->`, `--!>` ou `<-x` ne laissent plus passer un script (43c072c)
- Nettoyage HTML : `<img/onerror=…>` perd son gestionnaire, le texte d'un attribut n'est plus altéré (43c072c)
- Nettoyage HTML : un `<embed>` ou `<frame>` n'efface plus le reste de la page (43c072c)

## [0.398.1] - 2026-12-05

### Changed

- Dépôt public : fixtures et docs sans données de tiers ni traces de machine, fichiers générés hors de git (7834f6d)
- `SECURITY.md` : signalement, modèle de menace, journal du board ; règle des fichiers qui lancent des processus corrigée (206ac5a)

## [0.398.0] - 2026-12-05

### Changed

- Un `Host` inconnu est refusé par défaut (DNS rebinding) ; le nom tailnet de la machine, lu au démarrage, reste accepté ; `COLLIE_BOARD_ANY_HOST=1` désactive le refus (3f463c8)
- `COLLIE_BOARD_TRUSTED_USER` réglé : une requête non loopback sans `Tailscale-User-Login` est refusée (3f463c8)
- Le texte tapé dans un terminal perd ses caractères de contrôle, quelle que soit sa longueur ou le programme (3f463c8)

### Fixed

- Appel en direct : l'écran du téléphone reste allumé, la veille ne raccroche plus l'appel (d594742)
- Appel en direct : le « Rien, je gère » final d'un agent n'est plus dit à la voix ni lu comme une demande de raccrocher (203478a)
- Après un refus de « Je raccroche ? », la question ne revient pas avant 2 min, sauf demande explicite (203478a)
- La route qui fixe la gate d'un dépôt répond 403 à un pane d'agent (3f463c8)
- `react-router` monté à 7.18.7 (vulnérabilités corrigées en 7.18.2) (3f463c8)

## [0.397.1] - 2026-12-05

### Fixed

- Une gate ajoutée après le verdict du lead tourne avant l’intégration : « Reprendre » débloque un lot arrêté sur « the gate never ran ». (b30e096)

## [0.397.0] - 2026-12-05

### Added

- Visionneuse d’images : zoom par image (pincer, double-tap, molette, + / − / ajuster), flèches, vignettes, glisser vers le bas pour fermer, « Ouvrir l’original » (d8ac65c)

## [0.396.7] - 2026-12-04

### Fixed

- Dictée : un second clic pendant l'ouverture du micro ne laisse plus une écoute cachée qui coupait les suivantes (ab9413f)
- Le texte dicté pendant l'envoi d'un message n'est plus effacé, ni le message envoyé deux fois (ab9413f)

## [0.396.6] - 2026-12-03

### Fixed

- Vue Projet : un lot sans phase au travail, ou une carte sans phase en cours, en relecture ou bloquée, s'affiche dans un panneau « Sans phase » ; un lot sans phase planifié peut apparaître dans « ce qui t'attend » (7c04e83)

## [0.396.5] - 2026-12-03

### Fixed

- Appel en direct : « raccroche » est entendu même si la voix ne transmet pas la demande, et le « oui » ferme l'appel (2256ec7)
- Chaque étape du raccrochage se lit dans journalctl, sans les paroles (2256ec7)

## [0.396.4] - 2026-12-03

### Fixed

- Dépôt partagé : chacun est appelé par son nom, plus jamais « moi » ni « Toi » comme auteur. (efbf0b3)
- L'historique d'une carte nomme qui a agi (personne, agent, orchestrateur), y compris via le journal partagé ; « card.edited » a sa phrase. (efbf0b3)
- L'adresse GitHub masquée `12345+alice@users.noreply.github.com` s'affiche « alice » et `@alice` la mentionne. (efbf0b3)
- Journal complet d'une carte : une modification est signée de son auteur, plus de « Tu as modifié » pour un collègue, un agent ou le board. (efbf0b3)

## [0.396.3] - 2026-12-03

### Added

- Appel en direct : état « Réfléchit… » (plein écran et réduit) tant que la réponse manque, et la voix le dit vers 8 s puis au plus toutes les 20 s (b951f2f)

### Fixed

- La ligne `[vocal]` porte la commande de réponse : un agent qui n'a pas lu le skill répond quand même à la voix (b951f2f)
- Un tour fini sans réponse vocale est résumé à voix haute depuis la vue de l'agent (b951f2f)
- Une relance (« et alors ? ») pendant l'attente n'est plus renvoyée comme une nouvelle question (b951f2f)

## [0.396.2] - 2026-12-03

### Changed

- Appel en direct : à l'ouverture la voix dit juste « Salut » et écoute, sans résumer les derniers échanges (683ea4c)

## [0.396.1] - 2026-12-03

### Fixed

- Appel en direct : « raccroche » puis « oui » ferme vraiment l'appel, même si la voix reformule sa question ; elle dit « À plus ! » (45cf362)

## [0.396.0] - 2026-12-03

### Added

- Cloche : chaque entrée porte sa catégorie (À faire, Livré, Info) et la liste se filtre par catégorie (fa6dbcc)

### Changed

- Cloche : « À faire » en tête, une ligne par entrée ; un tap ouvre le détail et ses liens (carte, terminal, lot) (fa6dbcc)
- Cloche : les infos déjà lues se replient en bas de liste (fa6dbcc)

### Fixed

- Le menu des projets liste tous les projets sur toutes les vues d'un dépôt (Roadmap, Recette, Documents, discussion, pages, PR, réglages). (0c4c2ed)

## [0.395.0] - 2026-12-03

### Changed

- En fin de lot, une notification du board : PR mergées, cartes bloquées et cause, recettes à tester (4552bb8)
- Elle sonne si une carte est bloquée, sinon un seul point quand plus aucun lot ne tourne sur le dépôt (4552bb8)
- Le bilan `done` de l'orchestrateur ne sonne plus ; il ne pousse que ses questions (4552bb8)

### Fixed

- Une note d'agent ne se perd plus quand son pane change d'état (4552bb8)

## [0.394.0] - 2026-12-03

### Changed

- Notifications : titre « projet · fait », corps « geste » ou rien, en français ou en anglais selon la langue de l'app (7a131f2)
- À plusieurs : « 2 choses à faire », une ligne par alerte (7a131f2)
- Une alerte qui ne demande rien quitte l'emplacement à l'arrivée de la suivante (7a131f2)
- La reformulation par le copilote ne porte plus que sur la question d'un agent bloqué (7a131f2)

### Removed

- Dernier message de l'agent, diff et sorties git dans le corps des notifications (7a131f2)

## [0.393.0] - 2026-12-03

### Changed

- Une note simple d'agent (`kind: note`) va dans la cloche sans sonner (791d3c5)
- Pendant un lot, ses cartes n'écrivent plus dans la cloche (restent : fin de lot, lot arrêté, mentions) (791d3c5)
- Une carte n'annonce « agent fini » qu'une fois (791d3c5)
- La pause d'un objectif est son seul point d'étape (791d3c5)
- Le réglage « Terminé » est activé par défaut (un « off » enregistré est respecté) (791d3c5)

### Removed

- Alertes « carte libérée » (et son réglage), « mise en review à la main », « en main depuis 1 h », review copilote partielle, demande copilote ratée (791d3c5)

## [0.392.3] - 2026-12-03

### Added

- Appel en direct : dire qu’on veut raccrocher suffit ; la voix demande « Je raccroche ? » et ne coupe que sur un oui, en prévenant si l’agent n’a pas encore répondu. (ca9f3b1)

## [0.392.2] - 2026-12-03

### Changed

- « Terminaux perdus » ne sonne plus : une ligne en cloche, seulement si un agent a été repris, une fois par terminal même après redémarrage du bridge (bca7967)

### Fixed

- Un appel en direct n’est plus raccroché « après 5 min en veille » alors qu’on parle : toute parole sort de la veille, côté bridge et à l’écran. (7e0fb23)

## [0.392.1] - 2026-12-03

### Fixed

- Pendant la dictée, le bouton de droite reste Envoyer : il arrête l'écoute et envoie tout le texte dicté. (299497f)

## [0.392.0] - 2026-12-03

### Added

- Appel en direct : réduction en barre flottante (pastille animée, micro, raccrocher, dernière phrase) (3be8cd6)
- Appel en direct : bouton pour couper et rétablir le micro (3be8cd6)

### Changed

- L'appel en direct continue quand on navigue dans l'app ; seul raccrocher (ou le serveur) l'arrête (3be8cd6)

## [0.391.0] - 2026-12-03

### Added

- Appel en direct : la voix a une personnalité (prénom, façon de parler et de répondre), proposée au premier appel et modifiable dans Réglages. (3ab3955)
- Appel en direct : la voix tient une petite mémoire et des tiroirs par projet ou par thème, visibles et modifiables dans Réglages. (3ab3955)

## [0.390.1] - 2026-12-03

### Added

- Appel en direct : le téléphone vibre à la connexion et au raccrochage, et deux bips graves discrets signalent la fin. (7ce43fa)

## [0.390.0] - 2026-12-03

### Added

- L'appel en direct connaît les derniers échanges avec l'agent et ouvre en rappelant où on en était. (7e2dd95)

---

Versions before 0.390.0: [`docs/archive/CHANGELOG-before-0.390.md`](docs/archive/CHANGELOG-before-0.390.md).
