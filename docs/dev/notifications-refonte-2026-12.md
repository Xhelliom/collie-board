# Notifications : inventaire et refonte (décembre 2026)

**Statut :** ❓ ouvert — à lire avec l'opérateur avant tout découpage

Plainte de départ : **trop de notifications, pas assez factuelles**. Ce document remplace, pour
l'inventaire, [`NOTIFY_AUDIT.md`](../../NOTIFY_AUDIT.md) (octobre) ; son raisonnement et la règle de
retrait ([ADR 0011](../../.adr/0011-the-board-may-raise-an-alert-that-can-retract.md)) restent valables.

Sources : le code au commit `586c7394` (v0.389.1) ; la cloche du 02/12 23:06 au 03/12 07:11
(45 entrées, aucune lue) ; le journal d'événements du board du 30/11 au 02/12 (lecture seule).
Réglages en place chez l'opérateur : `blocked`, `done`, `board`, `updates`, `copilotSubtitle`, `lots`
**activés** ; `ready` coupé. (`done` et `copilotSubtitle` sont coupés sur une installation neuve.)

## 1. Résumé

1. **La moitié des sonneries sûres du 02/12 est du bruit pur** : 14 récapitulatifs « Terminaux
   perdus », aucun avec un agent repris, titre vide (`Note · `). Le mémo « déjà classé » est en
   mémoire : le même terminal endormi est ré-annoncé après un redémarrage du bridge.
2. **Les bilans de lot de l'orchestrateur se perdent.** Une note non persistante se retire dès que son
   pane change d'état ; l'orchestrateur finit son tour avant les 30 s de délai. Dans la nuit
   observée, **5 des 6 bilans non persistants n'ont atteint ni le téléphone ni la cloche**.
3. **Les persistantes s'empilent.** Elles ne se retirent que lues *dans la cloche* ou quand le pane
   disparaît (toucher la notification du téléphone ne marque rien). Dès la deuxième, le téléphone
   affiche un résumé `2 done` suivi de noms de dépôts : le contenu a disparu.
4. **La cloche est noyée** : 45 entrées en 8 h dont 40 jamais poussées, dans un anneau de 50.
5. **Les textes ne disent ni le fait ni le geste** : titres `Done · <titre de la 1re carte>` pour un
   lot entier, corps = 140 premiers caractères du dernier message de l'agent, sortie `git` brute,
   mélange français / anglais. **Aucune notification ne dit « PR mergée ».**

## 2. Comment un texte est composé

- **Titre** : `<marqueur> · <titre de carte, sinon dépôt>`. Marqueurs : `Needs you`, `Stalled`,
  `Review`, `Done`, `Ready`, `Note` (`bridge/notify-content.ts`, copié dans `web/src/lib/`).
- **Corps** : `<session> · <dépôt si le titre est une carte> · <sous-titre>`.
- **Sous-titre d'une alerte de pane** : dernier message de l'agent coupé à 140 caractères, sinon
  `3 files, +180 -12` ; puis, si `copilotSubtitle`, reformulation par le copilote en un second push
  silencieux (`bridge/notify-subtitle.ts`).
- **Un seul emplacement** sur le téléphone (`collie:herd`, un par session herdr). À partir de deux
  alertes en cours : titre `1 question, 2 to review`, corps = trois sujets au plus (`A · B · +1`).
  Chaque nouvelle alerte **resonne** ; chaque retrait réécrit en silence.
- **Délai** 30 s : ce qui se résout avant ne laisse aucune trace. Le snooze coupe le téléphone, pas la cloche.
- **Retenue de lot** (ADR 0040, `bridge/lot-push.ts`) : lot lancé + orchestrateur vivant → les alertes
  des cartes du lot vont à la cloche seule. Les notes `/api/board/notify` ne sont jamais retenues.
- Le **toast** dans l'app (`web/src/hooks/use-transitions.ts`) reprend les alertes de pane quand
  Collie est à l'écran ; le service worker supprime alors le push.

## 3. Inventaire

📱 = téléphone et cloche ; 🔔 = cloche seule. Fréquences : § 4.

### 3.1 Panes et notes d'agents

