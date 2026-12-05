# Changelog

All notable changes to Collie Board are recorded here. Entries at 0.17.0 and below are
inherited from upstream Collie (AltanS/collie); the fork starts at 0.18.0. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project uses
[Semantic Versioning](https://semver.org/). The newest `## [x.y.z]` heading **must** match the
`version` in `herdr-plugin.toml`, `package.json`, and `web/package.json` (enforced by
`scripts/check-version.sh`). Entries are now cut on `main` by CI from the fragments in
[`changes/`](./changes/) — a branch never cuts an entry here ([ADR 0016](./.adr/0016-the-version-is-cut-on-main-by-ci.md)).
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

## [0.389.1] - 2026-12-02

### Fixed

- Le bouton d'appel en direct reste offert pendant un tour, à gauche de Stop (467250c)
- Le tiroir de l'orchestrateur a lui aussi le bouton d'appel en direct (467250c)

## [0.389.0] - 2026-12-02

### Added

- Réglages › Dictée : choix de la voix de l'appel en direct (catalogue GPT-Live, françaises en tête) (41cbd0a)
- Bouton « Écouter » sur chaque voix (appel et lecture à voix haute), extrait généré une fois puis mis en cache (41cbd0a)

### Changed

- Dictée : le téléphone vibre au démarrage et à l'arrêt de l'enregistrement (585216a)
- Dictée : micro plus lisible au repos ; en écoute, fond plein, pulsation et « J'écoute » (585216a)

### Fixed

- Un long texte dicté ou tapé défile : la fin reste visible (585216a)

## [0.388.0] - 2026-12-02

### Added

- Parler en direct (GPT Live) depuis la vue de n'importe quel agent, pas seulement l'orchestrateur (1ffe1cf)

## [0.387.0] - 2026-12-02

### Added

- Appel GPT Live : veille après 20 s de silence (« en veille » à l'écran), reprise à la voix, raccroché après 5 min de veille. (4594717)
- Plafond de minutes d'appel par jour (Réglages › Dictée, 30 par défaut) : la voix prévient puis raccroche. (4594717)
- Les minutes d'appel et leur coût estimé apparaissent dans le coût du projet. (4594717)

## [0.386.0] - 2026-12-02

### Added

- Vue orchestrateur : bouton « Parler en direct » (champ vide) pour un appel vocal GPT-Live avec l'orchestrateur, réponses dites par la voix (5a7a6bc)

## [0.385.0] - 2026-12-02

### Added

- Réglages : les étapes de la mise à jour se suivent sous le bouton « Mettre à jour » (67f750e)

### Fixed

- Un lot arrêté parce que le pane d'un agent a disparu est un arrêt mécanique : l'orchestrateur peut le reprendre (46d277b)

## [0.384.1] - 2026-12-02

### Fixed

- Un lot arrêté par une coupure réseau au push ou à la PR est reprenable par l'orchestrateur (08cb774)

## [0.384.0] - 2026-12-02

### Added

- Dictée : le texte est validé à chaque pause, le micro continue, et se coupe après un long silence (3c248b4)
- Réglages → Dictée : délais de pause et d'arrêt (3c248b4)

### Changed

- Dictée : plus de bouton stop rouge, le micro pulse et un appui l'arrête (3c248b4)

## [0.383.0] - 2026-12-02

### Changed

- Vue d'un agent : en-tête compact (contexte à côté de l'état), la conversation défile dessous, plus de bande vide (ccfa4de)
- « Je le prends » et les commandes en cours sont dans l'en-tête (ccfa4de)
- Le brouillon du terminal s'affiche en grisé dans le champ : un appui (Tab ou → au clavier) le reprend (ccfa4de)
- La pilule nomme l'agent au lieu de répéter le titre de la carte (ccfa4de)

### Fixed

- En-tête : un seul « ⋯ », après la cloche ; « Aide » est une ligne de ce menu (Projet, fiche carte, vue agent, historique, PR, page perso) (1319f98)

## [0.382.0] - 2026-12-02

### Added

- Settings → Dictation: pick the OpenAI read-aloud voice (marin, cedar, coral, sage, ash, nova). (3aedd45)

### Changed

- OpenAI voice: « marin » with a French delivery instruction, played while it downloads. (3aedd45)
- « OpenAI voice » is on by default while the OpenAI engine is enabled. (3aedd45)

## [0.381.0] - 2026-12-02

### Changed

- Saisie en pilule flottante (vue agent, commentaires, orchestrateur, aide, relance d'une carte) : une rangée au repos, deux en écriture (1aa2a24)
- Vue agent : les actions de la ligne (image, touches, réponses rapides, agent, pane, affichage) sont rangées derrière le « + » (1aa2a24)

## [0.380.0] - 2026-12-02

### Added

- Bouton « Aide » (menu « ⋯ » de l'en-tête, haut des Réglages) : conversation avec un agent léger qui lit le guide d'usage (e80824a)
- `GET`/`POST /api/help` ; arrêt automatique après 30 min sans échange ; `COLLIE_BOARD_HELP_MODEL` (sonnet par défaut) (e80824a)

## [0.379.0] - 2026-12-02

### Added

- Haut-parleur à côté de chaque réponse d'agent : lecture, ré-appui = stop, une seule lecture à la fois (3f32bd6)
- Texte lu « pour l'oreille » : code, tableaux, chemins, ids et URL ne sont pas épelés (3f32bd6)
- Réglages → Dictée : « Voix OpenAI » et « Résumer pour l'oral » (désactivés par défaut) ; repli sur la voix du navigateur (3f32bd6)
- Relais bridge `/api/speech/tts` et `/api/speech/summary` : la clé OpenAI ne quitte jamais le bridge (3f32bd6)

## [0.378.0] - 2026-12-02

### Added

- Dictée : moteur OpenAI Realtime en streaming (texte grisé mot à mot), relayé par le bridge ; désactivé par défaut (d78f323)
- Réglages → Dictée : interrupteur « OpenAI en streaming (payant) » et champ « Clé OpenAI » en écriture seule (0600, jamais renvoyée ; 403 à un pane) (d78f323)
- Repli sur Whisper local avec un toast si OpenAI échoue (d78f323)

## [0.377.0] - 2026-12-02

### Added

- Bouton micro dans les champs de saisie : dictée locale (whisper.cpp), texte provisoire grisé, jamais envoyé seul (71f32a9)
- `GET/POST /api/transcribe` ; le bouton n'apparaît que si `whisper-cli` et le modèle sont présents (71f32a9)
- Réglages → Dictée : choisir, télécharger (progression) et supprimer un modèle ; aucun téléchargement automatique (71f32a9)

## [0.376.1] - 2026-12-01

### Changed

- Projet : « Phases suivantes », la ligne entière ouvre les lots (chevron), plus de bouton « Voir les lots » (363735a)

## [0.376.0] - 2026-12-01

### Added

- Vue Projet : une frise des phases au-dessus des blocs (validées en un nombre, en cours en bleu, à valider en violet, à venir) ; un appui mène à la phase (4c22b29)

## [0.375.0] - 2026-12-01

### Changed

- Projet : les phases « À valider » quittent « Phases suivantes » et vivent dans « Ce qui t'attend », avec leur résumé ; un appui ouvre le bilan (f1fbb55)
- « Phases suivantes » : Prête, puis À découper (f1fbb55)

## [0.374.3] - 2026-12-01

### Fixed

- Un push refusé « remote rejected (failed) » sans règle nommée est réessayé une fois après 5 s (carte, fusion, export du plan) (88dfbd0)

## [0.374.2] - 2026-12-01

### Changed

- L'orchestrateur ne poste plus son bilan de fin de lot dans la discussion du projet. (700d862)

## [0.374.1] - 2026-12-01

### Added

- Pastille de messages non lus par projet : sélecteur de projet, lignes de l'accueil, bouton discussion de l'en-tête. (7e4cc45)

### Changed

- « Fil » s'appelle « Discussion » partout dans l'interface (fr et en), notification de mention comprise. (7e4cc45)

## [0.374.0] - 2026-12-01

### Added

- En-tête : icône orchestrateur à côté de la bulle du fil sur toutes les vues du projet — animée quand il travaille, grisée s'il est arrêté (fd389a6)
- Hors Projet et sur téléphone, l'icône ouvre la conversation de l'orchestrateur en feuille, sans quitter la vue (fd389a6)
- Projet sur grand écran : l'icône masque ou affiche le panneau latéral, choix retenu par machine (fd389a6)

### Changed

- Projet : plus de bouton texte « Orchestrateur » dans l'en-tête, l'icône le remplace (fd389a6)

## [0.373.4] - 2026-12-01

### Added

- Fil d'un dépôt partagé : sous mes messages « envoyé » puis « partagé » une fois poussé (« pas encore partagé, nouvel essai » si le push échoue). (1b2d7c7)
- En tête du fil partagé : « Synchro il y a 40 s · les collègues le voient sous ~1 min ». Rien sur un dépôt non partagé. (1b2d7c7)

## [0.373.3] - 2026-12-01

### Changed

- Le fil (carte, onglet et feuille du projet) se lit comme une messagerie : bulles, les miennes à droite, séries regroupées, heure, séparateurs de jour, saisie collée en bas. (d05b384)
- Plus de cadre ni de titre « Fil » dans la feuille et l'onglet du fil du projet. (d05b384)

### Fixed

- Une mention s'affiche avec le nom du membre, jamais un email ; l'autocomplétion insère un nom (nom complet accolé si le prénom est partagé). (d05b384)

## [0.373.2] - 2026-12-01

### Fixed

- Fil : un `@orchestrateur` écrit par l'orchestrateur, ou un `@agent` écrit par l'agent de la carte, ne réveille plus son propre auteur. (f1deec8)
- Notice de mention : l'auteur est nommé par son nom de profil, ou « l'orchestrateur » / « l'agent de « carte » », plus par l'email de la paire. (f1deec8)

## [0.373.1] - 2026-12-01

### Fixed

- « Base branch was modified » (deux PR d'un lot fusionnées au même instant) : la fusion réessaie une fois, et l'arrêt est mécanique — l'orchestrateur peut reprendre le lot. (685e5ac)

## [0.373.0] - 2026-12-01

### Added

- Pastille de commentaires non lus sur la tuile d'une carte, l'onglet « Fil » du projet et l'entrée Projets / le projet épinglé de la navigation (1ac1a03)
- Ouvrir le fil le marque lu sur cette machine (table locale `thread_read`, jamais journalisée) ; ses propres messages ne comptent pas (1ac1a03)
- `GET /api/cards` renvoie `unread` par fil (carte ou `repo:<chemin>`) (1ac1a03)
- `@orchestrateur` dans le fil du projet avertit l'orchestrateur vivant (ou à son prochain démarrage). (78f8a3d)

### Changed

- Le message de fin de lot demande à l'orchestrateur de poster son bilan dans le fil du projet. (78f8a3d)

## [0.372.0] - 2026-12-01

### Added

- Réglages → « Mon profil » : nom, initiales et photo, partagés aux collègues par le journal du board (626e7ee)
- La pastille d'une personne affiche sa photo, sinon ses initiales (626e7ee)
- MCP : `comment_project` et `read_project_thread` écrivent et lisent le fil du projet (pane relayé) (1e51a88)

## [0.371.0] - 2026-12-01

### Added

- Fil du projet : onglet « Fil » et bulle dans l'en-tête du projet (panneau / feuille), même fil que la carte (4ccc657)
- `GET|POST /api/project/comments?repo=` : journalisé `project.comment` sur un dépôt partagé, local sinon (4ccc657)
- `@prénom` dans le fil du projet notifie le collègue ; une carte citée (titre ou `/card/<id>`) est un lien (4ccc657)

## [0.370.0] - 2026-12-01

### Added

- `@agent` dans le fil d'une carte avertit son agent par une courte notice, sans prendre la main. (a7dfe7b)
- Carte en main : la notice attend la rendue ; aucun agent : elle part avec le prochain démarrage. (a7dfe7b)
- Garde-fou : deux `@agent` d'agents d'affilée sur une carte exigent un commentaire humain entre eux. (a7dfe7b)

## [0.369.0] - 2026-12-01

### Added

- `@prénom` dans un commentaire notifie le collègue sur son board ; la notif se retire à l'ouverture de la carte. (9f960da)
- Autocomplétion des membres de `.collie/people.toml` après `@` dans le fil. (9f960da)

### Changed

- Les membres du roster comptent parmi les identités du dépôt, même sans activité. (9f960da)

## [0.368.1] - 2026-12-01

### Added

- MCP : `comment_card` et `read_thread`, le fil d'une carte pour les agents et l'orchestrateur (99eb2aa)

### Fixed

- Mentions : `@prénom` accentué reconnu en entier (99eb2aa)

## [0.368.0] - 2026-12-01

### Added

- Fil de commentaires par carte (page de la carte, saisie en bas), synchronisé par le journal partagé. (b078cfa)
- `GET|POST /api/cards/<id>/comments` : auteur dérivé (identité git, marque agent/orchestrateur via `x-collie-pane`). (b078cfa)

## [0.367.0] - 2026-12-01

### Added

- Dépôt partagé : pastilles rondes (initiales, couleur stable par personne) du créateur et de l'assigné sur la tuile et la page de la carte (af2a69d)
- Vue projet d'un dépôt partagé : une pastille par personne avec ses cartes en cours ; un appui filtre sur elle (`?who=<email>`). (bf39828)

## [0.366.0] - 2026-12-01

### Added

- Board partagé : `.collie/people.toml` (branche par défaut) nomme les membres — nom, initiales, alias fusionnés (be2e176)
- `identities` renvoie `names` ({ name, initials }) pour chaque email, repli sur la partie locale (be2e176)

## [0.365.2] - 2026-11-27

### Fixed

- « En main » : seule une requête venue de l'appli (en-tête Origin) prend la carte ; un script ou un agent sans x-collie-pane ne la tient plus (ff6a8ed)

## [0.365.1] - 2026-11-25

### Fixed

- Orchestrateur : une panne serveur de GitHub (HTTP 5xx, Internal Server Error, push « (failed) ») est un arrêt mécanique, repris sans l'opérateur ; un refus de branche protégée reste à l'opérateur. (86ff574)

## [0.365.0] - 2026-11-25

### Added

- Adaptateur : clé `shell_prefix` (claude : `!`) ; hc : saisie brute sans Entrée via `terminal.attach` en mode framed (bcd9c7e)

### Fixed

- Chat d'un agent Claude : « !commande » s'exécute dans son mode shell au lieu de partir en question (`!` tapé seul, puis le reste) (bcd9c7e)

## [0.364.4] - 2026-11-24

### Fixed

- Le `/clear` et le `/model` du lead et du copilote ne loguent plus « prompt did not take » ni n'envoient d'Enter de secours (9084be4)

## [0.364.3] - 2026-11-23

### Fixed

- Un prompt dont le tour finit en quelques secondes n'est plus journalisé « prompt did not take » (hc : le compteur de tours a avancé) (c10e831)

## [0.364.2] - 2026-11-23

### Fixed

- Relance d’une carte figée : un redémarrage du bridge ne remet plus le chrono d’1 h à zéro, l’épisode part de la dernière activité connue de la carte. (4ec9170)

## [0.364.1] - 2026-11-23

### Fixed

- L'orchestrateur reprend seul un lot arrêté sur une porte qui n'a pas pu tourner (timeout) ; une porte rouge reste à l'opérateur (69bbb18)

## [0.364.0] - 2026-11-23

### Added

- `GET /api/health` : lots ouverts (âge, dernier événement, cartes arrêtées/orphelines et raison, orchestrateur vivant), cartes muettes > 45 min, gates en échec sur 24 h, 5 routes les plus lentes, uptime et dernière déconnexion herdr — du plus grave au moins grave. (bd91f41)
- L'orchestrateur est invité à commencer sa ronde de santé par cette route. (bd91f41)

## [0.363.0] - 2026-11-23

### Added

- Carte À relire : « vérification en cours depuis 12 min » ou « en attente derrière “…” depuis N min », sur la tuile et dans la carte. (e8c6a21)
- Carte À relire : l'âge de l'atterrissage reste affiché, même avec son terminal ouvert, et dans l'en-tête de la carte. (e8c6a21)
- Journal du bridge : `[gate] start <carte> <cmd>` / `[gate] end <carte> <issue> <durée>` pour chaque porte. (e8c6a21)

## [0.362.2] - 2026-11-23

### Fixed

- Lot : le filet « lead silencieux » compte depuis la porte verte, plus depuis l'atterrissage — une porte lente n'est plus un faux lead muet. (923056f)
- Lot : une porte en cours ou en file depuis plus de 35 min arrête le lot avec la vraie raison (« gate stuck » / « gate queued behind … »). (923056f)
- Porte : l'attente en file est bornée à 60 min, puis la porte rend son tour en nommant la carte qui tient la file. (923056f)

## [0.362.1] - 2026-11-23

### Fixed

- Une porte (ou un `bun install`) qui dépasse son délai tue tout son groupe de processus et rend la main en moins d'une seconde, même si un descendant garde ses tubes ouverts (d73c84a)

## [0.362.0] - 2026-11-23

### Changed

- Panneau Objectif : le texte et les critères s'affichent en Markdown (listes, gras, sauts de ligne) (f65b52a)
- Objectif long et critère long repliés à ~4 lignes, « Voir tout » / « Réduire » (objectif mémorisé par appareil) (f65b52a)
- Skill : l'orchestrateur rédige l'objectif en Markdown, une ligne par fonction ou par issue (f65b52a)

### Fixed

- Un lot arrêté réveille son orchestrateur une fois celui-ci prêt, puis toutes les 30 min jusqu'à la reprise — même après un redémarrage du bridge (3834d82)
- « Depuis ton dernier tour » montre l'arrêt d'un lot (avec sa raison) et sa reprise (3834d82)

## [0.361.0] - 2026-11-23

### Changed

- « Nouvel agent » : le champ Dossier ouvre le sélecteur avec recherche de la page Projet, au lieu d'une liste native (e812462)

## [0.360.2] - 2026-11-22

### Fixed

- Un agent lancé après un `cd` est rangé sous le projet où il tourne (cwd du premier plan), plus sous le dossier de création du terminal. (68efb2c)

## [0.360.1] - 2026-11-22

### Fixed

- Carte lancée sur un pair, passée « done » ou archivée : son agent là-bas est fermé dès qu'il est au repos (721cb4a)
- Un pair redémarré depuis le lancement reconnaît encore le pane à fermer par son checkout (721cb4a)

## [0.360.0] - 2026-11-21

### Added

- Réglage d'autonomie « Lots en parallèle » : l'orchestrateur garde jusqu'à N lots ouverts par dépôt (défaut 1). (66feab0)
- L'orchestrateur ne lance pas un lot qui cite un fichier déjà cité par un lot ouvert ; le refus nomme le fichier. (66feab0)

## [0.359.0] - 2026-11-20

### Added

- Recette : « ⋯ → Appliquer le tri » applique un tri proposé (caduques passées avec raison et carte remplaçante, entrées regroupées lues comme une) ; « Défaire le tri » rend l'état d'avant. (456bae5)
- `/api/recette/triage` : PUT d'une proposition (agent ou opérateur), POST/DELETE réservés à l'opérateur (403 à un pane). (456bae5)

## [0.358.0] - 2026-11-20

### Added

- Carte : « Détacher l'agent » dans « ⋯ » — termine la session ici et sur le pair, terminal laissé ouvert ; refusé à un pane d'agent. (13bcd4f)
- Pair : `/api/node/detach` oublie un pane lancé pour un pair sans le fermer ; un relancement reprend la conversation Claude du checkout (`--resume`). (13bcd4f)

### Fixed

- Carte sur un pair : un pane qui ne porte plus son agent dans le checkout de la carte n'est plus pris pour sa session — Démarrer relance dans la même branche. (13bcd4f)
- Remettre une carte distante au backlog (ou hors des colonnes actives) libère aussi sa session sur le pair. (13bcd4f)

## [0.357.0] - 2026-11-20

### Added

- Page Agents → « ⋯ » → « Agents du board » : le lead et le copilote avec leur état, « Ouvrir » et « Redémarrer » (deux touches, la confirmation dit qu'une revue en cours sera coupée). (697ed33)
- Route opérateur `POST /api/board/agents/restart` : ferme le lead ou le copilote, relancé à sa prochaine demande ; refusée à un `x-collie-pane`. (697ed33)

## [0.356.0] - 2026-11-20

### Added

- Une carte en cours dont l'agent reste 1 h idle, ou working sur un écran figé, reçoit « Où en es-tu ? » (Échap d'abord si working), une fois par épisode, lot ou pas (efa3de6)

## [0.355.0] - 2026-11-20

### Changed

- Une installation neuve a le copilote actif ; une installation existante garde son réglage (7f1ad80)

## [0.354.1] - 2026-11-20

### Fixed

- Une carte dont le spec nomme frontend-design démarre avec ce plugin, même s'il n'est pas gardé par le dépôt (d63307a)

## [0.354.0] - 2026-11-19

### Added

- Réglages du projet : « Outils gardés par les agents du board » — MCP ou plugins qu'un dépôt garde. (90320e6)

### Changed

- Les agents de carte, le lead et le copilote démarrent avec le seul MCP collie-board, sans les MCP ni plugins tiers (≈ −21 k tokens par appel). (90320e6)

## [0.353.0] - 2026-11-19

### Added

- Réglage du dépôt « Modèle par défaut · lead » : choisir le modèle du lead (Opus possible) (1a1d1da)

### Changed

- Le copilote ne relit plus une carte de lot lancé : le verdict du lead en tient lieu (ADR 0061) (0bafa35)
- Le lead démarre en Sonnet par défaut et repart d'un contexte vidé (`/clear`) à chaque demande (1a1d1da)

## [0.352.1] - 2026-11-19

### Fixed

- Lecture : le rappel du dernier message ne tremble plus au bord, sur ordinateur comme sur téléphone (bord mesuré sous le rappel, zone morte de 8 px) (43daf5e)

## [0.352.0] - 2026-11-19

### Added

- Bouton d'orchestrateur `resume_lot` : reprend un lot arrêté après confirmation, avec la raison et le nombre de cartes arrêtées (d30a797)

## [0.351.4] - 2026-11-19

### Changed

- « Nouvelle carte » s'ouvre plus vite : la branche par défaut de chaque dépôt est lue sur disque, sans lancer git (2235515)

## [0.351.3] - 2026-11-19

### Fixed

- Conflits d'un lot : deux cartes qui ne partagent que des fichiers Markdown ne sont plus signalées (2c7d362)
- Page Projet : les paires en conflit d'un lot tiennent sur une ligne repliée, dépliable sur la liste (2c7d362)

## [0.351.2] - 2026-11-17

### Fixed

- Documents, page Projet et onglets de pages ne lancent plus ≈ 80 `git` par appel (≈ 300 ms de boucle bloquée) : la branche par défaut n'est résolue que pour « Nouvelle carte » (`/api/repos?branches=1`) (df1410e)

## [0.351.1] - 2026-11-17

### Changed

- Tests web : les 48 fichiers de logique pure tournent sans jsdom (environnement `node`), −23 s sur ces fichiers (b5475e9)

## [0.351.0] - 2026-11-17

### Added

- L'orchestrateur est prévenu tout de suite des gestes de l'opérateur : lot lancé/repris, objectif, recette KO avec carte de suite, autonomie (152604f)

## [0.350.6] - 2026-11-17

### Changed

- `/api/snapshot` et `/api/herd` répondent 304 quand rien n'a changé (ETag) : 208 → 20 Ko/min sur le terminal (P11) (30ce55b)

## [0.350.5] - 2026-11-17

### Fixed

- Terminal : un seul rendu par tick de poll au lieu de 6 à 9 (le tick récupère tout, puis revalide) (1b872fd)

## [0.350.4] - 2026-11-17

### Fixed

- Recette : un rafraîchissement ne redessine plus toutes les livraisons (÷ 13 rendus par poll) (49ccaea)

## [0.350.3] - 2026-11-17

### Changed

- Chaque écran se charge à la demande : le bundle d'entrée passe de 1 448 à 349 Ko (108 Ko gzip) (2beaa4c)
- Le build échoue si le bundle d'entrée dépasse 450 Ko (2beaa4c)

## [0.350.2] - 2026-11-17

### Changed

- Page Projet : un lot n'est plus un cadre dans la carte de phase — une ligne d'en-tête, ses cartes en retrait, un filet entre les lots (cb3903a)
- Plus de liseré latéral : fiches de la Recette, vérification de À propos, encadré du terminal (cb3903a)
- Conversation : « où est ce terminal » passe dans le menu « ⋯ », point orange sur « ⋯ » quand herdr-app ne le voit pas (cb3903a)

## [0.350.1] - 2026-11-17

### Fixed

- Mode lecture, téléphone : le rappel du dernier message ne tremble plus au bord de la conversation (sa place reste réservée). (8bef33a)

## [0.350.0] - 2026-11-17

### Added

- La carte dont la vérification (gate) attend celle d'une autre dit « vérification en attente ». (794ff1f)

### Changed

- Un gate tourne en priorité basse (nice 19 sous Linux/macOS, classe IDLE sous Windows), un seul à la fois par machine. (794ff1f)

## [0.349.0] - 2026-11-17

### Changed

- Le gate du dépôt (`bun run check`) saute les tests quand le pre-push les a passés sur le même commit, arbre propre ; tout écart les relance (326dfbb)
- Le pre-push lance aussi `bun test ./scripts`, comme le gate (326dfbb)
- Une barrière verte montre dans le journal de la carte sa dernière ligne (« tests skipped… ») (326dfbb)

## [0.348.0] - 2026-11-17

### Added

- Réglages → À propos : la mise à jour montre son étape (récupération, construction, redémarrage), et où elle s'est arrêtée, avec sa raison (3d7c34c)

### Changed

- Mise à jour : plus de typecheck quand la cible est une release taguée (déjà vérifiée en CI) — ≈ 46 s de moins sur le Dell, 28 s ici (3d7c34c)

## [0.347.7] - 2026-11-17

### Fixed

- Page Projet : un lot inachevé rangé dans une phase validée reste affiché en haut, avec la mention « phase validée » (b90ded3)

## [0.347.6] - 2026-11-17

### Changed

- Page Projet : chaque lot est un cadre à la couleur de son état (bleu en cours, orange prévu, vert fini) qui contient ses cartes, avec le mot « Lot » devant son nom (298c6ef)

## [0.347.5] - 2026-11-17

### Fixed

- Une navigation lente n'affiche plus « reconnexion » : barre de chargement seule, le chien ne galope qu'après 8 s (une vraie coupure) (84d9e17)

## [0.347.4] - 2026-11-17

### Changed

- Lots : index `card(run_id)` et fin de lot lue dans `run.finished_at` — `GET /api/runs` 575 → 42 ms (bdc1571)
- Page Projet : lots et phases relus en GET conditionnel (304 quand rien n'a changé) (bdc1571)

## [0.347.3] - 2026-11-17

### Changed

- Accès rapide : lots filtrés et comptés en une requête SQL (≈ 580 ms → 26 ms sur 398 lots) (e525ceb)

## [0.347.2] - 2026-11-17

### Fixed

- Réglages → À propos défile jusqu'à sa dernière ligne au lieu d'être rogné en bas. (b72d22f)

## [0.347.1] - 2026-11-17

### Fixed

- Carte distante : un prompt (API et boîte de la fiche) part au pane du pair, même après son redémarrage (0932022)
- « Terminer la session » libère la carte dès que le pair ne connaît plus le pane ; la relance repart dans la même branche (0932022)
- Fiche : la fin de session et un échec de lecture de la session distante s'affichent, plus de silence (0932022)
- « Diff indisponible » dit que le pair a redémarré, plus « no peer surface » (0932022)

## [0.347.0] - 2026-11-17

### Added

- « Nouveau terminal » : choix de l'espace herdr-app (« Collie Board » par défaut), grisé avec sa raison sous herdr 0.9 (d40dd83)
- Après l'ouverture, un encadré dit où trouver le terminal (herdr-app ou herdr 0.9) et pourquoi en cas de repli, avec « Ouvrir dans Collie » (d40dd83)
- Vue d'un terminal : l'en-tête dit le moteur et l'espace/onglet où le retrouver (orange s'il est invisible dans herdr-app) (d40dd83)

### Changed

- `POST /api/project/open` renvoie `engine`, `fallback` et `place` (espace, onglet) ; accepte `space` (d40dd83)

## [0.346.4] - 2026-11-17

### Fixed

- Un lot avec une phase range dans cette phase ses cartes qui n'en ont pas (création et modification) ; une carte d'une autre phase reste, un `warning` le dit. (05e882d)
- Au démarrage, les cartes ouvertes des lots à phase restées sans phase y sont rangées. (05e882d)

## [0.346.3] - 2026-11-16

### Fixed

- La page projet d'un dépôt inconnu affiche l'écran d'erreur ; un dépôt connu ne l'affiche jamais, même liste en retard (7131bdd)

## [0.346.2] - 2026-11-16

### Changed

- Fin de carte : l’agent réécrit les recettes en attente d’autres cartes dont il a changé l’écran ou le libellé (42d86bb)

## [0.346.1] - 2026-11-16

### Fixed

- Page Projet : chaque phase où un lot tourne (ou une carte travaille) est détaillée en haut, avec le signal « travail en cours », et ne reste plus sous « Phases suivantes » (90e7a86)

## [0.346.0] - 2026-11-16

### Changed

- En-tête : le choix du projet s'ouvre sur une recherche qui filtre à la frappe (casse et accents ignorés), au clavier ; plein écran sur téléphone (7c14569)

## [0.345.2] - 2026-11-16

### Fixed

- L'alerte « copilote en panne » part aussi quand une seule carte attend sa revue : elle compte les échecs d'affilée tenus par le copilote, plus les entrées du journal. (d303b20)

## [0.345.1] - 2026-11-16

### Fixed

- Sous herdr-core seul, la commande de redémarrage / mise à jour affichée (bandeau, À propos, restauration) est le script `collie-board-ctl.sh` par chemin absolu, au lieu de l'action Herdr qui y échoue. (90047c8)
- Notes de release et doc de mise à jour : repli herdr-core documenté. (90047c8)

## [0.345.0] - 2026-11-16

### Changed

- Accueil : « T'attendent » met en tête l'agent qui attend depuis le plus longtemps (sans durée : en dernier) (e625490)

## [0.344.0] - 2026-11-16

### Added

- Lignes de carte et d'agent : depuis quand dans l'état (« depuis 3 h », « depuis plus de 3 h »), attente > 1 h en orange plein, blocage > 1 h en rouge plein. (9926a3b)

## [0.343.0] - 2026-11-16

### Added

- Agent déjà dans son état au démarrage du bridge : `statusSinceAtLeast` (première observation), affiché « depuis au moins … ». (f897633)
- Sous hc, `statusSince` exact dès la première observation, lu sur le `status_ms` du terminal (survit au redémarrage du bridge). (f897633)
- API cartes : `statusSince`, depuis quand la carte est dans son statut (dérivé du journal) (8468093)

## [0.342.0] - 2026-11-15

### Changed

- Recette : « Vérifier une à une » ouvre une portion de 5 étapes (progression « N / 5 »), écran de fin avec « Encore 5 » / « J'arrête là » (5abe830)
- Recette : le chiffre du haut devient la portion du jour, le total reste en petit (5abe830)

## [0.341.1] - 2026-11-15

### Changed

- pre-push: un push de documentation seule (*.md, docs/, .adr/, changes/) saute typecheck et tests (2912ac0)

## [0.341.0] - 2026-11-15

### Added

- Recette : mise de côté d'une entrée (bouton, remise en file, filtre « Mises de côté »), hors du compteur « à tester » (ef690e5)
- Recette : mise de côté d'office après 30 jours sans verdict, seuil réglable par dépôt (ef690e5)
- Un agent peut mettre de côté ou remettre en file avec une note (ce n'est pas un verdict) (ef690e5)

## [0.340.2] - 2026-11-14

### Fixed

- L'export docs(plan) d'une fin de lot pousse avec `--no-verify` : plus de typecheck + tests lancés à chaque fin de lot. (71b8bba)

## [0.340.1] - 2026-11-14

### Fixed

- `GET /api/cost` répond du JSON : le préfixe manquait à `BOARD_PREFIXES`, la page web répondait à sa place. (989a0c9)
- Test : toute route documentée dans le skill est routée par `isBoardPath` ou un garde de `server.ts`. (989a0c9)
- Les sessions finies avant le déploiement sont mesurées une fois au démarrage, si leur `agentSessionId` est connu. (989a0c9)
- Sous herdr-core, l'id de conversation d'une session vivante est retrouvé (process puis dossier) et enregistré sur la session. (989a0c9)
- Jauge de fin de lot : une lecture fraîche attendue jusqu'au délai du CLI (plus de coupure à 10 s) ; l'échec dit sa raison dans le journal. (989a0c9)

## [0.340.0] - 2026-11-14

### Added

- Réglages : une mise à jour en échec propose « Faire réparer par un agent », lancé dans le checkout du plugin avec la sortie complète (8a8643a)

## [0.339.0] - 2026-11-14

### Added

- Mode lecture d'un agent d'une machine pair : la conversation est relayée par le pair (`/history`) (35f85c5)
- Pair injoignable en mode lecture : un message clair qui le nomme, plus « impossible de lire » (35f85c5)

## [0.338.1] - 2026-11-14

### Fixed

- La mise à jour n'échoue plus en silence : check-version.sh ne lit plus le CHANGELOG via `| head -1` (SIGPIPE, code 141). (3133173)
- Une étape de build qui échoue nomme l'étape et son code. (3133173)

## [0.338.0] - 2026-11-14

### Added

- Le message de fin de lot et le bilan docs/plan disent ce que le lot a consommé : tokens, jauge de la semaine avant → après (« inconnu » si une lecture manque) (c5d38f4)

## [0.337.0] - 2026-11-14

### Added

- Tokens consommés par lot, par phase et par projet (orchestrateur du projet compris), semaine ou tout (b5b9db3)
- `GET /api/cost?repo=…[&runId=|&phaseId=][&period=week|all]` ; « + N cartes inconnues » pour un agent non Claude (b5b9db3)
- À propos : « Consommation du board » (lead + copilote), à part des projets (b5b9db3)

## [0.336.0] - 2026-11-14

### Added

- Fiche carte : « Consommé » — tokens (entrée, sortie, cache écrit/lu) par modèle sur toutes les sessions (ccb701e)
- `GET /api/cards/:id/cost` ; « inconnu » pour un agent non vérifié (ccb701e)

### Fixed

- Consommé : « partiel, 2/3 sessions » quand une session n'a pas de chiffre (plus de total bas présenté comme complet) (ccb701e)
- Consommé : le transcript est re-résolu quand l'agentSessionId d'une session change (ccb701e)
- Consommé : un transcript tronqué (>32 Mo) compte comme non compté — « partiel », jamais un total plancher (ccb701e)

## [0.335.1] - 2026-11-14

### Changed

- Orchestrateur : ses prompts ne lui interdisent plus que ce que le bridge refuse (reprise d'un lot, étape suivante, lancement sous autonomie). (c6f3de4)
- Orchestrateur : un lancement refusé (403) donne sa raison ; il la cite à l'opérateur avec le réglage qui le permettrait. (c6f3de4)
- Un test garde la liste des interdictions autorisées dans les prompts. (c6f3de4)

## [0.335.0] - 2026-11-14

### Added

- Accueil : un projet au travail porte le signal bleu « au travail » et le nom de son lot en cours ; un projet qui attend l'opérateur garde son orange (6c74d32)

### Fixed

- Fin de lot sous autonomie sans lot planifié : l'orchestrateur prépare le suivant (et le lance lui-même si « Peut démarrer un lot quand rien ne tourne ») au lieu de « Ne lance rien ». (fed732f)
- Prompt de l'orchestrateur : les deux exceptions au « tu ne lances pas » (objectif actif ; autonomie qui peut démarrer quand rien ne tourne) sont données d'emblée. (fed732f)

## [0.334.0] - 2026-11-14

### Added

- Fiche PR en conflit : « Faire résoudre le conflit » — l'agent de la carte, ou une carte créée sur la branche de la PR et démarrée ; la fiche montre la carte et son état (1cdaa67)

## [0.333.0] - 2026-11-14

### Added

- Fiche PR : « En retard sur main » et « Mettre à jour la branche » (merge, rebase si le dépôt l'autorise), geste refusé à un pane agent (3f72e34)

## [0.332.0] - 2026-11-14

### Added

- Fiche PR : choix du mode de fusion (squash, merge, rebase) parmi ceux du dépôt (600341f)
- Fiche PR : Fusionner dit pourquoi il est impossible (conflit, rouge, en cours, revue, brouillon) (600341f)

### Changed

- Fusionner/Fermer une PR est refusé à un pane agent (403) (600341f)

## [0.331.1] - 2026-11-14

### Fixed

- Projet : le message en cours de saisie pour l’orchestrateur survit au départ de la page, et se vide à l’envoi (57cb1fe)

## [0.331.0] - 2026-11-14

### Added

- Réglages → À propos : version, moteur herdr (core ou 0.9, « pensez à migrer »), herdr-core joignable, service systemd/boot/lingering, porte d'entrée, push, copilote, lead et pairs — chacun avec un état coloré et quoi faire. (abc0a75)
- `GET /api/about` (`bridge/about.ts`) : lecture seule, aucun secret. (abc0a75)

## [0.330.0] - 2026-11-14

### Added

- Page Projet : une page cochée « En onglet » peut être mise « En vitrine » (Documents ou ⋯ de l'onglet) et s'affiche en tête, avec « Ouvrir en plein écran » (36d1209)

## [0.329.1] - 2026-11-14

### Fixed

- Sans herdr ni herdr-core, le journal du bridge cite le socket herdr-core sondé et `hc server start`, plus l'ancien socket de herdr 0.9. (be85091)

## [0.329.0] - 2026-11-14

### Added

- Documents › Pages : les pages HTML du dépôt et les livrables HTML des cartes, chacun avec « En onglet » (2f05b32)
- Un livrable HTML de carte s'ouvre en onglet, inerte comme une page docs/pages (2f05b32)

### Changed

- Seules les pages cochées « En onglet » apparaissent dans la rangée d'onglets (aucune par défaut, choix gardé par dépôt) (2f05b32)

### Removed

- Le filtre par nom « roadmap » de la rangée d'onglets et la copie figée docs/pages/roadmap.html (2f05b32)

## [0.328.2] - 2026-11-14

### Fixed

- Copilote : sous herdr-core seul, il ouvre son pane sur hc au lieu d'échouer sur un herdr 0.9 absent (26b4885)
- Copilote injoignable : réessais espacés (30 s doublés, 30 min max), un seul `copilot.review_failed` par série (26b4885)
- Lot : une gate verte noyée sous des événements récents laisse quand même la carte fusionner (26b4885)

## [0.328.1] - 2026-11-14

### Fixed

- Plan : les exports docs(plan) d'un même dépôt passent l'un après l'autre — deux fins de lot simultanées ne se disputent plus la branche roulante (« cannot lock ref ») (7e28e58)

## [0.328.0] - 2026-11-14

### Added

- Terminal : un bouton « Afficher » sur chaque secret masqué, qui le révèle à la demande (masqué de nouveau en quittant la vue) (29b3da9)

### Changed

- La relance reprend la dernière conversation Claude (`--resume`) quand elle existe, sans renvoyer la spec (4f90ea8)

### Fixed

- Une image jointe avec du texte part en un geste vers Claude : l'Entrée n'est plus retenue quand la zone affiche « [Image #1] » (46e8669)
- Fiche carte : « Relancer sur sa branche » revient quand l'agent n'a pas survécu (terminal resté shell) (4f90ea8)

## [0.327.2] - 2026-11-14

### Changed

- Le journal du bridge dit, pour chaque terminal perdu : repris, fini ou endormi, et pourquoi (126d1e7)

### Fixed

- Après un redémarrage, l'orchestrateur reprend sa conversation (`claude --resume`), même muet toute la nuit (126d1e7)
- « Démarrer l'orchestrateur » reprend sa dernière conversation au lieu d'en ouvrir une neuve (sauf `/exit`) (126d1e7)
- Un agent n'est plus laissé « endormi » qu'après 72 h sans message (12 h écartait une nuit) (126d1e7)

## [0.327.1] - 2026-11-14

### Fixed

- Ouvrir une page projet ne montre plus la page d'erreur un instant quand la navigation est relancée en vol (ef50dd9)

## [0.327.0] - 2026-11-14

### Added

- Vérifications d'une PR sur sa fiche (état, durée, journal) et « Relancer » les échecs (5446b30)
- `POST /api/board/prs/<n>/rerun` (geste de l'opérateur, 403 à un pane) (5446b30)

## [0.326.0] - 2026-11-13

### Added

- Fiche d'une PR ouverte dans Collie : description, fichiers, diff, Fusionner / Fermer ; la liste y mène (cb9888e)
- `GET /api/board/prs/<n>?repo=` (lecture seule) (cb9888e)

### Changed

- « Ouvrir sur GitHub » passe dans le ⋯ de chaque ligne de PR (cb9888e)

## [0.325.1] - 2026-11-13

### Fixed

- Le titre de la PR `docs(plan)` roulante est borné (≤ 256, GitHub refusait « Title is too long ») ; la liste des lots passe dans le corps, mis à jour avec le titre. (301e1c9)

## [0.325.0] - 2026-11-13

### Changed

- Réglages › Apparence : plus de choix de style, le Sémaphore est le seul look (un « Classique » mémorisé est effacé). (ec0a65d)

### Fixed

- Un redémarrage du bridge pendant l'export du plan ne perd plus la PR docs(plan) : au démarrage, les lots finis sans export réussi sont réexportés (une fois par dépôt, rattrapage compris). (c10e801)
- Un échec d'export est journalisé dans le journal du lot (`plan.exported`) en plus du log. (c10e801)

## [0.324.0] - 2026-11-13

### Changed

- Sémaphore, direction « Relevé » : neutres sans teinte, panneaux bordés et ombrés (14 px), boutons secondaires en contour, « Valider » en émeraude à texte blanc. (b6740be)
- « Ce qui t'attend » : bord orange au lieu du fond teinté ; « Valider la phase » de l'en-tête passe en contour. (b6740be)
- Couleurs d'état ajustées sur les nouveaux neutres. (b6740be)

## [0.323.0] - 2026-11-13

### Added

- Variant de bouton `success` (vert) sur Fusionner, Valider la phase, Valider : atteint (7bfb020)

### Changed

- Une couleur par sens : au travail bleu, « t'attend » orange (seul orange), coincé et Supprimer rouge, fini vert, à relire violet, repos gris — Sémaphore et Classique (7bfb020)
- Plus d'ambre ; le carré « fini » est vert plein ; nouveau signal « à relire » (carré violet) (7bfb020)
- Bouton principal, onglet actif et focus : neutres ; info et titres markdown en cyan (7bfb020)

## [0.322.0] - 2026-11-13

### Added

- PR ouvertes : les anciennes PR docs(plan) sont marquées « remplacée par #N » (à fermer à la main) (d014f19)

### Changed

- Téléphone : les épinglés de l’Accueil en panneaux (projet avec phase et avancement, agent avec signal et machine, carte avec sa colonne), titre au style des autres sections (ad66922)
- Export du plan : une seule PR docs(plan) roulante par dépôt — une fin de lot pousse sur sa branche et la retitre au lieu d'en ouvrir une autre (d014f19)
- Elle rattrape les bilans de lots finis absents de la base (d014f19)

## [0.321.1] - 2026-11-13

### Changed

- Sémaphore plus coloré : fait en vrai vert, au travail en ambre, t attend en orange franc, info en bleu saturé ; fonds moins verts, cartes plus distinctes (587f517)

## [0.321.0] - 2026-11-13

### Changed

- Un seul bouton Envoyer (carré, 44 px) partout ; pendant un tour, champ vide, il devient Stop (42551e8)

### Fixed

- Orchestrateur : Stop absent (le panneau croyait « travaille » dès que le pane existait) (42551e8)

## [0.320.1] - 2026-11-13

### Fixed

- Téléphone : les épinglés reviennent, sur l'Accueil, sous « Au travail » et avant « Projets en cours » (3b58aa9)

## [0.320.0] - 2026-11-13

### Added

- Design system Sémaphore, palette Balise : nouveaux jetons sombre et clair, angles droits, surfaces séparées par le ton (1cdfb26)
- IBM Plex Sans auto-hébergée, chiffres tabulaires partout, plus aucune capitale espacée (1cdfb26)
- Signal d'état unique (travaille, t'attend, bloqué, fini, au repos) : une forme par état, animée, coupée sous réduction des animations (1cdfb26)
- Jetons d'acteurs A L C O B T dans l'historique des fiches et la Recette (1cdfb26)
- Réglages › Apparence › Style : Sémaphore ou Classique (l'ancienne palette) (1cdfb26)

### Changed

- Toute action est un bouton visible ; un lien texte ne sert plus qu'à naviguer dans une phrase (1cdfb26)
- « Bloqué », erreurs et refus en rouge ; l'orange est réservé à « t'attend » et à l'action (1cdfb26)

## [0.319.1] - 2026-11-13

### Fixed

- Téléphone, vue d'un agent : l'en-tête reste collé en haut, sa première ligne ne glisse plus sous la barre d'état. (8162e50)
- Téléphone, lecture : la bulle du dernier message épinglée ne recouvre plus la réponse, elle prend sa place au-dessus. (8162e50)

## [0.319.0] - 2026-11-13

### Added

- Page Projet : l'anneau d'avancement et les compteurs cliquables reviennent dans la phase en cours. (f18f4a2)
- Lots étiquetés Prêt / Ensuite / Vides ; un lot vide (sans carte) se supprime, un par un ou tous. (f18f4a2)
- « Phases suivantes » : phases ouvertes (Prête, À découper) et items de roadmap à découper, avec « Demander le découpage » et les conditions de sortie de herdr 0.9. (f18f4a2)
- « À ranger » : chaque constat dit pourquoi et porte son bouton (jalon, tri, objectif, livrables). (f18f4a2)

### Changed

- « Ce qui t'attend » propose le lot prêt avec son bouton ; rien n'attend : une ligne. (f18f4a2)
- Téléphone : plus d'épinglés en tête, épingle et machine sous « ⋯ », compte de la recette sur l'onglet, titres de cartes entiers. (f18f4a2)
- Panneau Objectif vide remplacé par une ligne « Fixer un objectif » ; panneau « Phases » retiré. (f18f4a2)

## [0.318.0] - 2026-11-13

### Added

- Recette en chronologie des livraisons (Aujourd'hui, Hier, date) : phase, « carte : … », visuel et vignettes, étapes cochées / en cours / à faire, mention « téléphone ». (2a23aa0)
- Filtre « Tout l'historique » : les livraisons validées restent visibles, repliées en vert. (2a23aa0)
- Chaque étape : « Aller voir » (l'écran où la faire) et « Me préparer le test » (demande à l'orchestrateur du projet, `POST /api/cards/<id>/checks/<step>/prepare`). (2a23aa0)
- Session « Vérifier une à une » : une étape en grand, touches O / N / P, filtre Tout / Ordinateur / Téléphone. (2a23aa0)

### Changed

- « Pas bon » ne demande plus de cause : il crée (ou complète) une seule carte de correction dans la phase de la carte testée, rattachée à elle ; la page dit où elle va. (2a23aa0)
- Libellés « C'est bon / Pas bon / Passer », plus de « Faire / Attendu », chaque capture montrée une fois. (2a23aa0)

## [0.317.0] - 2026-11-13

### Added

- Roadmap : statut d'étape `later` (horizon lointain) avec sa `direction`, et `condition` d'entrée d'une étape prévue (202b125)
- Page Roadmap : le cap (vision, objectif, prochain jalon, avancée), la frise Fait → Maintenant → Ensuite qui défile et s'agrandit en plein écran, les grandes directions (202b125)
- Page Roadmap : modifier la vision, ajouter une étape ou une idée, éditer, ranger et déplacer une étape (202b125)
- Page Roadmap : trancher une question ouverte, ou en parler à l'orchestrateur avec la question préremplie (202b125)
- Recette filtrée sur une phase (lien « ce qui a été livré ») (202b125)

### Changed

- Page Roadmap en deux colonnes : le chemin à gauche, les décisions (à trancher, penche vers, décidé avec recherche) à droite (202b125)

## [0.316.0] - 2026-11-13

### Added

- PR ouvertes : la liste est lue sur GitHub à l'ouverture (et sur « Relire sur GitHub »), PR « docs(plan) » hors carte comprises (a92907b)
- PR ouvertes : panneaux Prêtes à merger / En attente / Bloquées, raison en clair, Merger, « Merger les N » et Fermer à double confirmation (a92907b)
- PR ouvertes : « Voir les 10 dernières mergées » (a92907b)

### Fixed

- PR ouvertes : une PR mergée sur GitHub quitte la liste et son journal de carte est mis à jour (a92907b)

## [0.315.0] - 2026-11-13

### Added

- Onglet Cartes : filtre `?phase=none` (cartes sans phase) (85f2fd4)

### Changed

- Page Projet en panneaux : ce qui t'attend d'abord, objectif compact avec jauges, phase en cours, phases en une ligne, cartes hors phase vers l'onglet Cartes (85f2fd4)
- Une carte tient en une ligne sur la page Projet (titre vers sa fiche, icônes carte et agent) ; plus de carte dépliée (85f2fd4)
- Un lot arrêté s'explique en une phrase ; l'erreur brute reste dans l'historique de la carte (85f2fd4)
- En-tête du projet : « Nouvel agent » et un menu « Actions » (Nouveau terminal, Tout migrer vers herdr-core) (85f2fd4)
- Orchestrateur : point d'état, nom, modèle, plein écran en icône (85f2fd4)

## [0.314.0] - 2026-11-13

### Changed

- Fiche d'une carte en panneaux, un visage par état (pas lancée, en cours, arrêtée, finie), sur deux colonnes (1a0aa85)
- L'agent en tête avec son identité commune ; historique par acteur qui réunit frise et journal (1a0aa85)
- Carte finie : bilan fusionné (lead, revue, recette) et critères avec leur verdict (1a0aa85)
- Carte arrêtée : la raison en clair et les sorties dans un seul panneau rouge (1a0aa85)
- Menu « Actions » ; libellés en casse normale, sans capitales espacées (1a0aa85)

## [0.313.0] - 2026-11-13

### Changed

- Cartes : colonnes À faire, En cours, À relire, Fini ; une colonne vide se réduit en bande étroite (e82874e)
- Cartes : Fini ne montre que la semaine, avec un lien « Historique » (e82874e)
- Cartes : tuile en trois lignes (titre, phase, un état lisible), rouge seulement pour une carte bloquée (e82874e)
- Cartes : « Nouvelle carte » en bouton principal, « Sélectionner » et « Filtrer » discrets (e82874e)
- Cartes au téléphone : À faire en tête, colonnes vides en une ligne, « Fini cette semaine » replié en dernier (e82874e)

## [0.312.0] - 2026-11-13

### Added

- Vue d'un agent : la colonne des agents se replie (bouton « Replier la colonne », retenu par appareil). (7855d16)

### Changed

- Vue d'un agent : en-tête parlant — vrai nom, état avec sa durée, projet, machine, modèle et effort, sous-agents, jauge de contexte ; plus d'identifiant de pane ni de fil d'Ariane. (7855d16)
- Vue d'un agent : plus de colonne de droite ; la ligne d'état de l'agent, la carte, la recherche, l'historique et le reste passent dans « ⋯ ». (7855d16)
- Conversation : colonne de lecture centrée (760 px), gras sans orange, en-têtes « Claude, 10 h 17 », étapes nommées (« 3 étapes : Bash, Read, Read »). (7855d16)
- Conversation : les messages injectés par l'outil sont repliés derrière « Message système ». (7855d16)
- Zone de réponse : « Répondre à <nom>… », raccourci « Ctrl + Entrée » / « ⌘ + Entrée », infobulles ; au téléphone image et envoyer visibles, le reste derrière « ⋯ ». (7855d16)
- Téléphone : la flèche retour mène à la liste des agents. (7855d16)
- Le réglage « Ligne d'état de l'agent » disparaît : la ligne vit désormais dans « ⋯ ». (7855d16)

## [0.311.0] - 2026-11-13

### Changed

- Vue d'un agent : la colonne des panes et le sélecteur du téléphone montrent la liste de la page Agents, compacte (groupes par projet, agent ouvert surligné, filtres derrière une icône). (74f555a)
- Plus d'arbre des panes par espace herdr (`space-pane-tree`) : ni noms d'espaces, ni méta « claude · p1 », ni agents internes du board. (74f555a)

## [0.310.0] - 2026-11-13

### Added

- Page Agents et accueil : chaque agent dit sa carte (lien), son projet d'orchestrateur ou ce qu'il fait (sa dernière ligne). (e3a902b)
- Page Agents et accueil : modèle et effort en mots (« Opus 5.5, moyen »), rien quand ce n'est pas sûr. (e3a902b)

### Changed

- Une seule source pour l'identité d'un agent (nom, rôle, activité, état, machine, modèle) et des composants de ligne partagés. (e3a902b)

## [0.309.0] - 2026-11-13

### Changed

- Page Agents : un groupe par projet, une ligne par agent (nom, rôle, machine, état et durée, jauge) (3555699)
- Page Agents : filtres état / machine / orchestrateurs / terminaux retenus par appareil, recherche (3555699)
- Nouvel agent : liste déroulante des dépôts connus, option « Autre dossier… », sous herdr 0.9 comme sous hc (3555699)

## [0.308.0] - 2026-11-13

### Changed

- Accueil : le titre est la phrase d'état ; dessous, les cartes à relire, bloquées et prêtes en une ligne de liens (3439733)
- Agents en attente puis au travail, un par ligne avec projet et machine ; orchestrateurs exclus par défaut, filtre retenu par appareil (3439733)
- Projets en cours un par ligne : objectif et budget, phase en cours avec sa barre, activité ; cinq puis « Tous les projets » (3439733)
- Colonne Machines (état, moteur, agents, injoignable) à la place de la ligne d'erreur ; PR ouvertes et quota à part (3439733)
- Un seul anneau, celui du projet, pour les agents au travail et le quota ; titres de section en casse normale (3439733)

## [0.307.0] - 2026-11-13

### Changed

- Onglets du projet soulignés, dans l'ordre Projet, Cartes, Recette, Roadmap, PR, Documents, Réglages : ceux qui ne tiennent pas passent sous « Plus » (210f3b2)
- Le nom du projet dans l'en-tête sert de sélecteur (tous les projets, ajouter, retirer) ; la ligne du sélecteur disparaît (210f3b2)
- L'objectif ouvert s'affiche en une ligne sous le titre et sur la tuile d'accueil, sans boîte ni pastille (210f3b2)
- « Board » devient « Cartes » ; sur téléphone, Orchestrateur en icône et filtre du projet dans la page (210f3b2)

## [0.306.0] - 2026-11-13

### Added

- Barre latérale : section « En cours » (agents qui travaillent ou t'attendent), sans rien épingler (56c34ff)
- Épingler un projet (depuis sa page) et une carte (depuis sa fiche), à côté des agents ; puce projet / carte / agent (56c34ff)
- `/api/board/pins` accepte `repoPath` et `cardId` à côté de `session` (56c34ff)
- Sections « Épinglés » et « En cours » repliables, état retenu par appareil (56c34ff)

### Changed

- Navigation : Accueil, Projets, Agents, Réglages — plus d'entrée « Board » séparée, « Spaces » devient « Agents », visible sous hc aussi (56c34ff)
- Sous les entrées, plus de listes automatiques (projets, orchestrateurs, spaces) ni de version ; titres en casse normale, une ligne par élément (56c34ff)
- Téléphone : épinglés en tête de la page Projets, « En cours » en tête de la page Agents (56c34ff)

## [0.305.1] - 2026-11-13

### Fixed

- Lot : une carte en review dont le terminal a perdu son agent (hc après un redémarrage) est jugée par le lead au lieu de rester bloquée ; un renvoi au worker arrête le lot (« relancer la carte ») (39ddcf6)
- Lot : une carte en review sans verdict du lead depuis 30 min arrête le lot en « lead silencieux », reprenable par l'orchestrateur (39ddcf6)

## [0.305.0] - 2026-11-13

### Added

- Après un redémarrage, les agents Claude perdus sous hc qui travaillaient reprennent seuls leur conversation (une fois), les terminés et les endormis (12 h) sont laissés, une notification récapitule (bf718f9)

### Fixed

- Le lead et le copilote ne tapent plus leurs requêtes dans un shell : un pane redevenu shell est relancé (bf718f9)

## [0.304.1] - 2026-11-13

### Fixed

- Sous hc, la liste des panes groupe par dépôt (titré par son nom) au lieu d'un seul groupe « hc » ; un worktree de carte se range sous son dépôt (c4459e5)

## [0.304.0] - 2026-11-13

### Added

- Une carte créée sans `spec` ni `rawInput` répond avec `warnings` : l'agent partirait sans brief (a4f4565)

### Changed

- `POST`/`PATCH /api/cards` refusent un champ inconnu (400 qui nomme le champ voulu, ex. `description` → `spec`) au lieu de l'ignorer (a4f4565)

## [0.303.0] - 2026-11-12

### Added

- Réglages du dépôt : provider / modèle / effort par défaut pour chaque harnais (Claude, OpenCode), choix lus dans leurs fichiers locaux. (e703f24)
- OpenCode : le défaut du dépôt démarre les cartes via un opencode.json écrit à côté des worktrees (le TUI n'a pas de --model). (e703f24)

### Changed

- `/api/repos/model` par harnais (`kind`) ; l'ancien réglage Claude est migré tel quel. (e703f24)

## [0.302.1] - 2026-11-12

### Fixed

- Réglages du dépôt sur grand écran : en-tête et onglets pleine largeur comme Projet, le contenu garde une largeur de lecture centrée. (863518e)

## [0.302.0] - 2026-11-12

### Added

- Le modèle de chaque agent (« Opus 5.5 ») s'affiche à côté de la jauge ctx : en-tête du pane, orchestrateur, lignes du troupeau. (b857d33)
- Son niveau d'effort suit quand le transcript du tour le donne ; rien sinon. (b857d33)

## [0.301.0] - 2026-11-12

### Added

- Réglages du projet : « Modèle par défaut » (et effort) appliqué à tout lancement Claude du dépôt dont le gabarit n'a pas de modèle — cartes, « Nouvel agent », relais, orchestrateur (85563be)

### Fixed

- Un relais (handoff) relance l'agent avec le modèle de son gabarit au lieu du défaut de Claude Code (85563be)

## [0.300.1] - 2026-11-11

### Fixed

- Envoi vers un pane Claude avec agents d'arrière-plan et sans statusline : la zone de saisie est retrouvée malgré la ligne vide sous sa bordure (4f1559d)

## [0.300.0] - 2026-11-11

### Added

- Page Projet de collie-board : encart « Sortie de herdr 0.9 », les 4 critères de l'ADR 0052 §8, chacun tenu / pas tenu (08b586b)
- Critères 3 et 4 cochés à la main par l'opérateur, gardés en base (08b586b)
- Réglages → Pairs : le moteur de chaque machine (herdr-core + version vue au hello, herdr 0.9, ou inconnu) (08b586b)

## [0.299.2] - 2026-11-11

### Fixed

- Sous hc, la vignette d'un agent (chat, cartes, épingles, rangement) nomme le dépôt au lieu de « hc ». (7fe385a)

## [0.299.1] - 2026-11-11

### Fixed

- « Tout migrer » et « Migrer vers herdr-core » d'un agent hors carte : la route répondait la page HTML au lieu du JSON (852a9c5)

## [0.299.0] - 2026-11-11

### Added

- « Migrer vers herdr-core » sur la page de tout pane Claude sous herdr 0.9 (menu ⋯) et dans le menu de l'orchestrateur (44cf34a)
- Page Projet : « Tout migrer vers herdr-core », un agent à la fois, avec la liste des refusés et pourquoi (44cf34a)

### Fixed

- Un orchestrateur sous herdr-core est reconnu par le bridge (il lisait le label d'une space que hc n'a pas) (44cf34a)
- Un agent migré reçoit son onglet dans herdr-app (labels `herdr.space`/`herdr.tab`) (44cf34a)

## [0.298.0] - 2026-11-11

### Added

- Page Projet : « Nouvel agent » (type, template) et « Nouveau terminal » dans le dossier du dépôt, sans herdr 0.9 — rangés dans la space « Collie Board » de herdr-app (4401ab9)
- Troupeau : un terminal ouvert depuis la page Projet y est listé sous herdr-core (4401ab9)

## [0.297.6] - 2026-11-10

### Fixed

- hc : les agents du board apparaissent dans herdr-app, dans une space « Collie Board » — un onglet « dépôt · carte » par carte, plus l'orchestrateur et le lead (a8dde78)

## [0.297.5] - 2026-11-10

### Fixed

- Écrire à un pane hc depuis le composeur : la réponse part en un appel (coller + Entrée), plus de toast « hc: sendPaneText is not supported ». (e523f9c)
- Réponse relayée par un pair vers un pane hc : même chemin. (e523f9c)
- Un envoi sans Entrée sous hc (note d'un aperçu) est refusé par une phrase lisible, sans Entrée parasite. (e523f9c)
- pre-push : les suites de tests tournent sans aucune variable `GIT_*` héritée de git — un test qui oublie `gitFreeEnv` n'écrit plus dans le dépôt poussé (0b061c9)

## [0.297.4] - 2026-11-10

### Added

- Balayage au démarrage : `git worktree prune`, worktree propre d'une carte done/archivée retiré avec ses terminaux hc, worktree sale signalé une fois sur la carte (6d571d5)

### Fixed

- Sous hc, le nettoyage d'une carte ferme les terminaux restés dans son worktree (une carte « done » n'a plus de session ouverte pour nommer son pane) (6d571d5)
- Une fermeture de pane refusée autrement que « pane inconnu » est inscrite sur la carte (`card.cleanup_failed`, étape `pane`) (6d571d5)

## [0.297.3] - 2026-11-10

### Changed

- Release : la section `### Upstream` des fragments n'est plus lue ni repliée dans `UPSTREAM.md` ; un ancien fragment qui en porte une est publié sans elle (dd59875)

## [0.297.2] - 2026-11-10

### Fixed

- Image jointe : la vignette et l'aperçu s'affichent (URL `data:`, la CSP refusait `blob:`) (1bf04c4)
- Image jointe : le champ porte un jeton « [Image #N] » au curseur ; l'envoi le remplace par le chemin, une seule fois, séparé du texte (1bf04c4)
- Supprimer le jeton retire la vignette, retirer la vignette retire le jeton (1bf04c4)

## [0.297.1] - 2026-11-10

### Fixed

- Question d'un AskUserQuestion affichée en entier : une question longue s'enroule derrière une gouttière `│` (Claude Code 2.1.322) et seule sa dernière ligne était lue (e047fd5)
- Le choix « Type something. » est une ligne de saisie dans la carte du dialogue (question simple et questionnaire à onglets) : chiffre, pointeur vérifié, texte, Entrée (e047fd5)
- Questionnaire à onglets reconnu même quand sa question dépasse 10 lignes (il retombait sur la grammaire à une question) (e047fd5)
- Bandeau d'écran bloquant : lu depuis la bordure haute du dialogue au lieu des 14 dernières lignes (e047fd5)

## [0.297.0] - 2026-11-10

### Added

- « En main » : écrire à un worker depuis l'appli (ou « Je le prends ») gèle le lead sur cette carte — ni jugement, ni consigne, ni fermeture ; le reste du lot continue (ADR 0058) (cc0d71d)
- « Rendre au lead » : il reprend sur l'état courant, sans consommer de round (cc0d71d)
- 1 h sans message : rappel dans la cloche ; 2 h : rendu au lead tout seul, notifié (cc0d71d)
- Un pane agent qui écrit à un worker en main reçoit 409 ; puce « En main » sur la carte, le lot et le pane (cc0d71d)

## [0.296.0] - 2026-11-10

### Added

- Des commits arrivés sur la branche d'une carte déjà mergée sont signalés : `card.late_commits` sur la carte, cloche, et message à l'orchestrateur du dépôt (94ce167)

### Changed

- Un lot ne merge plus une branche qui a bougé depuis le verdict du lead (`run.moved`) : gate et lead la rejugent (94ce167)
- Le tap Merge (et « PR & done ») est refusé tant que l'agent de la carte travaille (94ce167)

## [0.295.1] - 2026-11-10

### Changed

- Page Projet : une phase toute terminée à valider montre une bille verte (plus orange) ; « Valider cette phase » y passe en vert avec une coche (fb3bc83)

## [0.295.0] - 2026-11-10

### Added

- Lead : verdict « bloqué par l'extérieur » {raison, geste de l'opérateur} — le lot s'arrête aussitôt avec cette raison, sans consommer de round (7030971)
- Ce halt est levable par l'orchestrateur sous autonomie ou objectif actif, dans la limite de 3 reprises (7030971)
- Objectif : l'orchestrateur peut l'écrire lui-même sur l'accord oral de l'opérateur (`POST /api/goals` depuis un pane), marqué « écrit par l'orchestrateur » (ADR 0057) (4a2f2ce)
- Bouton `set_goal` dans un bloc `collie-buttons` : montre texte et critères, confirme en deux appuis, crée l'objectif (4a2f2ce)

### Changed

- Prompt du lead : utiliser ce verdict dès le 2e constat identique d'un blocage extérieur (7030971)
- Un pane agent peut modifier texte, critères et budget d'un objectif en attente ou actif écrit par un pane ; pause, reprise, validation, abandon, démarrage et suppression restent à l'opérateur (4a2f2ce)

## [0.294.2] - 2026-11-10

### Fixed

- Une carte suite d'une carte d'un lot fini part de la base de ce lot (la branche par défaut), plus de sa branche de lot. (60bb66f)
- Fin de lot : une PR qui viserait une branche du board (ancien lot, carte) arrête le lot avec sa raison au lieu de le lire fusionné. (60bb66f)
- Lot « une PR » dont une carte a démarré avant son lancement : la branche de lot est coupée au premier pli (« no such branch: null »). (60bb66f)

## [0.294.1] - 2026-11-10

### Changed

- Roadmap, étape par étape et bilan de lot exportés portent une ligne **Statut :** (convention de doc §1.3) (bbf236a)
- Doc : index `docs/README.md` « où chercher quoi » avec la correspondance `doc-paths`, `docs/dev/README.md`, Statut sur les docs (bbf236a)

## [0.294.0] - 2026-11-10

### Added

- Mode objectif visible : tuile d'accueil, en-tête et bloc Objectif de la page Projet passent en vert (actif), orange (en pause) ou bleu « à valider » (dit atteint), avec une puce « Objectif » (e5a092b)
- Le bloc Objectif actif dit que l'orchestrateur enchaîne les lots, rien à activer en plus (e5a092b)

## [0.293.0] - 2026-11-10

### Added

- Objectif : historique repliable des objectifs passés (statut, dates, lots), plus récent en premier (9f8d201)

## [0.292.1] - 2026-11-10

### Fixed

- Lot : une carte orpheline après un arrêt de Collie reprend seule son étape (fold, PR, merge, classement) ou halte le lot avec une raison lisible (826c709)

## [0.292.0] - 2026-11-10

### Added

- Objectif : préparer le suivant pendant que le courant tourne ; le valider démarre le suivant et réveille l'orchestrateur (1bc6226)

## [0.291.0] - 2026-11-10

### Added

- Lot : deux cartes parallèles dont les specs citent le même fichier sont signalées (réponse de `POST /api/runs` et sur le lot), avec la proposition d'un `dependsOn` ou de `maxParallel` 1 — rien n'est bloqué (83ffe18)

## [0.290.0] - 2026-11-10

### Added

- Objectif : créé, repris après pause ou refusé, il réveille aussitôt l'orchestrateur quand aucun lot du dépôt ne tourne (1d9fb8e)
- Page Projet : l'objectif actif dit quand aucun orchestrateur ne tourne pour le lancer (1d9fb8e)

## [0.289.1] - 2026-11-10

### Fixed

- Objectif actif : l'orchestrateur reprend un lot halté pour une raison mécanique sans exiger l'autonomie (84fcb61)

## [0.289.0] - 2026-11-10

### Added

- Une décision de la roadmap porte une catégorie `domain` : produit ou technique (absente = technique). (60fcf07)
- La roadmap affiche « Produit » devant une décision produit, à l'écran comme dans l'export Markdown. (60fcf07)

## [0.288.0] - 2026-11-10

### Added

- Documents : le dossier « Décisions » montre la catégorie (la phase, ou « Projet entier ») et la filtre (b472950)
- Documents : un tap sur une décision ouverte mène à sa carte, sinon à la roadmap (b472950)

## [0.287.0] - 2026-11-10

### Added

- Carte « business » (travail non-code) : livre un document, sans gate ni CI requise, recette « à relire » (6ef4142)
- Interrupteur « Travail non-code » à la création d'une carte ; « Nouvelle page » crée une carte business (6ef4142)
- Le lead juge le document d'une carte business et ne la renvoie jamais faute de code ou de tests (6ef4142)

## [0.286.0] - 2026-11-10

### Added

- Board et recette : filtre Code / Business, retenu par appareil (05a18ce)

## [0.285.0] - 2026-11-10

### Added

- Documents : « Nouvelle page » (nom + brève) crée une carte qui livre `docs/pages/<nom>.html`, contrat de page inerte dans la spec (6406f9b)

## [0.284.0] - 2026-11-10

### Added

- Onglet « Roadmap » du board : vue en direct de la roadmap (avancement, étapes, phases du board, décisions), relue à chaque poll — remplace la page statique `docs/pages/roadmap.html` (e4b504e)

## [0.283.0] - 2026-11-10

### Added

- Déclarer l'objectif atteint exige une preuve par critère ; la page projet l'affiche sous chaque critère (96ce7a2)

## [0.282.0] - 2026-11-10

### Added

- Mode objectif : un objectif actif réveille l'orchestrateur en fin de lot pour planifier la suite, et le laisse lancer ses lots, un à la fois (e598dbd)
- Une borne du budget (lots, quota, échéance, rouge) met l'objectif en pause et prévient l'opérateur une fois (e598dbd)
- Valider l'objectif clôt les phases découpées pendant celui-ci (e598dbd)
- Page projet : refuser un objectif déclaré atteint, avec un commentaire qui renvoie l'orchestrateur au travail (e598dbd)

### Changed

- Objectif déclaré atteint : arrêt net — plus de lot créé ni lancé, plus de réveil, jusqu'à la réponse de l'opérateur (e598dbd)
- Les lots planifiés et les phases créés pendant l'objectif lui sont rattachés (e598dbd)

## [0.281.0] - 2026-11-10

### Added

- Mode objectif : pas de push par fin de lot, le bilan de l'orchestrateur va au journal de l'objectif (292ee27)
- Point d'étape regroupé (lots, mergées, bloquées, quota, recettes) à mi-budget, budget atteint, objectif déclaré, décision (292ee27)
- Bloc Objectif : barre de budget consommé, progression et journal des bilans et points d'étape (292ee27)

## [0.280.0] - 2026-11-10

### Added

- Objectif par dépôt (ADR 0056) : texte, critères, budget (lots, % du quota de la semaine, échéance), statut (f459b88)
- Routes `/api/goals` : créer, éditer, pause, reprise, abandon, validation à l'opérateur seul ; un pane agent ne peut que revendiquer « atteint » (f459b88)
- Un seul objectif ouvert par dépôt (f459b88)
- Bloc « Objectif » sur la page projet : définir, voir critères, budget consommé et cartes rattachées (f459b88)

## [0.279.0] - 2026-11-09

### Added

- Une carte de lot dont l'agent est bloqué, inactif ou disparu depuis 10 min réveille l'orchestrateur (titre, état du pane, fin d'écran), une fois par épisode (60c1571)

### Fixed

- Merge refusé car la branche n'est pas à jour : le board la met à jour (`gh pr update-branch`) et merge une fois la CI verte, au lieu de halter (dbbdda2)
- Une attente GitHub (checks, mergeabilité) de plus de 3 h halte avec sa raison : plus de PR de lot en attente silencieuse (dbbdda2)

## [0.278.0] - 2026-11-09

### Added

- Journal du lot : un `run.chain {go, why, next}` à chaque fin de lot et à chaque lancement refusé à l'orchestrateur (autre poste, lot ouvert, borne, rouge). (e164c9c)
- Autonomie : l'orchestrateur reprend lui-même un lot arrêté pour une raison mécanique (PR pas à jour, pre-push rouge, lead muet, non commité, démarrage raté), 3 fois par lot au plus (fbf80c0)

### Changed

- Un résumé de fin de carte jamais rendu expire après 10 min au lieu de 30, et le nettoyage de la carte suit d'autant plus tôt. (db29cbc)

## [0.277.8] - 2026-11-08

### Fixed

- Le copilote et le lead approuvent leur dossier dans Claude Code avant de s'y lancer : un lot ne reste plus bloqué sur l'écran de confiance sur une installation neuve (ca08e4d)

## [0.277.7] - 2026-11-08

### Fixed

- Carte « Mettre la doc aux normes » : parle du socle commun, ne cite plus Overgate dans chaque projet (6e27c75)

## [0.277.6] - 2026-11-07

### Fixed

- Le lead n'envoie plus de notification après un redémarrage du bridge : son pane est adopté au tick suivant, plus à sa première requête (ca86756)
- Le lead est exclu du toast du client et des alertes relayées depuis un pair, comme le copilote (ca86756)
- Cloche : plus de « Copilot review » pour une carte d'un lot (le lead la juge), ni pour un verdict `complete` (ca86756)

## [0.277.5] - 2026-11-07

### Fixed

- Windows : la jauge de contexte retrouve l'heure de démarrage de l'agent (`GetProcessTimes`), donc le bon transcript (d7135ed)
- Windows : les artefacts d'une carte écartent `node_modules`/`dist`/`.board` et gardent les fichiers cités en `C:\…` (d7135ed)
- Windows : les docs d'un autre projet s'ouvrent quand git et herdr n'épellent pas le chemin pareil (`C:/` / `C:\`, casse) (d7135ed)
- Le chemin par défaut de la base opencode suit la plateforme demandée, pas celle de l'hôte (d7135ed)
- `bun test` du bridge passe sous Windows (chemins, séparateurs, PATH, faux `gh`, symlinks et droits POSIX en skip motivé) (d7135ed)
- Cloche : plus de « merge it yourself » quand le lot merge lui-même la PR refusée en auto-merge (3948a57)
- « Ready » : plus d'alerte pour une carte qu'un lot lancé va démarrer lui-même (3948a57)

## [0.277.4] - 2026-11-07

### Fixed

- Lot : une carte réglée sur l'environnement d'un pair démarre sur ce pair (comme son bouton) au lieu d'arrêter le lot (34cfc78)
- Lot : cette carte livre sa propre PR, suivie jusqu'au merge ; la dernière carte locale ouvre la PR du lot sans l'attendre ; un arrêt sans PR sur le pair halte le lot (34cfc78)

## [0.277.3] - 2026-11-07

### Fixed

- Pre-push : sous Windows, la suite `collie-board-ctl.test.sh` est sautée (la CI Linux la joue). (a89f0ef)

## [0.277.2] - 2026-11-07

### Fixed

- Réglages → Mises à jour annonce une nouvelle version sur Windows : sans `COLLIE_BOARD_UPDATE_REPO`, le dépôt vient de l'`origin` GitHub du checkout (`off` coupe la vérification) (2472eb5)
- `start` / `status` sous Windows affichent le dépôt que lit la vérification (2472eb5)

## [0.277.1] - 2026-11-07

### Fixed

- Sous hc, une carte dont le terminal a une adresse hors hexa (`t1m`) démarre sous hc au lieu d'envoyer `agent.start` à herdr 0.9 (5256f4d)

## [0.277.0] - 2026-11-07

### Added

- Documents : dossier virtuel « Décisions roadmap (N) » filtrable par statut (83a2304)
- Documents : les pages custom (docs/pages/*.html) dans l'arbre, ouvertes dans le même cadre inerte que leur onglet, avec Plein écran (83a2304)

### Changed

- Documents : l'arbre des dossiers du dépôt remplace les rubriques (chevrons, compte d'un dossier replié, dossiers ouverts retenus par projet) (83a2304)
- Documents : sur PC le document s'ouvre à droite de l'arbre, sur téléphone en plein écran avec ← ; fil d'Ariane au-dessus (83a2304)
- Documents : la recherche réduit l'arbre à ses résultats et ouvre leurs dossiers (83a2304)

## [0.276.1] - 2026-11-07

### Fixed

- Fin de lot en autonomie : l'orchestrateur ne se voit plus proposer un lot créé par un autre poste ; s'il n'y a que celui-là, le message le nomme et dit de le lancer depuis ce poste. (090f936)
- Un pane resté shell nu ne passe plus la carte en « en cours » ; après 10 min sans agent la session s'arrête (raison au journal), la carte revient « prête » et son lot s'arrête (64d6e3f)

## [0.276.0] - 2026-11-07

### Added

- Le bouton Démarrer d'une carte dit quand hc ne répond pas et que le lancement se fera sous herdr 0.9 (8653a44)
- Sous Windows, le bridge trouve le named pipe de hc sans réglage (8653a44)
- Doc d'installation de hc (Linux, Windows) : core démarré par herdr-app ou le bureau, jamais par un agent (8653a44)

### Changed

- Un nouveau lancement va sous herdr-core (hc) dès que son core répond, sous herdr 0.9 sinon (`COLLIE_BOARD_MUX=auto`, le nouveau défaut) (8653a44)

## [0.275.0] - 2026-11-06

### Added

- Documents : barre de rubriques collante qui saute à chaque section (9e3bcd9)
- Documents : sections repliables ; une recherche les déplie (9e3bcd9)
- Documents : décisions en aperçu de 5, « Voir les N décisions », filtres décidé / penché / ouvert (9e3bcd9)

### Changed

- Documents : le bilan de doc est une section repliée tant qu’il a des écarts (9e3bcd9)

## [0.274.0] - 2026-11-06

### Added

- Documents : bandeau « Bilan de doc » — chaque écart à la convention en une ligne (index, ADR, plan, module, AGENTS trop long ou en double, décisions à deux endroits, fichier > 30 Ko, ligne Statut manquante). (79de179)
- Documents : bouton « Mettre la doc aux normes » — crée une carte dont l'agent pose ses questions (décision ouverte liée à la carte) puis propose une correspondance par PR, sans rien supprimer. (79de179)
- `GET /api/docs` : champ `bilan`. (79de179)

## [0.273.0] - 2026-11-06

### Added

- « Jalonner… » pré-remplit le nom du jalon (thème commun des cartes scellées, sinon « divers <date> »), toujours éditable (0f7879f)

## [0.272.1] - 2026-11-06

### Changed

- Réglages → Autonomie : la permission Claude Code à ajouter pour lancer sans confirmation, copiable (b5dbde8)

## [0.272.0] - 2026-11-06

### Added

- Documents : bouton « Demander une modif » sur un document — crée une carte (fichier + demande) ; l'agent fait la PR, le board n'écrit pas le dépôt. (b16ae7f)
- MCP : outil `read_project_docs` — liste par rubrique et lecture d'un fichier de la doc d'un projet connu, en lecture seule. (b16ae7f)

### Changed

- Routes `/api/docs*` : lisent tout dépôt connu du board ; un chemin inconnu est refusé (403). (b16ae7f)

### Fixed

- Lancement distant : le pair répond dès que le pane existe, l'agent démarre ensuite — plus de 502 sur un démarrage lent (a61f4f4)
- Lancement distant : une relance pendant le démarrage ne lance pas un second agent ; un échec de réouverture du worktree dit les deux erreurs (a61f4f4)

## [0.271.1] - 2026-11-06

### Changed

- La release replie la section `### Upstream` des fragments dans le tableau d'UPSTREAM.md : deux cartes ne s'y conflictent plus (4a3b635)

## [0.271.0] - 2026-11-06

### Added

- Réglages → Mises à jour : bouton « Mettre à jour » quand une version plus récente existe ; l'échec s'affiche avec sa raison (476bb19)
- Action `update` sur Windows (ctl.ts) ; action `update-bash` pour un Linux/macOS dont Herdr ne voit pas bun (476bb19)

### Changed

- Le retour arrière montre aussi la raison d'un échec de l'action update (476bb19)

## [0.270.2] - 2026-11-06

### Fixed

- Une halte d'un lot piloté par un pair ouvre le pane du lead chez ce pair, non un pane local inexistant (03bcf4e)

## [0.270.1] - 2026-11-06

### Fixed

- Lead : une réponse contenant un chemin Windows brut (`C:\Users\…`) est lue au lieu d'être prise pour un silence de 5 min. (d75651b)
- Lead : « the lead is not answering » seulement après le délai d'une demande tapée ; une réponse non JSON est redemandée, une demande jamais arrivée au pane dit pourquoi. (d75651b)

## [0.270.0] - 2026-11-06

### Added

- Pages custom du projet : un onglet par `docs/pages/<nom>.html` de main, affiché inerte (iframe sandbox, sans script ni réseau) (12c8494)
- Bouton plein écran sur une page custom, sortie par le bouton ou Échap (12c8494)
- Routes `GET /api/docs/pages` et `/api/docs/page` : la page sert sous sa propre CSP sandbox, celle du board inchangée (12c8494)

## [0.269.0] - 2026-11-06

### Added

- Onglet « Documents » du projet : la doc Markdown de main classée par rubrique de la convention, rendue, avec recherche titre + texte (541feba)
- « Décisions » : ADR (statut et date lus dans le fichier) fusionnés avec les décisions de la roadmap, plus récentes d'abord (541feba)
- Routes `GET /api/docs`, `/api/docs/file`, `/api/docs/search` : lecture de l'arbre git de main (ls-tree / cat-file / grep), sans checkout (541feba)

## [0.268.0] - 2026-11-06

### Added

- Fin de lot : une PR « docs(plan) » met `docs/plan/` à jour (roadmap, étapes, bilan du lot) ; l'opérateur la merge (a8d6cb0)
- Réglage par dépôt « Exporter le plan à chaque fin de lot » (actif par défaut), `GET/POST /api/repos/plan-export` (a8d6cb0)

## [0.267.1] - 2026-11-06

### Fixed

- Windows : roadmap, phases, décisions et mémoire d'orchestrateur acceptent un dépôt `C:\…` ou `C:/…`, rangés sous une seule clé (celle de /api/repos) (226dac7)
- Sous Windows, l'en-tête projet, le sélecteur de dépôt et les onglets affichent le nom du dépôt, plus son chemin (9bca16b)

## [0.267.0] - 2026-11-06

### Added

- Accueil : chaque projet montre l'état de son orchestrateur (au repos / au travail / attend ta décision) et son « N à tester » (79e1137)
- Troupeau hc rangé par projet : orchestrateur en tête, puis agents de cartes, puis autres terminaux. (323f8cc)
- Sous hc, les sous-agents d'un agent sont ses terminaux enfants (`children_of`), plus le transcript. (5a1237e)
- Une carte lancée sous hc reçoit la consigne `hc run --no-notify` : aucune note hc ne coûte un tour au parent. (5a1237e)

### Changed

- Espaces et onglets retirés de la navigation quand aucun espace herdr 0.9 n'existe ; un pane hc nomme son projet au lieu d'« hc › hc ». (323f8cc)

## [0.266.0] - 2026-11-06

### Added

- Réglages du projet : section « Exécution depuis un autre poste » — offrir le dépôt, son agent, son nom, et une case « Autoriser le lancement depuis {pair} » par pair (0c9c69f)
- Page projet : la tuile d'une carte réglée sur un pair affiche « sur {pair} » (0c9c69f)

### Changed

- Réglages → Pairs : les environnements offerts deviennent un résumé (dépôt, pairs autorisés) qui mène aux réglages du projet (0c9c69f)
- Carte, « Lancer sur » : un environnement du dépôt non accordé reste listé, grisé, « lancement non accordé par {pair} » (0c9c69f)

## [0.265.0] - 2026-11-06

### Added

- Carte : bouton « Migrer vers herdr-core » pour un agent Claude au repos sous herdr 0.9 — ferme le pane, reprend la même conversation sous hc (`claude --resume`), session de carte rattachée ; si hc refuse, relancé sous 0.9 et signalé (ae2cebb)

### Fixed

- Un terminal hc force la persistance du transcript Claude (un core démarré depuis un pane Claude la coupait) (ae2cebb)

## [0.264.0] - 2026-11-06

### Added

- Le bridge lit herdr 0.9 et hc à la fois : troupeaux fusionnés, chaque action routée vers le moteur du pane (7be8ca5)
- Badge moteur (`0.9` / `hc`) sur les panes quand le troupeau mêle les deux (7be8ca5)

### Changed

- `COLLIE_BOARD_MUX` ne choisit plus que le moteur des nouveaux lancements ; un moteur absent ne vide plus l'autre (7be8ca5)

## [0.263.0] - 2026-11-06

### Added

- Une carte distante arrêtée sans PR écrit `card.remote_idle` (carte + `/api/orchestrator/since`), retiré à la reprise, à la PR ou à la fin (740e008)
- La PR ouverte par une carte distante est rattachée à la carte ; son merge la termine (740e008)
- Une carte distante lancée hors lot reçoit la consigne de pousser sa branche et d'ouvrir sa PR (740e008)
- Moteur hc en écriture : lancer une carte (worktree git + shell `terminal.run` étiqueté), prompt par `terminal.send`, touches, fermeture, renommage (392cf3c)
- `promptAndConfirm` lit `started` de hc : une seule Entrée de rattrapage, et seulement devant un agent qui se dit au repos — jamais sur l'écran de confiance (392cf3c)

### Changed

- Relève et pipeline ouvrent leur nouveau pane dans le checkout de la carte (cwd explicite) (392cf3c)

### Fixed

- « Teach auto mode about your environment? » (dit `idle` par herdr) se lit `blocked`, et devient des boutons (« Not now ») (740e008)

## [0.262.1] - 2026-11-06

### Changed

- Tiroir Orchestrateur : « Lui demander de noter », « Repartir à neuf » et la Mémoire passent dans un menu ⋯ de l'en-tête ; la conversation prend toute la hauteur. (1e53981)
- Tiroir Orchestrateur : plus de lien « Autonomie » (il reste dans les réglages du projet). (1e53981)

## [0.262.0] - 2026-11-06

### Added

- Moteur herdr-core en lecture (`COLLIE_BOARD_MUX=hc`) : troupeau, statut OSC 7501, sortie et événements ; toute écriture répond « non supporté » (a6a5bba)
- `HC_TERMINAL_ID` relayé comme `x-collie-pane` (MCP, hook `since`, curls des prompts) quand `HERDR_PANE_ID` manque (a6a5bba)

## [0.261.2] - 2026-11-05

### Changed

- Bridge : interface `Mux` (`bridge/mux/`), herdr 0.9 derrière (`herdr09`), choisie par `COLLIE_BOARD_MUX` — aucun changement de comportement (83657e8)

## [0.261.1] - 2026-11-05

### Fixed

- Une carte Claude lancée sur un dépôt jamais ouvert dans Claude Code démarre : son worktree est pré-approuvé (l'écran de confiance propose désormais « No, exit ») (7d0841a)

## [0.261.0] - 2026-11-05

### Added

- Diff d'une carte : toucher des lignes, y attacher un commentaire, puis « Envoyer à l'agent » en un seul message (fichier, lignes, extrait, commentaire) (2d5eab4)
- Le lot de commentaires en cours survit à un retour arrière (gardé pour l'onglet) (2d5eab4)
- Pane : un repère sous l'en-tête compte les tâches de l'agent Claude et ses commandes en arrière-plan ; un tap ouvre la liste (5cf7e59)

## [0.260.0] - 2026-11-05

### Added

- Composer : un bouton Stop (Échap) à côté d'Envoyer pendant un tour de l'agent (ef815d3)
- Composer : un message envoyé pendant un tour de Claude reste affiché « En attente » avec « Envoyer maintenant » (ctrl+Entrée) (ef815d3)
- Composer : un collage de 5 lignes ou 300 caractères devient une pastille `[Collé #N]` modifiable, développée à l'envoi (ef815d3)

## [0.259.0] - 2026-11-05

### Added

- Mode lecture : le prompt auquel répond la réponse affichée reste épinglé en haut ; un tap y ramène (f198062)
- Réglages → Mises à jour : « Revenir à x.y.z » réinstalle la release précédente par l'action `update` et redémarre le bridge dessus (refusé à un pane d'agent) (b0eb0ad)

## [0.258.0] - 2026-11-05

### Added

- Vue lecture : un chemin cité par l'agent (`src/a.ts:42`) qui existe dans le dossier du pane s'ouvre en lecture seule à la bonne ligne ; image et Markdown en aperçu. (0922850)

## [0.257.0] - 2026-11-05

### Added

- Clés d'API, JWT, clés PEM, `Bearer …` et `password=` masqués (•) dans le terminal, le mode lecture, l'historique, les diffs et les push (8a42bbe)
- `COLLIE_BOARD_REDACT=off` coupe le masque (8a42bbe)

### Fixed

- Windows : `collie.log` horodate chaque lancement et chaque arrêt du bridge par le superviseur (5849f8d)

## [0.256.0] - 2026-11-05

### Added

- Icône de l'appli installée : une pastille compte les agents qui attendent (bloqués + finis pas encore ouverts), à chaque push et à l'ouverture (19e4e38)

## [0.255.0] - 2026-11-05

### Added

- Ouvrir un agent fini dans l'appli le marque vu : sa notification s'efface et il quitte les « finis » (66ecfe5)
- Sortie d'un pane en plein écran : pincer jusqu'à ×6, déplacer, double-tap, lignes jamais repliées (b77eb7e)

## [0.254.0] - 2026-11-05

### Added

- Mode lecture : un bandeau montre l'écran du terminal qui retient l'agent (confiance, MCP du dépôt…) avec Entrée, Échap, flèches, chiffres, Espace et « Voir le terminal » (103f84e)
- L'écran de confiance du dossier et celui d'un serveur MCP du dépôt (Claude Code 2.1.318, sans numéros) deviennent des boutons nommés (103f84e)

### Fixed

- « Enter to confirm » seul ne fait plus passer un écran pour celui de confiance (curseur /effort) (103f84e)

## [0.253.4] - 2026-11-04

### Fixed

- Une réponse de plus de 800 caractères à un panneau Claude part en un seul collage encadré (entière même sur un hôte macOS) (2f16b10)
- Le mode lecture n'affiche plus les balises `<pasted_content>` que Claude Code ajoute autour d'un collage (2f16b10)

## [0.253.3] - 2026-11-04

### Fixed

- Saisie d'un pane, de l'orchestrateur et du prompt de carte : correcteur du navigateur coupé — sur Android, toucher un mot souligné ne ferme plus le clavier (8f38cd6)

## [0.253.2] - 2026-11-04

### Fixed

- Copier marche aussi en HTTP simple : repli sur `execCommand("copy")` quand `navigator.clipboard` manque (bd11680)
- Lecture : le texte injecté par Claude (corps de skill, chemin d'image, avertissement) n'apparaît plus comme un message de l'opérateur (d698872)

## [0.253.1] - 2026-11-04

### Fixed

- Markdown : une liste numérotée coupée par une puce reprend à son numéro (« 3. »), plus à 1 (e9777d4)

## [0.253.0] - 2026-11-04

### Added

- Tiroir de l'orchestrateur : coller (Ctrl+V) ou joindre une image, son chemin rejoint le message (d3a642f)
- Coller ou choisir une image ouvre un aperçu : « Joindre » envoie l'original, « Retoucher » recadre et dessine stylo, cercle, flèche (PNG) (d3a642f)
- Vignette avec ✕ au-dessus de la saisie pour chaque image jointe (composer, orchestrateur, nouvelle carte), et indicateur pendant l'envoi (d3a642f)

## [0.252.1] - 2026-11-04

### Fixed

- Sécurité : une Origin loopback n'est acceptée en écriture que sur le port du bridge (ou listée dans `COLLIE_BOARD_ALLOWED_ORIGINS`) — une page locale ne peut plus taper dans un terminal (upstream b4d3b01) (2d6a5da)

## [0.252.0] - 2026-11-03

### Added

- Pairs : « Autoriser » par environnement et par pair — le droit de lancer, les conditions affichées avec leur état (77fb520)
- « Lancer sur » d'une carte : un pair joint sans environnement utilisable dit pourquoi (aucun environnement, origine, lancement non accordé) (77fb520)
- Un lancement depuis un pair pré-accepte la confiance Claude Code du worktree (77fb520)

### Changed

- Un lancement depuis un pair ne dépend plus de l'autonomie du dépôt : le droit accordé suffit (ADR 0051) (77fb520)

### Fixed

- Démarrage sur un pair : la requête n'est plus coupée à 10 s (502 alors que l'agent tournait) (77fb520)
- Démarrage sur un pair idempotent : un nouvel essai réutilise le worktree existant et garde l'agent qui y est (77fb520)
- node.toml modifié à la main est pris sans redémarrage (77fb520)

## [0.251.0] - 2026-11-03

### Added

- Windows : `herdr plugin install` marche nativement — `scripts/ctl.ts` sous Bun (build, start/stop/restart, uninstall, status, url, version, logs), sans Git Bash (f83cf62)
- Windows : le bridge tourne dans une tâche planifiée à l'ouverture de session (session de l'utilisateur, non élevée, jamais un service), qui le relance s'il meurt (f83cf62)

### Changed

- Les actions start/stop/restart/uninstall/status/url/version passent par `bun scripts/ctl.ts` sur toutes les plateformes ; sous Linux/macOS il délègue à `collie-board-ctl.sh` — `bun` doit être dans le PATH du serveur herdr (ADR 0050) (f83cf62)
- `.gitattributes` : tout le texte en LF quel que soit `core.autocrlf`, sauf les captures de panes (f83cf62)

## [0.250.0] - 2026-11-03

### Changed

- Page projet : un lot fini se replie sur une ligne, une phase à valider sur son en-tête (Valider et barre gardés) (8d17dd2)
- Page projet : le bandeau ne montre que les phases non finies ; les phases validées, les 3 plus récentes puis « Voir les N autres » (8d17dd2)
- Page projet : chaque ligne repliée garde une pastille de statut ; le repli choisi à la main est retenu sur l'appareil (8d17dd2)
- Page projet : un lien vers une étape (« ce qui t'attend », bandeau, `#step-…`) déplie ce qui la contient (8d17dd2)

## [0.249.0] - 2026-11-02

### Added

- Carte : section « Compte rendu » en haut — issue du travail, conclusion du lead, tours bilan → réponse, compte rendu de fin de session (c2d3507)
- Chaque bilan du worker est conservé sur la carte (`run.report`), un par tour, même après le nettoyage du worktree (c2d3507)
- Le bilan s'ouvre sur une ligne « Issue : codé | déjà présent | partiel | rien fait » (c2d3507)
- Diff vide d'une carte « déjà présent » : le dit au lieu de ressembler à un échec (c2d3507)

## [0.248.5] - 2026-11-02

### Changed

- Recette : boutons de verdict étiquetés (« Ça marche », « Ça ne marche pas », « Passer ») avec info-bulle qui dit leur effet (fa2f052)
- Recette : aide « Comment ça marche » repliable, liste pleine largeur, étapes et captures côte à côte sur grand écran (fa2f052)
- Recette : bord coloré par état, pastilles d'état par groupe, survol et focus visibles partout (fa2f052)
- Recette : fil conducteur par entrée (projet › phase › lot › carte · PR · livré il y a…) et regroupement « Par livraison » (fa2f052)
- `/api/recette` : chaque entrée porte `prUrl`, `runId`, `phaseId` et `project` (vue tous dépôts) (fa2f052)

### Fixed

- Recette : le filtre « Depuis ma dernière visite » disparaît — revenir sur la page ne masque plus rien (fa2f052)

## [0.248.4] - 2026-11-02

### Fixed

- Mode lecture et jauge opencode : lisent aussi la base opencode 1.x (`opencode-stable.db`), la plus récemment écrite du dossier de données (cde6c94)
- Mode lecture opencode : un opencode juste lancé n'affiche plus une ancienne conversation du même dossier (cde6c94)
- Deux opencode dans le même dépôt : chaque pane ne montre que la sienne, sinon rien (cde6c94)

## [0.248.3] - 2026-11-02

### Fixed

- Recette : une carte d'un lot « une PR pour le lot » n'est à tester qu'une fois la PR du lot mergée, datée de ce merge. (05aa033)

## [0.248.2] - 2026-10-29

### Fixed

- Orchestrateur : « Repartir à neuf » marche pendant un lot (herdr refusait de fermer le dernier pane du checkout principal) (4722a76)
- Orchestrateur : un échec de « Repartir à neuf » s'affiche avec sa raison dans le panneau (4722a76)

## [0.248.1] - 2026-10-29

### Changed

- Page projet (téléphone) : le bouton « Filtre » rejoint le « + » à côté du choix du dépôt, la bande de filtres disparaît et les filtres s'ouvrent dans une feuille (4cf0b30)

## [0.248.0] - 2026-10-29

### Added

- Réglages du projet : « Allers-retours avant de m'appeler » (1–15, défaut 5), réservé à l'opérateur, appliqué aux cartes en cours au tour suivant. (bb40c92)

### Changed

- Recette : une liste à une colonne qui se déplie sur place, étapes « Faire / Attendu » en entier (5894446)
- Recette : captures entières avec loupe, capture d'une étape à côté d'elle, lien texte vers la carte (5894446)
- Un arrêt sur la limite d'allers-retours dit où la changer. (bb40c92)

### Fixed

- Board sur mobile : les onglets tiennent sur une ligne (icône seule pour les onglets inactifs) (a54671a)

## [0.247.0] - 2026-10-29

### Added

- Board partagé : un lot porte `createdBy`/`createdPair` dérivés ; seul le pair créateur le lance, le reprend, le pilote et le pousse (ADR 0048 §7) (3636766)
- Fin de lot partagée : `finished_at` journalisé quand le coordinateur du créateur termine le lot — les autres pairs le voient terminé (3636766)
- UI : boutons « Lancer ce lot » / « Reprendre » grisés avec « Lot de X — seul son créateur… » ; « en cours chez X » sur le lot et la carte (3636766)
- Un agent (orchestrateur) est refusé (`403`) sur une carte assignée à un autre et sur le lot d'un autre (3636766)

## [0.246.1] - 2026-10-29

### Changed

- Le message de fin de lot demande à l'orchestrateur de tenir la recette des cartes mergées et de citer « N à tester » (cc36297)

## [0.246.0] - 2026-10-29

### Added

- Onglet Recette du projet : capacités livrées à tester, groupées par usage, captures en tête, étapes OK / KO / passer (01053b7)
- Un KO noté crée une carte de suite liée ; ce qui est validé quitte la vue par défaut, une étape validée se replie (01053b7)
- Compteur graphique à tester / OK / KO, période (dernière visite / toujours), filtres à tester / tout / à moi, recherche et galerie des captures (01053b7)
- Puce « N à tester » sur la page projet, qui ouvre l'onglet (01053b7)
- `GET /api/recette` renvoie les captures, l'assignée et masque un KO dont la carte de suite est livrée (01053b7)

## [0.245.0] - 2026-10-29

### Added

- Board partagé : lancer une carte (local, lot, « Lancer sur » un pair) pousse d'abord sa réservation `card.claimed` ; un seul pair gagne (ADR 0048 §7) (4075433)
- Carte prise par un autre pair : « Démarrer » grisé avec « Prise par X à HH:MM », et « Reprendre la main » confirmé (`POST /api/cards/<id>/claim`) (4075433)
- Hors ligne, seule une carte assignée à soi se lance sur un dépôt partagé (4075433)

## [0.244.0] - 2026-10-29

### Added

- Recette : une carte porte ses tests manuels (`manualChecks`, `capability`, `usageGroup`), écrits par PATCH (f158b8d)
- Verdict OK/KO/passé par étape, geste de l'opérateur refusé à un agent ; un KO noté peut ouvrir une carte de suite liée (f158b8d)
- `GET /api/recette` : les cartes livrées à tester, par usage, filtrable par date (f158b8d)
- Le worker écrit sa recette en fin de carte quand elle a un effet visible (f158b8d)

## [0.243.2] - 2026-10-28

### Changed

- Page projet (téléphone) : les filtres tiennent derrière un bouton « Filtre » (4beb9d3)

## [0.243.1] - 2026-10-28

### Changed

- En-tête Board/Projet/PR/Réglages : le choix du dépôt et le « + » tiennent sur une seule ligne, aussi sur téléphone (1d31715)

## [0.243.0] - 2026-10-28

### Added

- Board partagé : « par <nom> » et puce « à <nom> » sur la tuile et la page de carte (3385fc3)
- Éditeur de carte : choix de l'assignée parmi les identités connues du dépôt (3385fc3)
- Board et page projet : filtre « À moi » / « Tout le monde » (`?who=me`) (3385fc3)
- `GET /api/cards` et `/api/cards/:id` : `identities` par dépôt partagé (moi + identités connues) (3385fc3)

### Fixed

- Nettoyage : si herdr ne connaît plus le workspace de la carte, git supprime le worktree (au lieu d'échouer à vie) (7bf623c)
- Nettoyage : un worktree de carte dont le board a posé le travail (PR fusionnée ou lot) est enfin supprimé, même avec un commit postérieur (bilan, squash) (0c0b498)
- Un nettoyage refusé laisse une trace (`card.cleanup_refused`) au lieu de rester silencieux (0c0b498)

## [0.242.0] - 2026-10-28

### Added

- Carte : `createdBy` dérivé de l'identité git du pair qui crée (board partagé), hors de toute allowlist (ad93946)
- Carte : `assignee` (identité git, création et PATCH), partagé par le journal avec `createdBy` (ad93946)

## [0.241.3] - 2026-10-28

### Fixed

- Sélecteur d'environnement, carte distante et pairs : une réponse arrivée après le démontage n'écrit plus d'état (CI rouge sur `window is not defined`) (e1e4f2a)
- Carte lancée sur un pair : « Démarrer » n'est plus proposé tant que la session distante tourne (6522083)

## [0.241.2] - 2026-10-28

### Fixed

- Session distante d'une carte retrouvée même après plus de 100 événements (diff et fin de session ne la perdent plus) (7779a9e)

## [0.241.1] - 2026-10-28

### Fixed

- Bridge starts again on SQLite < 3.53: journal triggers no longer write to a schema-qualified table. (a9102bd)
- Lot arrêté : raison sans codes ANSI, réduite à la ligne d'erreur (le reste sous « Voir plus »), « Reprendre » toujours visible (1b4c713)
- Le bridge refuse (409) de changer `environment` d'une carte dont une session tourne, ici ou chez un pair. (05f4662)
- « Lancer sur » est grisé avec sa raison tant qu'une session tourne (éditeur et page carte). (05f4662)

## [0.241.0] - 2026-10-27

### Added

- Accueil : les agents des pairs dans la liste du troupeau, puce « sur <pair> », filtre par machine (21fc43a)
- Pair injoignable : une ligne grisée avec la raison, la liste locale intacte (21fc43a)
- Page pane d'un agent distant (`<paneId>@<pair>`) : lecture, réponse, touches et boutons natifs via `/api/herd` (21fc43a)
- Agent distant bloqué : l'alerte habituelle dans le slot du troupeau, rétractée quand il repart ou que le pair ne répond plus (21fc43a)

## [0.240.0] - 2026-10-27

### Added

- Un seul troupeau : `GET /api/herd` sert les agents des pairs pilotés (lus ≈ 5 s sur `engine.onUpdate`), un pair injoignable marqué `disconnected` seul (62dd886)
- `/api/herd/<pair>/pane/<paneId>` (+ `/reply`, `/keys`) relaie lecture, réponse et touches vers `/api/node/*` du pair, mêmes gardes que les routes locales (62dd886)

## [0.239.2] - 2026-10-27

### Changed

- Carte : sélecteur « Lancer sur » (« cette machine », puis « env · pair ») aussi dans l'éditeur ; pair injoignable grisé avec sa raison ; absent sans pair (d650d77)
- Tuile et en-tête de la carte : « sur <pair> » pour une carte lancée chez un pair (d650d77)

### Fixed

- Un toast affiché au-dessus d'un drawer ouvert est de nouveau cliquable, sans fermer le drawer (768592a)
- Diff d'une carte distante : un `.md` s'ouvre en patch, la lecture de fichier n'existant pas chez le pair (d650d77)

## [0.239.1] - 2026-10-27

### Fixed

- Board partagé : « Renvoyer mon journal » dans les réglages du projet repousse les lignes de ce pair après un force-push de `collie-board` (2a6199a)
- Board partagé : un historique réécrit sur le remote est signalé et retient les envois jusqu'au renvoi (2a6199a)

## [0.239.0] - 2026-10-27

### Added

- Carte : champ `environment` ({peer, name}, null = local) ; son lancement part sur le pair (`/api/node/launch`), jamais en local à la place (a419a05)
- Refus motivés et journalisés avec le pair : pair injoignable ou non appairé, environnement inconnu, autonomie coupée (a419a05)
- `GET /api/repos/environments?repo=` : les environnements des pairs dont le remote origin correspond au dépôt ; sélecteur « S'exécute sur » sur la carte (a419a05)
- Diff et fin de session d'une carte distante lus via le pair ; état de son pane lu à l'ouverture de la carte (`/api/cards/:id/remote`) (a419a05)
- `/api/node/environments` expose l'URL normalisée du remote origin de chaque environnement (jamais le chemin) (a419a05)

## [0.238.2] - 2026-10-27

### Added

- En-tête : sélecteur de machine (cette machine + pairs appairés, pastille joignable/injoignable testée à l’ouverture) qui ouvre le Collie du pair à son adresse (0b1d39a)

## [0.238.1] - 2026-10-26

### Added

- Onglet « Réglages » du board (/board/settings) : Autonomie, Partage par git et barrière du dépôt, toujours visibles, même sans carte (fdc99bb)

### Changed

- Autonomie et Partage par git ne sont plus des replis de la page projet ; le lien « Autonomie » mène au nouvel onglet (fdc99bb)

## [0.238.0] - 2026-10-26

### Added

- Réglages → Pairs → Environnements : déclarer (dépôt connu + agent, jamais un chemin tapé), renommer, retirer — `node.toml` réécrit et rechargé à chaud (fe873a9)
- « Tester la connexion » montre la version du pair, ses panes, ses environnements et l'identité sous laquelle il nous voit, ou une erreur lisible (injoignable, 401, 404) (fe873a9)

## [0.237.0] - 2026-10-26

### Added

- Réglages → Pairs : « Inviter un pair » (code à usage unique, 10 min, compte à rebours) et « Ajouter un pair » (URL + code, réciprocité proposée) — ADR 0049 (2dcaa8f)
- `POST /api/node/pair`, 404 hors invitation, brûlée au premier essai, comparaison en temps constant (2dcaa8f)
- Liste des pairs (identité Tailscale, date, révocation immédiate, test de connexion, oubli) ; routes `/api/peers/*` refusées à un `x-collie-pane` (2dcaa8f)

### Changed

- `node.toml` range les jetons hachés (`token_sha256`), lie le login Tailscale vu à l'appairage et borne le lancement par pair (`launch`) ; rechargé à l'écriture, sans redémarrage (2dcaa8f)
- `node.toml` et `peers.toml` sortent de la sauvegarde, dans les deux sens (2dcaa8f)

## [0.236.0] - 2026-10-26

### Added

- Partage du board d'un dépôt par git (ADR 0048 §1, §6) : interrupteur dans les réglages du projet, off par défaut, refusé à un pane agent (4db9db4)
- Activation : sauvegarde, fetch, import des entités (commit « import ») ou reconstruction depuis le journal existant (4db9db4)
- Désactivation : outbox et `journal_field` vidées, branche distante intacte ; avertissement avant réactivation (4db9db4)
- État du partage : à jour, N non envoyés, lecture seule, hors ligne ; branche existante signalée (4db9db4)

## [0.235.6] - 2026-10-26

### Added

- Synchro du board partagé (ADR 0048 §3, lot 3) : `bridge/journal-sync.ts` sur `engine.onUpdate`, sans minuteur — une opération git en vol par dépôt, fetch ≤ 60 s, envoi ≤ 10 s après une écriture, non-fast-forward refait au tick suivant (0ce0ba6)
- Dépôt en lecture seule pour ce pair après un refus de droits : les routes d'écriture de ses entités répondent 403 avec la raison (0ce0ba6)
- `GET /api/repos` : champ `sync` (non envoyés, lecture seule, hors ligne) pour les dépôts partagés (0ce0ba6)

## [0.235.5] - 2026-10-26

### Added

- Journal du board partagé (ADR 0048 §2/§3, lot 2) : envoi et réception par plomberie git dans `bridge/git.ts` — branche orpheline `collie-board`, ref locale `refs/collie-board/journal`, union par écrivain sans merge, refus typés (rejeté, droits, injoignable) — pas encore branché (e8179ab)

## [0.235.4] - 2026-10-26

### Added

- Journal du board partagé (ADR 0048 §2/§6, lot 1) : `journal_outbox` remplie par triggers dans la transaction de chaque écriture partageable d'un dépôt partagé, `journal_field`, application des événements entrants et `rebuild` — rien pour un dépôt non partagé, pas encore branché (b2f60a4)

## [0.235.3] - 2026-10-26

### Added

- Journal du board partagé (ADR 0048 §2, lot 1) : `pairId`, horloge HLC, format v1 d'une ligne et projection dernier écrivain par champ — module pur, pas encore branché (2e626b7)

### Fixed

- Un lot planifié dont toutes les cartes sont `done` se montre « terminé hors lot » : plus de « Lancer », l'autonomie ne le choisit plus, `POST /api/runs/<id>/launch` le refuse (409) et la fin de phase le compte comme fini (c1a7771)

## [0.235.2] - 2026-10-26

### Changed

- Mode lecture : gras orangé, titres et en-têtes de tableau violets, code inline bleu (tokens de thème, AA clair/sombre) (e2e396c)
- Blocs ```diff : lignes + en vert, - en rouge, @@ atténuées (e2e396c)

## [0.235.1] - 2026-10-26

### Fixed

- `since-hook.sh` revient en shim vers `since-hook.ts` : les hooks installés avant #170 ne cassent plus à chaque message (5a1ee5e)

## [0.235.0] - 2026-10-23

### Added

- Routes pair d'action `/api/node/reply`, `/keys`, `/launch`, `/diff`, `/end`, derrière le jeton de `node.toml`, chaque appel tracé avec le pair appelant (272b3f4)
- `launch` n'accepte qu'un environnement déclaré par le propriétaire, refuse tout chemin ou commande venu de l'appelant et tout dépôt dont l'autonomie est coupée ; passe par `launchAgent()` puis `promptAndConfirm()` (272b3f4)

## [0.234.0] - 2026-10-23

### Added

- Surface pair `/api/node/*` (snapshot, pane, environments) en lecture, derrière un jeton par pair déclaré dans `<stateDir>/node.toml` ; absente sans ce fichier (22b64d6)

## [0.233.2] - 2026-10-23

### Changed

- Hook « depuis » de l'orchestrateur en Bun (`since-hook.ts`, plus de `jq`) : remplacer `since-hook.sh` par `bun ~/.claude/skills/collie-board/since-hook.ts` dans `~/.claude/settings.json` (93a8ff3)

### Fixed

- Windows : la galerie lit les scratchpads sous `%TEMP%\claude`, la jauge d'usage trouve `claude.exe` (93a8ff3)

## [0.233.1] - 2026-10-23

### Fixed

- Windows : les chemins rendus par git (`C:/…`) sont normalisés en `C:\…` et comparés sans casse — un dépôt n'apparaît plus deux fois dans la liste, la garde de diff accepte les deux formes (ad854df)

## [0.233.0] - 2026-10-23

### Added

- Autonomie : réglage « Peut démarrer un lot quand rien ne tourne » (`startWhenIdle`, éteint par défaut) — l'orchestrateur peut lancer un lot planifié quand aucun lot du dépôt ne tourne, compté dans l'enchaînement et audité (ADR 0047) (5ec2840)

## [0.232.0] - 2026-10-22

### Added

- Réglages : mode « sans limite » pour les agents simultanés (∞ après 8, stocké 0) (98bc751)

## [0.231.1] - 2026-10-22

### Changed

- Panneau orchestrateur : les livrables quittent le fil pour un bouton « Livrables » (compte, point de nouveauté) qui ouvre la liste du projet dans une feuille (3cb2120)

## [0.231.0] - 2026-10-21

### Added

- Carte : section « Livrables » — vignettes vers la lightbox, Markdown/HTML/PDF dans le visualiseur, téléchargement pour le reste, suppression en deux taps (9b4c205)
- Page projet : repli « Livrables » (fermé par défaut) avec les rendus récents liés à leur carte (9b4c205)
- Panneau orchestrateur : les livrables publiés pendant la conversation s'affichent dans le fil (9b4c205)
- Facts du projet : `deliverables` par carte ; une suppression est journalisée (`deliverable.deleted`) (9b4c205)

## [0.230.0] - 2026-10-21

### Added

- Outil MCP `project_roadmap` (lecture seule) : roadmap md/steps tronquée, puis les cartes d'une phase avec statut, flow et lot (8a2cf72)

## [0.229.0] - 2026-10-21

### Added

- MCP : `publish_file` publie un fichier du disque de l'agent sur sa carte (carte du pane par défaut) (09dc1e1)
- MCP : `list_deliverables` (carte ou projet) et `read_deliverable` (texte en texte, image en image, le reste en métadonnées) (09dc1e1)
- Skill, prompt de l'orchestrateur et prompt de lancement d'une carte : quand et comment publier un livrable (09dc1e1)

## [0.228.0] - 2026-10-21

### Added

- Livrables par carte : un agent publie un fichier (`POST /api/cards/<id>/deliverables?name=…`), le bridge le garde dans son state dir, liste, sert et supprime — survit au merge et au ménage du worktree (ADR 0045) (7e86616)
- Page projet : « Supprimer la phase » sur une phase vide (ni carte ni lot), confirmée d'un second tap en place. (7ed866e)

### Changed

- `DELETE /api/phases/<id>` refuse une phase non vide (409 « phase is not empty »). (7ed866e)
- Le prompt de l'orchestrateur ne crée plus de phase de board pour le Cadrage : seulement l'item de roadmap. (7ed866e)

## [0.227.0] - 2026-10-21

### Added

- Boutons de l'orchestrateur actifs aussi sur son écran de pane (mode lecture, et rangée au-dessus du composer en mode terminal) — ADR 0044 (a353d16)

## [0.226.0] - 2026-10-21

### Changed

- Page projet : « Chiffres clés » revient en tête de page, au-dessus du lot en cours (toujours repliable, ouvert par défaut). (4c7bc0b)
- Toasts façon shadcn (Sonner) : un seul empilement compact en haut, sous l'en-tête — fini la barre pleine largeur en bas (cf15cde)
- Les toasts d'agent (bloqué/terminé) passent par le même empilement, avec un bouton « Ouvrir » vers le pane ou la carte (cf15cde)
- Plus de confirmation « Envoyé » à l'envoi d'un texte : le message envoyé s'affiche déjà ; les erreurs restent jusqu'à fermeture (cf15cde)

## [0.225.0] - 2026-10-21

### Added

- « Ajouter un projet » : chercher un dépôt connu ou saisir un chemin absolu l'ajoute aux listes de projets (persisté, `repo_pref.listed`, route `/api/repos/listed`) (e9981d0)
- « Retirer de la liste » sur un dépôt ajouté à la main, sans toucher à ses cartes (e9981d0)

### Changed

- Les sélecteurs de projet (onglets, barre latérale, tableau de bord) ne montrent plus que les dépôts avec cartes et ceux ajoutés à la main, plus tous les dépôts connus (e9981d0)

## [0.224.0] - 2026-10-21

### Added

- Réglage par dépôt « Intégration : PR | merge direct » (opérateur seul) : en direct, un lot merge chaque carte validée dans main du checkout, poussé s'il y a un remote — ADR 0043 (b5265b3)

## [0.223.8] - 2026-10-21

### Fixed

- « Fusionner » sur une carte dont la PR est ouverte fusionne la PR sur GitHub, plus jamais en local (8bee9c8)
- Fusion locale refusée si `origin` a des commits absents de la branche ou de la base ; la base est poussée, et un push refusé annule la fusion sans classer la carte (8bee9c8)
- La vue d'une carte porte `prUrl`, l'url de sa PR lue au journal (8bee9c8)

## [0.223.7] - 2026-10-21

### Changed

- Copilot : les cartes à relire sortent d'une seule requête SQL au lieu de trois par carte terminée, à chaque poll (8,4 ms → 1,1 ms sur la vraie base). (78d829a)
- Garde de review : ne lit plus que la colonne `review`, pas tout le board, à chaque poll. (78d829a)

### Fixed

- Un dépôt connu du bridge sans aucune carte se choisit dans le sélecteur de dépôt (onglets du tableau, barre latérale) et ouvre sa page projet (e28e4db)

## [0.223.6] - 2026-10-21

### Fixed

- Une seule ligne de statut, montée dans la racine : les erreurs de /board/project et /settings s'affichent sur place (052e012)
- Sur mobile, le statut reste au-dessus de la barre d'onglets et du composeur (celui de la carte passait dessous) (052e012)
- Une erreur ne réapparaît plus sur un autre écran après navigation (052e012)

## [0.223.5] - 2026-10-21

### Fixed

- Nouvelle carte : un échec garde la sheet ouverte avec la raison, un succès le confirme (08e6171)
- Réglages (agents max, suites, passation auto, notifications) : un enregistrement refusé le dit au lieu de revenir en silence (08e6171)
- Plus de message technique brut (glisser-déposer, envoi, panes, onglets, spaces, image, diff, restauration, ménage) ni de chaîne anglaise en dur (08e6171)
- Écran d'erreur : message traduit, détail technique replié (08e6171)
- Page projet : déplacer une carte, choisir modèle ou flow, écrire à l'orchestrateur confirment (08e6171)

## [0.223.4] - 2026-10-20

### Changed

- `conditionalJson` ne sérialise plus qu'une fois (ETag et corps), gzip réutilisé (d063071)
- `/api/cards` et `/api/project/facts` ne recalculent rien tant que ni la base ni les panes n'ont bougé (d063071)

## [0.223.3] - 2026-10-20

### Changed

- `/api/diag/routes` : les octets viennent de `content-length`, le corps des réponses n'est plus relu ni reconstruit (0afbe8f)

### Fixed

- Une session herdr injoignable recule ses tentatives (1,5 s, doublées jusqu'à 60 s) et reprend le rythme normal dès qu'elle répond. (bbbdc5b)
- Le rescan des sessions ne relit plus rien tant que les dossiers de sessions n'ont pas changé (mtime). (bbbdc5b)

## [0.223.2] - 2026-10-20

### Changed

- Historique d'un pane : 304 par ETag quand le transcript n'a pas bougé, sans relire ni reparser le fichier (c468b57)
- Poll rapide (1,5 s) seulement si le pane ouvert travaille ou bloque, ou sur la page projet d'un lot en cours ; 4 s sinon (c468b57)

## [0.223.1] - 2026-10-20

### Changed

- Pokes du flux d'événements herdr regroupés : au plus un poll moteur par seconde, plus un rattrapage en fin de fenêtre (4ff0bfa)
- `/api/diag/routes` mesure chaque abonné `engine.onUpdate` (`onUpdate <nom>`), le décodage du flux (`events stream`), les événements par type et les pokes (4ff0bfa)

## [0.223.0] - 2026-10-20

### Added

- `GET /api/diag/routes` : coût par route depuis le démarrage (appels, temps cumulé/max, octets, 304) et temps de la boucle `StateEngine.poll` (c6977d7)

## [0.222.3] - 2026-10-20

### Changed

- Nom de session Claude (`/rename`) : un pane n'est relu qu'à un changement de statut, plus à chaque poll (322ec47)

## [0.222.2] - 2026-10-20

### Fixed

- Sous-agents en cours : un sous-agent synchrone (sans résultat encore) est compté jusqu'à sa réponse. (1816d3c)

## [0.222.1] - 2026-10-20

### Changed

- Barre latérale : Projets en tête, puis Épinglés, puis Orchestrateurs (8e25e9f)

## [0.222.0] - 2026-10-20

### Changed

- La navigation reste présente partout : sidebar complète sur une session et un espace (desktop), barre d'onglets sur tous les écrans (mobile) (6e519df)
- Mobile : le composeur d'une session et les overlays se posent au-dessus de la barre d'onglets ; Troupeau allumé sur une session, Espaces sur un espace (6e519df)
- Desktop : la colonne des panes d'une session n'apparaît qu'à partir de `2xl`, pour garder la largeur du miroir (6e519df)

## [0.221.0] - 2026-10-20

### Added

- Épingler une session d'agent (tuile et en-tête du pane) : « Épinglées » sous les orchestrateurs dans la barre latérale, en tête de la liste sur mobile (bcfb8b2)
- Route `/api/board/pins` : épingles stockées côté bridge, par `agent_session`, partagées téléphone/PC ; une session disparue reste grisée avec son bouton pour la retirer (bcfb8b2)

## [0.220.0] - 2026-10-20

### Added

- Feuille « Ménage » depuis la liste des agents : panes à fermer groupés par raison (carte classée, agent terminé, au repos ≥ seuil, shell décoché), avec leur âge, fermés d'un geste confirmé (6f011b3)
- Routes `GET /api/tidy` et `POST /api/tidy/close` (refuse `x-collie-pane`, chaque fermeture auditée `pane.close`) (6f011b3)

## [0.219.0] - 2026-10-20

### Added

- « N sous-agents en cours » + leurs descriptions sur la tuile d'un agent Claude et sous l'en-tête du pane, lu dans son transcript (1603773)

## [0.218.0] - 2026-10-20

### Added

- Barre latérale : une section « Orchestrateurs » en tête des accès rapides, avec l'état et une pastille quand il t'attend (bcb54e4)
- Troupeau : un filtre « Orchestrateurs », et les orchestrateurs en tête de chaque groupe (bcb54e4)

## [0.217.0] - 2026-10-20

### Added

- Navigation : un écran déjà vu s'affiche tout de suite depuis sa dernière donnée, puis se relit en arrière-plan (5815865)
- Les liens vers un projet ou une carte commencent à charger dès le toucher ou le survol (5815865)

## [0.216.0] - 2026-10-20

### Changed

- Page projet : lot(s) en cours → ce qui t'attend → phase en cours, puis le reste ; hors phase, chiffres clés, roadmap et autonomie se replient, état retenu par appareil. (1455040)

## [0.215.0] - 2026-10-20

### Added

- Navigation : entrée « Projets » (mobile et bureau) qui rouvre le dernier projet consulté (986bb4c)
- Barre latérale bureau : accès rapides sur tous les écrans — projets avec lot en cours (n/m, pastille si bloqué) puis lots finis récemment, et ce qui t'attend (décisions de l'orchestrateur, agents bloqués) (986bb4c)
- Bridge : `GET /api/project/quick`, la lecture unique de ces accès rapides (986bb4c)
- Accueil : les tuiles projet mènent par le lot en cours (avancement mergées / total, bloquées), puis les lots terminés depuis moins de 24 h (0e89cb0)
- `GET /api/runs` : `finishedAt` (lu dans le journal `run.finished`), `done` et `blocked` par lot (0e89cb0)

### Changed

- Libellés de la navigation passés par le catalogue i18n (986bb4c)

## [0.214.0] - 2026-10-20

### Added

- Page projet : un bandeau par lot en cours sous l'en-tête — avancement (n/m mergées), état de chaque carte en direct, liens vers son pane et sa PR. (2c6facb)

## [0.213.4] - 2026-10-19

### Fixed

- Bridge : plus de JSON.parse de tout le transcript à chaque lecture (file d'attente mise en cache, jauge de contexte lue depuis la fin) — CPU au repos divisé (34dbca1)

## [0.213.3] - 2026-10-19

### Fixed

- Pipeline : un pas dû est réglé quand la carte passe done/archived ou démarre sans le reprendre (pipeline retiré) (d9089c7)
- Pipeline : la reprise d'un pas journalisé sans prompt (0.190.1–0.190.3) ne supprime plus le bilan du pas précédent (d9089c7)

## [0.213.2] - 2026-10-19

### Fixed

- Lot « une PR » : une carte déjà repliée dans le lot n'est plus mesurée vide contre la branche de lot — plus d'arrêt « no commit » ni de boucle working↔review « review refused » (1495886)
- Lot « une PR » : un check rouge où le worker ne trouve rien à corriger arrête le lot comme échec d'infra, et la PR du lot est fusionnée dès que le check repasse au vert (1495886)

## [0.213.1] - 2026-10-19

### Fixed

- Lot `integration: lot` à `maxParallel` > 1 : la branche de lot n'est coupée qu'une fois, depuis la base à jour d'origin — plus de carte arrêtée sur « already exists » (5a60605)
- Transcript : les heures et les jours passent par un formateur Intl créé une fois, plus un par tour à chaque poll (≈ 4 % du CPU de la page projet sur téléphone) (107b314)
- Les derniers textes en dur des écrans (nav, pane, questions, palette, cloche, icônes d'agent) passent par le catalogue (a54f01b)
- Un test refuse désormais tout texte d'interface écrit en dur dans un `.tsx` (a54f01b)

## [0.213.0] - 2026-10-19

### Added

- Un lot arrêté affiche sa raison et un bouton « Reprendre » (`POST /api/runs/<id>/resume`) (e535993)
- `GET /api/runs` : champ `halted` (raison de l'arrêt qui tient encore, `null` sinon) (e535993)

## [0.212.0] - 2026-10-19

### Added

- Alerte « copilot not answering » dans le créneau du troupeau après 3 revues expirées d'affilée, retirée dès qu'une revue aboutit (80723cc)

### Changed

- Un lot n'attend plus la revue d'un copilote en panne : la carte passe sans triage tant que la série d'échecs dure (80723cc)

## [0.211.0] - 2026-10-19

### Added

- `POST /api/runs/<id>/resume` : l'opérateur reprend un lot arrêté là où il s'est arrêté (un triage est redemandé, le worker n'est pas relancé) (0604eee)

### Fixed

- Réponse mal formée du lead (champ manquant, JSON invalide) : redemandée deux fois avec l'erreur avant d'arrêter le lot, en disant ce qui manque (0604eee)

## [0.210.2] - 2026-10-19

### Fixed

- Lead muet (modale, quota) : le run s'arrête sur « le lead ne répond pas », avec un lien vers son pane, au lieu de « check answer is not an object » (6ebf38d)

## [0.210.1] - 2026-10-19

### Fixed

- L'orchestrateur n'est plus réveillé par un merge encore en attente de GitHub (aucun check enregistré, checks en cours) : seulement sur un vrai refus (262c7c8)

## [0.210.0] - 2026-10-18

### Added

- `GET /api/orchestrator/since?since=<ts>` : ce qui a bougé dans le dépôt sans l'orchestrateur (gestes audités hors son pane, PR mergées ou fermées), pour son seul pane. (d6386b9)
- Hook Claude Code `UserPromptSubmit` (`skills/collie-board/since-hook.sh`) qui l'injecte au début de chaque tour, muet quand rien n'a bougé ; installation et consigne sans hook dans SKILL.md. (d6386b9)

### Changed

- L'audit des routes du board porte le pane appelant ; la suppression d'une carte, d'une phase ou d'un lot y garde son dépôt et son nom. (d6386b9)

## [0.209.1] - 2026-10-18

### Fixed

- The orchestrator's « Autonomie » link reaches the right repo's project page and scrolls to the block once it is rendered and the sheet is closed; if the block never shows up, an error says so. (120e67a)

## [0.209.0] - 2026-10-18

### Added

- L'orchestrateur est prévenu quand l'opérateur valide, scelle ou rouvre une phase, pour mettre roadmap et note à jour (317faa7)

## [0.208.0] - 2026-10-16

### Added

- Conversation de l'orchestrateur : un bloc ```collie-buttons devient des boutons dont l'action est un outil MCP (ou `say`), avec aperçu, confirmation si destructif et résultat en une phrase. (e0e8682)

### Changed

- Le catalogue des outils MCP vit dans `web/src/lib/board-tools.ts`, partagé par `bridge/mcp.ts` et le web. (e0e8682)

## [0.207.0] - 2026-10-16

### Added

- `POST /api/roadmap/decision` accepte un `cardId` : une question de l'orchestrateur rattachée à une carte. (02c59b1)
- Tuile, étape et écran carte : tag « L'orchestrateur attend ta décision » tant que la décision est `open` ; il ouvre la conversation de l'orchestrateur du projet. (02c59b1)

## [0.206.0] - 2026-10-15

### Added

- Carte d'un lot lancé : puce « Lot · <nom> » et étape du lot (en cours, relecture, merge) sur la tuile, l'étape projet et l'écran carte (24ef57c)
- Écran carte : bandeau « le lead s'en occupe » avec lien vers le lot et la PR du lot ; gestes d'intégration repliés derrière « Reprendre la main » (24ef57c)
- `/api/runs` et le détail carte exposent `finished` et `prUrl` ; `/api/project/facts` porte le lot actif d'une carte (24ef57c)

### Fixed

- « à fusionner à la main » ne s'affiche plus tant qu'un lot en cours va fusionner la carte (24ef57c)

## [0.205.0] - 2026-10-15

### Added

- Réglages › Système : carte « Serveur MCP » — commande `claude mcp add` avec le vrai chemin, copiable, variante en-tête d'appareil si configuré, liste des outils lecture / action (34bfb33)

## [0.204.0] - 2026-10-15

### Added

- MCP : outil `message_orchestrator` — parler à l'orchestrateur vivant d'un projet (« [vocal] … ») (2b978a2)

### Changed

- MCP : `notify` n'est plus proposé à un client sans pane (2b978a2)

## [0.203.0] - 2026-10-15

### Added

- Lot : réglage `integration: "lot"` — les cartes se replient dans une branche de lot et le lot ouvre UNE PR (une CI) ; `card` reste le défaut (4b4fe46)
- `PATCH /api/runs/<id>` et `POST /api/runs` posent `integration` ; `GET /api/cards/<id>/pr` d'une carte du lot renvoie la PR du lot (ADR 0041) (4b4fe46)

### Changed

- Le nettoyage supprime la branche d'une carte déjà contenue dans sa base même si la base n'est pas HEAD (4b4fe46)

## [0.202.0] - 2026-10-15

### Added

- MCP : outil `finish_card` (mode `pr`, `merge` ou `done`), les gestes de fin de l'écran carte, par la même route que leurs boutons (de82f84)

## [0.201.0] - 2026-10-14

### Added

- Pendant un lot lancé avec orchestrateur vivant, les alertes de ses cartes restent dans la cloche : le push revient à l'orchestrateur (réglage « Lots : laisser l'orchestrateur notifier », activé par défaut) (d65e463)
- `pushed` sur chaque entrée de `/api/notifications/log` (d65e463)

### Changed

- Le brief de l'orchestrateur : une notification de bilan en fin de lot, une question si une carte reste bloquée (d65e463)

## [0.200.1] - 2026-10-14

### Fixed

- Orchestrateur : « Lui demander de noter » / « Repartir à neuf » toujours accessibles, plus seulement à partir de 50 % de contexte (8dbd545)

## [0.200.0] - 2026-10-14

### Added

- Serveur MCP stdio (`bridge/mcp.ts`) : lecture du board, réponse à un agent, création de carte, lancement de lot ; `HERDR_PANE_ID` relayé en `x-collie-pane` (655a4c4)

## [0.199.1] - 2026-10-14

### Changed

- Accueil : les phases de tous les dépôts en une seule requête `/api/phases` au lieu d'une par dépôt (audit perf #11) (5bd16a6)
- Assets web précompressés en gzip au build et servis tels quels (JS 963 → 268 Ko) (3076e9d)

### Fixed

- Premier passage : la page ne se recharge plus quand le tout premier service worker s'installe (audit perf #10) (4d5d469)

## [0.199.0] - 2026-10-14

### Added

- `GET /api/orchestrator` renvoie `roadmapRevision` (4eee488)

### Changed

- Page projet : le poll ne relit plus roadmap, templates, flows ni mémoire ; roadmap et mémoire sont relues quand l'orchestrateur les modifie (audit perf #7) (4eee488)

## [0.198.1] - 2026-10-14

### Changed

- Page projet : ne lit que les facts de son dépôt (`/api/project/facts?repo=`), en GET conditionnel (304 quand rien ne bouge) (01d5d07)

## [0.198.0] - 2026-10-14

### Added

- Les liens Collie Board (`/card/…`, `/pane/…`) s'affichent en cartes vivantes dans la lecture (a36e0cf)
- Panneau de l'orchestrateur (desktop) redimensionnable à la souris, largeur mémorisée (a36e0cf)
- Skill : routes pour lire/répondre à un agent et lire les PR (a36e0cf)

### Changed

- Orchestrateur : liens directs au lieu d'ids, agit lui-même, prend l'initiative, ton de collègue (a36e0cf)
- Lecture : vos messages longs (collage, skill chargé) se replient sur 3 lignes (a36e0cf)

## [0.197.0] - 2026-10-14

### Added

- API : `GET /api/cards?view=summary`, la liste sans spec, critères ni dictée, et seulement les cartes done encore utiles à l'écran, avec les compteurs (livrées sur 7 jours, done par dépôt et par phase) ; la route sans paramètre est inchangée (1254ab5)

### Changed

- Accueil et Board lisent la vue résumée (236 → 26 Ko gzip sur 433 cartes) ; le Board charge la liste complète pour un filtre tag / auto / phase ou « Voir les n autres » (1254ab5)

## [0.196.0] - 2026-10-14

### Changed

- Accueil : le triage des agents s'affiche dès le snapshot ; KPI et projets sous squelette au démarrage à froid, erreur des cartes limitée à leurs blocs (3466e50)

## [0.195.5] - 2026-10-13

### Changed

- Page projet : les requêtes du dépôt partent avec les cartes et les facts, l’historique et la mémoire de l’orchestrateur ensemble (2 attentes au lieu de 4) (548c8be)
- Mobile : le tiroir Orchestrateur monte à 94  0e la hauteur, sans cadre dans le cadre (90d844e)

## [0.195.4] - 2026-10-13

### Changed

- Le Board a son propre loader (cartes, facts, phases, modèles) : plus de lots, roadmap, orchestrateur, flows, historique ni mémoire ; la page projet garde `projectLoader` (740806a)

## [0.195.3] - 2026-10-13

### Changed

- L'accueil ne charge plus `/api/project/facts` (ni au démarrage ni au poll) ; le board les garde (96f58ef)

## [0.195.2] - 2026-10-13

### Changed

- Mobile : la barre d'onglets reste visible sur la page d'une carte (Board allumé) (fc6bcf4)

## [0.195.1] - 2026-10-13

### Fixed

- Message de fin de lot : une carte dont la PR est mergée sur GitHub est classée mergée, même sans merge au journal (repli sur le journal si GitHub est injoignable) (f2146bf)

## [0.195.0] - 2026-10-13

### Changed

- Settings, galerie, historique, artefacts, pane, Spaces et cloche passent par le catalogue i18n (EN référence, FR traduction) (468223f)
- Langue par défaut : anglais (« Automatique » reste un choix explicite) (468223f)
- Cover de pause, bandeaux de connexion, splash, écran d'erreur, bannière de mise à jour, toasts et aria-labels partagés passent par le catalogue (`shell`) (468223f)
- Balises `<c>`/`<b>` dans les messages (`i18n/rich.tsx`) (468223f)

### Fixed

- Tests web : plus de faux timeouts sous charge — `maxWorkers: 4`, `testTimeout`/`hookTimeout` 30 s, `asyncUtilTimeout` 20 s (f929bc5)

## [0.194.0] - 2026-10-13

### Changed

- Carte en cours sur mobile : l'état live (pane, prompt, intégration) passe avant la spec (829e41d)

## [0.193.0] - 2026-10-13

### Changed

- Pane : s'ouvre en vue lecture (dernier message de l'agent) par défaut ; le terminal reste à un tap et le choix est mémorisé (9fbf7bf)

## [0.192.0] - 2026-10-13

### Changed

- Autonomie (ADR 0030) : réglage du projet, bloc de la page projet au lieu d'un `<details>` dans le chat de l'orchestrateur ; le panneau n'y garde qu'un lien (c16767f)

## [0.191.1] - 2026-10-13

### Changed

- Cibles tactiles à 44 px (icônes inchangées) : en-têtes pane et historique, `+` des strips d'onglets/espaces, `+` de l'aperçu des espaces (839efe0)
- Historique : images et artefacts regroupés dans un menu « ⋯ », compteur déplacé à côté du titre (plus de titre tronqué à 390 px) (839efe0)

## [0.191.0] - 2026-10-13

### Changed

- Historique : sortie d'outil de plus de 12 lignes repliée (« Voir tout »), dépliée par une recherche qui la trouve (80c574f)

### Fixed

- Historique : une sortie courte trouvée par la recherche n'affiche plus de « Voir moins » inerte (80c574f)

## [0.190.5] - 2026-10-13

### Changed

- Accueil : Idle · done replié à 4 lignes, Projets à 3 tuiles (+ « Voir les n autres »), 2 phases par tuile (+n). (2a0b129)
- Carte : liste de fichiers du diff repliée à 8 ; colonne Terminé du board repliée à 5. (2a0b129)
- Projet : critères d'acceptation et vision repliés (« Voir plus »). (2a0b129)
- Roadmap : journal des décisions en clair pour les ❓ et celles sans phase ; les autres derrière « Voir les n autres ». (2a0b129)

### Fixed

- Une carte dont l'agent a fini et reste idle (sans `done` vu) passe en review après 45 s (ADR 0037) (7d09558)

## [0.190.4] - 2026-10-12

### Fixed

- « PR & done » : une nouvelle PR ouverte par l'agent après un merge est suivie, la carte n'est plus classée « done » à tort (9cd1608)
- Pipeline : relancer une carte dont le passage au rôle suivant a échoué reprend ce rôle, plus le rôle 0 (9cd1608)
- Pipeline : un lancement raté ferme l'onglet qu'il avait ouvert (9cd1608)
- Verrou d'intégration : pris aussi par le `land` d'un run, le suivi « PR & done » et le nettoyage automatique (tenu : réessai au tick suivant / nettoyage sauté) (9cd1608)
- « PR & done » : tant que le verrou d'intégration est tenu, le suivi n'interroge plus GitHub (fini le `gh pr view` toutes les 1,5 s) (9cd1608)
- Route d'intégration : la carte est lue sous le verrou, plus avant (9cd1608)
- Connu, non migré : une carte démarrée avant #77 garde dans son type d'agent celui résolu par l'ancien code, que ses rôles suivants héritent — vider le type de la carte corrige (ADR 0026) (9cd1608)

## [0.190.3] - 2026-10-12

### Changed

- Gates run one at a time bridge-wide; a queued gate's timeout starts when it runs (ADR 0020 note). (ed1cd7c)
- Tests share one git-free env (`scripts/test-env.ts`) instead of four copies of the `GIT_DIR` strip. (ed1cd7c)
- `hasLanded` and `landedStat` read the same journal window as the run (`EVENT_WINDOW`, 200). (ed1cd7c)
- `listPrEvents` reads only each card's current PR, not the whole PR history, every tick. (ed1cd7c)

### Fixed

- An unknown i18n key shows the key instead of crashing the screen; session outcome labels are checked against the bridge's list. (ed1cd7c)

## [0.190.2] - 2026-10-12

### Fixed

- Pipeline : chaque rôle tourne avec son propre type d'agent ; le type résolu au démarrage n'est plus écrit sur la carte (ADR 0026) (f4b8fa8)
- Pipeline : un lancement raté ne compte plus le pas et ne laisse plus de session ouverte sur un pane shell (f4b8fa8)
- Intégration : un second geste (PR, merge…) sur une carte déjà en cours d'intégration répond 409 « déjà en cours » (f4b8fa8)
- Suivis du copilote : nés sur la base réelle de la carte relue, plus sur la branche du prédécesseur (f4b8fa8)
- PR ouverte par l'agent (`pr_updated` seul) : son merge est journalisé, la carte d'un lot est classée, ses dépendantes rebasées, « PR et terminé » la suit (4cfd32f)
- `pr_merged` n'est plus journalisé deux fois quand l'écran de carte voit le merge pendant celui du board (4cfd32f)
- Base par défaut : un `origin/HEAD` sur une branche `board/…` (préfixe configuré) retombe sur `main`/`master` (4cfd32f)
- `card.base_moved` n'est plus émis après un merge local ni après un discard (4cfd32f)

## [0.190.1] - 2026-10-12

### Changed

- Diff vide : plus de bouton « Base ref sur main » (f426290)
- Suppression du délai de 5 s avant re-vérification et de la lecture des workflows du dépôt (84bf0c5)

### Fixed

- Base d'une carte : une seule résolution (`baseOf`), la branche par défaut du dépôt, jamais la branche courante du checkout principal (f426290)
- Dépôt sans `origin/HEAD`, `main` ni `master` : pas de base devinée ni persistée (jamais une branche `board/…`), ses cartes sont sautées par le back-fill (f426290)
- Toute carte naît avec sa `baseRef` (copilot et cartes dépendantes comprises) ; les anciennes lignes à `NULL` sont remplies une fois au démarrage (f426290)
- Diff, revue, intégration, bilan et artefacts lisent la même base (f426290)
- Atterrissage d'une PR : mergeabilité `UNKNOWN` et rollup vide sur une PR de moins de 5 min sont une attente relue au tick suivant, plus un abandon (ADR 0036) (84bf0c5)
- Lot : une carte n'est classée que si sa PR est mergée ou son auto-merge armé ; un conflit va à l'agent, un autre refus arrête la carte (84bf0c5)
- « PR et terminé » : le suivi relit l'état de la PR avant de s'arrêter, une PR mergée à la main classe la carte (84bf0c5)
- Une PR mergée repointe les cartes dépendantes vers la base de la prédécesseure (84bf0c5)
- GitHub illisible (réseau, gh, limite de débit) : une attente, l'arrêt seulement après 5 essais de suite (84bf0c5)
- Rollup vide : la grâce de 5 min part du dernier push (`pr_updated`), plus seulement de la création de la PR (84bf0c5)
- Lot : une dépendante d'une carte classée sur auto-merge armé attend que la fusion soit vue avant de démarrer (84bf0c5)
- PR fermée puis rouverte et mergée sur GitHub : journalisée mergée, l'étape d'atterrissage ne tourne plus en rond (84bf0c5)
- Repointage d'une dépendante déjà démarrée : `card.base_moved` lui demande de merger la nouvelle base (84bf0c5)
- Suivi arrêté et dépendante en attente : GitHub relu de moins en moins souvent, au plus toutes les 30 min (84bf0c5)

## [0.190.0] - 2026-10-12

### Added

- Page carte : frise verticale de jalons dérivée du journal (démarrée, gate, lead, renvois repliés, review, PR ouverte/fusionnée, terminée) (4d8af16)
- Pastilles de jalons sur la tuile de carte et les étapes projet (`/api/project/facts` renvoie `milestoneEvents`) (4d8af16)

### Changed

- `/api/project/facts` : `repo` devient optionnel (sans lui, toutes les cartes) ; le board charge les facts avec ses cartes (4d8af16)

### Fixed

- Frise et pastilles : « Terminée » vient du passage de la carte à `done` ; jalons dérivés de tout le journal, non plafonné (4d8af16)

## [0.189.9] - 2026-10-12

### Fixed

- Lot : les cartes s'affichent dans l'ordre d'exécution (prédécesseure `dependsOn` avant sa dépendante) (773f515)

## [0.189.8] - 2026-10-12

### Changed

- Carte (#3, décision Q3) : « Reformuler » est retiré de l'en-tête (reste dans « Retravailler »), « Éditer » en icône seule et fil d'Ariane réduit à « Board » sous `sm` ; alerte doublon et « copilote occupé » avant les sous-tâches. (a500378)
- Journal : toute ligne longue se replie (« Voir plus »), les allers-retours working ↔ review consécutifs sont regroupés, « 30 sur N — tout voir », dates relatives dans la langue de l'interface. (a500378)
- Éditeur : champs à 16 px sur mobile, « Enregistrer » collant en bas de la feuille, filtre dans les sélecteurs « Fait partie de » / « Après ». (a500378)

### Fixed

- Journal : `card.reopened`, `card.cleaned_up`, `card.pr_opened`, `wrapup.requested`, `wrapup.collected` s'affichent en phrases ; détail de « Restaurer » sans indentation sous `sm`. (a500378)
- Diff : une erreur autre que 409 s'affiche au lieu de masquer la section. (a500378)
- PR : la date de « ouverte / fusionnée / fermée » suit la langue de l'interface ; `ago` en `short` (« il y a 3 j » au lieu de « -3 j »), partout. (a500378)

## [0.189.7] - 2026-10-12

### Changed

- Galerie : titre de groupe « projet · date », filtre par projet, un seul message vide. (d15fa8a)
- Artefacts : chemin tronqué par le début, lien « retour à la conversation » remonté. (d15fa8a)

## [0.189.6] - 2026-10-12

### Fixed

- Spaces : le compte n’est plus affiché deux fois (8cfb516)
- Space : un seul titre visible (8cfb516)

## [0.189.5] - 2026-10-12

### Changed

- Réglages : Langue passe dans Display ; le flux par défaut d'un repo quitte la carte Gate pour la carte Flux (select 40 px) (2feefd0)
- Réglages : Flux, Templates et Gate affichent « Chargement… » tant que le pont ne répond pas, au lieu de rien (2feefd0)

### Fixed

- Board : plus de débordement horizontal à 390 px — la puce dépôt (doublon du sélecteur des onglets) est supprimée. (d00aa4b)
- Board : le filtre phase a sa puce amovible ; une phase seule vide le board en « aucune carte dans la phase ». (d00aa4b)
- Tuile : phase + modèle sur une rangée, parent + origine sur une rangée. (d00aa4b)
- PRs : la zone de statut passe au-dessus de la barre de nav ; l'état vide nomme le dépôt sélectionné. (d00aa4b)

## [0.189.4] - 2026-10-12

### Fixed

- « PR et terminer » : le board suit la PR jusqu'à la fusion (gate et checks lus comme dans un lot) et ne classe la carte qu'une fois mergée ; le suivi reprend après un redémarrage (922daf1)

## [0.189.3] - 2026-10-12

### Changed

- Page projet : « À toi » passe en tête, étapes repliées au chargement (sauf « à toi »), KPI et chiffres de la prose masqués sur mobile, anneau réduit en ligne, filtres « à toi » d'abord et sur plusieurs lignes, textes ≥ 12 px, surtitre retiré (c0fb0a6)

### Fixed

- Geste PR/merge/resolve : délai client de 3 min (le hook pre-push dépassait 20 s) ; au timeout, « toujours en cours… » et la carte se relit au lieu d'un échec « signal timed out » (5635f79)
- Page projet : plus de défilement horizontal avec « Jalonner… », sélecteur de phase d'une étape tenu dans la carte, « 1 étape terminée », états vides avec action (c0fb0a6)
- Un push refusé remonte la fin de la sortie du hook (première ligne + 40 dernières), là où est l’erreur réelle (d29150d)

## [0.189.2] - 2026-10-12

### Fixed

- Une carte dont la prédécesseure est mergée part de la base à jour, plus de sa branche : sa PR ne re-embarque plus ses commits ni son fragment (d7e726f)

## [0.189.1] - 2026-10-12

### Fixed

- Accueil : plus de débordement horizontal à 390 px (grille à une colonne rétractable) (a1428a7)
- Accueil : le triage des agents passe avant les KPI de cartes ; KPI compacts sous le triage (a1428a7)
- Accueil : les KPI mènent au board filtré (`/board?status=…`), avec une puce pour retirer le filtre (a1428a7)
- Accueil : plus de doublons (compte de panes, « à relire », état vide) ; « Activité » devient « Dernières alertes » (a1428a7)
- Accueil : textes d'en-tête, groupes, états vides et bannière de mise à jour traduits (a1428a7)
- Accueil : un pane sans nom est titré par son espace ; `ctx %` ne se tronque plus (a1428a7)
- Accueil : ligne « PR ouvertes » masquée à 0, bannière de mise à jour remontée sous l'en-tête (a1428a7)

## [0.189.0] - 2026-10-12

### Added

- Composant `CollapsibleText` : replie un texte long au-delà de N lignes, « Voir plus / moins » accessible (5ad4529)

### Changed

- Spec, critères, bilan de l'agent, raison du lead, journal et détail d'une étape de roadmap : repliés au-delà de quelques lignes (Voir plus / moins) (5ad4529)

## [0.188.0] - 2026-10-12

### Added

- Composant `CollapsibleText` : replie un texte long au-delà de N lignes, « Voir plus / moins » accessible (2af35ab)

## [0.187.2] - 2026-10-12

### Fixed

- The untracked-files test no longer runs git on the real repository from the pre-push hook (it set `core.bare` and overwrote worktree indexes). (b7b82c8)

## [0.187.1] - 2026-10-12

### Fixed

- A git test no longer runs on the real repository when launched from a hook (it flipped `core.bare` and corrupted worktree indexes). (bd77c81)

## [0.187.0] - 2026-10-11

### Added

- Création de carte : choix du flux à côté du template (1f3dcf8)
- Page projet : flux par défaut du repo modifiable depuis la page, sans passer par les Settings (1f3dcf8)
- Bouton « Étape suivante : <rôle> » sur la carte lancée à la main : un tap confie la branche au rôle suivant de son flux (`POST /api/cards/:id/next-step`, ADR 0031) (1f3dcf8)

## [0.186.1] - 2026-10-11

### Fixed

- La review du copilote lisait un diff vide pour une carte sans base : le travail commité est maintenant comparé à la branche du checkout principal, et la base est enregistrée résolue au démarrage (7d5c6c8)
- Supprimer un template le retire des flux qui l'utilisaient (7d5c6c8)

## [0.186.0] - 2026-10-11

### Added

- Attribut `worker` sur un template (« écrit le code ») : implémenteur, correcteur et doc le sont ; un renvoi (CI rouge, gate rouge, correction du lead) va au worker le plus proche, plus au premier rôle (0c5ed17)

## [0.185.2] - 2026-10-11

### Changed

- Pipeline : la correction demandée par le lead après le relecteur retourne aussi à l'implémenteur, pas au relecteur (96bc49e)

## [0.185.1] - 2026-10-11

### Fixed

- Copilote et lead : la requête complète est écrite dans un fichier et le panneau ne reçoit qu'une ligne courte ; un long prompt collé était pris pour du texte non écrit par toi, sans réponse (revue bloquée 5 min par requête) (eb4d702)

## [0.185.0] - 2026-10-11

### Changed

- Pipeline : un gate rouge ou un CI rouge, une fois le relecteur passé, retourne au premier rôle (l'implémenteur) en session neuve, puis le relecteur revoit (2c4267e)

## [0.184.1] - 2026-10-11

### Fixed

- Écran d'une carte : plantage (« reading fr ») quand une session s'est terminée par un enchaînement de pipeline (41b8e88)

## [0.184.0] - 2026-10-11

### Changed

- Settings : quatre onglets (Display, Notifications, Agents, System) au lieu d'une seule longue page (ac86301)

### Fixed

- `/api/flows` était servi comme la page HTML : la route n'était pas dans la liste des routes du board (ebd8144)

## [0.183.0] - 2026-10-11

### Added

- Flux (pipelines nommés) : `agent_flow`, `/api/flows`, flux par carte, phase et repo (défaut) ; trois livrés : code, doc, exploration (ADR 0032) (742216d)

### Changed

- Le pipeline d'une carte ou d'une phase n'est plus une liste d'ids mais la référence d'un flux (`pipelineId`) (742216d)

## [0.182.0] - 2026-10-11

### Added

- Écran de phase : définir le pipeline de rôles (ajouter / retirer une étape) à côté du template par défaut (ADR 0031, étape 3) (591e937)

## [0.181.0] - 2026-10-11

### Added

- Dans un run, une carte enchaîne les rôles de son pipeline : chaque rôle suivant démarre en session fraîche sur la même branche, avec le rapport du précédent (ADR 0031, étape 2) (c481a32)

## [0.180.0] - 2026-10-11

### Added

- Pipeline d'une carte ou d'une phase : liste ordonnée de templates, stockée et résolue (ADR 0031, étape 1 ; l'enchaînement vient ensuite) (e1ebfbe)

## [0.179.0] - 2026-10-11

### Changed

- Dashboard projet : la roadmap est repliée par défaut, avec un lien « Aller à » vers la première phase non terminée (0189b25)
- Dashboard projet : KPI compacts sur une ligne, filtres sur une seule ligne, lots sans cadre imbriqué (0189b25)

## [0.178.0] - 2026-10-10

### Added

- Réglage par projet : l'orchestrateur peut lancer le lot planifié suivant à la fin d'un lot (défaut : off, ADR 0030) (7915a8a)
- Bornes par projet : lots enchaînés sans l'opérateur (1 à illimité, défaut 1) et arrêt sur gate/CI rouge (défaut on) (7915a8a)
- `PUT /api/orchestrator/autonomy` : réservé à l'opérateur (403 avec `x-collie-pane`) (7915a8a)

## [0.177.4] - 2026-10-10

### Fixed

- A card's new worktree gets `bun install` (root + web) before the agent starts; a failure is logged on the card, not blocking (b52a2b9)

## [0.177.3] - 2026-10-10

### Fixed

- The board no longer merges a PR whose checks are not registered yet when the repo has a `pull_request` workflow: an empty rollup waits. (2c44011)
- Open a PR pushes from the card's worktree, so the pre-push hook checks the branch, not a red local main (9b10b51)

## [0.177.2] - 2026-10-10

### Added

- `bun run check` : les vérifications de la CI (typecheck + tests, racine et web) en une commande, pour le gate (982751b)

## [0.177.1] - 2026-10-10

### Fixed

- Tests de landPr : le double gh passe son cwd (main de nouveau au vert) (dc8b25c)
- landPr : une PR `UNKNOWN` est re-vérifiée une fois (5 s) avant de renoncer au merge direct (8357703)

## [0.177.0] - 2026-10-10

### Changed

- Un check rouge renvoie le worker avec le nom du check et la fin de son log (compte dans MAX_ROUNDS) (a568920)

### Fixed

- Le board ne merge plus une PR dont un check GitHub est rouge ; en cours, il attend le tick suivant (ADR 0029) (a568920)

## [0.176.1] - 2026-10-10

### Fixed

- Une PR mergée par le board sort d'Open PRs sans tap Check (`card.pr_merged` journalisé par `landPr`) (47bff2d)
- project/facts : `pr.state = merged` et plus de « auto-merge refusé » pour cette PR (47bff2d)

## [0.176.0] - 2026-10-10

### Changed

- Le réveil de fin de lot demande à l'orchestrateur un bilan court (mergé, bloqué + raison par carte via `/api/project/facts`) et, en fin de phase, de proposer la validation et la destination des étapes ouvertes (c9182b2)

## [0.175.0] - 2026-10-10

### Added

- Le bridge prévient l'orchestrateur vivant en fin de lot et quand le lead rapporte une carte non mergée ou bloquée (ADR 0028) (b3ad4ac)

## [0.174.1] - 2026-10-10

### Fixed

- `POST /api/cards` sans `baseRef` prend la branche par défaut du dépôt (plus `null`, qui vidait le diff de review) ; le skill dit d'envoyer `baseRef` (d28f58a)

## [0.174.0] - 2026-10-10

### Added

- Un run mergé par le board lui-même (`gh pr merge`) quand l'auto-merge GitHub est refusé, seulement si le gate est vert et la PR sans conflit ; décision journalisée (`run.merge`) avec sa raison (920c153)

## [0.173.0] - 2026-10-10

### Added

- Le worker écrit un bilan (`.board/bilan.md`) en s'arrêtant ; le lead le reçoit et le juge avec le diff (10f3d0e)

### Fixed

- Diff vide + bilan « déjà livré » vérifiable dans main : terminé sans renvoi ; diff vide sans bilan : renvoi qui le réclame (journalisé `run.decision`) (10f3d0e)

## [0.172.3] - 2026-10-10

### Fixed

- Un run n'archive plus une carte de code dont la branche n'a aucun commit : `run.halted` vers l'opérateur, avec la raison du lead et la dernière réponse du worker (9011df3)

## [0.172.2] - 2026-10-10

### Added

- test: the backup fails the suite, naming the source, when a persisted table or writer module is not covered. (e0870b6)

## [0.172.1] - 2026-10-10

### Added

- pre-push refuses while a file is untracked (`scripts/check-untracked.sh`), listing its path; `.gitignore`d files are exempt. (a2fc47b)

## [0.172.0] - 2026-10-10

### Added

- Une carte qui arrive en revue sans rien sur sa branche (ni commit, ni fichier) repart en `working`, avec le motif (branche, base) au journal ; « travail non commité » et « rien fait » sont distingués ; les explorations et cartes sans branche passent (3a695c1)

## [0.171.0] - 2026-10-10

### Added

- Accueil : phrase de synthèse, anneau du troupeau (à toi / en cours / repos), 4 KPI du board (d663719)
- Accueil : une tuile par repo (progression par étape, lien vers le projet), PR ouvertes, fil d'activité (d663719)
- Quota en anneaux, un par provider (`/api/board/usage` renvoie `providers` ; Claude pour l'instant) (d663719)

### Changed

- La jauge de quota de l'accueil devient un anneau dans la colonne de droite (d663719)

## [0.170.2] - 2026-10-10

### Fixed

- Bottom sheets keep their height after the phone keyboard closes (Vaul repositioning only on iOS) (e12d10f)

## [0.170.1] - 2026-10-10

### Added

- Le skill `collie-board` est versionné dans le dépôt (`skills/collie-board/`), installé par `scripts/install-skill.sh` ; un test échoue quand une route est ajoutée sans être documentée (ou listée comme réservée à l'opérateur), ou documentée alors qu'elle n'existe plus (246efb0)

## [0.170.0] - 2026-10-10

### Added

- Vue projet : un bandeau compte les étapes terminées hors de toute phase validée et les valide d'un coup (« Valider tout ce qui est terminé… ») ; chaque ancienne dictée a son bouton « Valider cette phase », nommé d'après elle (dd0fb9c)

### Fixed

- Le bouton de validation n'existait que sur « Sans phase » et ne comptait pas les étapes rangées dans une dictée : un vieux projet ne pouvait pas être remis à zéro ; valider ne range plus la carte conteneur comme une étape (dd0fb9c)
- Une fois une phase validée, les autres dictées restent des sections au lieu de disparaître (dd0fb9c)

## [0.169.0] - 2026-10-10

### Added

- Template par défaut d'une phase (sélecteur sous l'objectif dans la vue projet), appliqué aux cartes qui n'ont pas le leur (ae32307)
- Pastille du template sur les tuiles du board et les étapes du projet (atténuée quand il est hérité de la phase), et le modèle réellement lancé dans la ligne Agent (ae32307)
- « Gérer les templates… » depuis le sélecteur d'une carte, de « Nouvelle carte » et d'une phase : la même feuille qu'en Settings, sans quitter l'écran (ae32307)

### Changed

- Exemples neutres (plus de référence à Overgate) dans le prompt de suggestion de barrière et les commentaires (ae32307)

## [0.168.0] - 2026-10-10

### Added

- Templates d'agent (ADR 0026) : un rôle = brief + agent + modèle, appliqué au démarrage d'une carte (celui de la carte, sinon de sa phase) ; cinq fournis (implémenteur, relecteur, doc, exploration, correctif), réinitialisables (9da0191)
- Créer un template dans l'app, avec le copilote qui rédige le brief à partir d'une description ; importer les `.claude/agents/*.md` d'un dépôt sur confirmation, jamais automatiquement (9da0191)
- Le modèle d'un template passe en option du CLI pour `claude` seulement (`model_flag` dans `agents.toml`) ; les autres agents l'ignorent et l'écran le dit (9da0191)
- Sélecteur de template sur la carte et dans « Nouvelle carte » ; `templateId` sur une carte et sur une phase ; le journal note le template utilisé (9da0191)

## [0.167.0] - 2026-10-10

### Added

- Jalons : valider une phase fige ses étapes terminées, déplace les ouvertes vers une autre phase et clôt l'item de roadmap lié ; réouvrable (9ae6ec7)
- « Valider les étapes terminées comme un jalon » pour un vieux projet sans phases (9ae6ec7)
- Vue projet : anneau, compteurs et pourcentage lisent le jalon en cours ; « N étapes livrées dans M phases validées » et section « Phases validées » (9ae6ec7)

### Changed

- Valider une phase est le geste de l'opérateur : refusé à tout header `x-collie-pane` (l'orchestrateur propose, ne valide pas) (9ae6ec7)

## [0.166.0] - 2026-10-10

### Added

- Board, Project et Open PRs sont trois vues d'une même chose : une rangée d'onglets commune, qui garde le dépôt choisi (f2fed3c)
- Multilingue (français / anglais) : dictionnaire typé, une entrée = les deux langues ; réglage « Langue » dans Settings (automatique = navigateur) (7ee12d7)
- Sélecteur de dépôt commun à Board, Projet et PR ouvertes : un seul filtre, mémorisé, qui garde la vue courante (7ee12d7)

### Changed

- La barre de navigation reste visible (Board allumé) sur Project et Open PRs (f2fed3c)
- « Retour » revient d'où l'on vient (carte ouverte depuis le projet → projet), au lieu d'un parent fixe (f2fed3c)
- Les boutons « Project » / « Open PRs » de l'en-tête du board laissent place à la rangée d'onglets (f2fed3c)
- Plateau, carte (page, éditeur, diff, journal), nouvelle carte, filtres et pastilles : toutes les chaînes passent par le dictionnaire fr/en (la langue se règle dans Settings) (4977cb3)
- Vue projet, PR ouvertes, feuilles « Run » et « Barrière », panneau orchestrateur : tous les textes passent par le dictionnaire fr/en (changent avec le réglage « Langue ») (976b2fb)

### Fixed

- Tiroir de l'orchestrateur : hauteur fixe (plus à moitié vide), conversation qui défile à l'intérieur et reste ancrée en bas, champ de saisie toujours visible (c4263b4)
- Le bouton pour rouvrir le chat passe dans l'en-tête de la page projet (le bouton flottant se cachait derrière la barre de navigation) (c4263b4)

## [0.165.1] - 2026-10-10

### Fixed

- `collie-board-ctl.sh` : un `BUN_INSTALL` vide ne fait plus tester `/bin/bun` ; le test « bun hors PATH » construit un PATH sans bun au lieu de supposer que `/usr/bin` n'en a pas (da58fbd)

## [0.165.0] - 2026-10-09

### Added

- Pastille de phase avec avancement sur les cartes, filtre `?phase=` dans la feuille Filter (074de90)
- Sélection « All in phase » et « Planifier un lot » dans la feuille de run (074de90)
- Feuille « Barrière » par dépôt (Réglages, et feuille « Run these » quand le dépôt n'en a pas) : saisie, enregistrer, retirer (e5fde1e)
- « Suggérer (copilot) » : propose la commande depuis les fichiers du dépôt (`POST /api/repos/gate/suggest`), sans jamais l'enregistrer ; sans shell, un script à créer si plusieurs étapes (e5fde1e)
- Feuille « Run these » : choix « cartes à la fois » (une seule, 2, 3, 4), affiché sur le lot dans la vue projet (78ba928)
- Ce que tu dis au worker est gardé au journal et donné au lead à sa prochaine question, qui ne le contredit plus (4233217)
- Auto-merge refusé par GitHub : histoire dans la cloche, ligne au journal de la carte, et explication sur l'écran « Open PRs » (4233217)
- Panneau « orchestrateur » dans la vue projet : un agent par dépôt, démarré sur ton tap, qui planifie phases, lots et roadmap sans jamais lancer (ADR 0021) (a250745)
- Phases, lots (runs planifiés) et roadmap par dépôt : tables `phase` et `roadmap`, `card.phase_id`, `run.phase_id/name/position/launched_at` (ADR 0021) (03f827d)
- Routes `/api/phases`, `/api/runs` (GET, PATCH, DELETE, `planned`), `POST /api/runs/:id/launch`, `/api/roadmap` (révision optimiste, export Markdown `format=md`) (03f827d)
- Vue projet : chaque étape montre ce que le journal sait — barrière, raison du lead, relecture, PR, renvois, durée — en sous-titre, pastilles et lignes « qui a fait quoi » (7cccb81)
- Vue projet : phases de la table, roadmap en tête (copie en Markdown), lots par phase avec « Lancer ce lot » derrière une confirmation qui liste les cartes, et choix de la phase d'une étape (808ec65)
- Vue projet `/board/project` : plan de route d'un dépôt calculé depuis ses cartes — anneau d'avancement, compteurs, encart « t'attend », rail de phases, filtres mémorisés, étapes dépliables (spec, critères, qui a la main) (7ad4eab)
- Barrière par dépôt : une commande de l'opérateur lancée sur chaque retour d'un worker avant le lead ; rouge, le worker est renvoyé sans solliciter le lead (ADR 0020) (c44058b)
- `POST /api/repos/gate` pour la définir, `gate` dans `GET /api/repos`, ligne `run.gate` dans le journal (c44058b)
- Roadmap documentaire : détail Markdown par phase, journal de décisions ✅ décidé / 🟡 piste / ❓ ouvert (`POST /api/roadmap/decision`), exports « détaillée » (`format=md`) et « étape par étape » (`format=steps`, rendue depuis phases, lots et cartes) (11079af)
- Orchestrateur : prompt de brainstorming (un thème à la fois, décisions écrites au fil de l'eau, phase « Cadrage »), note de mémoire par dépôt, jauge de contexte, alerte à 50 % et passage de main en deux taps (`/api/orchestrator/memory`, `/renew`) (11079af)
- Plafond de parallélisme par lot (`maxParallel`, 1 = séquentiel), fixé par l'orchestrateur à la planification (e1ca28b)

### Changed

- Plateau : plus de groupes ni de tuile conteneur, une carte = une tuile dans sa colonne sur tous les écrans ; chaque sous-tâche nomme sa dictée (ADR 0022) (074de90)
- Vue projet : un lot est un groupe qui contient ses cartes (rail à gauche), les autres sont sous « Not in a lot » (2e50991)
- Panneau orchestrateur : sa conversation s'affiche en mode lecture (tours du transcript) au lieu du miroir du terminal (5ca013b)
- Un lot planifié ne pilote rien tant qu'il n'est pas lancé ; une requête portant `x-collie-pane` ne peut pas lancer un run (403) (03f827d)

### Fixed

- `/api/phases`, `/api/roadmap` et `/api/runs/:id` n'étaient pas transmis au board par le serveur (ils répondaient la page HTML) (a250745)
- Panneau orchestrateur : Entrée (ou Ctrl/Super+Entrée) envoie le message, Maj+Entrée fait un retour à la ligne (5ca013b)
- Run : une carte sans `baseRef` se lisait contre `HEAD`, donc le travail commité paraissait vide au lead qui renvoyait le worker pour rien (e1ca28b)

## [0.164.0] - 2026-10-02

### Changed

- Pane list: a space's only pane folds into its header (agent, pane tag, ctx on a meta line) instead of a separate row with its own dot. (b1de1e4)
- Pane list: every pane is written one way, `[icon] agent · p1 · ctx`; no pane count beside a space. (b1de1e4)
- Pane list: a path that only repeats the space's name is hidden; shell-only spaces and idle/shell dots step back. (b1de1e4)
- Pane list: a settled pane says how long it has sat idle / done (`· 3h ago`). (b1de1e4)
- Pane list: spaces with no agent fold behind one "N without an agent" toggle at the bottom. (b1de1e4)
- Pane list: a repo space with worktrees keeps a solid rail down to them. (b1de1e4)
- Pane list: the tree rail stops exactly on the last dot or worktree elbow instead of running past it. (b1de1e4)

## [0.163.0] - 2026-09-30

### Added

- Note d'agent : `kind` (`note` → nouveau marqueur `Note`, `question`, `done`) et `persistent` ; toute note se retire une fois lue dans la cloche (ADR 0019) (1ae0b1c)

## [0.162.0] - 2026-09-30

### Changed

- `POST /api/board/notify` : un pane sans carte peut aussi notifier ; la note se retire au changement de statut du pane, à sa disparition, ou après 10 min (ADR 0019) (0436418)

## [0.161.0] - 2026-09-30

### Added

- `POST /api/board/notify` : un agent envoie une notification push à ses mots (`x-collie-pane`), retirée quand sa carte bouge (e3cb2d6)

## [0.160.0] - 2026-09-29

### Added

- Réglage « Agent status line » : masquer la ligne de statut de l'agent au-dessus du composer (par appareil) (097d830)
- Settings regroupés par catégorie : Display, Notifications, Agents, System (097d830)

### Changed

- Mode lecture : la Queue, le thinking, le résumé de compaction et chaque série d'appels d'outils sont repliés (dfbf809)

### Fixed

- Queue : un message déjà envoyé (ou un rapport de sous-agent) n'apparaît plus « en attente » pour toujours (dfbf809)

## [0.159.0] - 2026-09-25

### Added

- Notification `Needs you` quand un run s'arrête sur une carte (`run.halted`), retirée dès que l'opérateur la fait bouger (f69d254)
- Notification `Done` quand tous les membres d'un run sont déposés (`run.finished`), retirée dès qu'un membre bouge (f69d254)

## [0.158.0] - 2026-09-25

### Added

- Runs : `RunCoordinator` (`bridge/run.ts`) démarre les membres par slot et dans l'ordre, fait trancher le lead à chaque atterrissage, ouvre la PR puis classe la carte ; halte après 5 tours (c3b30f3)
- Journal de carte : `run.triaged` (verdict de la revue accepté ou non, avec la raison) ; un follow-up jeté est nommé (c3b30f3)

## [0.157.0] - 2026-09-25

### Added

- Runs (ADR 0017) : mode sélection sur un board scopé à un repo, feuille « Run » (ordre, parallélisme, plafond de fold-ins, agent du lead) (442e98d)
- `POST /api/runs` : enregistre le run et pose `run_id` sur les cartes choisies, sans rien démarrer (442e98d)
- Catégorie `explore` : déclarable à la création (`POST /api/cards`), seule catégorie possible hors copilote ; jamais d'`origin`/`originCardId` déclarés (cb778c3)
- Le prompt *check* du lead juge la conclusion et les cartes proposées d'une carte `explore`, pas le diff (cb778c3)
- Journal de carte : les entrées `run.*` affichent la décision du lead et sa raison, sur plusieurs lignes (71e3c9b)

## [0.156.0] - 2026-09-25

### Added

- `prForCard` accepte `autoMerge` : arme `gh pr merge --auto --squash` après l'ouverture ; un refus de GitHub est journalisé sur la carte sans faire échouer la PR (72b0077)
- Runs (ADR 0017) : table `run`, colonne `card.run_id`, kinds de journal `run.*` typés dans `db.ts` (b4daefb)
- `bridge/lead.ts` : le lead, second rôle sur la plomberie du copilote — prompts purs *check*, *triage*, *conflict re-check* et parse strict de leurs réponses (raison obligatoire) (4657d0e)

## [0.155.2] - 2026-09-25

### Fixed

- Les tests de `collie-board-ctl` n’héritent plus de la config du service : un push lancé par le bridge n’échoue plus au hook `pre-push` (50d4974)

## [0.155.1] - 2026-09-25

### Fixed

- Le push d’une carte (« Open a PR ») n’est plus tué au bout de 15 s pendant le hook `pre-push` : délai propre de 10 min (cab547e)

## [0.155.0] - 2026-09-25

### Fixed

- Revue du copilote : plus aucune carte sur diff vide ou verdict `complete`, le nettoyage de branche devient une action, les doublons re-titrés sont refusés et journalés (`copilot.review_filtered`) (f94310d)

## [0.154.0] - 2026-09-25

### Added

- Review : un suivi « commiter les fichiers non commités » devient une action `tiny` sur la carte relue, jamais une nouvelle carte. (39638ea)
- Carte : bouton « Demander le commit » (review + intégration) qui demande à l'agent de la carte de commiter (`git add -A` hors `.board/`, sans push). (39638ea)

## [0.153.0] - 2026-09-23

### Added

- Galerie : les documents Markdown/HTML du scratchpad (`/tmp/claude-<uid>/…/scratchpad/`) sont listés et lisibles depuis le téléphone — Markdown rendu, HTML frotté (règle partagée `bridge/scrub.ts`) et sandboxé, via le lecteur `DocViewer` commun aux deux surfaces. (b7dabed)
- Galerie : extraction du scrub HTML en `bridge/scrub.ts` et du lecteur de documents en `web/src/components/artifact-viewer.tsx`, partagés entre artefacts du worktree et galerie du scratchpad. (b7dabed)

### Fixed

- Artefacts de session : les dossiers de dépendances, build et caches (`node_modules/`, `dist/`, `coverage/`, `.venv/`, …) et le scratch `.board/` ne produisent plus de faux artefacts — ni via l'expansion des dossiers non commités, ni via les fichiers seulement lus/mentionnés. (b7dabed)

## [0.152.2] - 2026-09-22

### Fixed

- Accès aux artefacts en MODE MOBILE : l'entrée « Artifacts » est ajoutée au sheet « ⋯ » du pane (à côté d'Historique et Images) — le bouton de l'en-tête n'existait que sur la toolbar desktop (`lg`+), donc invisible sur téléphone. (52001ff)

## [0.152.1] - 2026-09-22

### Added

- Bouton « Session artifacts » dans l'en-tête du pane (modes terminal et lecture), pour les panes adossés à une carte — accès direct au lecteur d'artefacts du worktree depuis la session, sans passer par l'Historique. (d38f7fc)

### Fixed

- Artefacts de session : les fichiers d'un dossier non commité du worktree apparaissent enfin — `git status` réduit un dossier untracked à une entrée `?? docs/…/`, que la liste ignorait ; l'entrée est désormais élargie à ses fichiers servables (borné, toujours confiné). (c387490)
- Artefacts de session : une mention de chemin RELATIF mono-token à extension servable (`write {path: "docs/hero-recette/page.html"}`) devient un candidat, jointe à la racine du worktree — seuls les chemins absolus étaient reconnus. (c387490)

## [0.152.0] - 2026-09-22

### Added

- Lecteur d'artefacts : depuis l'Historique d'un pane, liste des images/HTML/Markdown écrits ou mentionnés par la session (racine = worktree de la carte, confinement realpath) — rendus en image, Markdown, ou HTML frotté et sandboxé (350a204)

## [0.151.2] - 2026-09-22

### Fixed

- Preview d'images absente en lecture sur les panes OpenCode : les images retournées inline par un outil (`{type:"file", uri:"data:image/…"}`) sont désormais rendues comme pour les transcripts Claude, avec leur taille bornée au même plafond. (a8b1b58)

## [0.151.1] - 2026-09-22

### Fixed

- Seules les sessions OpenCode racines sont candidates en dossier partagé : les sous-agents (sessions filles, même dossier) ne portent jamais un pane — la vue suivait sinon un fil mort à la fin du worker. (a33d969)

## [0.151.0] - 2026-09-22

### Added

- Vue lecture OpenCode en répertoire partagé : quand plusieurs sessions live se partagent un dossier, le pane est rattaché par le contenu de son miroir au lieu de rester sans transcript. (0768d27)

### Fixed

- « No transcript file was found » sur un pane OpenCode entouré de sessions sœurs : le refus par ambiguïté ne s'applique plus quand le miroir désigne un gagnant net ; l'égalité reste un refus. (0768d27)

## [0.150.0] - 2026-09-22

### Added

- Vue lecture (et Historique) pour les panes OpenCode : conversation lue depuis la session db (`session_message`), même rendu que les transcripts Claude. (949b56e)
- Raison `unsupported` sur l'historique de pane : un agent sans transcript lisible le dit au lieu d'affirmer que le pane n'a pas de session. (949b56e)

### Fixed

- La vue lecture d'un pane OpenCode répondait « This pane has no agent session » alors que l'agent tournait avec une conversation sur disque. (949b56e)
- Les opérations git du bridge ignoraient un `GIT_DIR` ambiant (exporté par les hooks git) au lieu du `cwd` demandé ; le runner et les fixtures de tests purgent désormais les variables de localisation. (949b56e)

## [0.149.0] - 2026-09-22

### Added

- Jauge de contexte par modèle : le dénominateur suit le modèle du pane (transcript `message.model` ou session OpenCode), table statique → models.dev → `COLLIE_BOARD_CTX_WINDOW` en repli. (346e47e)
- Jauge OpenCode : occupancy lue de la session db (`session_v2` + dernier message assistant), fenêtre via la même résolution. (346e47e)

## [0.148.0] - 2026-09-22

### Added

- Choix du harness par carte (Claude / Codex / Cursor / OpenCode) : à la création, dans l'éditeur et avant Start. (0129029)

## [0.147.0] - 2026-09-22

### Added

- Handoff automatique (Settings, off par défaut) : une session Claude inactive depuis ~4 min écrit sa note de handoff avant l'expiration du cache (5 min), stockée sur la session (04dda7d)
- Réglage par carte, au-dessus du réglage global : Default / Always / Never (04dda7d)
- Au retour sur le pane, une fois le cache expiré : « Repartir du handoff » (session fraîche sur la note) ou « Continuer ici » (04dda7d)

## [0.146.0] - 2026-09-18

### Added

- Carte classée dont la PR est devenue conflictuelle : « Reopen with an agent » restaure la branche depuis origin et relance un agent sur la résolution, « Update PR #N & done » pousse le résultat (ADR 0014) (cee4769)
- Écran « Open PRs » (bouton dans l'en-tête du board, lien dans la colonne Done) : les PR encore ouvertes, vérifiées à la demande — conflit, mergeable, ou GitHub qui calcule encore (9137a5e)

### Changed

- La version se coupe sur main, en CI, à partir des fragments de `changes/` ; une branche n'en coupe plus (ADR 0016) (4774e73)

### Fixed

- Unit `Restart=always` : le bridge revient même après un arrêt propre venu d'ailleurs (SIGTERM d'un agent, de herdr) (16ac103)

## [0.145.0] - 2026-09-15

### Changed

- Une nouvelle carte part de la base la plus complète : `main` local avancé en fast-forward quand origin/main est devant, gardé quand il est devant ; divergence → démarrage refusé avec les deux comptes (ADR 0015) (194f52a)

## [0.144.0] - 2026-09-15

### Added

- L'écran carte dit qu'une PR ouverte est en conflit avec sa base (`mergeable` = CONFLICTING), lien vers l'éditeur de conflits GitHub — même route, même cache (7eb4012)

## [0.143.0] - 2026-09-15

### Fixed

- « Open a PR & done » sur une branche en conflit avec origin/<base> ne pousse rien et laisse la carte ouverte ; le message nomme les fichiers (cdf8180)

### Added

- « Let the agent resolve it » après une PR fait merger origin/<base> (`via: pr` sur la route d'intégration) (cdf8180)

## [0.142.3] - 2026-09-15

### Fixed

- « Relancer la review » marche aussi sur une carte déjà mergée ou nettoyée : le merge et le nettoyage enregistrent le `--stat` final, que la review relit une fois la worktree partie (aad32c3)

## [0.142.2] - 2026-09-15

### Fixed

- Une capture Claude in Chrome s'affiche sous son appel d'outil dans l'historique, au lieu du seul texte « Successfully captured screenshot » (7919603)

## [0.142.1] - 2026-09-15

### Fixed

- En desktop, les repos et tags du panneau « Filter » passent à la ligne au lieu d'être rognés par le bord (caf6f80)

## [0.142.0] - 2026-09-08

### Added

- Un bouton « Relancer la review » sur la carte : le copilote rejuge sur le diff actuel de la branche, donc un `partial` corrigé depuis n'affiche plus le verdict du premier passage (396e9b0)

### Changed

- Les reviews d'une carte s'affichent de la plus récente à la plus ancienne (396e9b0)

### Fixed

- La review est refusée quand la carte n'a plus de worktree, au lieu de rendre un verdict sur `(no worktree for this card)`
- Une review relancée ne refile plus les follow-ups déjà créés par la précédente
- `listReviews` départage deux reviews de la même milliseconde, pour que la plus récente reste en tête

## [0.141.1] - 2026-09-08

### Fixed

- Une note de wrapup posée sur un checkout vide n'est plus collectée tout de suite : la revue copilote ne part plus sur `(no changes)` quand l'agent écrit son rapport avant de commiter (2a541a3)

## [0.141.0] - 2026-09-08

### Changed

- La page « spaces » rend le même `<SpacePaneTree>` que la colonne desktop et la feuille de bascule : space → sa branche en style secondaire → ses panes sur le filet, au lieu d'un carton par space avec ses onglets en pastilles (2be764e)
- Un worktree de carte est rattaché au space du repo dont il a été coupé au lieu de flotter à la racine — les trois listes d'un coup, elles partagent le corps ; un worktree dont le repo n'est pas ouvert reste à la racine (2be764e)
- Le tri d'un space suit le pire statut de tout son sous-arbre ; les compteurs restent par space (2be764e)
- `groupPanesBySpace()` accepte la liste des spaces (un space sans pane est listé sur la page « spaces », pas dans la feuille de bascule) ; `StatusDot` accepte un `style` (2be764e)

## [0.140.0] - 2026-09-08

### Changed

- La liste latérale de panes (colonne desktop et feuille de bascule) est groupée par SPACE au lieu du triage : un en-tête par space, sa branche (ou son chemin, faute de carte) juste dessous, ses panes rattachés par un filet vertical sur lequel se pose la pastille d'état de chaque ligne ; les spaces sont triés au pire statut d'abord et l'en-tête porte le compte de bloqués (1edd875)
- Les deux listes de panes ne sont plus qu'un composant, `<SpacePaneTree>` — elles avaient deux copies de la ligne (1edd875)
- `StatusDot` prend sa taille de son wrapper ; la 2ᵉ ligne d'un pane n'affiche son onglet que si son space en couvre plusieurs (1edd875)

## [0.139.0] - 2026-09-07

### Added

- Un agent dont l'intégration herdr rapporte sa session par CHEMIN (`agent_session.kind === "path"`, l'autre moitié de l'énumération herdr) a son historique de pane : le chemin est porté par `AgentView` et servi par `pageAt()`, après le même confinement realpath que le reste de `transcript.ts` — c'est le cas de Codex, dont les rollouts sont rangés par date et que le repli par cwd ne pouvait pas trouver (55089e4)

## [0.138.0] - 2026-09-07

### Added
- `[agent.cursor]` in `adapters/agents.toml` and a 34-entry `CURSOR` command catalog — the command button no longer hides itself on a Cursor pane (26a78bb).
- Cursor brand mark in `AGENT_BRANDS`, replacing the "CU" initials tile (26a78bb).

### Fixed
- Codex's context reset is `/new`, not nothing — the copilot running on Codex never reset before (26a78bb).
- `CODEX` catalog re-verified against `codex-rs/tui/src/slash_command.rs`: `/fast` dropped, `/agent` → `/agents`, `/subagents` and ten lost entries restored (26a78bb).

## [0.137.2] - 2026-09-01

### Fixed

- Deux suggestions de même titre sur une carte : leurs boutons « Finish it now » s'allumaient ensemble — l'état d'envoi est keyé sur la review, comme côté bridge (5abd34a)

## [0.137.1] - 2026-09-01

### Fixed

- « Finish it instead » sur une carte promue puis renommée : la carte partait, l'action ne s'envoyait pas — `to-action` répond maintenant le titre sous lequel il l'a posée (8399fb2)

## [0.137.0] - 2026-09-01

### Changed

- Le compte rendu du copilote se lit comme un rapport : `### Done` / `### Missing`, puces, chemins en code inline, bloc clôturé pour citer verbatim — le rendu Markdown existait déjà, le prompt demandait « un paragraphe » (058616c)
- Le verdict du compte rendu passe en pastille colorée : vert `complete`, ambre `partial`, rouge `drift`, gris pour tout autre mot (058616c)
- Écartés dans [ADR 0012](./.adr/0012-the-review-is-markdown-the-app-already-renders.md) : HTML, schémas Mermaid, coloration syntaxique (058616c)

## [0.136.1] - 2026-09-01

### Fixed

- Un prompt long part tout seul : au-delà d'environ mille caractères Claude Code remplace le brouillon par `[Pasted text #3]`, le garde d'envoi n'y retrouvait plus son texte et gardait la touche de validation — le message attendait dans le pane qu'on vienne appuyer sur Entrée (eee02eb)
- Un brouillon multi-ligne ne bloque plus non plus : la boîte grandit d'une ligne par ligne du texte, `MAX_DRAFT_LINES` passe de 12 à 64 (eee02eb)

## [0.136.0] - 2026-09-01

### Added

- Un chip « Prompt » dans l'en-tête d'une carte copie `/collie-board card <id>` — la ligne se colle telle quelle dans un agent, sans relever l'id à la main (833ca98)

## [0.135.0] - 2026-09-01

### Added

- « Finish it instead » sur une suggestion promue en carte : la carte repart en action et l'agent encore présent la fait, en un geste (06d596b)
- Bouton « Convertir en action » sous Start, à découvert plutôt que dans le « ⋯ » (06d596b)

### Changed

- Les deux entrées à découvert ne s'affichent que sur une carte `backlog`/`ready` et demandent deux taps ; le « ⋯ » reste sans condition (06d596b)
- `POST /api/cards/:id/to-action` renvoie le `reviewId` de l'action posée (06d596b)

## [0.134.0] - 2026-09-01

### Added

- Une carte peut être convertie en action sur une autre : son spec devient la ligne « Finish it now » de la carte visée, et la carte disparaît du board (a9f02f6)
- Deux entrées — le « ⋯ » d'une sous-tâche vise le conteneur ouvert, le « ⋯ » d'une carte vise son conteneur ou la carte contre laquelle le copilot l'a classée (a9f02f6)

## [0.133.4] - 2026-09-01

### Fixed

- Le corps du digest se borne : trois sujets puis `+N`, chacun coupé à 32 caractères — une carte au titre bavard ne pousse plus les autres hors de l'écran verrouillé (9aed66f)
- Un sujet vide (pas de carte, `cwd` illisible) sort de la liste au lieu d'y laisser un ` ·  · ` ; le titre le compte toujours (9aed66f)

## [0.133.3] - 2026-09-01

### Changed

- Le nom `/rename` d'un pane sort de l'alerte et de l'entrée de cloche : aucune surface de notification ne le lisait depuis N9 (4f16ece)
- `bridge/types.ts` perd sa copie de `paneDisplayName` — le bridge ne nomme plus aucun pane ; celle du web, elle, sert onze écrans (4f16ece)
- Le correctif d'ordre de N8 (cache `sessionName` appliqué dans `toView`) est retiré avec son test : l'alerte en était le seul lecteur (4f16ece)

## [0.133.2] - 2026-09-01

### Fixed

- Android : la barre de statut n'est plus noir sur noir — `theme-color` ne suit plus le thème, il colle au `theme_color` du manifeste (le seul que la WebAPK peint), donc les icônes système restent claires en thème clair comme en thème sombre (47d0a5f)

## [0.133.1] - 2026-08-31

### Changed

- The mirror's wrap default follows the viewport live instead of reading `window.innerWidth` once at mount — same 640px threshold, one `useMediaQuery` (cef9a92)

### Fixed

- Settings: the page scrollbar is at the window's edge again, not 700px in from it (19d2dc4)
- Space: the build stamp is no longer printed twice on a desktop screen (19d2dc4)
- Home: no more 96px of tab-bar clearance above `lg`, where there is no tab bar (19d2dc4)
- The space strip wraps above `lg`, so a dozen spaces no longer push the + off the right edge (19d2dc4)

## [0.133.0] - 2026-08-31

### Added

- Une carte passée en `review` sans qu'un pane l'y ait mise notifie enfin — statut posé à la main, review relancée : même marqueur `Review` et même tap vers la carte que N4, autre déclencheur (d3e052f)

### Changed

- Une alerte du board porte désormais son propre statut au lieu d'être toujours `stalled`, ce qui décide de son marqueur et de la préférence qui la gouverne (d3e052f)
- La raison qu'estampe `reconcile()` est nommée (`paneReason()` / `DERIVED_REASON`) : c'est elle qui dit qu'un pane a déjà signalé le fait, et l'écrivain comme le lecteur la lisent au même endroit (d3e052f)
- Une carte que son pane fait atterrir en `review`, et le conteneur qui en dérive sa colonne, ne notifient toujours qu'une fois (d3e052f)

## [0.132.0] - 2026-08-31

### Added

- A card whose predecessor just finished says so — marker `Ready`, its own preference, off by default (4722927)

## [0.131.1] - 2026-08-28

### Fixed

- Joindre une capture à une nouvelle carte est un bouton, plus seulement un collage — la feuille est utilisée depuis le téléphone, où coller une image n'existe pas (fcb29ba)

## [0.131.0] - 2026-08-28

### Added

- Une carte orpheline notifie le téléphone : son pane a disparu du snapshot, aucun pane ne pouvait le dire, et l'alerte se rétracte dès que la carte quitte `orphaned` (17e978d)
- Un handoff échoué ou expiré notifie aussi — le seul échec du board que rien ne signalait : il tourne sur le poll, donc sans réponse HTTP où échouer (17e978d)
- Un marqueur `Stalled` et sa ligne de digest, en deuxième position derrière `Needs you` ; un seul interrupteur « Board alerts » pour toute la famille, activé par défaut (17e978d)

### Changed

- Le coordinateur de notifications ne présume plus qu'une alerte est un pane : clé opaque, `arm`/`retract` publics, `paneId` optionnel et lu sur l'alerte au lieu de la clé (17e978d)
- Le vocabulaire du digest est tranché par écrit avant l'implémentation (NOTIFY_AUDIT.md §6.4) : un état neuf pour les deux faits, pas un par événement, pas de rangement sous « question » (17e978d)
- Un herdr redémarré orpheline tout le board en un tick : une seule notification sur l'appareil, « 4 stalled », mais un message par carte pour y arriver — plafond connu, noté à `emit()` (17e978d)

### Fixed

- N'importe quelle préférence de notification est de nouveau écrivable : la liste blanche de `/api/notifications/prefs` en portait sa propre copie, donc une bascule ajoutée ailleurs postait dans le vide et revenait à sa position (17e978d)
- La mise à jour silencieuse du copilot ne renvoie plus le tap sur le terminal fini : elle re-tamponne le `cardId` que le premier push portait (17e978d)
- Le copilot ne dépense plus un tour d'agent pour une alerte déjà noyée dans un digest : la vérification se fait avant la demande, plus seulement après la réponse (17e978d)

## [0.130.0] - 2026-08-28

### Added

- A card an agent files mid-turn is marked `agent` on the tile — from the `x-collie-pane` header it sends — and links back to the card its session is working in; that card's journal records `card.filed`. ADR 0010 (f6ad7ff)

### Changed

- Board filter → Source now keeps everything filed without anyone asking, the copilot's and an agent's alike; the query key follows its meaning: `?origin=copilot` → `?origin=auto` (f6ad7ff)

## [0.129.0] - 2026-08-28

### Added

- La cloche raconte ce que le board a fait pendant votre absence : la review du copilot avec son verdict, un nettoyage automatique refusé, une demande copilot échouée — le journal des cartes tailé sur le poll existant, un curseur en mémoire, donc un redémarrage ne rejoue rien (aeec4a1)
- Le tap sur une de ces entrées ouvre la carte : elle ne vient d'aucun pane, et cette absence est la décision de routage (aeec4a1)

## [0.128.0] - 2026-08-28

### Added

- Une suggestion de review dont tout le travail tient en une édition n'est plus classée en carte : elle reste sur la review, et l'écran de la carte relue propose « Finish it now » — son spec part à l'agent de cette carte, encore à son prompt dans la bonne worktree (a457e26, e41aaaf)
- Le critère « trop petite pour une carte » est écrit une fois (`isTinyFollowUp`) : une édition dans un fichier nommé, rien à écrire de plus, rien à vérifier — et seules les catégories `docs` et `chore` peuvent y prétendre (a457e26)
- Faute d'agent, la ligne affiche le spec en entier : rien n'ayant été classé, c'est le seul endroit où la note existe encore (e41aaaf)

## [0.127.1] - 2026-08-28

### Fixed

- Une carte classée alors que son agent était déjà mort le dit, au-dessus du bouton qui nettoie son worktree — la demande de rapport qui ne part jamais sautait aussi le cleanup automatique, sans un mot (e521595)
- `agent_not_found` ne remonte plus brut au téléphone sur un resolve, un handoff ou un prompt de suivi — même réponse que pour une session déjà close : relancer la carte (e521595)

## [0.127.0] - 2026-08-27

### Added

- Coller une capture dans le champ d'une nouvelle carte la téléverse et insère son chemin dans le texte — le collage des sessions extrait en `useImageUpload`, une seule mécanique pour les deux (4ceb4ca)

## [0.126.2] - 2026-08-27

### Fixed

- A filed card keeps its "View PR #N" button after the auto-cleanup deletes its branch — the url was always in the journal, only the section that showed it went away with `integration: null` (81039ed)

## [0.126.1] - 2026-08-27

### Fixed

- `sessionName` is applied in `toView`, before the transition loop, so an alert carries the `/rename` name the cache knew at the previous poll — NOTIFY_AUDIT.md §2.6 (b6bd633)

## [0.126.0] - 2026-08-26

### Changed

- Multi-agent digest counts BY STATE instead of by agent: `1 question, 2 to review` replaces `3 agents done`, reading the same marker a single alert's title does — NOTIFY_AUDIT.md §3.5 (b9603b1)

## [0.125.0] - 2026-08-26

### Changed

- A pane finishing on a card that landed in `review` notifies about the CARD: marker `Review`, and the tap opens the card on all three surfaces instead of the finished terminal (c1ad562)

## [0.124.0] - 2026-08-26

### Changed
- The toast and the bell now say what the push says — `<Needs you|Done> · <card, else repo>` over `<session> · <repo> · <what happened>`; one composition, mirrored byte for byte across the bridge/web boundary and diffed by a test so it cannot drift (e79fe29)
- Multi-agent digest lists the subjects, deduplicated, instead of `claude, claude, claude` (e79fe29)

### Removed
- `notifyVerb`/`notifyWhere`/`notifyWhat` — the shared sentence replaces the shared words (e79fe29)

## [0.123.0] - 2026-08-26

### Changed
- The first push now carries its body: the free subtitle tiers are awaited (bounded at 1.5s) before the alert renders, so a sleeping phone gets one complete, buzzing message instead of a silent update it can never see — NOTIFY_AUDIT.md §N10 (3b1ecb7)
- Only the copilot still fires a second, silent update; off by default, so the default configuration sends exactly one message per alert (3b1ecb7)

## [0.122.0] - 2026-08-26

### Added
- A `done` notification with no transcript line to show now carries its diff instead: `3 files, +180 -12` (99d6d20)

### Changed
- The push body follows one cascade — copilot sentence → agent's last line → diff stat → nothing — and the stat is fetched whenever something would use it, not only when the copilot is on (99d6d20)
- A card with no worktree no longer spends a copilot turn rephrasing "no branch for this card" (99d6d20)

## [0.121.0] - 2026-08-26

### Changed
- Push notifications say which work, not which agent: title `<Needs you|Done> · <card, else repo>`, body `<repo> · <what happened>` — the repo appears once, nothing is repeated, and one shared composition keeps the plain push and the subtitle update from drifting apart (4fd933c)

## [0.120.0] - 2026-08-26

### Fixed
- Push subtitles: the free tier (the agent's own last line) no longer sits behind the copilot preference — `copilotSubtitle` now gates only the copilot's rephrase, and the settings row says so (e92bec1)

## [0.119.0] - 2026-08-26

### Added

- Card diff: a `.md` file opens as a rendered document — the point of tapping a generated report is to read it, and the patch stays one tap away. Reads the worktree's copy over `mode=read`, so a report that was *modified* shows the whole thing, not its hunks. Every other file keeps the diff it had (0dc19b9).

## [0.118.0] - 2026-08-26

### Changed
- Herd "Idle · done" is ordered newest-settled-first on the `statusSince` the row already shows, not by space/pane id (83390f9)

## [0.117.0] - 2026-08-25

### Changed

- Copilot: correcting a split card now corrects its sub-tasks too, in the same request — a forgotten constraint reaches the cards an agent is actually handed, instead of only the container nobody opens (ebf6e5f).

## [0.116.0] - 2026-08-25

### Added

- Settings: one follow-up switch per category under the global one, so the test cards can go without losing the missing-feature ones — a category switched off produces no card at all, rather than a card hidden after the fact (2478701).

## [0.115.0] - 2026-08-25

### Added

- Every card the copilot files on its own now carries a category — `test`, `feature`, `bug`, `docs` or `chore` — on an axis of its own, so the one tag a card carries still names its area (406fe52).

## [0.114.1] - 2026-08-25

### Fixed
- Card page: after "Open a PR", the screen offers "Clean up worktree" instead of Discard alone — it reads `pushed`, not just the distance to the local base, and keeps Discard alongside it (96b5a9a).
- Card page: the "Done" warning and the Discard confirmation tell "these commits exist nowhere else" apart from "they are on the remote, not in the base yet" (96b5a9a).

## [0.114.0] - 2026-08-25

### Added
- Card page: the PR line says what the pull request BECAME — merged / closed without merging / open — read from `gh pr view` on its own route, cached a minute, off the poll. Falls back to the journal's "PR opened …" when `gh` is absent, unauthenticated or the repo has no GitHub remote. (fa21c74)

## [0.113.4] - 2026-08-25

### Fixed
- Settings, desktop: the screen widens past 640px above `lg` like every other route — its column caps itself at a reading width instead (62ca5f7).

## [0.113.3] - 2026-08-24

### Fixed
- Board, desktop: drag and drop works again — the card is taken in hand a frame after `dragstart`, since hiding the source tile inside it made Chrome cancel the drag (2de8f08).

## [0.113.2] - 2026-08-24

### Fixed
- "Open a PR & done" now closes the worktree and the session like "Merge & done" does — cleanup accepts a branch whose commits are on its upstream, and still honours "Keep this worktree". (fe19fea)
- Card page: the cleanup line in the branch history no longer claims the branch "was fully integrated" — it can now be merely pushed. (fe19fea)

## [0.113.1] - 2026-08-24

### Fixed
- Card page: "Done" stays offerable while the branch looks unmerged — work merged outside the app (squash/rebase) can now be filed. (367ca2c)

## [0.113.0] - 2026-08-24

### Added
- Card in review: a **Review pass** section under the review runs `/simplify` or `/code-review` in the card's own agent, on its branch. (de16c69)

### Changed
- Journal names the slash command a prompt carried (`Ran /simplify`) instead of "Follow-up instruction sent". (de16c69)

## [0.112.1] - 2026-08-24

### Fixed
- Herd triage cards no longer overflow the viewport — the grid items couldn't shrink below their untruncated text (558e925).

## [0.112.0] - 2026-08-24

### Changed
- The quota gauge rests as one line — the limit closest to its wall — and opens on tap; the bar thickens from 3 to 6 px at the amber threshold and the card opens itself past 85 % (e56e817).

## [0.111.2] - 2026-08-24

### Fixed
- The quota gauge showed the remainder while every other bar on the screen shows what's consumed — it now counts up (dbf1ba9).

## [0.111.1] - 2026-08-24

### Fixed
- The quota gauge was blank under the service — `claude` is not on a `systemd --user` PATH, so look where it installs (0d6816f).

## [0.111.0] - 2026-08-24

### Added
- The dashboard shows how much Claude Code quota is left, read from `claude -p "/usage"` — cached 15 min, refreshed on arrival, with a refresh button (9cb5d0b).

## [0.110.0] - 2026-08-24

### Changed
- Board tiles name the repo beside a live status chip, so `Doing` / `To review` say which repo without opening the card (1a51df2).

## [0.109.0] - 2026-08-24

### Added
- Notification centre: a "Mark all read" gesture empties the bell's badge in one tap, leaving every entry in the history (fe5ddb5).

## [0.108.0] - 2026-08-24

### Changed
- Sub-task rows: the drag grip is desktop-only, and the row's "⋯" menu gains Monter / Descendre so a phone can reorder too (3011450).

## [0.107.0] - 2026-08-24

### Added
- An empty diff offers "base ref on main, review again" — one tap re-points the base and re-runs the copilot's review (eb09f83).

## [0.106.0] - 2026-08-24

### Added
- An `idle`/`done` pane shows how long it has been settled, next to the state (2e09d6f).

## [0.105.0] - 2026-08-24

### Changed
- Tapping a notification marks it read; the bell's badge only counts unread ones (3a42ff1).

## [0.104.0] - 2026-08-24

### Added
- Swipe an incoming notification toast sideways to dismiss it; the bell keeps it (d17d28d).

## [0.103.0] - 2026-08-24

### Added
- The header bell wears a numbered badge for what has pinged, carried on the snapshot poll (9a022c6).

## [0.102.0] - 2026-08-24

### Added
- Notification centre: each entry has an X that erases it, for good (bb4a1ec).

## [0.101.0] - 2026-08-24

### Added
- The mobile pane switcher shows each pane's `ctx N%`, like the desktop column (404f30f).

## [0.100.3] - 2026-08-10

### Fixed
- The image viewer opened on the session's first picture whatever you tapped — a `<dialog>` has no width until `showModal()` (ed4240a).

## [0.100.2] - 2026-08-09

### Fixed
- Reading mode hung for 5 s per poll on a finished agent — `pane.read` takes 6.5 s in `text` format, 1 ms in `ansi` (80f14e9).

## [0.100.1] - 2026-08-09

### Fixed
- A closed pane no longer reads as a broken connection — the "reconnecting" banner stopped clearing on a workspace that had lost a pane (cb68a8f).

## [0.100.0] - 2026-08-09

### Changed
- Reading mode matches the pane's terminal against the candidate logs before trusting timestamps — exact where the clock could only guess (5644b30).

## [0.99.1] - 2026-08-09

### Fixed
- Reading mode showed one transcript for every agent sharing a directory — the log is now matched to the process that created it (d56d330).

## [0.99.0] - 2026-08-09

### Added
- Gallery: every image an agent left in its scratchpad, grouped by session, reachable from Settings (f977d66).
- A transcript turn that read an image shows the picture instead of the tool line (f977d66).
- Full-screen image viewer — swipe between a session's images, ←/→ on a keyboard (f977d66).
- `Images` in the pane's ⋯ menu — the session's pictures without going through History first (11b7065).

## [0.98.0] - 2026-08-08

### Changed
- A card whose PR is open shows `View PR #171` instead of `Open a PR` — one tap to the page, no second push (30ec006).

## [0.97.1] - 2026-08-07

### Fixed
- Open a PR and Done no longer fail with `Bad owner or permissions on /etc/ssh/ssh_config.d/…`: the unit's `PrivateTmp=yes` forced a user namespace where root-owned files read as `nobody`, so ssh refused every system config and no `git push` could run ([ADR 0008](.adr/0008-the-user-unit-cannot-have-a-mount-namespace.md)).

### Removed
- `PrivateTmp=yes` from the systemd unit, and with it the README's "keep your repos out of `/tmp`" warning — that trap was the same line.

## [0.97.0] - 2026-08-07

### Added
- "Agents at once" in Settings — the concurrency limit is a board preference set with a stepper, read at start time, no longer `COLLIE_BOARD_MAX_AGENTS` + a bridge restart (019fa46).

### Fixed
- A refusal the bridge decided itself is shown as the sentence it wrote, not `<path> → <status> {"ok":false,…}` — the reason no longer sits off the right edge of a phone (5a7514c).

## [0.96.0] - 2026-08-07

### Added
- "En tête de colonne" in a card's *Classer* section — the phone's only way to write `position`, since the board's reorder drag is desktop-only. PATCHes `position` alone, never `status` (31179a0).

## [0.95.0] - 2026-08-07

### Added
- "Hand off to a fresh session" in the composer's Quick dock, at any context level — the same call as the desktop rail's Handoff button, so the harness's own "context is running low" line is now actionable without leaving the session screen (8963eed).

## [0.94.0] - 2026-08-07

### Changed
- The pane switcher opens from a labelled "Switch pane" button in the composer's action row, not the swipe-up grab handle above it — the handle afforded dragging with no label and no target of its own, and its band cost the mirror ~34px on every pane screen (80b2637).

### Removed
- The swipe-up gesture and its `useSwipeUp` hook, along with the handle band that carried it (80b2637).

## [0.93.0] - 2026-08-07

### Added
- Reading mode now renders an open AskUserQuestion dialog (prompt/wizard/preview/multi-select) as the same native, tappable card the terminal mirror shows, instead of a banner pointing you at the terminal (50dc5d4).

## [0.92.0] - 2026-08-06

### Added
- A multiSelect question that is one step of a multi-question wizard now renders natively — step chips, ←/→ navigation, and an advance button labelled "Next" or "Submit" as the terminal labels it — instead of falling to the raw mirror (27d94ba).

### Fixed
- Preview-variant dialogs whose option label wraps onto continuation rows are detected again instead of falling to the raw mirror (27d94ba).
- `multi-select-action.ts` no longer carries a literal NUL byte, which made git treat it as binary and hide every race-guard change from review; `.gitattributes` pins `*.ts`/`*.tsx` as text (27d94ba).
- The dialog-key conformance gate now declares multi-select's ←/→ step navigation, which it emitted without declaring (2a8dd6b).

## [0.91.1] - 2026-08-06

### Fixed
- The queue card no longer shows a `<task-notification>` or other system plumbing as if a message were waiting — an idle session's own automatic notification could sit "enqueued" indefinitely since Claude Code only dequeues it on the session's next real turn (aa8c52d).

## [0.91.0] - 2026-08-06

### Added
- Reading mode now shows a "Queue" card for messages still sitting in Claude Code's own input queue — the one state that never reaches the transcript at all if it clears before the next poll. Sits below the transcript, hidden when nothing is queued (2b9744d, cb2b947).

## [0.90.3] - 2026-08-06

### Fixed
- Reading mode: a message typed while the agent was mid-turn (steered straight into the running turn) is journaled by Claude Code as an `attachment` row, not a `user` row — the transcript parser only knew `user`/`assistant`, so these vanished for good instead of just being delayed (21b5013).
- Reading mode no longer duplicates the "Draft in terminal · not sent" chip the composer already shows above the input (45de430).

## [0.90.2] - 2026-08-06

### Fixed
- New-card sheet: the "Ajouter au backlog" button is pinned below the scroller instead of sitting at the end of the form, so it is reachable without scrolling on a phone (473d928).

## [0.90.1] - 2026-08-06

### Fixed
- The fast-tier subtitle (the agent's own last line) now renders first, unconditionally — it used to run only as a fallback after awaiting the copilot, so it lost the staleness race against a moving pane just as often as the copilot did, and a notification could land with no subtitle at all even though the free tier had one ready (e05c443).

## [0.90.0] - 2026-08-06

### Added
- Notification subtitles now work without the copilot: the agent's own last transcript line, free and instant, upgraded to a copilot rephrase only when the copilot is also enabled. Renamed the toggle to "Richer subtitle" to match (7cc327a).

## [0.89.2] - 2026-08-06

### Fixed
- The toast and the bell now put name + verb + repo on one line and give the subtitle/card title its own two-line row, instead of both fighting for one truncated line (cd22676).

## [0.89.1] - 2026-08-06

### Changed
- The toast and the bell now share one notification-formatting helper (`notifyVerb`/`notifyDetail`) instead of two hand-kept copies — the toast can't ever carry a copilot subtitle (it's gone before that answer could land), but everything else about how a notification names itself now changes in one place (2cc1989).

## [0.89.0] - 2026-08-06

### Added
- The copilot-authored subtitle now also patches the bell's history entry, not just the live push — open the bell after missing the toast and it shows the same enriched line (f270e6e).

### Fixed
- The board's own copilot agent no longer pings the operator for its own status transitions (push, history, and the in-app toast) — matched by pane id, so renaming `COLLIE_BOARD_COPILOT_WORKSPACE` can't reopen the leak (f270e6e).

## [0.88.0] - 2026-08-06

### Added
- The copilot subtitle now works for card-less sessions too: it reads what's currently uncommitted in the pane's own cwd when there's no card/branch to diff against, and falls back to resolving the agent's transcript by directory/process when herdr reports no `agent_session` (the same fallback the context gauge already uses) (8ff678b).

## [0.87.2] - 2026-08-06

### Fixed
- A pane's card fields (cardId/cardTitle/branch) never reached the notification pipeline — every push/history alert silently fell back to the bare cwd, and the copilot-authored subtitle (0.87.0) never had a card to work from. `withCardFields` was only ever wired into the `/api/snapshot` response (7132528).

## [0.87.1] - 2026-08-06

### Fixed
- The copilot-subtitle enrichment now logs its outcome (skipped / stale / no usable answer / applied) — it was silent by design, which made it unobservable (735918a).

## [0.87.0] - 2026-08-06

### Added
- Notification settings: "Copilot subtitle" toggle — once enabled (needs the copilot itself on), a push/history entry silently gains a one-line account of what the agent actually did or asked, from its last transcript message and (for `done`) its diff stat (0979df2).

### Changed
- Push/history entries now name a pane the same way the in-app toast does — a rename over the bare agent name, the card title over the raw cwd (0979df2).

## [0.86.2] - 2026-08-06

### Fixed
- Dropped the mobile pane's context gauge above the composer — the context row under the header already shows a live ctx bar, so it no longer duplicates (73b1748).

## [0.86.1] - 2026-08-06

### Fixed
- The notification bell closes the right cluster instead of leading it, so it sits at the header's right edge on every screen (fae5ad1).
- The pane's desktop toolbar carries the bell too — from `lg` up it replaces AppHeader entirely and had none (fae5ad1).

## [0.86.0] - 2026-08-05

### Changed
- Spaces carries the session switcher too — a phone can change session from there instead of going back to Herd (b280384).

## [0.85.0] - 2026-08-05

### Changed
- A ping that lands while you're in the app is now a tappable toast under the header — the pane's own name, its session, workspace and card — instead of a line in the shared status bar (57d538d).

## [0.84.0] - 2026-08-05

### Added
- A session open on a phone now reaches the card it works on — one row above the composer, the same destination desktop's context rail leads to (cee071f).

## [0.83.0] - 2026-08-05

### Added
- A bell in the app header opens the history of what pinged — every alert the bridge fired, quiet hours included, each one a tap away from the pane that asked (e042754).

## [0.82.0] - 2026-08-05

### Added
- A review's follow-up now names the card it came out of, as a caption under its title on the tile and as a link at the top of the card — "test the feature" stops being an orphan sentence (eb62d64).

## [0.81.0] - 2026-08-05

### Added
- Cards the copilot files on its own (a review's follow-ups) are recorded as such and carry an `auto` badge on the tile — a card you wrote and a card that wrote itself no longer look the same (eb7652e).
- Board filter → Source: isolate those cards, or everything. Composes with the repo scope and the tag filter, and rides in the URL as `?origin=copilot` (eb7652e).

### Changed
- Follow-ups keep the tag of the work they followed: provenance is its own field, so it doesn't cost the card its one tag. A split is unmarked — you dictated it, and it already links to the dump it came from (eb7652e).

## [0.80.0] - 2026-08-05

### Added
- Settings → Follow-up cards: the switch for the backlog cards a review creates when a card is filed as done. Stored in `board.db`, so it survives a restart (798bb56).

### Changed
- **Those follow-up cards are now off by default** — filing a card as done no longer refills the backlog on its own. The review still runs and still records what it found undone; turn the switch on to get cards from it again (798bb56).

## [0.79.1] - 2026-08-05

### Fixed
- `GET /api/backup` and `POST /api/backup/restore` fell through to the SPA static fallback (200, `text/html`) instead of reaching `handleBoardRoute` — the dispatch guard in `server.ts` only matched `/api/cards` and `/api/repos`, never updated when the backup routes landed. Settings → Backup failed with a generic "Couldn't back up." (09aa7eb).
- Once routed correctly, `GET /api/backup` still failed the same way from any non-loopback Host (e.g. over Tailscale): `checkAccess`'s Origin-required rule assumed `level === "write"` always meant a mutating method, which browsers tag with `Origin` even same-origin — but a same-origin GET never carries one. The rule now only applies to non-GET methods, so the backup export (write-gated solely for its device-auth check) stops tripping it (a08c308).

## [0.79.0] - 2026-08-05

### Added
- Composer: typing `/comp` offers the matching slash commands as you type, from the same catalog the Agent button opens. Picking fills the input, never sends; the button and its palette are unchanged (0473d39).

## [0.78.0] - 2026-08-05

### Added
- Settings → Backup → Restore…: read a backup file back, two-tap confirmed. `POST /api/backup/restore` validates the whole document, then safety-exports the current state to `<stateDir>/backups/` before writing a byte — a failed net aborts the import (ef2965a).

## [0.77.0] - 2026-08-05

### Added
- Settings → Backup: one-tap download of everything the plugin persists — cards, sessions, reviews, journal, server prefs and this browser's prefs — as one JSON file, `GET /api/backup`, write-gated (386b014).

## [0.76.0] - 2026-08-05

### Added
- Idle-lock cover reworked: never locks a hidden page, auto-resumes on returning to the foreground, sits above a still-mounted router instead of unmounting it — a paused screen no longer eats an in-progress draft (c5e6776).
- Glass catch-up cover: outlives the lock through the resume refetch, gallop badge (reused `NavMark`) instead of a static one while it's fetching (c5e6776).

### Fixed
- Composer draft is lost on every pane switch (navigate away and back) — persisted per-pane in a module-scoped map so `AgentChat`'s remount (`key={paneId}`) no longer wipes unsent text (6050f3e).
- Symlink planted alongside a Claude transcript log could be followed out of the transcript root by `followContinuation`'s sibling scan and served via `GET /api/pane/:id/history` — containment now revalidated on the scan's pick (23a55d4).
- Agent-alert and clear pushes sent at default web-push urgency, which Android's Doze/App-Standby bucketing could defer indefinitely — now sent at `urgency: "high"` (ecaa53b).
- `collie-board-ctl.sh update` failed with "You are not currently on a branch" on a `herdr plugin install`-managed checkout (detached, shallow) — now advances via fetch + re-detach in that shape, falls back to `git pull --ff-only` for a linked clone (32ab75a).
- A statusline taller than 3 rows made the input-box detector give up entirely, stalling sends with "Message didn't reach the input box" even though the text was in the box — ceiling raised to 8 (c4f57d8).

### Changed
- `ARCHITECTURE.md` / `CLAUDE.md` no longer describe the idle-lock as unmounting the router or as a security measure — see [ADR 0007](./.adr/0007-the-idle-lock-is-a-pause-not-a-gate.md) (c5e6776).

## [0.75.0] - 2026-08-05

### Added
- `PaneMenu`: the breadcrumb's `pN` chip drops down this space's panes; the handle's whole-herd sheet is unchanged (6d75e8a).

### Fixed
- Desktop pane header carries the `› pN` segment the mobile breadcrumb already had — two panes of one space+tab rendered an identical header, so switching looked like a no-op (6d75e8a).
- Space view's pane card shows its pane number — two agents in one tab were the same card twice (6d75e8a).

## [0.74.0] - 2026-08-05

### Added
- `POST /api/cards/<id>/refine` — one free-text correction, applied by the copilot to the card as it stands (57ad962).
- `refinePrompt`: the current card + the instruction, one rule ("change nothing else"), no duplicate check / split / tag (57ad962).
- Card page → Rework: "Correct with the copilot" opens an instruction box; the journal quotes the correction back (57ad962).

### Changed
- `PromptBox` takes a `placeholder` and a `sendLabel`, so the agent follow-up and the copilot correction share one box (57ad962).

## [0.73.1] - 2026-08-05

### Fixed
- Board tile: the "copilot is editing this" marker moved from the meta row to the status row, so it shows on the bare-title card the copilot is actually working on (f2b51dd).

## [0.73.0] - 2026-08-04

### Added
- `AgentView` carries `cardId`/`cardTitle` — `withCardFields` already looked the card up for `branch`, now returns the rest of what it already had (bb3b554).
- The pane's desktop context rail gets a "Carte portée" block off that new field: title, branch, "Ouvrir la carte" / "Handoff" (bb3b554).
- The context rail also shows the token count and an explicit "Contexte" / "Statusline de l'agent" heading, matching the mockup (bb3b554).
- Desktop sidebar: a "Spaces" list under the nav on `/` (mirrors the board's own repo list), and per-item counts (needs-you on Herd, space count on Spaces) (bb3b554).
- Card page: "Reformuler" next to "Éditer" in the header, alongside the existing Rework section's copy (bb3b554).
- Board card meta row: `GitBranch` icon in front of the branch, and an acceptance-criteria count (`ListChecks` + number) (bb3b554).

### Changed
- Card page desktop: dropped the `lg:max-w-6xl` ceiling (matches board/home now) — Spec/Acceptance keep their own `max-w-[70ch]` for readability (bb3b554).
- Card title's cap widened from `30ch` to `46ch` — it was wrapping titles that had the room to fit on one line (bb3b554).
- Card page desktop: Intégration and Classer move from the document column into the action rail next to the live pane/composer, instead of sitting mid-document between Spec and Journal (bb3b554).
- Sub-task table (desktop): every row now shows its status in a fixed column, not just blocked/orphaned ones; the tag rides as the title's sibling instead of getting clipped by its `truncate`; the "depends on" text is capped at `200px` instead of crowding out the rest of the row (bb3b554).
- Sub-task list footer ("Nouvelle sous-tâche" / "Lier une carte existante") moved inside the same bordered container as the rows, not a separate box below it (bb3b554).
- Board card tile: the tag no longer sits alone in an otherwise-empty status row — it rides the title row when there's no status/repo to show alongside it (bb3b554).
- Board toolbar shows a removable chip for the active repo scope — previously invisible until the board was empty (bb3b554).
- `/space/:id`'s back chevron and empty-space fallback go to `/spaces`, not the dashboard — a leftover from before Spaces had its own page (bb3b554).

### Fixed
- The terminal mirror's dark background stopped at the transcript's own height on a short pane, showing the page background below it on a tall desktop screen — moved onto the scrollport instead of the `<pre>` (bb3b554).
- The dark theme's native scrollbar (and other browser-drawn controls) rendered light — missing `color-scheme` on `:root`/`.dark` (bb3b554).
- Container card's right column briefly duplicated Intégration/Classer in both columns while the move above landed (bb3b554).
- The Herd dashboard's header lost its brand mark on mobile when the nav shell moved it to the tab bar (a plain `Dog` icon there, same weight as the other three tabs) — a small static echo of the mark is back on the dashboard's own header, mobile only (bb3b554).

### Removed
- Desktop sidebar: Settings is no longer duplicated as a fourth main nav row — it lives in the footer only, beside SessionSwitcher/BuildStamp, matching the redesign's own nav spec (bb3b554).

## [0.72.0] - 2026-08-04

### Added
- Persistent nav shell — 248px sidebar desktop, tab bar mobile — replacing the per-screen headers (691a74b).
- Dashboard triage renders three weight classes: loud card (needs you), medium card (working), bare row (idle·done) (691a74b).
- Session pane's desktop layout splits into three columns: pane list, mirror, context rail (691a74b).
- Sub-task management on the card page: add, link an existing card, reorder by drag, set depends-on, detach (691a74b).
- Spaces overview page (`/spaces`), per-space tab chips, `spacePath` gains a `tab` param (691a74b).
- `NonNominalPanel` — one shared shape (dot + title + sentence) for read-only, orphaned-pane and empty/filtered states (691a74b).
- Idle·done rows show `{name} · {workspace}` plus the repo (last segment of `cwd`) on every breakpoint — same-named agents were otherwise indistinguishable (691a74b).
- The mobile context row's %/tokens chip is tappable, toggling which unit it shows (691a74b).

### Changed
- Board lanes are unified between mobile and desktop (`BOARD_LANES`), dropping the old CSS-order trick (691a74b).
- `AppHeader` becomes a plain contextual toolbar (`title`/`subtitle`/`children`/`rightLead`/`rightTrail`/`override`); `SettingsGear` removed (691a74b).
- `--brand` / `--label-size` / `--label-tracking` / `--status-chip-foreground` tokens added; primary actions use `variant="brand"` (691a74b).
- `ChatInput` gets an explicit `bg-background` instead of `bg-transparent` — it was reading as grey-on-grey against the composer's chrome bar in light mode (691a74b).

### Fixed
- The mobile context row and the desktop pane list column no longer render a hard-coded dark background regardless of the active theme — both were missing the `dark:` prefix on `oklch(0.165 0.006 250)` (691a74b).
- The mobile context row dropped its own background entirely instead — the ctx-bar/pane chip inside it (both `bg-muted`) had become invisible once the row itself turned `bg-muted` too (691a74b).

## [0.71.0] - 2026-08-03

### Added
- The copilot tags every card it writes: a reformulated dump, each child of a split, each review follow-up (c9571be).
- The tag inventory rides inside the prompt, so the choice is made with the board's vocabulary in view (c9571be).
- A proposed tag one hyphen from an existing one is snapped onto the existing spelling — `front-end` becomes `frontend` (c9571be).
- A new tag only when none fits; a split child and a review follow-up fall back to the tag of the card they came from (c9571be).

### Changed
- A tag already on a card survives a reformulation — the copilot's tag only ever fills a hole, and stays editable by hand (c9571be).

## [0.70.0] - 2026-08-03

### Added
- Board: scope to one repo from a strip of chips above the columns — the sessions side's space strip, one axis over — with "All" as the global view. [ADR 0006](./.adr/0006-the-board-scopes-by-repo-and-remembers-it.md) (f604920).
- The scope is remembered between visits, "All" included, so the board opens where you were working (f604920).
- Repo and tag strips compose: scoping to a repo narrows the tag strip to that repo's tags (f604920).
- In the global view a tile names its repo; under a scope it doesn't — the strip already said it (f604920).
- A card created from a scoped board starts in that repo (f604920).

## [0.69.0] - 2026-08-03

### Added
- A card's tag can be typed at creation and changed when editing — the field is optional, and an empty box means no tag (5e017fe).
- The tags already in use are offered in that same field: tappable coloured chips, and a `<datalist>` that filters them as you type (5e017fe).
- Typing an existing tag in another case or spacing selects it instead of minting a second spelling — `normalizeTag` now folds client-side too, so the match is visible before the card is created (5e017fe).

## [0.68.1] - 2026-08-03

### Fixed

- Board: a card depending on an already-merged-and-cleaned-up predecessor kept showing an empty diff forever, with no merge/PR offered — its `baseRef` now gets repointed to a live ref when the predecessor's branch is deleted (84373f5)

## [0.68.0] - 2026-08-03

### Added

- Board: filter to one tag from a strip above the columns, cleared by "All" or by the tag itself (0892cd1)
- Board: a filtered board with no match says which tag, instead of reading as an empty board (0892cd1)

## [0.67.0] - 2026-08-03

### Added
- A card can carry one tag, shown as a coloured chip before its title. The colour is computed from the tag's name and stored nowhere, so one tag is one colour everywhere and on every device — [ADR 0005](./.adr/0005-one-tag-per-card-its-colour-derived-from-its-name.md) (706b99d).
- The tag inventory is derived, never registered: `BoardDb.listTags()` bridge-side, `tagsOf(cards)` client-side (706b99d).
- Tags are normalised in the database — lowercased, whitespace-collapsed, 24 chars — so the copilot's writes get the same identity rules as the API's (706b99d).

## [0.66.1] - 2026-08-03

### Fixed
- The statusline strip keeps every line the TUI paints under the input box, not just the first. With a `statusLine` hook configured, the hook's own line hid Claude's — branch, model and context figure were all lost behind it, and `⏵⏵ auto mode on` with them (531f7d7).

## [0.66.0] - 2026-08-03

### Added
- Pane history works without `herdr integration install claude` — the transcript is resolved from the pane's own process, the route the context gauge already used. History and reading mode were inert by default before this (9fd958e).
- Reading mode shows a draft left on the terminal's `❯` line, dashed and named "Draft in terminal · not sent" — it lives in no log, so the thread read as though you never typed it (5182d61).
- Reading mode says "still writing" while the agent works: a turn reaches the log only when it ends (5182d61).

### Fixed
- **A resumed conversation served the wrong transcript.** "The log born closest after the process started" picked a startup log that died at 31 entries while the resumed conversation grew to 20 MB elsewhere — stale history, and another session's occupancy on the context gauge. The rule is now the log the process is actually writing to (9fd958e).
- **Reading mode stopped updating after the first fetch.** It ticked on `revision`, which herdr 0.7.x always reports as 0; it now rides the pane poll's own heartbeat (5182d61).

## [0.65.0] - 2026-08-03

### Added
- A reading mode on the pane screen: `[terminal] [reading]` in the header, persisted per device. Reading renders the agent's own transcript — the Markdown it actually wrote, never cut to a terminal's columns — with the composer, statusline and gauge unchanged below it (73f43f5).
- Reading mode banners a waiting TUI dialog and hands you back to the terminal, so an agent can't sit blocked behind a question you never see (73f43f5).
- Markdown tables render: a scrollable `<table>` up to three columns, one labelled card per row beyond that (73f43f5).
- `pageEntries` takes an `after` cursor, so a live view follows a transcript instead of re-pulling the archive on every tick (c9a2a32).
- Ledger brick 15: the reading mode and its cursor, none of which needs a card (73f43f5).

### Fixed
- Agent prose no longer breaks mid-sentence on a phone. herdr cuts the pane at ~81 columns and the mirror wrapped that again at ~50; reading mode reads the source that was never wrapped instead (73f43f5).

## [0.64.0] - 2026-08-03

### Added
- Drag reorders inside a column, not just between columns — a fractional `position` (SQLite stores a REAL in an INTEGER-affinity column), so it stays one PATCH on one card (a3f3092).
- A ghost of the dragged card sits in the exact slot it will land in, pushing the column open as you move (a3f3092).
- The flying card is a styled clone via `setDragImage` — opaque, shadowed, tilted 2° (a3f3092).
- Each lane scrolls on its own above `lg`, with its heading sticky (a3f3092).

### Changed
- The lanes read left to right as the flow: `To do → Doing → To review → Done`. The phone keeps urgency-first order (a3f3092).
- Sub-tasks scatter into their own columns on a wide board; the container stays as a summary tile with its status chips. **Fixes a board that reported "Done 0" with fifteen finished sub-tasks** (a3f3092).
- The board and the dashboard drop their max-width; agent lists become `auto-fill minmax(24rem,1fr)` grids. The card page keeps its ceiling — it is a document (a3f3092).
- The drag state survives the drop until fresh data lands, so a move no longer visibly undoes itself first (a3f3092).
- `status` is only sent when it changes, so a reorder no longer journals a move that never happened (a3f3092).
- Ledger brick 14 follows the width rule: surfaces widen, documents don't (059eb5b).

### Fixed
- The drop outline is drawn inside the box — the new per-lane scroller clipped it — with symmetric padding (a3f3092).
- The drop slot no longer flickers between "here" and "at the end" while dragging within one column (a3f3092).

## [0.63.1] - 2026-08-03

### Fixed
- A drop re-reads the card's status at drop time — a poll landing mid-drag could otherwise let a manual status be written onto a card the herd had just picked up (7db2bb0).
- The drop highlight no longer strobes as the pointer crosses the cards inside a column (`dragleave` fires on every child hop) (7db2bb0).
- Drop targets get a minimum height while a card is in hand; a one-card column was ~60px of surface in a lane 800px tall (7db2bb0).
- The hovered column doubles its outline to the ring colour instead of tinting with `accent`, which sits 3% off the background (7db2bb0).

### Changed
- A dropped card lands at the top of its new column (`position: min - 1`), the rule new cards already follow (7db2bb0).

## [0.63.0] - 2026-08-03

### Added
- Drag a card between the board's manual columns (backlog ↔ ready ↔ done) on a desktop — the platform's own drag, no library, no touch gesture (f959a5c).
- `canDropCard` refuses both a herd-owned source (its agent would be sent home) and a herd-owned target (the next poll would undo it) (f959a5c).
- An empty manual column shows itself while a card is in hand, so the last card out of Ready doesn't take the drop target with it (f959a5c).

### Changed
- `MANUAL_STATUSES` moves from `routes/card.tsx` to `lib/board.ts` — "Move to" and drag-and-drop now name the same list (f959a5c).

## [0.62.0] - 2026-08-03

### Added
- Desktop mode: above `lg` the board lays out as four lanes (Needs you · In progress · Ready · Done), each keeping its columns as labelled sub-sections (f42cc9c).
- `CardTile` adapts to its own container, not the viewport — chevron dropped under 24rem, badge onto its own line under 20rem (f42cc9c).
- Sheets come in from the right on a wide screen and up from the bottom on a phone — one component, one `direction` apart (f42cc9c).
- `useMediaQuery` / `useIsDesktop`: reactive `matchMedia` at Tailwind's `lg`, for the one thing CSS can't switch (f42cc9c).
- Home, space and card pass 640px; agent and space lists become two- or three-across grids (f42cc9c).
- The card page splits into a durable half (spec, acceptance, journal) and a live half (pane, context, prompt, handoff) (f42cc9c).
- Ledger brick 14 — the desktop mode's app half, which belongs upstream (c8cf8d1).

### Changed
- `CommandPalette` no longer overrides the sheet's max height; the override clipped the right-hand variant (f42cc9c).

## [0.61.0] - 2026-07-30

### Added
- The theme names two motion curves (`ease-enter` decelerating, `ease-exit` accelerating) and two durations (150ms/250ms); the short one is the default every bare `transition-*` already rides, so a call site only names a duration to ask for the long one (5e76d50).
- `--font-sans` is declared explicitly — it only restates the system stack, but an inherited default is not a decision (5e76d50).
- [ADR 0004](./.adr/0004-the-terminal-mirror-uses-the-platform-mono.md) records why the terminal mirror uses the platform's mono, and what would justify self-hosting a face after all (5e76d50).

### Changed
- One type scale, three roles: `text-base` content, `text-sm` supporting, `text-xs` metadata. All 47 arbitrary font sizes are gone — they pinned 10-11px, below Tailwind's smallest rung rather than between two of them, so they folded onto it instead of minting a new one (5e76d50).
- Content reads a rung larger: the body of a message, the agent name in the sidebar, a container's title, and markdown headings, which sat level with or below the prose they introduced. Metadata stayed small — that gap is the hierarchy that was missing (5e76d50).
- `"JetBrains Mono"` no longer leads `--font-mono`. It was never loaded — no `@font-face`, no preload, no woff2 in `public/` — so the mirror already rendered in the platform's mono while the CSS claimed otherwise (5e76d50).
- The connection banner enters and exits on different curves, and `EXIT_MS` moved 200 → 250 to stay locked to the CSS duration it delays the unmount for (5e76d50).

## [0.60.1] - 2026-07-30

### Fixed
- A card's dependency line now also shows on the card's own detail page, not just the board tile — the tile-only fix in 0.60.0 missed the screen you actually land on after tapping a dependent card (104c9d9).
- `startCard` no longer forks a dependent card from a predecessor branch that was deleted by post-merge cleanup — that handed `worktree.create` an invalid ref and failed instantly with an unhelpful 502; now falls back to the card's own base ref, same as when the predecessor never ran (4bf57b6).

## [0.60.0] - 2026-07-30

### Added
- A card's tile shows its declared dependency even once satisfied — green check when the predecessor is done, amber lock while it still blocks — instead of only showing anything while blocking (1705c55).

### Fixed
- `worktree.create`/`worktree.open` get a 20s RPC budget instead of the generic 5s one, which could time out under load and surface as a false 502 even though nothing was actually wrong (c5c9622).

## [0.59.1] - 2026-07-30

### Fixed
- Every screen carries exactly one `<h1>` — home, board, pane, history and space had none, and their `<h2>`/`<h3>`s hung off nothing, so heading navigation landed in an orphan tree (WCAG 1.3.1) (9265b4e).
- The error status line's ✕ is a real `<button>` with an `aria-label` — dismissing an error was the one action in the app a keyboard couldn't reach, and it's the only notice that doesn't fade on its own (9265b4e).
- A pane that fails to render no longer takes the board and the dashboard with it: pane, card, board and history each have their own `errorElement` (9265b4e).

### Changed
- The error barrier's button navigates to the parent screen (card → board, history → its pane, otherwise home) instead of reloading the whole app (9265b4e).

## [0.59.0] - 2026-07-30

### Added
- A review's follow-up cards link back to the card that spawned them — the Review section now lists each as a tappable row (title, status), not just a count, so a card that isn't worth keeping is one tap from wherever you'd archive or delete it (2d7cc5b).

### Changed
- `review.todos` carries `{title, cardId}` instead of a bare title; old rows still decode fine (2d7cc5b).

## [0.58.1] - 2026-07-30

### Fixed
- A post-`done` review's `todos` land as full cards (spec + acceptance), not bare titles — the same regression the `split` path already guards against (65337c1).

## [0.58.0] - 2026-07-30

### Added
- Context gauge on every agent pane, including one launched by hand — the tracker walks the snapshot's agent panes instead of the board's open sessions (106b723).

### Changed
- The percentage for a pane with no card lives in the tracker's memory and ships with the snapshot; nothing runtime is written to the database (106b723).
- `withCardFields` carries `branch` only — context now has a single source, the tracker (106b723).
- Cost measured before widening: median 10–23 ms per pane per 30 s, worst 110 ms on an 18 MB log, ~1 % of one core for twelve agents — cheap enough to skip the narrower "open pane + card panes" variant (106b723).
- One expression of "which transcript does this pane read", one clock read per tick, and no nullable percentage in the tracker's memory (2a2bfa3).

## [0.57.0] - 2026-07-30

### Added
- Raw terminal now reads herdr's un-wrapped scrollback, so the mirror's own wrap is the only one left — the mode already bypasses every Claude grammar, so nothing depends on the terminal's fixed-width lines there (06c1b56).

### Fixed
- `pane.read`'s un-wrapped source is `recent_unwrapped`, not the hyphenated name the client's type and `HERDR_API.md` both carried — the socket rejects the hyphen with `invalid_request` (06c1b56).

### Changed
- UI_AUDIT §B1 answered on measurements, not on argument: un-wrapping changes **nothing** on a Claude pane (129 → 129 lines, zero lines past the terminal width — Claude's TUI wraps its own prose first), so it does not fix the transcript's double wrap. Real only on shell panes: 599 → 501 lines (06c1b56).

## [0.56.2] - 2026-07-30

### Fixed
- The "has uncommitted changes" merge warning no longer names a base branch that isn't actually checked out — it only fires when the repository really is on `state.base`, so it stops misattributing dirt from an unrelated checkout to a stale predecessor branch. (c4f672c)

## [0.56.1] - 2026-07-30

### Fixed
- A sheet no longer draws a hairline across its top: it read as a bright seam in dark and a grey one in light, cutting the rounded corners instead of edging them (c4aa87c).
- The sheet's grab handle and the swipe-up handle that opens it are one `GrabHandle`, at the larger of the two sizes — the same affordance either side of one transition was drawn two different ways (c4aa87c).

## [0.56.0] - 2026-07-30

### Changed
- The sheets run on Vaul: dismiss on velocity (a flick), a close threshold proportional to the panel's height, elastic edges, and a return whose duration follows the distance (0dade2b).
- `BottomSheet` and `SideSheet` are one component, one `direction` apart; their props are unchanged, so the nine call sites moved untouched (0dade2b).
- The iOS keyboard is handled in the four sheets with fields — Safari ignores the `interactive-widget` hint that covers Chrome (0dade2b).
- Decision and measured bundle cost (+20.3 kB gzip): [ADR 0003](.adr/0003-vaul-owns-the-sheet-gesture.md) (0dade2b).

### Fixed
- A sheet traps focus properly, lands it on the panel rather than the ✕, and returns it to the opener (0dade2b).
- A sheet's rounded top corners are visible again, and the bright line along its top edge is gone: the header kept the opaque background and backdrop-blur it needed as a `sticky` element inside the scroller, and as a flex sibling nothing passes under it (c1a173b).

### Removed
- The hand-rolled drag, the `backdropArmed` guard, and `session-switcher`'s manual portal — all made redundant. Net −170 lines (0dade2b).

## [0.55.0] - 2026-07-30

### Added
- Arming a two-tap confirm (Kill, /clear, Ctrl-D, …) now buzzes 10 ms where the Vibration API exists (Android); a no-op elsewhere.

### Changed
- Global typography (UI_AUDIT R5): `text-wrap: pretty` on paragraphs, `balance` on headings.
- The three horizontal strips (Spaces, Tabs, Panes) now scroll-snap, so a chip lands aligned instead of half-cut at the edge.

## [0.54.0] - 2026-07-30

### Added
- Appearance setting (UI_AUDIT D2): Light / Dark / System toggle in Settings, replacing the hard-coded `class="dark"` — an anti-FOUC inline script in `index.html` and `useThemeSync` keep it live, including on OS theme changes.

### Changed
- The 18 flat neutral tokens (UI_AUDIT R1) now carry a cold tint — `oklch(L 0.006 250)` instead of `oklch(L 0 0)` — matching `--status-idle`/`--status-unknown`'s existing hue.
- Header and composer chrome bars, the collie-mark ring badge, and the incomplete-answers warnings (UI_AUDIT §6.2) now read from tokens (`--chrome`, `--muted-foreground`, `--status-working`) instead of hard-coded `zinc-800`/`zinc-500`/`yellow-500`.
- The terminal mirror (`ansi-output.tsx`) now renders on its own pinned-dark surface (`--terminal-background`/`--terminal-foreground`/`--terminal-muted`) instead of following the app theme, so the VS-Code-dark ANSI palette stays readable in light mode too.

## [0.53.1] - 2026-07-30

### Fixed
- The wrapup ask now tells the agent to commit its work FIRST, before writing the closing note — the note's existence is what gates the copilot review and unblocks merge/cleanup, so committing after it left both refusing on uncommitted work every time. (eeb303d)

## [0.53.0] - 2026-07-30

### Added
- Copy buttons (UI_AUDIT §6.4): a copy icon on every transcript code block, and a "Copy terminal buffer" control in the mirror's View row. Both disable (not hide) outside a secure context, since `navigator.clipboard` needs one.

### Changed
- The update banner's copy-command button now shares the same `useCopy` hook and also disables outside a secure context, instead of its own separate copy-with-confirm logic.

## [0.52.0] - 2026-07-30

### Changed
- Composer redesign (UI_AUDIT C1): the reply input is now full-width on its own line; the View + Controls rows collapse into one 44px-target action row (Keys/Quick/Agent/Attach/View). Find-in-output moved to the pane header.

## [0.51.1] - 2026-07-30

### Fixed
- Settings gear was under the 20px tap-target minimum — now `size-9` (36px), matching the History button. (1b28087)
- Settings screen now mounts the shared `AppHeader` instead of a bespoke one, so the connection dog/banner show up on the diagnostics page. (1b28087)
- Find highlight used two different yellows (pane mirror vs. transcript reader) for the same "match" meaning — unified behind `--find-hit` / `--find-hit-current` tokens. (1b28087)
- The pane-switch handle no longer renders when there's only one pane — nothing to switch to. (1b28087)

## [0.51.0] - 2026-07-30

### Added
- Context% now shows on the pane screen (by the statusline) and on the home agent tile — the two places you actually decide to hand off, which were the only two that didn't have it.
- Agent tiles (home) and board tiles now show the same fields: branch, short cwd, ctx% on both. A board tile backed by a live pane also shows its pane name next to the card title.

## [0.50.0] - 2026-07-30

### Added
- Worktrees now clean up on their own once a card's closing report settles (collected or given up on) — the same refusals as the manual tap, just without waiting for a second one. A per-card "Keep this worktree" switch opts out, off by default.

### Changed
- The resolve prompt tells the agent to re-check divergence even if it merged the base in before, and that merging back into the base is the operator's own tap, never its.
- The card screen refreshes the merge state on its own once a resolve's agent turn ends, instead of leaving the operator to remember to come back and recheck.

### Fixed
- Cleaning up a worktree right after filing a card done could delete the checkout — and the closing report being written into it — before the wrapup coordinator had collected it. Cleanup now refuses while a report is still in flight, and the card screen says so before the tap.

## [0.49.3] - 2026-07-29

### Fixed
- A drag that starts on a control or inside a scrollable region of a sheet scrolls, it no longer closes it (5151295).
- No more flicker when reopening a sheet: the drag offset is cleared on close, and `onClose` no longer re-attaches the listeners on every parent render (5151295).
- Closing a sheet is animated on all four dismiss paths instead of vanishing in one frame; a drag-close keeps the gesture's momentum (5151295).
- The page behind a sheet is frozen while it is open, and the drag writes its transform straight to the node — one less React render per frame (5151295).

## [0.49.2] - 2026-07-29

### Fixed
- Deleting a card takes two taps — the app's only irreversible gesture was its only unprotected one. Same `usePendingConfirm` as every other destructive action, armed on the card's own id, disarming after 3 s. (eda1aed)

## [0.49.1] - 2026-07-29

### Fixed
- **Restarting a filed card answered `agent_name_taken`.** Filing a card ends its session but not its pane ([ADR 0002](./.adr/0002-a-manual-status-ends-the-session-not-the-pane.md)) — so its agent is still sitting in the worktree, holding a name herdr requires to be globally unique. Start now **adopts** that agent instead of launching a second one over it. Found on a card that could not be restarted to settle the merge conflict blocking it.

### Notes
- An adopted agent is deliberately **not** prompted: it already lived the task, and re-sending the spec would make it start over. The card gets its session back and the operator decides what to say next.

## [0.49.0] - 2026-07-29

### Added
- **"What does this mean?" on a raw tool error.** Hands the verbatim git/herdr text to the copilot, which answers in two paragraphs — what it says, and what you can do — into the card's journal. It also says when the fault reads like a bug in the board rather than something you did.

### Notes
- Shown **only** for text relayed from git or herdr. The board's own refusals are already sentences aimed at a person; running an agent over them would add noise and spend quota for nothing.
- The prompt forbids acting before it shows the error, and says so in those words. The copilot is a Claude session like any other, so it can reach whatever skills the machine has — including one that drives this very API. Every action the copilot takes must keep going through bridge code, which is deterministic, gated and journalled: *the board makes a thing possible, the operator decides it happens.*
- Off when the copilot is off, like everything else it does — this spends the user's own quota.

## [0.48.0] - 2026-07-29

### Added
- **A card remembers whether its work landed.** "Merged into main · 2 h ago", the PR's link, "Worktree cleaned up — the branch was fully integrated", "Discarded — 4 commits thrown away". Read from the journal, which outlives the branch, the worktree and the pane; `done` on its own never said whether the code actually shipped.
- A conflict on a card with no running agent now offers to **start one again** instead of a button that answers 409. A filed card's session ended when it was filed — and that agent is exactly who settles the conflict.

### Notes
- The PR's *state* is deliberately not tracked. GitHub owns it; a copy here would be a second truth free to go stale the moment the bridge isn't looking, and it would cost a network call per card on a loop the fork's rules say not to add. The link is kept, and it is one tap.
- Nothing new is stored: the events were already written when the actions happened. This only reads them.
- A cleanup with no merge event is shown as evidence the work landed — cleanup is refused unless nothing is left to integrate, so it happening at all proves the branch was in. That is the case for anything merged by hand in a terminal.

## [0.47.0] - 2026-07-29

### Added
- **The board teaches your repo to ignore `.board/`, once, in `.git/info/exclude`.** Added when a card's worktree is created, idempotent, best-effort — an unwritable `.git` just means things stay as they were. It also carries a line saying where it came from, because someone will find it in a repo of theirs one day.

### Changed
- `worktree.remove` is now forced **only on discard**, where throwing uncommitted work away is the request itself. A cleanup has already been refused unless the checkout is clean, so it has nothing to force — and if herdr refuses it anyway, something really is in there and the refusal is right.

### Notes
- Why `info/exclude` and not the two obvious alternatives: committing the notes would carry them into the base branch on the first merge and make two cards that both handed off conflict over a file that has nothing to do with either; and `.gitignore` is versioned and shared with everyone who clones, while the board writes into repositories that have never heard of it. `info/exclude` is git's own answer — local, unversioned, one line, and shared by every worktree of the repo.

## [0.46.2] - 2026-07-29

### Fixed
- **Clean up still failed, on the board's own droppings.** herdr refuses to remove a checkout holding untracked files, and `.board/` — the handoff and wrapup notes this bridge writes into every card's worktree — is untracked by construction, so every cleanup hit it. `force: true` is now sent, which overrides *herdr's* check, not the board's: `refusalFor` ran first and knows both that `.board/` is ours and whether the commits are integrated, which herdr cannot.

## [0.46.1] - 2026-07-29

### Fixed
- **Clean up / Discard answered `herdr worktree.remove: invalid_request`.** The socket field is `workspace_id`; the CLI flag is `--workspace`, and the flag name is what got copied. Live-probed against 0.7.5 and written down in [`HERDR_API.md`](docs/reference/HERDR_API.md) — the CLI and the socket disagreeing is exactly the kind of trap that file exists for.

## [0.46.0] - 2026-07-29

### Added
- **Discard.** For a card you are giving up on: closes the pane, removes the worktree, deletes the branch with `-D`, and files the card as `archived`. The one gesture in the board that destroys work knowingly, so it names what it is about to lose — "Throw away 3 commits and uncommitted work?" — and takes a second tap to mean it.
- Cleanup and discard now also handle a card whose workspace **herdr no longer knows** (a restart, a workspace closed by hand): the checkout is removed through git instead. Those were unreachable from the phone forever — `git branch -d` refuses while a worktree holds the branch, and nothing else in the app removes one.

### Notes
- `discard` is a separate action, not a `force` flag on cleanup, precisely so it cannot be reached for to make a refusal go away. It is the only thing here that skips the gate — overriding that gate is what it *is*.
- A discarded session is recorded as `abandoned`, and the card as `archived`, never `done`: a card whose branch was thrown away was not finished.
- Closing a *workspace* has no equivalent in the app (upstream closes panes and tabs only), which is why a finished card's space used to linger with no way to shift it. The card's own Clean up / Discard is that door.

## [0.45.0] - 2026-07-29

### Changed
- **Merge & done, PR & done — one gesture instead of two.** The natural order is "mark it done, then merge it", and it is the broken one: filing a card ends its session, so the agent that could settle a merge conflict is gone by the time the merge finds one. Integrating now files the card itself, and only if the integration succeeded. A failed merge leaves the card exactly where it was, agent included.
- `Done` is no longer offered on its own while the branch still holds commits — the card screen points at the combined button instead.

### Fixed
- Archiving a card whose agent was still running recorded the session as `done`. It is `abandoned`: interrupting a task is not finishing it, and the journal shouldn't claim a completion that never happened.

### Notes
- The order — close the session, set the column, ask for the closing report — now lives in one function, so the manual Done and the combined gesture cannot drift apart on it.

## [0.44.1] - 2026-07-29

### Fixed
- **git speaks the system's language, and we were reading it in English.** On a French system a conflict announces itself as `CONFLIT`, so the merge path's conflict test never matched: a conflict was reported as a generic git failure, with no offer to hand it to the agent. Every git and `gh` subprocess now runs under `LC_ALL=C`.
- **Merge no longer refuses just because the base has uncommitted changes.** Measured: git merges over changes it doesn't touch and preserves them — the common case, since the card worked elsewhere in the tree — and refuses by itself, before changing a byte, when they would collide. It knows the exact intersection; the old check only guessed, and blocked most merges for a collision that wasn't there.
- A merge that really would overwrite uncommitted work now says which files, and that nothing was changed.

### Notes
- That last case is deliberately not automated. A stash/pop around the merge conflicts in the working tree exactly when it matters, and an agent committing those changes would be putting a message on work nobody has decided to keep. **Open a PR** needs none of it — it never touches the base.

## [0.44.0] - 2026-07-29

### Added
- **The copilot checks for a duplicate.** A new card is triaged against the cards already on the board for the same repo; if it repeats one, the card links to it and says so. A suggestion, not a verdict — it never merges, never blocks a start, and "Not a duplicate" is one tap. `done` cards stay candidates: "you already did this last week" is the duplicate you are least likely to remember.

### Fixed
- A refused integration showed `/api/cards/…/integration → 409 {…}` with the reason off the end of the line. The bridge's own sentence is now what reaches the screen.
- Merge is disabled, with the reason, when the base has uncommitted changes or isn't checked out — refusals the client can see coming shouldn't need a failed tap to surface.

### Notes
- The suggestion is only ever made on a single card, never on a split: which of four fresh sub-tasks a duplicate would mean is a question the answer doesn't contain.
- The id the copilot answers with is checked against the board (exists, not itself, same repo) before it lands. An unverified id would put a dead link on a card, which is worse than no link.
- At most 60 candidates ride in the prompt, newest first — a board of hundreds would bury the note being triaged under its own history.

## [0.43.0] - 2026-07-29

### Added
- **The end of a branch's life, from the card.** A card with a branch now says where it stands (`3 commits not in main`), and offers four gestures: **Merge into main** (local, nothing pushed), **Open a PR** (pushes the branch, never touches the base), **Let the agent resolve it** after a conflict, and **Clean up worktree** once the work is in.
- A merge conflict is handed back to the card's own agent, which merges the base **into its branch** and settles it there — so the main repository never enters a conflicted state.

### Notes
- Every action refuses before it acts, and the gate is shared by the button, the request and the subprocess: nothing to merge · uncommitted work in the card's checkout · a dirty base · the base not checked out · not yet integrated. A refusal is a sentence on the card, never a repository left in a state nobody asked for.
- A conflicting merge is `--abort`ed before the request returns. The operator is on a phone and cannot resolve anything there.
- Cleanup is refused while the branch holds commits nobody else has, and `git branch -d` is the second lock on that door.
- `.board/` no longer counts as uncommitted work. It is this bridge's own scratch directory, so it is untracked in nearly every card checkout — counting it would have refused every cleanup, forever. Caught against a real worktree.
- The integration state is read ON DEMAND, never on the 1.5 s card poll: it costs git subprocesses.

## [0.42.0] - 2026-07-29

### Added
- **"The copilot has this card."** A card being rewritten or reviewed now says so — on its tile and on the card screen. Until now a card waiting on the copilot looked exactly like one it had abandoned, or like a copilot that was switched off.

### Notes
- In memory, never a column: a bridge restart cancels whatever was in flight, and the set forgets it in the same instant. The wrapup marker is the opposite case and stays in the database — there the work continues in an agent that outlives the bridge.

## [0.41.0] - 2026-07-29

### Added
- **A closing report.** Filing a card as Done asks its agent for one last note: what it actually did, a line per acceptance criterion (met / partly / not), and what it left out. It lands on the card and feeds the copilot's review — so what was left undone becomes the next cards instead of being lost with the pane.
- The copilot now reviews a card the operator files as `done`, not only one that lands in `review` on its own.

### Notes
- The report is asked for after the card is filed, never before: the card is already `done` and its session already closed, so nothing here can move it back. Reuses the handoff's asynchronous machine (marker in a column so a pending request survives a restart, 30-minute deadline, and the note ON DISK as the real "finished writing" signal). The pane is untouched, per [ADR 0002](./.adr/0002-a-manual-status-ends-the-session-not-the-pane.md).
- Filing a card as Backlog / Ready / Archive asks for nothing — those mean "not finished".

## [0.40.1] - 2026-07-29

### Fixed
- A card moved by hand to Done / Backlog / Ready / Archive now **stays there**. It didn't: the next poll reconciled it back to whatever its pane was doing, silently. Moving out of the live columns ends the card's session; the pane is left alone.
- A finished card no longer bounces in and out of `review` every turn. Herdr reports `done` for an instant then `idle` for as long as the agent waits at its prompt, and the board mirrored both — seen live, seven transitions in one session.
- That bounce made the copilot's review a **race**: it only reviews a card that is in `review` on the tick it looks, so a finished task could go unreviewed with nothing to say so.

### Notes
- [ADR 0002](./.adr/0002-a-manual-status-ends-the-session-not-the-pane.md) — why the session ends and the pane doesn't, and why neither herdr nor the copilot can be asked to decide a task is finished.

## [0.40.0] - 2026-07-29

### Added
- `COLLIE_BOARD_COPILOT_WORKSPACE` — what the copilot's workspace (and its agent) is called in the herd. Default `board`, unchanged.

### Fixed
- The comment claiming the copilot was found *by label* — it is found by working directory, and always has been. A wrong comment about the one thing that keeps a restart from stacking a second copilot is worse than none.
- `collie-board-ctl.test.sh` leaked `BUN_INSTALL` into the "bun off PATH" case, so it passed against the developer's real bun instead of the fixture — green for the wrong reason on any dev shell that sets it.

### Notes
- Renaming is cosmetic and safe: adoption is by `cwd`, so a rename can never orphan the running copilot. It names the *next* workspace — one already open in the herd keeps its label until you close it. Nothing ever closes that workspace; it survives a bridge restart on purpose.

## [0.39.0] - 2026-07-29

### Added
- **"Keep my wording — no rewrite" on the new-card sheet.** For the card you have already worded exactly. On by default, because a dictated dump is what that box is for.

### Notes
- Implemented by withholding `rawInput`, not by a new column. Creating a card with one is the **only** thing that makes the copilot act unasked (`board-routes.ts` gates on exactly that field); every later run is a button, and since 0.38.0 a confirmed one. So "leave this card alone" is already expressible in a field the schema defines as "a dump, to be processed" — a per-card flag would have been a second way to say the same thing, plus a migration. The spec is set either way, so the card is never left empty.
- The toggle resets to on each time the sheet opens: it describes one card, not a standing preference. `COLLIE_BOARD_COPILOT=off` remains the way to mean "never, for anything".

## [0.38.1] - 2026-07-29

### Fixed
- **The reformulate confirmation followed you to the next card.** One `<CardRoute />` serves every `/card/:cardId`, so the component is not remounted when you move between cards — an armed confirmation stayed armed and would have fired on the next card's first tap. The exact opposite of a guard. Reset on card id. (f5b9668)
- **A rejected save said nothing.** Linking two cards can now fail for a reason you can act on ("that would make a loop"), where before a patch only failed if the bridge was unreachable — and neither `save()` had a `catch`, so the sheet just sat there looking saved. It surfaces the bridge's message and keeps the sheet open.
- The editor re-seeded its fields from `card`, which is a new object on every poll that changes anything — typing into the spec while an agent moved the card would have been wiped. Keyed on `card.id`: opening the sheet is the moment to read the card.

### Changed
- `card-journal.tsx` exported a function called `describe`, which collides with the test runner's own — the test had to alias it on import, which was the smell. It is `describeEvent`.

## [0.38.0] - 2026-07-29

### Added
- **Link two cards by hand.** The editor gains *Part of* and *After*, each collapsed to its current value until tapped — the same inline scrolling list as the repo picker, not a nested sheet, which on a phone is a back-button trap. No client-side cycle filter: the bridge already refuses a loop with a message that says so, and reproducing that graph walk here would put one rule in two places for a mistake that is one tap to undo.
- **Reformulate asks before it replaces a hand edit.** It works from the original dictation, so it discards what you typed — right when the copilot's draft disappointed you, wrong when you just spent five minutes on the spec. `editedByHandSince()` reads the journal to tell the two apart, and the button becomes *Replace my edits?* rather than raising a browser dialog, which on a PWA is both ugly and dismissed by reflex. A restore counts as a hand edit — it is one.

### Notes
- Validated on real data rather than fixtures: pressing Reformulate on the container that started all this produced three linked sub-tasks carrying **361–612 characters of spec and 159–377 of acceptance criteria each**, where the first version of the split had emitted three bare titles. That defect, on the cards that exposed it, is closed.

## [0.37.0] - 2026-07-29

### Added
- **The journal is readable, and an overwritten spec has a Restore button.** It rendered `card.edited {"reason":"copilot",…}` in monospace — a developer's view of a database table, and nobody restores anything from that. Each entry is a sentence now; an edit expands to the text it replaced with **Restore this version** beside it. An unrecognised event type still shows raw: a journal with holes in it is worse than one with a bit of jargon.
- The replaced text is **truncated to 160 characters in the polled card response**. The journal rides `GET /api/cards/:id`, so carrying every past spec whole would grow that response without bound with the number of rewrites. A preview is enough to *decide* — you recognise your own paragraph from its opening — and `revert` restores from the row, so the whole text is what comes back. Verified end to end.

### Fixed
- The board's conditional GET had **no timeout**, while every other fetch in the app wraps its signal in `withTimeout`. The poller only fires again once the revalidator is idle, so one fetch left pending by a black-holed link — a phone waking up, a Tailscale route gone dark — would have stopped the app polling silently and for good. (e669eab)
- 0.36.0 shipped that cache with no tests at all; six now cover the tag round-trip, the 304-returns-cached-body path, per-URL keying, and the `ApiError` status that keeps a 403 reading as an auth failure.

### Changed
- The ETag cache comment no longer restates `fetchPane`'s two invariants — it points at them. Two copies of a subtle rule is one too many.

## [0.36.0] - 2026-07-29

### Added
- **Conditional GET on the two board reads that poll.** `/api/cards` and `/api/cards/:id` carry an ETag, and an unchanged poll costs a 304 with an empty body — measured on the live board: **4718 bytes → 0**, every 1.5 s, on whichever screen is open. Same client-managed scheme as the pane mirror (`cache-control: no-store` stands for privacy, so the browser keeps nothing and the client holds the `(etag, body)` pair itself), including both of that cache's invariants: the tag is stored only *with* its body, and only *after* the body parses.

### Changed
- `ApiError` is exported from `web/src/lib/api.ts`. The loaders detect an auth failure with an `instanceof` check, so the board's own fetch had to be able to raise one — a plain `Error` would have turned a 403 from the same-origin gate into a generic "can't reach the board". (bda33bb)

### Notes
- No cache-invalidation hook, deliberately: the ETag is computed from the bridge's current data, so after a write the next poll sends a stale `If-None-Match`, the server computes a different tag, and the fresh body comes back. Verified — a `PATCH` turns the next conditional GET from 304 into 200.

## [0.35.1] - 2026-07-29

### Changed
- Review of 0.35.0's own code. `waitingOn()` had been written twice, byte for byte, in `board.tsx` and `card-group.tsx` — it lives in `board-groups.ts` beside `dependencyMet()`, where both callers already look. (34fce8e)
- The status-chip class string had been copied to four call sites and had already drifted (`px-2` here, `px-1.5` there); it is a `<CardStatusChip>`, sibling to the existing `<StatusBadge>`. `children` covers the one real variation — the collapsed group summary shows a count in the same shell.
- Two route-test suites had grown identical `ctx()` and `post()` helpers; hoisted to `routeCtx()` / `actionPost()`.

## [0.35.0] - 2026-07-28

### Added
- **The board shows a split as one entry.** A container card and its sub-tasks render together, placed in the container's derived column — which is what that derivation was for. The alternative (children scattered into their own columns with a breadcrumb) loses the fact that they are one piece of work.
- **A group's collapsed state follows its column's job**, not a stored preference: open in Blocked/Review/Working/Starting/Orphaned, where you act — hiding a blocked sub-task behind a chevron would put an extra tap on the most urgent thing on the board — and closed in Backlog/Ready/Done, where five rows for one dictation is the mess this feature exists to clean up. A tap overrides it for the session.
- **A card held back by a predecessor says so on the tile** (`after "…"`, dashed, a lock instead of a status chip) and on its own page, instead of letting Start return a 409. `dependencyMet()` mirrors the bridge's gate exactly.
- `GET /api/cards/:id` resolves `parent`, `blockedBy` and `children` — the detail page holds one card, so without them it could not name what it waits on or know it is a container. Detail only: doing it in the list would be N+1 on every poll.
- Navigation both ways — a sub-task links back to the dictation it came from, a container lists its sub-tasks. (143b314)
- A container hides its branch name: it is never checked out, so naming one is a promise nothing keeps. Clearing it in the database would not be safe — a card that became a container by hand-linking may name a real worktree from before.

## [0.34.1] - 2026-07-28

### Fixed
- `reconcileParents` listed and decoded **every card on the board, archived included, on every poll tick** to answer a question about two columns. It is one narrow `SELECT parent_id, status` now. (560df7b)
- `revert` searched `listEvents`, which is capped at 100 for the card view — so a named entry older than that answered "nothing to restore" for something the user could still see. A named entry is fetched by id, and checked to belong to this card and to be an edit. (560df7b)

## [0.34.0] - 2026-07-28

### Added
- **Every overwrite of a card's written fields is journalled with what it replaced**, and `POST /api/cards/:id/revert` (optional `{eventId}`) puts one back. No version table and no undo stack — the journal is append-only, so it already *is* the history; this only reads an entry back out. Taking an event id rather than only undoing the last change is not extra code, and it beats a stack that makes you undo three things to reach the one you meant. A revert journals as an edit too, so it can be undone in turn.

### Changed
- The "what was replaced" record moved from the copilot into **`patchCard`** — the one choke point every writer routes through. In 0.33.0 it only covered the copilot's re-run, which left a hand edit through `PATCH /api/cards/:id` silently unrecoverable; one mechanism is also the only way both stay in step. Only fields that actually changed are recorded, so `startCard` patching a branch on every launch doesn't fill the journal with "nothing was edited". (90cb727)

## [0.33.0] - 2026-07-28

### Added
- **Re-running the copilot on a container now replaces its split**, instead of silently declining to touch it. That button exists *because* the split came out wrong, so refusing the split was refusing the only thing it is for. Guarded on the state that matters rather than on a flag: the old sub-tasks are replaced only while every one of them is still untouched (backlog/ready, no branch, no workspace, no session, no children of its own). One started sub-task and the whole split is kept — a card with a worktree behind it is not something a second opinion gets to delete — and `copilot.split_kept` says so in the journal. (e52a993)

### Changed
- `copilot.reformulated` now records the title, spec and acceptance it **replaced**. A re-run overwrites a spec you may have edited by hand, and the card view already renders the journal, so the previous text is one tap away rather than gone.
- `CopilotCoordinator.reformulate`'s doc claimed it "never overwrites what a human typed". It always did, and only the branch was ever held back. The comment now describes the code.

## [0.32.0] - 2026-07-28

### Added
- **A split now produces real cards, linked.** The copilot's `split_suggestion` was a list of *titles*, so a dictated note naming three tasks became three context-free stubs that had to be rewritten by hand — while the dump they came from, the only place that context existed, sat open in front of the copilot. Each entry is now a whole card (spec + acceptance), and `split` replaces `split_suggestion` (the old name still parses).
- **`card.parent_id` and `card.depends_on`** — provenance and ordering, kept apart on purpose. A card with children is a **container**: it holds the original dictation, isn't startable, and derives its status from its children (urgency first, so one blocked child outranks three that are working).
- **The dependency is a gate, never a trigger.** A card that declares a predecessor refuses to start until it is `done` and names what it waits on; a finished predecessor makes its successor start*able*, and you start it. Nothing here ever launches an agent on its own.
- **A dependent card forks from its predecessor's branch**, not from the repo's base — a serial task needs the previous one's code, not a summary of it — and its prompt says so, with the predecessor's review notes. The resolved base is persisted, so the card's diff still shows only its own work.

### Changed
- The reformulation prompt decides one-task-vs-several first, and on "several" puts *every* task in `split` with the top-level card as their container. It used to keep one task at the top level, which is how the same work ended up on two cards.
- `depends_on` is an index pointing **backward** in the split list, so a dependency cycle is unrepresentable rather than merely unlikely. Hand edits go through an explicit cycle check (`PATCH /api/cards/<id>` → 400).

### Fixed
- Node 24+ defines a `localStorage` global that stays undefined without `--localstorage-file` and shadows jsdom's, so 17 frontend tests broke the day the machine's Node was upgraded, with nothing in the repo having changed. The test setup installs a real one when it's missing.

## [0.31.0] - 2026-07-28

### Changed
- **Line wrap now defaults ON below 640px.** The pane mirror shipped with `wrap: false`, so on a phone most lines ran off the edge and reading it meant panning horizontally — measured on a real herd, panes run a median of 81 columns and a max of 233 against the ~50 a phone shows. The default follows the viewport rather than flipping globally: no-wrap is right on a wide screen, where column alignment is what makes a TUI's boxes readable. The existing toggle still wins the moment it is touched.
- The card's file-diff sheet wraps on a phone too, in pure CSS (`sm:` breakpoint), so it follows a rotation with no re-render.

## [0.30.2] - 2026-07-28

### Fixed
- An unexpected throw in a board route reached `Bun.serve` and came back as a 500 **HTML** page to a client polling JSON, with the cause visible only in `journalctl`. `handleBoardRoute` now nets those into `{ok:false, kind:"internal"}` and logs them.

### Notes
- A repository under `/tmp` is invisible to the service: the unit sets `PrivateTmp=yes`, so git fails with `ENOENT … posix_spawn 'git'` — which reads as "git is missing" when it is the working directory that is. Documented in the README.

## [0.30.1] - 2026-07-28

### Fixed
- Two GNU-only commands in the fork's own additions, both of which would have failed on macOS — a platform this plugin declares support for: `date -Iseconds` in `setup` (BSD `date` has no `-I`) and `stat -c '%a'` in the control-script tests (BSD wants `stat -f '%A'`).

## [0.30.0] - 2026-07-28

### Added
- **macOS gets the exact transcript resolution too.** `processStartedAt()` falls back from `/proc/<pid>/stat` to `ps -o etime=`, so the PID→transcript match works on both platforms Collie targets rather than degrading on one of them — macOS's `birthtime` support is native on APFS/HFS+, so giving up there for want of a start time would have been perverse. `etime` rather than `lstart`: the latter is locale-dependent (it prints `mar. juil. 28 …` here). Verified against `/proc` on the same process: 1.3 s apart.

### Fixed
- `parseEtime("-1:00")` returned 60 seconds — an empty days field parsed as 0. It matches a strict grammar now.

## [0.29.1] - 2026-07-28

### Added
- `UPSTREAM_PRS.md` — the upstream PR ledger: each generic brick with the commits that carry it, the files, and whether it is a clean cherry-pick or needs extraction. `CLAUDE.md` now requires updating it in the same commit that introduces a PR-able change.

### Fixed
- `processStartedAt()` rejects a computed start time in the future or before boot — the only way a wrong `USER_HZ` could manifest, and it now degrades to the by-directory fallback instead of returning a confident bad number.

## [0.29.0] - 2026-07-28

### Added
- **Exact transcript resolution without herdr's integration** (`bridge/proc.ts`, `TranscriptSource.resolveForProcess`). `pane.process_info` gives a pane's foreground PID, `/proc/<pid>/stat` its start time, and the session log born closest after it is that process's — measured gap on this machine: 7 s. This removes the one place the cwd fallback could be WRONG rather than merely absent: two agents live in one directory made "newest file in the folder" a coin flip, and a coin flip there means reporting another session's context. Degrades to the cwd guess with no `/proc` (macOS/Windows) or no birth times.
- **`POST /api/cards/:id/reformulate`** + a Reformulate button: hand a card back to the copilot. Creation already does this, so it covers the two cases it can't — a card written while the copilot was off, and a reformulation you didn't like.
- **Card editing** (`web/src/components/card-editor.tsx`): title, spec, acceptance criteria (as a list, not a newline blob) and base ref. Until now the only way to change a spec was to delete the card, which also threw away its sessions and journal. The branch is deliberately not editable — a worktree may exist at it.

## [0.28.0] - 2026-07-28

### Fixed
- **Every card's first prompt could be silently swallowed.** Claude Code shows a "Is this a project you trust?" dialog the first time it runs in a directory — and herdr reports `interactive_ready: true` while it is up, so there is no state to wait for. The prompt text is eaten by the select and its Enter answers the dialog: nothing typed, nothing runs, pane looks normal. **Every card gets a brand-new worktree directory**, so this hit every card. `promptAndConfirm(..., { firstAfterLaunch: true })` now verifies the agent actually started working and re-sends once.
- **The copilot never adopted its existing pane.** `ensurePane()` always created a new workspace, so after any bridge restart `agent.start` failed with `agent_name_taken` (herdr agent names are globally unique) — leaving an orphan `board` workspace behind each time. It now adopts a running agent in its work dir, or relaunches into a leftover shell.
- **The copilot swallowed every error silently.** `catch { return null }` with no output is why the two bugs above took an hour to find. Failures are logged, and a failed request drops the pane so the next one rebuilds.
- **State dir was still upstream Collie's** — `~/.local/state/collie` instead of `~/.local/state/collie-board`. A fork-rename miss (the path is built from separate segments, so the rename pass didn't match it). Move an existing one by hand: `mv ~/.local/state/collie ~/.local/state/collie-board` **with the service stopped** — a running agent caches its cwd as a string and will keep writing to the old path.

### Changed
- `Copilot` takes a snapshot accessor (for adoption) and injectable request timings (so the tests don't wait five minutes).

## [0.27.0] - 2026-07-28

### Added
- **Cold start for the repo picker**: with no cards and an empty herd the list used to be blank. The scan now falls back to conventional locations (`~/git`, `~/code`, `~/dev`, `~/src`, `~/projects`, `~/work`, `~/repos`, `~/Documents/GitHub`) when `COLLIE_BOARD_REPO_ROOTS` isn't set. Measured at 12 ms for 27 repos. Explicit config REPLACES the defaults.
- **Hide a repo** — long-press in the picker; `repo_pref` table, `POST /api/repos/hide`, `GET /api/repos?all=1`, and an "*N* hidden — show" toggle. This is the only thing the board stores about a repo, because it's the only thing it can't derive: a scan finds every repo you own and has no idea which ones you card.
- The sheet drops straight into manual path entry when nothing is found at all, instead of showing a lone "type a path instead" link.

### Fixed
- `listRepos()` reached for `homedir()` / `existsSync` internally, so its own tests found the machine's real repositories. Scan roots are resolved by the caller.
- A hidden repo no longer costs a `git symbolic-ref` to resolve a default branch that will never be shown.

## [0.26.0] - 2026-07-28

### Added
- **Repo picker on the new-card sheet** (`bridge/repos.ts`, `GET /api/repos`). Typing a path on a phone was the worst part of creating a card. The list is DERIVED, not stored: repos you have carded (`card.repo_path`, newest first) + repos open in the herd (pane `cwd` → `git rev-parse`) + an opt-in scan root (`COLLIE_BOARD_REPO_ROOTS`).
- The repo's default branch pre-fills the base ref — `origin/HEAD` first, so a repo sitting on a previous card's branch doesn't fork the next card off it.
- A card's own worktree collapses onto its source repo via `--git-common-dir`, so "start a card in another card's worktree" is never offered.
- Manual path entry stays available for a repo the bridge cannot know about.

### Notes
- No `repo` table on purpose: it would be a second copy of `card.repo_path` with nothing to invalidate it, so a moved or deleted repo would sit in the picker forever.
- `workspace.worktree.repo_root` is NOT a usable source — live-verified on herdr 0.7.5, it is populated for some workspaces and not others (one of four, all git repos). Pane `cwd` is the field that is always there.

## [0.25.1] - 2026-07-28

### Fixed
- **`start` failed with "bun not found" on a completely standard install.** Herdr runs plugin actions in a non-interactive shell, so the `~/.bun/bin` entry bun's installer adds to your shell rc doesn't apply. `resolve_bun()` now also checks `$BUN_INSTALL/bin`, `~/.bun/bin`, `/usr/local/bin` and `/opt/homebrew/bin`, and the error message names the real cause.
- `tailscale status --json | bun` ran under `pipefail`, so a tailscale that is installed but not connected killed the whole script through `set -e` instead of degrading to "unknown". Output is captured before it is piped.
- `self_dnsname` / the setup helpers called bare `bun`, so they degraded silently (empty URL, no derived config) in exactly the environment that couldn't find bun on PATH. They use the resolved path.
- `tailscale serve` failures are now diagnosed from what tailscale actually said: "serve config denied" is a permission (`sudo tailscale set --operator=$USER`), not the missing-certificate case the https branch used to blame unconditionally.

## [0.25.0] - 2026-07-28

### Added
- `collie-board-ctl.sh setup` (+ a `setup` plugin action): first-run bootstrap. Preflight (bun / herdr / socket / tailscale), links the plugin, and **derives `COLLIE_BOARD_TRUSTED_USER` and `COLLIE_BOARD_PUBLIC_HOSTS` from `tailscale status`** — the two security settings people skip. Detects a tailnet with no HTTPS certificate and writes the `SERVE_MODE=http` fallback instead of letting `serve` fail.
- Refuses to touch an existing `.env`: it reports what's missing and prints the exact lines. Starts nothing, publishes nothing.

## [0.24.0] - 2026-07-28

### Added
- **Agent adapters** (`bridge/adapters.ts`, `adapters/agents.toml`): the four points where agents diverge — launch kind, context-reset command, whether the transcript is readable, whether a native session id is reported. Merged per FIELD from `~/.config/collie-board/agents.toml`, so overriding one line doesn't restate the table.
- The context tracker skips agents whose transcript format isn't readable (level 3 by construction), and the copilot takes its reset command from the table.
- `UPSTREAM.md` — what is PR-able, what is fork-only, and the (short) list of upstream files this fork touches.
- README: a board section with configuration, endpoints and what is deliberately not built. `ARCHITECTURE.md` §9 and the fork's rules in `CLAUDE.md`.

## [0.23.0] - 2026-07-28

### Added
- **Copilot** (`bridge/copilot.ts`) — one long-lived agent in a dedicated `board` workspace, driven through the same `agent.prompt` the cards use. No API key, no SDK; the session is openable in the TUI when an answer goes wrong.
- Output contract is a FILE, never terminal scraping: each prompt ends with "write the JSON to `.board/out/<id>.json`", and the file appearing is the completion signal.
- **Reformulation** — a dictated brain dump becomes title + spec + acceptance criteria + branch name, in the background (creating a card stays instant). `split_suggestion` becomes extra backlog cards.
- **Post-`done` review** — verdict + notes + todos from `git diff --stat` and the handoff note, never the full diff. The todos become cards, which is what refills the board from what agents left undone.
- Serialised to one request at a time (one pane is one queue), `/clear` every 8 requests, and **off by default**: `COLLIE_BOARD_COPILOT=on`. Also `COLLIE_BOARD_COPILOT_KIND`, `COLLIE_BOARD_COPILOT_CLEAR`.

### Fixed
- `launchAgent()` is now the single path for starting an agent (retry on `agent_pane_busy`, then wait for `interactive_ready`). Calling `agent.start` directly is how you get a pane with a shell prompt and no agent in it — which is exactly what the copilot did on its first run.

## [0.22.0] - 2026-07-28

### Added
- **Handoff** (`bridge/handoff.ts`, `POST /api/cards/:id/handoff`): the outgoing agent writes `.board/handoff.md`, the pane is replaced in the SAME workspace (same worktree, same branch), and the incoming agent opens on the note plus the original spec. Sessions chain on the card.
- Asynchronous by design — the request only prompts; the poll loop completes the swap once the note lands. The marker is a database column (`session.handoff_requested_at`), so a pending handoff survives a bridge restart.
- Additive schema migrations in `BoardDb.migrate()`.
- PWA: Hand-off button (prominent past `COLLIE_BOARD_HANDOFF_PCT`), pending state, and each session's note readable inline on the card.

### Fixed
- **`agent.prompt` does not reliably submit.** Live-verified on herdr 0.7.5: a multi-line prompt lands in Claude Code's box as `[Pasted text #N]` and just sits there; one `Enter` afterwards submits it untouched. `promptAndConfirm()` now checks the agent actually started working and nudges with `Enter` when it didn't — the same "read it back and look" rule Collie already applies to replies.
- `.board/` is excluded from a card's diff — it's board plumbing, not the card's work.

## [0.21.0] - 2026-07-28

### Added
- **Card diff** (`bridge/git.ts`, `GET /api/cards/:id/diff?mode=stat|file&path=`): the card's checkout against its fork point, so committed AND uncommitted work show up, plus untracked files (which `git diff` cannot see). `--stat` first on mobile, tap for the unified patch.
- **Context gauge** (`bridge/context.ts`, `latestUsage()` in `bridge/transcript.ts`): input + cache_creation + cache_read of the newest non-sidechain assistant turn, refreshed per pane every 30 s off the existing poll.
- The gauge is pushed to herdr with `pane.report_metadata`, so it renders as `$ctx` in the TUI's Agents sidebar too. TTL'd (90 s) so a stopped bridge leaves no stale figure.
- `TranscriptSource.resolveByCwd()` — finds an agent's log from the directory it was launched in, for the (default) case where herdr reports no `agent_session`.
- Config: `COLLIE_BOARD_CTX_WINDOW` (default 200000; set 1000000 for a 1M-context model).

### Notes
- Level 2 of the telemetry design (a transitions/output heuristic) is **deliberately not built** — see the header of `bridge/context.ts`. Level 3 (no gauge, Handoff always available) is the degradation.
- herdr reports `agent_session` only once `herdr integration install claude` has run; without it, Collie's own pane History is unavailable too. The gauge works either way thanks to the cwd fallback.

## [0.20.0] - 2026-07-28

### Added
- **Start a card from the phone**: `POST /api/cards/:id/start` runs `worktree.create` → `agent.start` → readiness poll → `agent.prompt` (spec + acceptance criteria) and opens a session. 1 card = 1 branch = 1 workspace.
- `POST /api/cards/:id/prompt` — a follow-up instruction to the card's running agent.
- Concurrency semaphore (`COLLIE_BOARD_MAX_AGENTS`, default 3), counted from the database so a restart doesn't forget.
- Config: `COLLIE_BOARD_AGENT_KIND`, `COLLIE_BOARD_MAX_AGENTS`, `COLLIE_BOARD_BRANCH_PREFIX`, `COLLIE_BOARD_HANDOFF_PCT`.
- PWA: Start / Relaunch button and a prompt box on the card page.

### Fixed
- `bridge/herdr-client.ts`: per-request timeout, so `agent.start` isn't judged by the 5 s RPC budget.

### Notes — herdr 0.7.5, live-probed 2026-07-28
- `agent.start` does **not** wait for readiness (returns in ~2 ms, `launch_pending: true`); prompting in that window fails `agent_not_ready`. The bridge polls `agent.get` for `interactive_ready` instead.
- `agent.start` right after `worktree.create` fails `agent_pane_busy` while the shell sources its rc — retried, and only on that code.
- `agent.start` names must match `^[a-z][a-z0-9_-]{0,31}$`, so a branch name can't be used as-is.
- `worktree.create` reuses an existing BRANCH, but fails if the checkout DIRECTORY exists; `worktree.open` is idempotent and returns `already_open` — that pair is the relaunch path.

## [0.19.0] - 2026-07-28

### Added
- **Cards** — a durable board on top of the ephemeral herd: `bridge/db.ts` (bun:sqlite, raw SQL, no ORM), `bridge/cards.ts`, `bridge/board-routes.ts`.
- Card reconciliation rides the existing `session.snapshot` poll: a pane that vanishes moves its card to `orphaned` (never an error) and closes its session as `lost`; a live pane drives the card's column from `agent_status`.
- REST: `GET/POST /api/cards`, `GET/PATCH/DELETE /api/cards/:id`, `GET /api/cards/:id/{sessions,events}` — all behind the existing `guard()`, all audited.
- PWA: `/board` (columns, urgency first) and `/card/:id` (spec, acceptance, session chain, journal), plus a Board row on the dashboard.

## [0.18.0] - 2026-07-28

### Changed
- Forked upstream Collie as **Collie Board**: plugin id `herdr.collie-board`, systemd unit `collie-board`, env prefix `COLLIE_BOARD_*`, default port 8788, config/state dirs `~/.config/collie-board` / `~/.local/state/collie-board`, control script `scripts/collie-board-ctl.sh` — so both plugins can be installed on one machine.
- Upstream release check is opt-in via `COLLIE_BOARD_UPDATE_REPO`; the local `bridgeStale` detector is unchanged.
- `LICENSE` keeps Collie's MIT copyright and adds the fork's.

## [0.17.0] - 2026-07-27

### Fixed
- **A reply sent while an agent dialog was focused answered the dialog instead.** The submit key approved whatever option was highlighted (Claude defaults to "Yes") and the message was destroyed, while the bridge reported success. Sending now refuses outright while a dialog is up, and otherwise types first and only submits once the text is verified in the input box (#34) — thanks @maikschuheida-spec

### Changed
- Free-text replies on harnesses with a block grammar (Claude) are two steps — type, verify, submit — so "Sent ✓" now means the text was seen in the input box. Harnesses without an adapter keep the previous one-shot send

## [0.16.1] - 2026-07-27

### Fixed
- `/api/config` is now gated like every other endpoint — it was the one route that skipped the same-origin check and `COLLIE_PUBLIC_HOSTS`, noted by @Optic00 in #32 (a54afd9)

## [0.16.0] - 2026-07-27

### Added
- Bring-your-own-tunnel deployment path documented as **Variant E** — NetBird, ZeroTier, Cloudflare Tunnel (6550041)
- `scripts/collie-ctl.test.sh` — first lifecycle coverage for the control script, wired into the pre-push hook (a004449, 65889da)

### Fixed
- `unserve`/`uninstall` no longer remove a `tailscale serve` mapping Collie didn't create, and `start` no longer replaces one (a004449, thanks @iamtimmy)
- A front door that fails to publish no longer aborts `start` before the status banner (65889da)

## [0.15.0] - 2026-07-26

### Added
- Pane conversation history read from the agent's own transcript — scroll back past the live mirror (77dff7c)
- Windows support for the bridge: dials herdr's named pipe through `node:net`, one code path for both platforms (#25, #27) — thanks @mikebenner and @bwright2810 (dd6610d)
- `COLLIE_HERDR_DIAL=auto|net|bun` forces the dialer; `net` exercises the Windows path on Linux/macOS (f662834)

### Changed
- **Breaking, only if `COLLIE_DEVICE_HEADER` is set:** a request arriving *without* the device header is now read-only. It previously got full write access, which let any tailnet client reach the bridge's own URL and skip the proxy that injects the header. Front doors that inject it on every request are unaffected; direct loopback/MagicDNS access now needs the header sent by hand (#28) — thanks @Optic00 (8ed715d)

### Fixed
- A 401/403 no longer renders as an endless "reconnecting" banner — an access refusal now says so and offers Reload (#30) — thanks @Optic00 (7bdcbfb)

## [0.14.2] - 2026-07-23

### Added
- Paste an image straight from the clipboard into the composer, same upload path as the picker (#24) (ad6957b)

## [0.14.1] - 2026-07-22

### Fixed
- `collie-ctl.sh self_dnsname` shelled out to `node`, which Collie never requires — now uses `bun` (#22) — thanks @jz-wilson (a61f3d1)

## [0.14.0] - 2026-07-21

### Added
- Alt modifier in the nav tray — `alt+<key>` chords now reachable from the phone (#19) — thanks @bnivanov (d1dc947)
- Modifiers combine (checkbox, not radio): `ctrl+shift+p`, `alt+shift+p`, even triple chords (#20) (d1dc947)
- Modifier lock — tap an armed modifier again to keep it armed across presses and Sends; Clear or a third tap releases (#20) (d1dc947)

### Changed
- HERDR_API.md: multi-modifier chords live-verified in any order against Herdr 0.7.3, cross-confirmed on 0.7.4 by @bnivanov (b505c4e)

## [0.13.2] - 2026-07-20

### Fixed
- Tabs render in Herdr's reported order instead of stable-number order, so a reorder in Herdr survives to the screen — thanks @iFwu (a16478f)
- Tapping raw terminal output focuses the composer synchronously, keeping iOS's user-activation window so the software keyboard opens — thanks @iFwu (a78ccfd)

## [0.13.1] - 2026-07-20

### Fixed
- Taking over or sending a draft no longer permanently mutes the preview for that same text — the handled key resets once the host line clears (7153639)
- Send's pre-clear sweep overshoot widened 8 → 32 so host typing inside the poll gap can't leave a remnant (7153639)
- A scrollback line starting with `❯` can no longer pin a bogus session name — only the live (bottommost) prompt decides (808cce7)

## [0.13.0] - 2026-07-19

### Added
- Long-press a pane pill for a pane actions sheet — rename + two-tap close (5b50941, c713551, 90210ce, ea20df0)
- Pane rename end-to-end: `pane.rename` RPC, bridge route, label threading (99c8808)
- Tab rename + tab close (blast-radius confirm) via the same long-press sheet on tab chips (a9664b5, 37a470e)
- Claude's own `/rename` session name surfaced on cards, headers, and the switcher (d22fdd7)
- Read-only "Draft in terminal" preview with explicit Take over — the composer input is exclusively phone-owned (4b6f0ac, 10fa28d)
- Self-update without the service worker: `X-Collie-Build` on polled responses, auto-reload or tap-to-update banner (8d13622)
- Instant offline navigation — during a known outage, routes serve the last good snapshot instead of hanging on a dead fetch (b756edd)
- Busy strip on genuinely hung loads: navigations >500ms, background polls >6s (e886541, 3bfaa1c, 06516c4)
- `-dev` marker in the build stamp for non-release builds (3e785f4)

### Changed
- One shared `AppHeader` for dashboard, space, and pane — same components underneath, stale status badges dim during outages (29432c2)
- Connection status is a single animated top bar — amber "reconnecting…" after 4s of trouble, red with Retry at 15s, green flash on recovery; no header pill (394e6fe, b2dd50e)
- Switcher sections carry status-colored bullets; per-row close removed (switching is the only action there) (3918c69)
- `assets/*` served immutable, everything else `no-cache` — proxy caches can no longer starve `/sw.js` updates (8d13622)

### Fixed
- Own in-flight reply no longer flagged as a stranded terminal draft (e8462f9)
- Wrapped multi-line drafts and the new background-agents footer no longer break input-box detection (829fc7e, d9521e3)
- `navigator.onLine` never gates polling or liveness — lying flags can't wedge the app or fake outages (d31ffb8, 394e6fe)
- One shared connection-lost clock; escalation survives route changes and app switches until a poll succeeds (1486e07, 5949885)
- Sustained outages escalate everywhere — boot splash, header, banner — with Retry/Reload (0cbbac1, 4d89588, 4494cf5)
- Gallop sprite re-centered; the dog never freezes mid-stride (rest state is the static icon) (3c7174a, 394e6fe)
- Offline banner no longer overlaps the sticky header (bf98a88)

## [0.12.0] - 2026-07-17

### Added
- `COLLIE_SKIP_SERVE=1` env var to disable tailscale serve entirely — bridge stays on loopback only, ideal for deployments behind a reverse proxy (Caddy, Nginx, etc.) — thanks @diogenesc (ad5833a)
- `COLLIE_PUBLIC_URL` — `collie-ctl.sh status` banner shows your real reverse-proxy URL instead of a placeholder (4b043be)
- Bridge startup warning when `COLLIE_TRUSTED_USER` is set under `COLLIE_SKIP_SERVE=1` — the identity gate is inert without tailscale serve injecting `Tailscale-User-Login`; use `COLLIE_DEVICE_HEADER` (4b043be)
- README Variant C — reverse proxy as the only front door (no Tailscale), with Caddy example and required env (76019f7)

### Changed
- `collie-ctl.sh unserve`/`uninstall` always attempt serve teardown, even under `COLLIE_SKIP_SERVE=1` — a stale mapping from before the flag flip would keep publishing the app (4b043be)
- Security posture docs: "tailscale serve is the sole ingress" → "exactly one hardened front door" (tailscale serve or a conforming reverse proxy) across README, ARCHITECTURE, CLAUDE.md (76019f7)

## [0.11.1] - 2026-07-16

### Fixed
- Opening a tab/pane lands on the live tail — terminal `<pre>` no longer steals vertical scroll from the message list; stickiness also re-pins when content grows (04bf6fc)

## [0.11.0] - 2026-07-15

### Added
- Pluggable harness-adapter architecture: a `HarnessAdapter` registry replaces the single Claude-only gate, Claude's detectors move to `lib/harness/claude/`, and a core race-guard engine (`lib/harness/guard.ts`) is the only module that may touch the network — an import fence (enforced by `fence.test.ts` under `bun run test`) + a conformance suite let contributors add codex/pi/opencode (see `HARNESS_CONTRIBUTING.md`)
- multiSelect AskUserQuestion support: checkbox options up-level to tappable checkbox rows (terminal is source of truth), with a closed-loop Submit that navigates the pointer to Submit and verifies before Enter (never blind-sends), plus the review/confirm screen
- Prompt overlay: interactive prompts render in a bordered `bg-card` panel that lifts the whole dialog off the terminal mirror, with elevated option rows, leading key-digit badges, and a family-aware caption
- Update notifications: a footer banner (linking to the GitHub release) and an opt-out web-push when a newer release is published upstream or the running bridge is behind the on-disk code — checks the repo's tags over anonymous HTTPS, stamps its own sources for the restart signal, a Settings "check for updates" button forces an immediate check, an `updates` notify pref is the off-switch, and update/restart are surfaced as location-independent Herdr plugin actions

### Changed
- Keys and Quick menus dock in-flow above the controls row instead of a fixed overlay, so the terminal mirror shrinks and re-pins to the bottom (ResizeObserver) — the prompt/cursor stays visible; both buttons are toggles
- Prompt option rows compacted (tighter padding, snug line-height) so a multi-option dialog fits the phone viewport
- "Sent" status toast moved from a bottom overlay (which covered the terminal tail) to a slim in-flow row below the header
- Build stamp marks a dirty working tree (`<sha>-dirty`), so the footer no longer claims HEAD when the build carries uncommitted work
- multiSelect Submit is ~2s instead of ~15s: the pointer walk re-reads the actual position each step and stops on "Submit", instead of polling for the bottom row after every key (which timed out ~2.8s per step)

### Fixed
- Prompt-select + wizard grammars: a numbered list in a dialog body (e.g. a plan's steps) no longer breaks menu detection — the menu is taken as the trailing `1..m` run, so plan-approval prompts up-level correctly

## [0.10.3] - 2026-07-12

### Fixed
- `collie-ctl.sh build` installs the root dependency tree (not just `web/`) before typechecking, so a fresh Herdr install no longer fails with TS2688 "Cannot find type definition file for 'bun'" (03f409f, #9)

## [0.10.2] - 2026-07-12

### Fixed
- Composer Send clears a stranded draft off the terminal `❯` line (ctrl+k + Backspace) before typing so replies no longer accumulate on the prompt; a clean prompt skips the clear (cd1cc25)
- Bridge settles ~350ms between typing and Enter so the TUI reliably accepts the submit key (cd1cc25)

## [0.10.1] - 2026-07-11

### Fixed
- Terminal mirror defaults to no-wrap for table alignment like desktop Herdr; clearer borders/typography (font 12, muted-foreground box-drawing); pane stays viewport-width — toggle Wrap on in View for prose (85f777b)

## [0.10.0] - 2026-07-10

### Added
- Herdr session switcher: one bridge fronts every named herdr session — `?session=` on the API, `?s=` in the app, a sessions summary in the snapshot, per-session notification slots, and a `COLLIE_MULTI_SESSION` kill-switch (8fa1f20)
- Space detail is a deep-linkable route (`/space/:spaceId`) with a working browser Back button, replacing the in-home drill-in state (0e5f9c8)
- Terminal-draft recovery: a queued-then-recalled message stranded on the "❯" input line surfaces as a composer chip, with "Edit here" to clear the line and adopt the text cleanly (46dcf35)

### Changed
- Dashboard leads with "Needs you" — agents awaiting your input sit at the top, above the spaces overview (1d92592)
- Dashboard, space, and settings scroll inside a viewport-clipped region instead of the whole document (2aa9272)
- Session switcher and the session chip are dashboard-only, keeping the in-space and pane headers clean (bb0048d, ba56ba9)
- Header polish: consistent compact height across the dashboard and inside a space, zinc-800 nav chrome, a ringed Collie mark, a smaller pane-header agent logo, and the keyboard-only quick-keys strip removed (6250e0c, 9da7195, 35db0e5, ba56ba9)
- Security posture documents that `COLLIE_MULTI_SESSION` (default on) fronts every named session under the config root (fcb0b7d)

### Fixed
- Deep-linking a space that never existed shows "Space not found" rather than "Space closed" (fcb0b7d)

## [0.9.1] - 2026-07-09

### Security
- Removed one-tap yes/no reply buttons from push notifications — they POSTed to the terminal without opening the app, i.e. approving blind. Notifications now only deep-link to the pane (cb26ee0)

## [0.9.0] - 2026-07-07

### Changed
- Quick keys mimic a physical keyboard on both surfaces: Esc top-left, Tab below it, inverted-T arrows, Enter top-right; Keys sheet gains a full-width spacebar (2f70662)
- Attach image lives in the reply row (usable without the phone keyboard open); digits leave the inline strip — the 123 tab remains (2f70662)
- Header collie logo is transparent like the gallop sprite — removed favicon.svg's baked-in gray backing rect (3f05da8)

## [0.8.0] - 2026-07-07

### Added
- Poll herdr 0.7.2's `session.snapshot` — one RPC per tick instead of three list calls; permanent fallback to the list trio on older servers (5687bbf)
- Event-poked polling: `events.subscribe` stream triggers immediate debounced re-polls; interval relaxes to `COLLIE_POLL_IDLE_MS` (default 12s) while the stream is healthy (5687bbf)

### Changed
- HERDR_API.md re-verified against herdr 0.7.2 / protocol 16; terminal observe/control filed under ARCHITECTURE.md Future ideas (aad94b3)

## [0.7.0] - 2026-07-06

### Added
- Notification type prefs: Settings "Notify when" toggles per agent status, bridge-wide; default pushes only "Needs input" (blocked) — "Finished" (done) is off (98cf5d2)

### Changed
- Push sends carry a `collie-herd` topic + 6h TTL: an offline device now gets one current summary on reconnect instead of replaying every queued update (98cf5d2)
- Disabling a notification kind retracts its pending/outstanding alerts immediately (98cf5d2)

## [0.6.0] - 2026-07-06

### Added
- First-paint PWA splash: the galloping collie shows before React mounts (299f632)
- Keys sheet: `Ctrl` modifier + visible key queue — compose chords/sequences, review, Send as one call; dialer-size digits on a `123` tab (515f795)

### Changed
- Header Collie mark matches the agent logo (2rem, aligned across screens); Find lives in the composer View row; placeholder is just "Type a reply…" (11385ee)

### Fixed
- Option taps no longer pop the phone keyboard or steal the note editor's focus (11385ee)
- Stalled connections no longer zombify the app: fetch timeouts (10s/20s/60s), polls supersede a wedged revalidation at 12s, and the collie gallops within 2.5s of a stalled load or pane-tap navigation (e6ad939)

## [0.5.0] - 2026-07-05

### Added
- **Preview-variant question notes.** Claude Code's *preview* AskUserQuestion — a single-select
  question whose options carry a `preview` field (the mockup/snippet pane, footer hint
  `n to add notes`) — is lifted into a native block that surfaces the per-question note affordance.
  A note (attach / edit / remove) is driven from the native option UI and applies **per question**,
  not per option row. Delivery uses the verified staged keystroke choreography
  (`n` → confirm the input focused → clear → paste the text via the reply path → `Escape` to blur,
  each stage verified rendered before the next fires; `Enter` is never sent, since it would submit
  the dialog — see `web/src/lib/grammar/NOTES_NOTES.md`), and option selection is the two-step
  digit → verify-pointer → `Enter` recipe. Race-guarded like the other dialog blocks (a stale tap on
  a drifted dialog aborts before anything irreversible is sent). Claude-scoped (`hasBlockGrammar`)
  and web-only; the standard non-preview select and wizard steps are unaffected (pressing `n` there
  is a no-op, so no notes UI is shown).

### Security
- **Preview-note tap guard hardened to region-signature parity.** The preview dialog's race guard now
  carries a pointer- and note-independent **core signature** (the subject/question/stepper above the
  options joined with the option rows' left column, `❯` normalised) — matching the 0.4.0 `signature`
  parity the prompt/wizard guards already had. It is enforced at entry AND on **every** mid-flight
  acceptance/drift check, so a same-shaped successor dialog (identical question + labels, different
  subject) can no longer be answered by a stale tap: no digit-then-`Enter` or `Enter` is sent unless
  the fresh read's core signature byte-matches what the user saw. The blur poll is now three-valued
  (ok / drifted / timeout) so the Escape-retry fires only on a genuine swallowed key — never after the
  dialog drifted or vanished (which a blind second Escape could cancel / interrupt). Pasted note text
  is stripped of C0/C1 control bytes (ESC, BEL, …) before it can reach the focused input.

## [0.4.0] - 2026-07-05

### Added
- **Block-based terminal renderer.** Pane rendering now flows through a semantic Block AST (styled
  lines → typed blocks → React components) instead of a flat span mirror. The raw-block foundation is
  byte-for-byte identical to the old mirror, but it's the seam every feature below builds on —
  detected regions are lifted into native blocks in place, and anything unrecognized falls back to
  the raw mirror. Scoped to Claude Code (`hasBlockGrammar`); every other agent renders the plain
  mirror, since their TUIs are unverified.
- **Native prompt buttons.** A Claude single-choice dialog at the buffer tail (select, permission,
  trust, plan approval) is lifted out of the mirror and rendered as tappable buttons; a tap sends the
  per-family keystrokes (digit, or digit+Enter for AskUserQuestion), guarded so a stale tap on a
  scrolled-up menu can't fire. The agent's own input box/statusline are stripped so they don't
  duplicate the composer.
- **Status strip.** The stripped statusline (model · ctx% · cwd · branch · tokens) is re-surfaced as
  a slim line above the composer, so the branch/context stays visible instead of vanishing with the
  input-box chrome.
- **Submission progress bar.** A slim indeterminate bar across the top of the app while any mutation
  (reply, keys, prompt tap, upload, tab/space create, close, snooze) is in flight; background polling
  never triggers it, and a 120ms delay means a fast action never flashes it.
- **Raw-terminal escape hatch.** A View toggle (terminal icon) that turns off the block renderer —
  native prompt buttons, chrome stripping, status strip — and shows the plain mirror, so a
  mis-detected/mis-rendered dialog can always be driven by hand with the keys pad. Persisted.
- **Multi-question wizard.** A multi-question AskUserQuestion (the `☒ Focus area ☐ Scope ✔ Submit`
  stepper) now renders as a native step-by-step wizard instead of bailing to the raw mirror: the
  stepper chips (answered/current per question), the current question's options as tappable buttons
  (one digit each — verified: a wizard digit instant-selects and advances), back/next step
  navigation, and the final Submit review step (answers echoed, submit/cancel). Incremental
  round-trip: every tap is a single race-guarded keystroke re-derived against a fresh read; the TUI
  stays the source of truth. Choreography + fixtures documented in
  `web/src/lib/grammar/WIZARD_NOTES.md`.
- **Galloping Collie loader.** The mascot now doubles as the app's activity indicator: a 6-frame
  gallop sprite (`web/public/dog-gallop.png`, a 768×128 transparent strip) stepped through with a
  pure-CSS `steps(6)` animation (no JS timers). At rest it's the familiar static app icon
  (`favicon.svg`); it springs into the gallop on the boot splash while the first snapshot loads and
  whenever the connection isn't live (connecting / reconnecting / offline), settling back to the
  static icon once live. Honours `prefers-reduced-motion`. New `DogGallop` component; rough
  first-pass art to be replaced with higher-quality frames.

### Changed
- **One consistent top-left mark on every screen.** The Collie is now the brand + home button +
  connection loader in a single shared `CollieHome` component, rendered identically on the dashboard
  and inside a pane — so the header's top-left always means the same thing (previously a "stacks"
  icon inside a pane vs. the Collie logo on the dashboard). Inside a pane the Collie gallops on
  reconnect from the same global connection state as the dashboard (shared `isConnecting` predicate).

### Removed
- **The pane's Nav-hub drawer** (the left "stacks" drawer). It was redundant now that the Collie
  handles Home, the swipe-up switcher already covers pane switching/closing, and the breadcrumb
  covers cross-space jumps — removed along with its `SpaceList` component. The swipe-up switcher now
  appears whenever a pane is open, so even the last pane stays closable.

### Fixed
- **Multi-question AskUserQuestion no longer mis-parsed.** A multi-step AskUserQuestion (the
  `☒ Focus area  ☐ Scope  ✔ Submit` stepper) was detected as a single-question select and answered
  with one digit+Enter — submitting a half-filled form. It's now recognized as a wizard and left as
  the raw mirror (drive it with the keys pad, or via the new escape hatch) rather than mis-sending.

### Security
- **Prompt/wizard taps are guarded against same-shaped successor dialogs.** The tap race guard now
  compares a byte-signature of the whole dialog region — including the subject above the options (the
  diff/command being approved), not just the question and option labels. So a tap on a frozen mirror
  can no longer approve a *different* action that happens to render an identical-looking prompt (e.g.
  a second edit to the same file after the first was answered elsewhere). Herdr's `revision` is a
  stub, so this content signature is the load-bearing freshness check.

## [0.3.0] - 2026-07-03

A full-codebase review pass: four audit agents (backend, frontend, security, ops/product) swept the
tree; everything they found was verified, fixed, and the top feature gaps were built.

### Added
- **Reply from the notification.** Needs-you pushes now carry up to two quick-reply action buttons
  (agent-aware: codex gets `yes`/`no`, others `yes`/`continue`; bridge sends `quickReplies` in the
  payload). Tapping one POSTs the reply straight from the service worker and confirms with a silent
  "Sent ✓" — no app open needed. Body tap still deep-links as before.
- **Find in output.** A magnifier in the pane header opens a find bar: case-insensitive match over
  the visible buffer, match count, prev/next that cooperates with the scroll-freeze, highlights
  rendered through the same React-text-node path (XSS boundary untouched).
- **Load older scrollback.** A "load older" row at the top of the mirror grows the fetched window
  600 lines at a time (up to 5000; the bridge clamps reads at 10000), preserving your scroll
  position across the refetch.
- **Destructive-input confirm.** Replies matching a reviewed pattern list (`rm -rf`, `sudo`,
  `git push --force`, `dd if=`, `mkfs`, redirects to system paths, …) flip Send into a two-tap
  "Really send?" state for ~3s — same pattern the `/clear` palette action already used.
- **Audit log.** Every write action (reply, keys, upload, tab/workspace create, pane close) appends
  a single JSONL line — timestamp, action, pane, device, truncated params — to
  `<state-dir>/audit.log` (mode 0600). Audit failures never block the action itself.
- `COLLIE_PUBLIC_HOSTS` env var — an explicit Host-header allowlist. When set, requests addressed
  to any other Host are rejected before origin logic, defeating DNS rebinding. Strongly
  recommended (set it to your MagicDNS name); effectively mandatory with `COLLIE_SERVE_MODE=http`.
- Startup warnings when `COLLIE_TRUSTED_USER` or `COLLIE_PUBLIC_HOSTS` is unset — parity with the
  existing bind/allowlist warnings, since an empty trusted-user means any tailnet device has write
  access.
- Uploaded images are now swept after 48h (was: kept forever).

### Changed
- **Builds are gated.** `bun run build` (root) and `collie-ctl.sh build` now typecheck bridge and
  web before building, and build into `dist-staging` with an atomic swap — a failed build can no
  longer leave an empty `web/dist` serving 503s. The pre-push hook typechecks both sides too
  (`SKIP_TYPECHECK=1` to bypass once). Root tsconfig now enforces `noUnusedLocals/Parameters`.
- **Write requests without an `Origin` header are rejected** unless they arrive on loopback
  (browsers always send Origin on POST; curl-on-host keeps working).
- Idle lock is now timestamp-based: backgrounding/foregrounding the app no longer resets the
  countdown, and returning past the deadline locks immediately.
- The composer moved into its own `<Composer>` component; `agent-chat.tsx` slimmed by ~230 lines.
- A reply whose text lands but whose submit keystroke fails now reports "typed into the pane but
  not submitted — check the pane before resending" (and `textDelivered: true`) instead of a generic
  error that invited double-sends.
- systemd unit hardened (`NoNewPrivileges`, `PrivateTmp`) and made persistent
  (`StartLimitIntervalSec=0`, `RestartSec=5`) so a crash-loop can't leave the service permanently
  down while you're phone-only.
- Notification deep links URL-encode the pane id; sheets manage focus (focus in on open, restore on
  close, `aria-labelledby`); space status dots gained screen-reader text; pinch-zoom re-enabled
  (removed `maximum-scale=1`).

### Fixed
- **Socket leak on RPC timeout** — a stalled Herdr left the Unix-socket FD open on every timed-out
  request; under the 1.5s poll cadence this exhausted file descriptors and wedged the bridge. Every
  terminal path now closes the socket.
- **UTF-8 corruption across socket chunks** — multi-byte characters (box drawing, emoji) straddling
  a socket-read boundary rendered as `�`; replies are now stream-decoded.
- **Overlapping polls** — a slow Herdr let 1.5s ticks pile up 3-4 concurrent polls; a tick is now
  skipped while the previous poll is in flight.
- **Upload buffering** — a too-large upload was buffered fully into RAM before the 10MB check;
  oversized `Content-Length` is now rejected up front and `Bun.serve` caps request bodies at 12MB.
- Push subscription saves are serialized and written atomically (temp+rename); concurrent
  add/prune can no longer drop a subscription. State files are written 0600 in 0700 dirs.
- First PWA load no longer flashes an immediate reload (service-worker `controllerchange` on
  initial claim was treated as an update).
- A rotated VAPID key now unsubscribes the stale push subscription and re-subscribes fresh instead
  of silently dead-ending pushes.
- Superseded loader revalidations are aborted (`request.signal` threaded through); raw key presses
  debounce their revalidate (one refetch per burst instead of one per keystroke).
- Slash-command insert appends to the draft instead of overwriting it; tap-to-focus no longer
  collapses an active text selection (copying pane output works now).
- `envInt` config parsing rejects garbage and out-of-range values (negative poll/debounce
  intervals, invalid ports) with a warning instead of silently accepting them.
- Static-file path guard now checks the directory boundary (`dist` vs `dist-*`); `?lines=` is
  clamped; API/static responses carry `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: no-referrer`; graceful shutdown drains in-flight requests.
- Pre-commit version guard now also covers `web/vite.config.ts`, `web/index.html`,
  `web/package.json`, `web/public/`, `systemd/`, and root `package.json`, and requires the new
  version to sort strictly above the old one.

## [0.2.0] - 2026-06-30

### Changed
- **Smarter push notifications.** A blocked/done alert is no longer fire-and-forget. Each one now
  waits a short **debounce window** (`COLLIE_NOTIFY_DELAY_MS`, default 30s) before it sends; an agent
  you clear at your desk within that window never reaches your phone. Alerts that *do* fire are
  **retracted** automatically once the agent resolves (or its pane closes), so handled work stops
  piling up on your lock screen. The service worker also **suppresses** the system notification when a
  Collie tab is already open and visible (the in-app status surfaces it instead).
- **Coalesced into one notification.** The whole herd shares a single notification slot: one agent
  shows the named, deep-linked alert; several collapse into a *"N agents need you"* digest (tap → the
  triage home) that updates in place as agents come and go, instead of stacking N separate alerts.

### Added
- **Do Not Disturb / snooze** (Settings → *Do not disturb*): pause all push for 30m / 1h / 4h, or
  resume early. Server-enforced and self-expiring, so it quiets every device — and it clears whatever
  is already on the lock screen the moment you snooze. The current deadline rides the snapshot, so it
  stays in sync across devices.
- `COLLIE_NOTIFY_DELAY_MS` env var — the push debounce window in ms (default `30000`; `0` notifies on
  the next tick with no debounce).
- `POST /api/notifications/snooze` — set/clear the global snooze (`{ snoozedUntil: number | null }`);
  the active deadline is reported on the snapshot as `notifications.snoozedUntil`.

## [0.1.0] - 2026-06-30

Initial public release of **Collie** — a phone web UI to monitor and reply to your Herdr agent
herd over Tailscale.

### Added
- **Mobile-first PWA** (Vite + React + TypeScript + Tailwind v4 + shadcn): a triage dashboard
  (Spaces overview + Needs-you / Working / Idle agent groups), a per-agent colored terminal mirror,
  an agent-aware slash-command palette (Claude Code, Codex, pi, opencode), a special-keys pad with
  inline arrows/Tab, per-agent brand icons, image upload, and animated view transitions. Installable,
  with an auto-updating service worker and a build-stamp footer.
- **Bun/TypeScript bridge** over Herdr's Unix socket: a polled live snapshot (adaptive cadence,
  gzip + `ETag`/`304`) plus reply / keys / upload endpoints, and space/tab/pane management (create
  shell panes, switch, kill) through a unified nav hub.
- **Runs as a `systemd --user` service** supervised independently of Herdr, with a `tailscale serve`
  launcher (`scripts/collie-ctl.sh`) and a thin Herdr plugin (`herdr.collie`) exposing
  start / stop / restart / status / url / version / update / uninstall actions. One-command update
  (pull → rebuild → restart → re-link) for the linked checkout.
- **Optional Web Push (VAPID) notifications** when an agent needs you, with a custom service-worker
  push handler that renders the real message and deep-links the tap to the agent's pane.
- **Security posture:** loopback-only bind, `tailscale serve` as the sole ingress (never `funnel`),
  a same-origin gate, an optional `COLLIE_TRUSTED_USER` identity check, optional per-device
  authorisation via a trusted upstream header, a strict CSP, and terminal output rendered as React
  text nodes (the XSS boundary).
