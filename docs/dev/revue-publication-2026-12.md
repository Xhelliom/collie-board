# Revue avant publication — ce qui sera critiqué (décembre 2026)

**Statut :** revue, aucun code modifié. Relevé sur `main` à `8c603418c` (0.397.0), le 2026-12-05.
**Point de vue :** un développeur expérimenté qui découvre le dépôt sur GitHub après un lien HN ou
Reddit, et qui cherche ce qui cloche.

**Fait préalable : le dépôt est déjà public** (`gh repo view` : `visibility: PUBLIC`, fork GitHub de
`AltanS/collie`). Rien ci-dessous n'est « à ne pas exposer » : c'est déjà exposé. La question est ce
qu'on corrige avant d'attirer des lecteurs.

Gravité : **bloquant** (à régler avant d'en parler) · **gênant** (sera relevé, se défend mal) ·
**cosmétique**. Coût : **S** (moins d'une demi-journée) · **M** (un à trois jours) · **L** (plus).

## Les 10 critiques qu'on lira en premier

1. **« Une page web ouverte sur la machine peut taper dans vos terminaux. »** La protection contre le
   DNS rebinding est désactivée par défaut ; l'installation se contente d'un avertissement
   (`bridge/server.ts:1468-1472`). → [S1](#s1)
2. **« La frontière agent / opérateur est un en-tête que l'agent choisit d'envoyer. »** Et la route
   qui fixe la commande exécutée par le bridge n'a même pas ce refus
   (`bridge/board-routes.ts:644-662`). → [S2](#s2)
3. **« `bun audit` : 7 vulnérabilités en production, 77 en tout. »** Toutes celles de production sont
   dans `react-router`, corrigées en 7.18.2 ; le lockfile est à 7.18.0. → [S6](#s6)
4. **« 715 versions en cinq mois, un commit sur quatre est un commit de release, 532 branches
   `board/*` sur le dépôt. »** Lu comme du code produit en masse par des agents, sans tri. → [I1](#i1), [I2](#i2)
5. **« Une fonction de 1 700 lignes pour le routage, un fichier de 4 300 lignes pour la base, un
   composant React de 1 280 lignes. »** → [Q1](#q1), [Q2](#q2), [Q3](#q3)
6. **« Aucun linter. La config ESLint se dit elle-même ASPIRATIONAL, et le code contient des
   `eslint-disable`. »** → [Q5](#q5)
7. **« La CSP est "testée" en lisant le texte de `server.ts`. Aucun test ne passe par une requête
   HTTP. »** → [T1](#t1), [T2](#t2)
8. **« README en anglais, puis ADR, CHANGELOG, commits et docs moitié en français. »** → [I3](#i3)
9. **« Des commits signés `t <t@t>`, une adresse Gmail personnelle dans l'historique, l'adresse
   e-mail d'un tiers dans une fixture. »** → [D1](#d1), [D2](#d2), [D3](#d3)
10. **« Pas de `SECURITY.md`, pas de modèle de menace, pour un outil qui se décrit comme un shell à
    distance. »** Et la doc affirme que trois fichiers seulement lancent des commandes : c'est faux.
    → [S7](#s7), [S8](#s8)

## Ce qui se défend bien (à dire quand on répond)

- Le README annonce la couleur : « remote shell access », section sécurité avant l'installation.
- Rendu sans `innerHTML` nulle part ; liens filtrés (`web/src/lib/markdown.ts:56-75`) ; livrables HTML
  servis sous `CSP: sandbox`, SVG refusé, `realpath` avant tout service de fichier.
- Toutes les commandes partent en argv, jamais par un shell ; `--` devant les chemins du client ;
  branches commençant par `-` refusées.
- TypeScript strict des deux côtés : 0 `@ts-ignore`, 1 `any` côté web, 9 côté bridge, 1 TODO.
- Environ 4 200 tests, aucun `skip`/`only`, aucun snapshot ; `checkAccess` couvert finement.
- i18n typée (anglais + français côte à côte, traduction manquante = erreur de type) et un test qui
  interdit le texte en dur.
- 72 ADR numérotés sans trou, attribution du projet d'origine propre (LICENSE, README, UPSTREAM.md).
- Aucun secret trouvé, ni dans l'arbre ni dans l'historique (voir [§4](#4-données-personnelles-et-secrets)).

---

## 1. Sécurité vue de l'extérieur

<a id="s1"></a>
### S1 — La protection contre le DNS rebinding est désactivée par défaut — **bloquant**, S

- **Où :** `bridge/server.ts:1468-1472` et `:1486-1490` ; `bridge/config.ts:339` ;
  `scripts/collie-board-ctl.sh:819` ; `.env.example:80`.
- **Constat :** le `Host` n'est validé que si `COLLIE_BOARD_PUBLIC_HOSTS` est renseigné, et il est vide
  par défaut. Le contrôle d'origine accepte `Origin == Host`. Une page hostile dont le nom se résout
  ensuite vers `127.0.0.1` présente un `Host` et une `Origin` identiques et passe, en lecture comme en
  écriture. Le script d'installation détecte le nom MagicDNS mais ne fait qu'afficher un
  avertissement.
- **Pourquoi ça compte :** c'est l'attaque classique contre un service local, et le commentaire du
  code la décrit lui-même. Un outil « shell à distance » qui la laisse ouverte par défaut sera cité en
  premier.
- **Correction :** refuser par défaut tout `Host` qui n'est ni loopback ni un hôte connu. À
  l'installation, écrire le nom MagicDNS détecté dans `.env`, comme le script le fait déjà pour
  `TRUSTED_USER`. Garder une variable pour désactiver, pas pour activer.

<a id="s2"></a>
### S2 — La frontière agent / opérateur repose sur un en-tête déclaré — **bloquant** (le trou du gate), M à L (le fond)

- **Où :** `bridge/board-routes.ts:199` (`x-collie-pane`) ; 8 refus conditionnels du type
  `if (req.headers.get(PANE_HEADER)?.trim()) return 403` (par ex. `:675`) ; `bridge/mcp.ts:44` ;
  `bridge/board-routes.ts:644-662` (route du gate).
- **Constat :** les gestes réservés à l'opérateur (lancer un lot, fusionner une PR, revenir en
  arrière, verdict de recette) ne sont refusés que si l'appelant envoie l'en-tête. Un agent qui
  l'omet est traité comme l'opérateur. Pire, la route qui fixe le **gate** — la commande que le bridge
  exécutera dans un checkout — n'a pas ce refus, alors que sa voisine immédiate l'a et que son propre
  commentaire dit « remote execution by another name ».
- **Pourquoi ça compte :** `CLAUDE.md` écrit « provenance is derived, never declared ». Elle est
  dérivée d'un en-tête que l'appelant choisit. Un agent sous injection de prompt peut se faire
  exécuter une commande hors de son propre périmètre de permissions.
- **Correction :** tout de suite (S), ajouter le refus sur la route du gate et écrire noir sur blanc
  que la frontière est une convention. Sur le fond (M à L), identifier le panneau côté serveur : un
  secret par panneau injecté au lancement, exigé sur les routes agent ; sans secret, pas de geste
  d'opérateur depuis le loopback hors navigateur.

<a id="s3"></a>
### S3 — Aucun jeton : tout processus local est administrateur — **gênant**, M

- **Où :** `bridge/server.ts:1495-1508`.
- **Constat :** une requête sans `Origin` vers un `Host` loopback est acceptée en écriture. Tout
  processus de la machine, quel que soit son utilisateur, lit les panneaux, tape dans les terminaux,
  pousse du code. Le README le dit honnêtement.
- **Pourquoi ça compte :** « documenté » ne suffit pas sur une machine partagée ou un serveur de
  développement ; la critique « pas d'authentification locale » viendra.
- **Correction :** secret aléatoire créé au premier démarrage (`0600`, répertoire d'état), exigé sur
  le loopback, relayé par `bridge/mcp.ts` et par l'environnement des agents lancés. Se combine avec S2.

<a id="s4"></a>
### S4 — L'identité Tailscale ne bloque que le désaccord, pas l'absence — **gênant**, S

- **Où :** `bridge/server.ts:1500-1505` ; `README.md:212`.
- **Constat :** `if (login && login !== trustedUser)`. Sans en-tête, la requête passe. Le README
  l'assume en comptant sur `tailscale serve` pour toujours l'injecter.
- **Non vérifié :** si `tailscale serve` omet l'en-tête pour les nœuds tagués ou partagés. Si oui, un
  tel nœud atteint toute la surface.
- **Correction :** quand `trustedUser` est défini et que le `Host` n'est pas loopback, une absence
  vaut refus. (Le loopback reste à part : les agents locaux n'envoient pas cet en-tête — voir S3.)

<a id="s5"></a>
### S5 — Le dépôt d'une carte est une chaîne libre du client — **gênant**, S à M

- **Où :** `bridge/card-fields.ts:20` ; `bridge/board-routes.ts:286-300` ; `bridge/cards.ts:717-730`
  (`trustFolder`) ; affirmation contraire dans `bridge/git.ts:18`.
- **Constat :** `repoPath` vient du corps de la requête, sans liste blanche. Le bridge y lance ensuite
  git, y crée un worktree et **pré-approuve le dossier dans `~/.claude.json`**, ce qui supprime la
  boîte de confiance de Claude Code. `git.ts` dit pourtant que le chemin « is server-side, never from
  the request ».
- **Pourquoi ça compte :** pointer une carte vers un dépôt piégé fait exécuter sa configuration git,
  ses hooks et ses réglages d'agent. Et la phrase de `git.ts` sera citée contre le projet.
- **Correction :** n'accepter que les dépôts déjà enregistrés par l'opérateur ; corriger le
  commentaire ; rendre la pré-approbation désactivable par dépôt.

<a id="s6"></a>
### S6 — Dépendances et CI — **bloquant** pour `react-router`, S

- **Où :** `web/package.json:22`, `web/bun.lock:921` ; `.github/workflows/ci.yml`, `release.yml:38,42`.
- **Constat (relevé par un sous-agent avec `bun audit`, non relancé par moi) :** 7 vulnérabilités en
  production, toutes `react-router` 7.18.0, corrigées en 7.18.2 ; 77 au total avec l'outillage de
  build. Actions GitHub référencées par tag mutable (`@v4`, `@v2`), pas par SHA. `ci.yml` n'a pas de
  bloc `permissions`. `@types/bun` est en `latest`.
- **Correction :** monter `react-router`, puis les dépendances de build ; épingler les actions par
  SHA ; `permissions: contents: read` sur la CI ; ajouter `bun audit --prod` à la CI.

<a id="s7"></a>
### S7 — Pas de `SECURITY.md`, pas de modèle de menace écrit — **bloquant**, S

- **Où :** racine du dépôt (absent) ; la section sécurité du `README.md` en tient lieu.
- **Constat :** aucun canal de signalement, aucune page qui dise ce contre quoi le projet protège et
  ce qu'il ne protège pas (S2, S3, injection de prompt entre agents, pré-approbation de dossier).
- **Correction :** `SECURITY.md` (contact privé GitHub, versions suivies) et une page « modèle de
  menace » d'un écran : qui est de confiance, ce que vaut chaque barrière, ce qui est une convention.

<a id="s8"></a>
### S8 — « Seuls trois fichiers lancent des commandes » : inexact — **gênant**, S

- **Où :** `CLAUDE.md` (règle du board) et ADR 0020, contre `bridge/rollback.ts:51`,
  `bridge/usage.ts:106`, `bridge/proc.ts:105`, `bridge/deps.ts:18`.
- **Constat :** quatre autres fichiers du bridge lancent un processus (`herdr`, `claude`, `ps`,
  `bun install`). Tous en argv, aucune injection trouvée. Mais `bun install` exécute les scripts
  d'installation du dépôt de la carte, et le gate est un simple découpage sur les espaces.
- **Correction :** corriger la règle (liste exacte, ou une seule fonction de lancement partagée et un
  test qui échoue sur tout autre `Bun.spawn`).

<a id="s9"></a>
### S9 — Texte court tapé dans un terminal sans filtrage — **gênant**, S

- **Où :** `bridge/paste.ts:27-31`.
- **Constat :** les caractères de contrôle ne sont retirés que pour un texte de plus de 800
  caractères et seulement vers Claude Code. En dessous, ou vers un autre programme, le texte part tel
  quel, séquences d'échappement comprises.
- **Correction :** filtrer partout où le texte ne vient pas de la saisie directe de l'opérateur
  (specs de cartes, commentaires, textes venus d'un agent).

<a id="s10"></a>
### S10 — Divers — **cosmétique**, S chacun

- CSP posée seulement sur les réponses HTML (`bridge/server.ts:1727`) ; ajouter `object-src 'none'`
  et `form-action 'self'` (`:104-107`).
- Modèle Whisper téléchargé sans somme de contrôle (`bridge/transcribe.ts:33-110`).
- `audit.log` garde le texte des réponses, sans rotation repérée (`bridge/server.ts:1132-1137`).
- Unité systemd peu durcie ; la raison est écrite (ADR 0008), à rappeler dans `SECURITY.md`.

---

## 2. Qualité du code

<a id="q1"></a>
### Q1 — `route()` : une fonction d'environ 1 700 lignes — **gênant**, L

- **Où :** `bridge/board-routes.ts:474-2166` ; `bridge/server.ts:143` (`startServer`, environ 600
  lignes).
- **Constat :** une chaîne de conditions sur le chemin ; garde, méthode et audit recopiés dans chaque
  bloc (61 appels à `ctx.guard`). Pas de table de routes.
- **Pourquoi ça compte :** c'est exactement la structure où l'on oublie une garde — S2 en est un
  exemple réel.
- **Correction :** une table `{ chemin, méthode, niveau, réservé à l'opérateur, handler }` ; les
  handlers par domaine, comme le font déjà `project-routes.ts`, `cost-routes.ts`, `flow-routes.ts`.
  La garde devient une donnée, donc testable d'un coup (voir T1).

<a id="q2"></a>
### Q2 — `db.ts` : 4 322 lignes, une classe pour tout, migrations artisanales — **gênant**, L (découpe) + M (migrations)

- **Où :** `bridge/db.ts` (classe `BoardDb` à partir de `:1755`, `migrate()` à `:1862`, backfills
  `:1975-1987`).
- **Constat :** schéma, types, validations, cartes, lots, phases, journal, sauvegarde dans un seul
  fichier. Les migrations sont des `ALTER TABLE ADD COLUMN` pilotés par `PRAGMA table_info`, sans
  `user_version` ni liste ordonnée ; aucun test « base ancienne → schéma courant ».
- **Pourquoi ça compte :** une mise à jour qui abîme la base d'un utilisateur est la pire première
  expérience ; et le fichier est le plus gros du dépôt.
- **Correction :** d'abord `PRAGMA user_version` + migrations numérotées en transaction + un test par
  ancien schéma (M). Ensuite seulement découper en `schema`, `migrate` et un module par agrégat (L).

<a id="q3"></a>
### Q3 — `card.tsx` : 3 229 lignes, composant principal d'environ 1 280 — **gênant**, M à L

- **Où :** `web/src/routes/card.tsx:164-1445` (`CardRoute`, 14 `useState`), `:1809-2357`
  (`IntegrationSection`). Même forme, en plus petit : `web/src/lib/board.ts` (1 797 lignes, environ
  200 exports), `agent-chat.tsx`, `roadmap.tsx`, `project.tsx`, `documents.tsx`.
- **Correction :** dossier `routes/card/`, un fichier par section, un hook par préoccupation.
  `lib/board.ts` scindé en types / appels / helpers derrière un fichier d'export.

<a id="q4"></a>
### Q4 — Contrat bridge ↔ web recopié à la main, et imports croisés — **gênant**, M

- **Où :** `web/src/lib/types.ts:2-3` (« deliberate duplicate ») ; à l'inverse `bridge/mcp.ts:13` et
  `bridge/state-engine.ts:4` importent depuis `web/src/`.
- **Constat :** les types de l'API existent en deux exemplaires sans contrôle de dérive, alors que le
  bridge importe déjà du code du front. La séparation invoquée n'existe plus.
- **Correction :** un dossier `shared/` (types et les deux modules déjà partagés), importé des deux
  côtés.

<a id="q5"></a>
### Q5 — Aucun linter ni formateur — **gênant**, S

- **Où :** `web/eslint.config.mjs:1-10` (se déclare « ASPIRATIONAL », ESLint n'est pas installé) ;
  12 `eslint-disable` dans `web/src` (par ex. `routes/card.tsx:221`) ; rien à la racine.
- **Pourquoi ça compte :** désactiver une règle qu'on n'exécute pas ressemble à du décor ; les
  dépendances de hooks ne sont vérifiées par personne.
- **Correction :** un outil, branché en CI (Biome, ou ESLint + `react-hooks`). Sinon supprimer la
  config et les directives.

<a id="q6"></a>
### Q6 — Commentaires qui racontent l'histoire, posture « fork » périmée — **gênant**, M

- **Où :** `bridge/board-routes.ts:1-5` et `web/src/lib/board.ts:1-3` (« keeps the diff against
  upstream… rebasing stays trivial ») alors que l'ADR 0059 dit le contraire ; 72 mentions de
  `upstream` dans le code hors tests ; `bridge/db.ts:1976` (« 0.22: … ») ; `CLAUDE.md:91` (unité
  `collie` puis `collie-board` dans la même ligne).
- **Constat :** environ 24 % des lignes du bridge sont des commentaires (35 % dans `copilot.ts`) ;
  quelque 330 lignes citent un ADR, un audit, un numéro de PR ou de lot.
- **Correction :** une passe : le pourquoi en une ligne, un renvoi à l'ADR, plus de récit de version,
  plus de « upstream » au présent.

<a id="q7"></a>
### Q7 — Vocabulaire métier français dans un code anglais — **cosmétique**, S

- **Où :** `lot` (environ 500 occurrences côté web), `recette` (`bridge/recette.ts`,
  `parseRecetteBody`), `fiche`, `endOfLot` (`bridge/autonomy.ts:65`).
- **Constat :** code et commentaires sont anglais à 99 % ; seuls les mots du domaine sont français.
- **Correction :** un glossaire dans `ARCHITECTURE.md` (lot, recette, fiche, phase). Ne pas renommer.

<a id="q8"></a>
### Q8 — Petits restes — **cosmétique**, S chacun

- `herdr-app-mod/gpui-kit.d.ts` : 22 630 lignes versionnées alors que son en-tête dit « add to your
  .gitignore » (`:1`). C'est le plus gros fichier du dépôt.
- `tsconfig.tsbuildinfo` versionné à la racine.
- Code sans appelant : `useSession` (`web/src/lib/session.ts:19`), `criteriaCount`
  (`web/src/lib/board.ts:205`). Un outil comme `knip` en trouverait d'autres (non confirmé).
- `clamp()` copié à l'identique (`bridge/transcript.ts:237`, `bridge/opencode-transcript.ts:85`).
- 10 `fetch` hors de `web/src/lib/api.ts` (`lib/push.ts:102`, `lib/backup.ts:71`, `hooks/use-dictation.ts:13`…).
- `<span onClick>` sans rôle ni clavier (`web/src/components/awaiting-tag.tsx:38`).
- Tailles de texte arbitraires (`text-[13px]` ×44, `text-[11px]` ×40) sans jeton.

---

## 3. Tests

<a id="t1"></a>
### T1 — Aucun test ne passe par le serveur HTTP — **gênant**, M

- **Où :** `bridge/server.ts:143` (`startServer`), `:1536` (`guard`), `:1572` (`deviceAuth`), `:1584`
  (`secure`) ; `bridge/server.test.ts:732` l'assume.
- **Constat :** `checkAccess` est bien testé en fonction pure, mais rien ne prouve qu'une route
  l'appelle. Un handler sans garde passe la CI. Réponse, envoi de touches et upload vers un panneau
  (`:1104`, `:1149`, `:1379`) ne sont appelés par aucun test.
- **Correction :** un test d'intégration qui démarre `Bun.serve` sur le port 0 avec une base en
  mémoire et un faux herdr : sans origine, origine étrangère, hôte refusé, en-têtes de sécurité,
  upload trop gros. Avec la table de Q1, un test qui parcourt toutes les routes.

<a id="t2"></a>
### T2 — Des tests qui lisent le code source — **gênant**, S

- **Où :** `bridge/pages.test.ts:98-101` (la CSP comparée au texte de `server.ts`, retours à la ligne
  compris) ; `bridge/skill.test.ts:102-104` ; `bridge/lead.test.ts:171` ;
  `web/src/components/touch-targets.test.tsx:30`.
- **Constat :** le test de CSP passe si la constante existe, même si elle n'est plus appliquée, et
  casse au premier reformatage.
- **Correction :** exporter la constante et vérifier l'en-tête d'une vraie réponse (T1). Ranger les
  garde-fous d'architecture légitimes dans un dossier nommé comme tel.

<a id="t3"></a>
### T3 — Fichiers risqués sans test propre — **gênant**, S à M chacun

- **Où :** `bridge/scrub.ts` (masquage), `web/src/components/ansi-output.tsx` (la frontière XSS citée
  dans `CLAUDE.md`), `bridge/project-routes.ts`, `bridge/orchestrator-routes.ts`,
  `bridge/template-routes.ts`, migrations de `bridge/db.ts` (voir Q2).
- **Réserve :** « sans test » veut dire « importé par aucun test », pas « jamais exécuté » ; la
  couverture n'est pas mesurée.
- **Correction :** mesurer la couverture en CI (`bun test --coverage`, Vitest) et commencer par ces
  deux fichiers de frontière.

<a id="t4"></a>
### T4 — Fichiers de test géants, fixtures recopiées — **cosmétique**, L

- **Où :** `bridge/board.test.ts` (5 510 lignes, 81 `describe`) ; `db()`/`pane()`/`snapshot()` recopiés
  dans 5 fichiers, `flush` dans 12, un faux herdr redéfini dans 15.
- **Correction :** `bridge/test-support/`, puis découper `board.test.ts` par domaine.

<a id="t5"></a>
### T5 — La CI ne construit pas l'application — **gênant**, S

- **Où :** `.github/workflows/ci.yml:25-40`.
- **Constat :** version, typage, tests. Pas de `vite build`, pas de lint, pas de couverture, pas
  d'audit des dépendances, un seul système.
- **Correction :** ajouter le build, puis Q5, T3 et S6 au même fichier.

---

## 4. Données personnelles et secrets

Méthode : motifs cherchés dans l'arbre (`git grep`) et dans **tout** l'historique local
(`git log --all -p`, 220 Mo, lignes ajoutées seulement). Les valeurs sont tronquées exprès.

**Secrets : rien trouvé.** Ni jeton GitHub, ni clé d'API, ni clé privée, ni clé Tailscale sur les
motifs usuels ; les seules correspondances sont les jeux d'essai de `bridge/redact.test.ts`. Aucun
`.env`, base ou clé versionnés. Les noms `*.ts.net` et les adresses `100.x` sont tous des exemples
(`tail1234`, `example`, `your-tailnet`).

<a id="d1"></a>
### D1 — Adresse e-mail personnelle dans l'historique public — **décision de l'opérateur**, S ou L

- **Où :** auteur d'environ 590 commits de `main` (`st…@gmail.com`) ; les autres commits du même
  auteur sont en `…@users.noreply.github.com`.
- **Constat :** déjà public et déjà moissonnable. Les deux identités pour une même personne se voient.
- **Proposition :** ne **pas** réécrire l'historique (715 étiquettes, des PR, des clones existants ;
  GitHub garde les anciens commits accessibles). Passer à l'adresse `noreply` pour la suite et ajouter
  un `.mailmap`. Réécrire seulement si l'adresse doit disparaître, en sachant que ce sera incomplet.

<a id="d2"></a>
### D2 — 97 commits signés `t <t@t>` — **gênant**, non corrigeable sans réécriture

- **Où :** `main`, du 2026-09-22 (`949b56eaa`) au 2026-10-12 (`3e2163d87`).
- **Constat :** c'est l'identité que les tests donnent à leurs dépôts jetables (`bridge/docs.test.ts`,
  `bridge/mcp.test.ts`, `bridge/worktree-sweep.test.ts`…). Elle a servi à de vrais commits pendant
  trois semaines : un test ou un agent a écrit dans la configuration du vrai dépôt.
- **Non vérifié :** lequel. Le symptôme a cessé ; la cause n'est pas identifiée.
- **Proposition :** `.mailmap` pour l'affichage ; un contrôle dans le hook de commit qui refuse
  cette identité ; chercher quel test écrit hors de son dossier temporaire.

<a id="d3"></a>
### D3 — Données de tiers dans des fixtures — **bloquant**, S

- **Où :** `web/src/fixtures/panes/claude--select-multiselect-checked.txt:10` et
  `…-single.txt:10` (adresse `…@sportsight.de`, nom d'organisation d'un tiers) ;
  `web/src/fixtures/panes/claude--plan-approval--numbered-body.txt:14,20` (`/var/home/al…`).
- **Constat :** captures d'écran de terminal héritées du projet d'origine, avec l'adresse et le
  dossier personnel de quelqu'un d'autre.
- **Proposition :** remplacer par des valeurs d'exemple. Ce sont les seules données personnelles d'un
  tiers repérées dans l'arbre.

<a id="d4"></a>
### D4 — Traces de la machine de l'opérateur — **gênant**, S

- **Où :** `docs/reference/herdr-core-api/00-ce-qu-est-herdr-core-en-trois-lignes.md:18` (nom de
  machine `stephane-…`, identifiant et pid) ; `docs/plan/lots/lot-recette-allegee-en-un-geste-72705b.md:25`
  (`/home/sw…/git/perso/…`) ; `docs/conventions/DOC_CONVENTION.md:256` (nom d'un autre projet
  personnel) ; `adapters/agents.toml:89` et `bridge/model-default.test.ts:20-53` (nom d'un serveur
  personnel de modèles, `l40s`).
- **Historique :** le chemin `/home/sw…` apparaît aussi dans d'anciennes versions de
  `docs/plan/etapes.md` (commits `42c6d186e`, `72acb4276`, `cdae992fd`, `e3dfa08c8`…).
- **Proposition :** remplacer par des valeurs d'exemple dans l'arbre ; laisser l'historique.

<a id="d5"></a>
### D5 — Le journal du board : pas publié, à une commande près — **gênant**, S

- **Où :** `refs/collie-board/journal` et `refs/collie-board/remote` (4 386 commits, 1 133 fichiers,
  10,8 Mo), en local uniquement — `git ls-remote origin 'refs/collie-board/*'` ne renvoie rien.
- **Constat :** il contient toutes les cartes (titres, specs), l'adresse e-mail (17 500 occurrences)
  et des chemins personnels. Un `git push --mirror` le publierait.
- **Proposition :** l'écrire dans `SECURITY.md` et dans la doc du partage ; un contrôle au push qui
  refuse d'envoyer ces références vers un dépôt public.

<a id="d6"></a>
### D6 — Nom complet dans le code de test — **cosmétique**, S

- **Où :** `bridge/board.test.ts:5504-5508`, `bridge/comments.test.ts:113-143`,
  `bridge/people.test.ts:49`, `bridge/people.ts:59`, `.adr/0048-…md:91`.
- **Constat :** le nom est déjà dans `LICENSE` ; rien de sensible, mais un nom réel comme jeu d'essai
  se remarque.
- **Proposition :** un nom d'exemple accentué (le test porte sur l'accent, pas sur la personne).

---

## 5. Première impression

<a id="i1"></a>
### I1 — 532 branches `board/*` et un dépôt encore « forked from » — **bloquant**, S

- **Où :** `origin` : 532 `refs/heads/board/*`, 9 `fix/*` ; `gh repo view` : `isFork: true`.
- **Constat :** le sélecteur de branches de GitHub est inutilisable ; la bannière « forked from
  AltanS/collie » contredit `UPSTREAM.md` (« independent ») et fait compter les étoiles, les issues
  et la recherche de code comme un fork.
- **Correction :** supprimer les branches fusionnées (et activer la suppression automatique à la
  fusion). Demander à GitHub de détacher le fork, ou l'assumer dans le README — **décision de
  l'opérateur**.

<a id="i2"></a>
### I2 — 0.397.0 : 715 versions en cinq mois — **gênant**, M

- **Où :** `CHANGELOG.md` (5 729 lignes, 307 Ko) ; 452 commits `chore(release)` sur 1 933 ; 366
  commits de `main` sans numéro de PR ; 260 fichiers sous `docs/plan/`.
- **Constat :** chaque fusion coupe une version. Le numéro mineur à 397 dit « SemVer appliqué à la
  lettre par un robot ». L'historique alterne `feat`, `docs(plan): fin du lot…`, `chore(release)` :
  il se lit comme un journal de bord d'agents, pas comme l'histoire d'un logiciel.
- **Pourquoi ça compte :** c'est l'angle « code généré en masse » ; il viendra de toute façon, autant
  le traiter de front.
- **Correction :** grouper les versions (une par lot ou par jour), sortir le journal de plan du dépôt
  ou d'une branche à part, archiver le CHANGELOG ancien dans `docs/archive/`, et écrire dans le README
  un paragraphe franc sur la façon dont le projet est construit (des agents, pilotés par ce board,
  avec ADR et tests comme garde-fous). Une 1.0 ou un retour à une numérotation lisible aiderait.

<a id="i3"></a>
### I3 — Deux langues pour un public anglophone — **gênant**, M

- **Où :** `README.md`, `ARCHITECTURE.md`, `CLAUDE.md` en anglais ; 26 ADR sur 72 en français (tous
  depuis le 0047 environ) ; `CHANGELOG.md` en français depuis des mois ; 441 sujets de commit sur
  1 933 en français ; `AGENT_COMPAT.md`, `UI_AUDIT.md`, `NOTIFY_AUDIT.md` en français à la racine ;
  `docs/usage/` moitié-moitié (13 fichiers sur 32) ; `skills/collie-board/SKILL.md` en français.
- **Constat :** un lecteur clique sur un ADR récent ou sur les notes de version et tombe sur du
  français. Les notes de version sont ce que l'application affiche à l'utilisateur à chaque mise à
  jour.
- **Correction :** décider une règle et l'écrire (un ADR) : tout ce qui est destiné à l'utilisateur
  (`README`, `docs/usage/`, notes de version, `SKILL.md`) en anglais ; les docs internes peuvent
  rester en français, rangées sous `docs/` et annoncées comme telles. Traduire `docs/usage/` et le
  haut du CHANGELOG.

<a id="i4"></a>
### I4 — Onze fichiers Markdown à la racine — **cosmétique**, S

- **Où :** `AGENT_COMPAT.md`, `UI_AUDIT.md`, `NOTIFY_AUDIT.md`, `HERDR_API.md`, `HERDR_CORE_API.md`,
  `HARNESS_CONTRIBUTING.md`, `UPSTREAM.md`…
- **Constat :** des audits internes au même niveau que le README ; pas de `CONTRIBUTING.md`, pas de
  modèles d'issue, pas de `SECURITY.md` (S7).
- **Correction :** déplacer audits et références sous `docs/` ; garder à la racine README, LICENSE,
  CHANGELOG, ARCHITECTURE, SECURITY, CONTRIBUTING. `CLAUDE.md` peut rester : il est honnête sur la
  méthode, et bien écrit.

<a id="i5"></a>
### I5 — Un README long, une installation à quatre prérequis — **cosmétique**, M

- **Où :** `README.md` (321 lignes, sommaire de 9 lignes).
- **Constat :** il faut Herdr, Bun, git et Tailscale avant de voir quoi que ce soit ; la vidéo de
  démonstration n'est pas dans le haut de page. Le texte est bon, mais dense.
- **Correction :** un GIF de vingt secondes en tête, « ce que c'est / pour qui / ce qu'il faut » en
  cinq lignes, le reste en liens vers `docs/usage/`.

---

## 6. Lots de correction proposés (dans l'ordre)

Fichiers disjoints d'un lot à l'autre, sauf mention.

| # | Lot | Contenu | Fichiers | Coût |
|---|-----|---------|----------|------|
| 1 | **Avant d'en parler : sécurité par défaut** | S1 (hôte refusé par défaut, écrit à l'installation), refus agent sur la route du gate (S2, partie S), S4, S9, S6 (`react-router`) | `bridge/server.ts`, `bridge/config.ts`, `bridge/paste.ts`, `scripts/collie-board-ctl.sh`, `.env.example`, `web/package.json`, une ligne dans `bridge/board-routes.ts` | M |
| 2 | **Avant d'en parler : le dépôt** | I1 (branches, statut de fork), D3, D4, D6, `.mailmap` (D1, D2), Q8 (`gpui-kit.d.ts`, `tsbuildinfo`), I4 | fixtures, `docs/`, racine, réglages GitHub — aucun code | S |
| 3 | **Dire ce qu'on protège** | S7 (`SECURITY.md`, modèle de menace), S8 (règle corrigée), D5, commentaire de `git.ts` (S5) | `SECURITY.md`, `README.md`, `CLAUDE.md`, ADR | S |
| 4 | **CI qui prouve** | Q5 (linter), T5 (build), T3 (couverture), S6 (actions épinglées, audit) | `.github/workflows/`, `package.json`, configs | S |
| 5 | **Le serveur sous test** | T1, T2 | nouveaux fichiers de test, export de la CSP | M |
| 6 | **Langue et récit** | I3 (règle + traduction de `docs/usage/` et des notes récentes), I2 (cadence de version, plan hors du dépôt), I5, Q6, Q7 | docs, `scripts/release.ts`, commentaires | M |
| 7 | **Une vraie identité pour les agents** | S2 (fond), S3, S5 | `bridge/server.ts`, `bridge/mcp.ts`, lancement des agents, `bridge/cards.ts` | L |
| 8 | **Migrations numérotées** | Q2 (partie M) + tests d'anciens schémas | `bridge/db.ts`, tests | M |
| 9 | **Table de routes** | Q1, puis test qui parcourt toutes les routes | `bridge/board-routes.ts`, `bridge/server.ts` | L |
| 10 | **Découpes** | Q3, Q4, Q2 (partie L), T4 | `web/src/routes/card.tsx`, `web/src/lib/board.ts`, `shared/`, `bridge/db.ts`, tests | L |

Les lots 1 à 3 sont ceux à finir avant toute annonce ; 4 à 6 se voient dès la première visite ; 7 à
10 sont le fond, à annoncer comme feuille de route plutôt qu'à cacher. Les lots 7 et 9 touchent tous
deux `bridge/server.ts` : les faire l'un après l'autre.

## 7. Cartes proposées

1. **Refuser par défaut un hôte inconnu** — le bridge n'accepte que le loopback et le nom écrit à
   l'installation, sans réglage à activer.
2. **Fermer la route du gate aux agents et monter `react-router`** — les deux correctifs d'une ligne
   qu'un lecteur trouvera en dix minutes.
3. **Nettoyer le dépôt public** — branches fusionnées, données de tiers dans les fixtures, traces de
   machine, fichier généré de 22 000 lignes, `.mailmap`.
4. **Écrire `SECURITY.md` et le modèle de menace** — ce que chaque barrière vaut, ce qui n'est qu'une
   convention, comment signaler une faille.
5. **Brancher un linter, le build et la couverture en CI** — et supprimer la config ESLint qui ne
   tourne pas.
6. **Tester le serveur par de vraies requêtes** — en-têtes de sécurité, origine, hôte, upload, sur
   `Bun.serve` en port 0.

## 8. Ce que je n'ai pas vérifié

- **Rien n'a été exécuté contre un bridge en marche** : S1, S2, S5 et S9 sont établis à la lecture du
  code, pas démontrés.
- **Tailscale** : le comportement de `tailscale serve` pour les nœuds tagués ou partagés (S4).
- **`bun audit`** : chiffres rapportés par un sous-agent ; je ne l'ai pas relancé, et l'effet réel
  des failles `react-router` sur cette application n'est pas évalué.
- **Suites de tests** : non lancées. Ni durée, ni instabilité, ni couverture réelle.
- **Code mort** : seuls `useSession` et `criteriaCount` sont confirmés. Les listes plus longues des
  sous-agents (60 exports côté web, 113 côté bridge) contenaient des faux positifs ; je ne les
  reprends pas.
- **Longueurs de fonctions et ratios de commentaires** : comptés par script, bons à l'ordre de
  grandeur. J'ai recompté moi-même `route()` (`:474` à `:2166`).
- **Fichiers non lus** : `bridge/transcript.ts`, `run.ts`, `index.ts`, `integrate.ts`, `pairing.ts`,
  `node.ts`, `mcp-setup.ts`, `herdr-app-mod/main.js` ; `card.tsx` en diagonale.
- **Historique** : motifs usuels seulement (pas d'outil dédié comme gitleaks) ; il couvre aussi les
  références du projet d'origine, dont certaines traces (`/var/home/…` de tiers, une adresse `100.71…`)
  viennent de là et non de ce dépôt. Les 532 branches distantes n'ont pas été triées (fusionnées ou
  non). La cause des commits `t@t` n'est pas trouvée.
- **Accessibilité et poids du bundle** : repérage statique, aucun outil, aucun build.
- Analyse menée avec quatre sous-agents (bridge, front, tests, sécurité) ; j'ai relu dans le code les
  constats S1, S2, S3, S4, S5, S9, Q1, Q4, Q5, Q6, Q8 (les deux premiers points), T2, T5 et toute la
  section 4. Le reste repose sur leurs relevés.