| # | Quoi · source | Déclencheur | Titre / corps réels | Retrait | Canal |
|---|---|---|---|---|---|
| P1 | Agent bloqué · `notifications.ts` `onTransition` | pane → `blocked` (`blocked`) | `Needs you · <carte>` / `<dépôt> · <dernier message>` | pane quitte l'état ou disparaît | 📱 (🔔 en lot) |
| P2 | Agent fini · idem | pane → `done` (`done`) ; copilote, lead, orchestrateur et handoff auto exclus | `Review · <carte>` ou `Done · <dépôt>` / `boarding-pass · Pas encore fini : **8 des 10 runs consécutifs sont passés**. Tous sortent…` | idem | 📱 (🔔 en lot) |
| P3 | Agent bloqué sur une autre machine · `peer-herd.ts` | snapshot du pair `blocked` | `Needs you · <carte>` / `<dépôt> · on <pair>` | le pair ne le dit plus ou ne répond plus | 📱 |
| N1 | Note d'agent ou d'orchestrateur · `POST /api/board/notify` (route et outil MCP `notify`) → `board-notify.ts` `note` | appel explicite ; `kind` note / question / done | `Note`, `Needs you` ou `Done` `· <carte ou dépôt>` / message coupé à 140 : `UX5 + UX6 mergés : toute la revue Fable agents est livrée. Lot des anciennes cartes lancé.` | pane disparu, ou lue/écartée dans la cloche ; non persistante : aussi changement d'état du pane ou 10 min | 📱, jamais retenue |

En mode objectif, le bilan `done` de l'orchestrateur va au journal de l'objectif, sans push.

### 3.2 Faits du board (`bridge/board-notify.ts`)

| # | Quoi | Déclencheur | Titre / corps réels | Retrait | Canal |
|---|---|---|---|---|---|
| B1 | Pane de carte disparu | `card.status` → `orphaned` | `Stalled · <carte>` / `<dépôt> · its agent's pane is gone — relaunch from the last handoff` | la carte change (colonne, session, handoff) | 📱 `board` |
| B4 | Carte libérée | prédécesseur `done`/`archived` | `Ready · <carte>` / `“<préd.>” is done — this one can start` | la carte démarre ou bouge | 📱 `ready` (coupé) |
| B5 | Handoff raté | `handoff.expired` / `.failed` | `Stalled · <carte>` / `handoff never landed — the agent wrote no note` ou `handoff failed: <erreur>` | la carte change | 📱 `board` |
| B12 | `review` sans pane | statut posé à la main | `Review · <carte>` / `moved to review — no session finished it` | la carte quitte `review` | 📱 `done` |
| R1 | Lot arrêté sur une carte | `run.halted` (gate, PR, démarrage, « blocked outside the code », lead muet) | `Needs you · <carte>` / `CrewDesign · run halted: blocked outside the code: Aucun critère n'est rempli : le worker n'a rien codé…` | la carte change | 📱 (🔔 en lot) |
| R2 | Lot terminé | `run.finished` | `Done · <titre de la 1re carte>` / `<dépôt> · run finished — all 3 cards filed` | une carte du lot bouge | 📱 (🔔 en lot ou objectif) |
| C1 | Copilote muet | 3 reviews échouées de suite | `Stalled · ` (**sujet vide**) / `copilot not answering — 3 reviews in a row timed out; check its pane` | une review aboutit | 📱 `board` |
| T1 | Terminaux perdus · `resume-lost.ts` | `herd.resumed` | `Note · ` (**sujet vide**) / `Terminaux perdus : 1 terminé laissé, 1 endormi laissé` | 10 min | 📱 toujours |
| G1 | Point d'objectif · `goal-mode.ts` | `goal.checkpoint` moitié / budget atteint / déclaré (`decision` ne sonne pas) | `Note`, `Needs you` ou `Done` `· <dépôt>` / `Objectif : budget atteint, à toi — 25/25 lots (24 finis) · 59 cartes mergées · quota 6/80 % · 50 recettes à tester` | l'opérateur agit sur l'objectif | 📱 |
| H1 | Carte « en main » depuis 1 h · `held.ts` | `card.held_reminder` | `Note · <carte>` / `<dépôt> · En main depuis 1 h, rendu au lead dans 1 h` | rendue, ou nouveau message | 📱 |
| M1 | Mention sur une carte | `@prénom` en commentaire | `Note · <carte>` / `<dépôt> · <qui> t'a mentionné sur « <carte> »` (titre répété) | carte ouverte | 📱 (🔔 en lot) |
| M2 | Mention sur un projet | idem, fil du projet | `Note · <dépôt>` / `<qui> t'a mentionné dans la discussion du projet <dépôt>` | fil ouvert | 📱 |

### 3.3 Cloche seule (aucun retrait : ce sont des récits)

| # | Quoi · source | Déclencheur | Texte (marqueur / sous-titre) |
|---|---|---|---|
| L1 | Review copilote non conforme · `board-notify.ts` `tell` | `review.created` ≠ `complete`, hors lot | `Done` ou `Review` / `Copilot review: partial` |
| L2 | Nettoyage refusé | `card.cleanup_failed` | `Needs you` / `<étape> kept: <erreur>` |
| L3 | Auto-merge refusé | `card.automerge_refused`, sauf si le board merge lui-même | `Needs you` / `PR open — auto-merge is off for this repo; merge it yourself` |
| L4 | « En main » expiré | `card.released` (`expired`) | `Done` / `En main depuis 2 h sans message — rendu au lead` |
| L5 | Demande copilote ratée | `copilot.*_failed` | `Needs you` / `Copilot <quoi> failed — ask again` |
| L6 | Objectif en pause / orchestrateur arrêté · `orchestrator-nudge.ts` | borne atteinte | `Needs you` / `objectif en pause — budget de l'objectif atteint : 25 lot(s) sur 25` |
| L7 | Commits après merge · idem | commits tardifs | `Needs you` / `<n> commit(s) arrivé(s) après le merge — pas dans <base>` |

### 3.4 Hors emplacement du troupeau

| # | Quoi | Déclencheur | Texte | Retrait |
|---|---|---|---|---|
| U1 | Mise à jour · `index.ts` | nouvelle release (`updates`), ignore le snooze | `Collie update available` / `Version x.y.z is available` | aucun (remplacée, expire à 3 j) |

**Ne notifient pas** : PR mergée, verdict du lead, gate, recette à tester, review copilote conforme,
voix et appels en direct. Les réveils d'orchestrateur, de carte bloquée et de mention `@agent` tapent
dans un terminal, pas vers le téléphone.

## 4. Fréquence

### 4.1 Mesuré

| Jour | Lots finis (cartes mergées) | Notes persistantes | Notes temporaires | « Terminaux perdus » | Lots arrêtés (🔔) |
|---|---|---|---|---|---|
| 30/11 | 7 (53) | 3 | 0 | 1 | 16 |
| 01/12 | 24 (52) | 17 | 5 | 10 | 12 |
| 02/12 | 37 (68) | 12 | 11 | 14 | 24 |

Le 02/12, **au moins 26 sonneries** (12 persistantes + 14 récapitulatifs), plus une part inconnue des
11 temporaires. Les alertes de pane **hors lot** (P1, P2) s'ajoutent et ne sont pas journalisées : non
mesurées. Sur 7 jours : B1 = 3 occurrences, L2 = 2, B5 = 0, B12 = 0.

Cloche, 8 h de nuit : 26 « agent fini » (19 cartes, 7 d'entre elles deux fois), 10 « lot terminé »,
3 « lot arrêté », 5 poussées (3 notes d'orchestrateur, 1 récapitulatif, 1 point d'objectif) et 1
« objectif en pause ».

### 4.2 Un lot type de 3 cartes (estimation)

| Source | Lot avec orchestrateur (défaut) | Sans orchestrateur ou `lots` coupé |
|---|---|---|
| P2 agent fini (1 à 2 par carte) | 3–6 🔔 | 3–6 📱 |
| R1 lot arrêté (0 à 1) | 0–1 🔔 | 0–1 📱 |
| R2 lot terminé | 1 🔔 | 1 📱 |
| N1 bilan de l'orchestrateur | 0–1 📱 (perdu s'il est temporaire) | — |
| N1 question | 0–1 📱 | — |
| T1 si le bridge redémarre pendant le lot | 0–2 📱 | 0–2 📱 |
| **Total** | **📱 0–4 · 🔔 4–8** | **📱 4–10** |

### 4.3 La rafale, en vrai

Lot boarding-pass de 3 cartes, objectif ouvert, nuit du 02 au 03/12 (cloche) :

```
02:02 📱 Needs you · boarding-pass   Objectif : budget atteint, à toi — 25/25 lots …
02:34 🔔 Review · Départ de playtest « gare 3 »…   Le drapeau `--playtest` est codé et committé…
02:36 🔔 Review · Départ de playtest « gare 3 »…   VERDICT: APPROVE - Ce que demande la carte…
05:12 🔔 Review · `run_checks.sh` annonce TIMEOUT…  Pas encore fini : **8 des 10 runs…
05:26 🔔 Review · `run_checks.sh` annonce TIMEOUT…  La carte est finie côté branche…
05:58 🔔 Review · Un check de vitesse joueur…       J'ai commité la modification : `31eb5feb`…
06:07 🔔 Needs you · boarding-pass   objectif en pause — budget de l'objectif atteint…
06:08 🔔 Done · Départ de playtest « gare 3 »…      run finished — all 3 cards filed
```

Huit entrées. Les trois PR ont été mergées (02:44, 05:36, 06:07) : **aucune ligne ne le dit**, deux
lignes « Pas encore fini » / « Review » sont périmées au réveil, et l'objectif atteint est dit deux fois.

Ce que voit le téléphone quand les alertes s'empilent (d'après le code) :

```
1 question, 1 done
CrewDesign · boarding-pass
```

## 5. Verdict par notification

Règle visée : **titre = projet + ce qui s'est passé** ; **corps = ce que l'opérateur doit faire, sinon rien**.

| # | Verdict | Proposition (titre / corps) | Raison |
|---|---|---|---|
| P1 | reformuler | `CrewDesign · agent bloqué` / la question de l'agent, puis la carte | seul vrai « à toi » d'un pane |
| P2 | fusionner avec R2 en lot ; hors lot reformuler, une fois par carte | `collie-board · carte prête à relire` / `<carte>` | 2 par carte, texte d'agent non factuel, périmé après merge |
| P3 | reformuler | `CrewDesign · agent bloqué sur <pair>` / la carte | même fait que P1 |
| N1 question | garder | `CrewDesign · question` / le message | décision explicite |
| N1 done | fusionner avec R2 | voir R2 | perdu une fois sur deux, ou empilé |
| N1 note | garder, cloche par défaut (D3) | `<projet> · note` / le message | n'attend rien |
| B1, B5 | fusionner entre eux, reformuler | `<projet> · carte arrêtée` / `Relancer « <carte> »` | rare, même geste |
| B4 | supprimer | — | coupé ; les lots enchaînent seuls |
| B12 | supprimer | — | 0 en 7 jours, geste fait par l'opérateur |
| R1 | reformuler | `<projet> · lot arrêté` / cause en une ligne française + geste (`Commiter puis Reprendre`) | sortie `git` brute illisible |
| R2 | reformuler : **la** notification du lot | `collie-board · 3 PR mergées` (`· PR #596 mergée` s'il n'y en a qu'une) / `3 recettes à tester`, `1 carte bloquée : <cause>`, ou rien | remplace P2 × n + N1 done |
| C1 | reformuler | `Copilote · ne répond plus` / `Ouvrir son terminal` | sujet vide |
| T1 | supprimer du téléphone ; cloche seulement si un agent a été repris, une fois par terminal | `Collie · 2 agents repris` | 14 par jour, rien à faire |
| G1 | garder, reformuler ; absorbe L6 | `boarding-pass · budget de l'objectif atteint` / `Valider ou rallonger — 50 recettes à tester` | un fait, un geste ; dit deux fois |
| H1 | supprimer | — | l'expiration (L4) suffit, rien à perdre |
| M1, M2 | garder, reformuler | `<projet> · <qui> t'a mentionné` / la carte | rare, humain |
| L1 | supprimer | — | 1 review copilote en 7 jours ; le verdict est sur la carte |
| L2, L3, L7 | garder en cloche, en français | `<projet> · PR à merger à la main` / la raison | rares et actionnables |
| L4 | garder en cloche | — | trace |
| L5 | supprimer ; C1 couvre la panne | — | un échec isolé se redemande depuis la carte |
| L6 | fusionner avec G1 | — | doublon |
| U1 | garder, en français | `Collie · version x.y.z disponible` / rien | une par release |

Pour le résumé à plusieurs : titre `2 choses à faire`, corps = une ligne par alerte
(`CrewDesign : question` / `collie-board : 3 PR mergées`), jamais une liste de dépôts nus. Une alerte qui
ne demande rien (bilan, note) **ne reste pas** dans l'emplacement après affichage de la suivante —
cela touche la mécanique de retrait (D4).

Effet attendu sur le 02/12 : les 14 récapitulatifs disparaissent ; une notification par lot donnerait
au plus 37 « lot fini » plus les questions. C'est plus fiable, pas forcément moins : voir D2.

## 6. Cartes proposées

### Lot 1 — « moins »

1. **Taire le récapitulatif des terminaux perdus** — plus de push ; en cloche seulement si un agent
   est repris, sans ré-annonce après redémarrage.
   `bridge/resume-lost.ts`, `bridge/board-notify.ts`, leurs tests.
2. **Supprimer les alertes sans geste et les doublons** (fait, [ADR 0069](../../.adr/0069-une-alerte-doit-demander-un-geste.md)) — B4, B12, H1, L1, L5 retirés, L6 fondu dans
   G1, un seul « agent fini » par carte, rien en cloche pour les cartes d'un lot en cours (D5).
   `bridge/board-notify.ts`, `bridge/notifications.ts`, `bridge/orchestrator-nudge.ts`,
   `bridge/lot-push.ts`, `bridge/notify-prefs.ts`, `web/src/components/notify-prefs-control.tsx`.

### Lot 2 — « plus factuelles »

3. **Titre « projet · fait », corps « geste » ou rien** (fait, [ADR 0070](../../.adr/0070-une-notification-dit-le-projet-le-fait-et-le-geste.md)) — un seul composeur, en fr et en (D6), résumé
   multi-ligne, plus de sujet vide ni de texte d'agent brut.
   `bridge/notify-content.ts` + `web/src/lib/notify-content.ts` (copies identiques),
   `bridge/notifications.ts`, `bridge/notify-subtitle.ts`, `bridge/board-notify.ts`, `bridge/peer-herd.ts`.
4. **Une notification par lot, composée par le board** (fait, [ADR 0071](../../.adr/0071-la-fin-d-un-lot-est-poussee-par-le-board.md)) — à `run.finished`, PR mergées, cartes
   bloquées et recettes lues du journal ; le bilan `done` de l'orchestrateur ne sonne plus ; une note
   ne se perd plus quand son pane change d'état.
   `bridge/board-notify.ts`, `bridge/lot-push.ts`, `bridge/board-routes.ts`, `bridge/orchestrator.ts`,
   `skills/collie-board/SKILL.md`, nouvel ADR remplaçant 0040 (et amendant 0019).

Les cartes 2, 3 et 4 touchent `board-notify.ts` : à enchaîner, pas en parallèle.

## 7. À trancher

| # | Question | Recommandation |
|---|---|---|
| D1 | Qui parle à la fin d'un lot : le board (factuel, jamais perdu) ou l'orchestrateur (rédigé) ? | le board ; l'orchestrateur ne pousse que ses questions |
| D2 | « Une par lot » fait encore jusqu'à 37 par jour. Sonner à chaque lot, ou seulement s'il y a un geste (bloqué, à tester), voire un point groupé quand plus rien ne tourne sur le dépôt ? | sonner si bloqué ; sinon un point quand le dépôt n'a plus de lot en cours |
| D3 | Les notes `kind: note` des agents sonnent-elles ? | non, cloche |
| D4 | Une alerte qui ne demande rien peut-elle être chassée de l'emplacement par la suivante ? | oui |
| D5 | La cloche garde-t-elle le détail des cartes d'un lot en cours ? | non : une entrée par lot, le détail est sur les cartes |
| D6 | Langue des marqueurs et textes (aujourd'hui mêlée) | français seul |
| D7 | Réglage `done` : le laisser activé après la refonte ? | oui, il ne porte plus que le hors-lot et les lots |

## 8. Limites

- Les alertes de pane réellement poussées hors lot ne sont journalisées nulle part au-delà de la cloche : non comptées.
- La perte des notes temporaires (§ 1.2) est déduite de la cloche (ids 1 à 45 sans trou) et du code ; pas reproduite en direct.
- Le numéro de PR dans le titre suppose qu'il se lit dans `card.pr_merged` ou sur la carte : à vérifier à la carte 4.
