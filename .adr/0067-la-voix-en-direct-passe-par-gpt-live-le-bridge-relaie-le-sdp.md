# 0067 — La voix en direct passe par GPT-Live ; le bridge relaie le SDP et garde la clé

**Status:** Accepted
**Date:** 2026-12-02

## Context

On veut parler en direct avec l'orchestrateur d'un projet — et, depuis le lot 2, avec n'importe quel
agent — depuis le téléphone. Une voix temps réel
doit écouter, répondre vite, se laisser couper la parole, et passer la main à l'orchestrateur (Claude)
pour tout ce qui touche au projet. OpenAI GPT-Live (`/v1/live/*`, modèle `gpt-live-1.1`, à ne pas
confondre avec l'API Realtime `/v1/realtime/*`) fait cela : WebRTC, duplex intégral, et une
*délégation client* (`session.delegation.created`) où l'application fait le travail et rend le
résultat par `session.commentary.append` (dit par la voix) et `session.thinking.append` (contexte
silencieux).

Jusqu'ici le navigateur ne parlait qu'au bridge (`connect-src 'self'`), et la clé OpenAI de la dictée
est en écriture seule côté bridge (ADR 0065, `transcribe-openai.ts`).

## Decision

- **Le bridge relaie l'offre SDP et garde la clé.** Le navigateur POSTe son offre à
  `POST /api/voice/session` ; le bridge appelle `POST /v1/live/sessions` avec la clé et rend la seule
  réponse SDP. GPT-Live n'a pas de jeton éphémère : relayer le SDP est la seule façon de ne jamais
  donner la clé au navigateur. Sans clé : 503 avec un message clair, et le bouton n'apparaît pas.
- **L'audio va directement du téléphone à OpenAI** (WebRTC, canal de données `oai-events`) : le bridge
  ne voit pas passer l'audio et ne le relaie pas.
- **La délégation passe par le pane de l'agent appelé.** Depuis la vue de l'orchestrateur, l'appel vise
  le dépôt (`{repo}`) ; depuis la vue de tout autre agent (carte ou hors projet), son pane (`{pane}`),
  et les consignes de la voix nomment cet agent et sa carte. Le navigateur reconstruit la demande à
  partir des transcriptions (l'événement de délégation ne porte pas de texte), la POSTe à
  `/api/voice/ask`, le bridge la tape dans ce pane préfixée `[vocal]` via `promptAndConfirm` (un agent
  occupé la reçoit comme une réponse tapée ; un agent `blocked` est refusé, l'Entrée répondrait à son
  dialogue). L'agent répond par `POST /api/voice/reply` : tout pane d'agent vivant, pour lui-même,
  d'après son `x-collie-pane` ; la réponse reste en mémoire et le tick de poll existant du navigateur la
  porte à la voix. Pas de nouvelle boucle, rien de persisté.
- **La voix a une personnalité et une petite mémoire, tenues par le bridge** (`voice-persona.json` dans
  le state dir, pour toute l'installation). En délégation client, GPT-Live n'a ni outil ni fonction, et
  l'événement de délégation ne porte pas de texte. À chaque délégation, un petit modèle texte
  (`chat/completions`, celui du résumé à l'oral) décide donc si la demande concerne la voix (prénom,
  préférence, tiroir) ou l'agent. En cas de doute, de panne ou après 10 s, elle part à l'agent, mot pour
  mot. Écarté : la délégation `responses`, qui a des fonctions mais ferait passer chaque demande à
  l'agent par un modèle d'OpenAI qui la réécrit. Les règles du rôle suivent la personnalité dans les
  consignes et priment sur elle. Un pane d'agent ne peut pas écrire dans cette mémoire.
- **La voix raccroche sur l'intention, après confirmation.** Même voie que la personnalité : elle
  délègue la demande, le petit modèle texte appelle `hang_up`, et le bridge rend la question à poser
  (« Je raccroche ? ») en **retenant lui-même** qu'il l'a posée (mémoire seule, 60 s). La délégation
  suivante ne raccroche que si les mots de l'opérateur ne sont qu'un oui ; tout autre mot referme la
  question. Si la voix ne délègue pas ce oui, le téléphone envoie ce qu'il a entendu après qu'elle a
  parlé (`confirm`) : le bridge raccroche ou ne fait rien. La demande elle-même n'est
  parfois jamais déléguée : après un silence, des mots qui évoquent une fin d'appel partent au bridge
  (`ending`) pour ce seul jugement, sans rien écrire dans le pane ni en mémoire ; le mot ne fait que
  déclencher la question. Tant qu'une demande transmise à l'agent
  attend sa réponse, la question doit le dire. Le navigateur raccroche par le chemin de la croix, après
  un « À plus ! » ; la demande reste dans le pane de l'agent. Écartés : chercher « Je raccroche ? » dans
  la transcription de la voix (elle reformule, et les fragments se chevauchent — jamais raccroché) ; un
  mot-clé qui couperait sans question, sur « il a raccroché ».
- **CSP inchangée.** La signalisation va au bridge (`'self'`) ; le flux WebRTC (ICE/DTLS/SRTP) n'est
  pas soumis à `connect-src`. `Permissions-Policy: microphone=(self)` suffit déjà.

## Ce qui part chez OpenAI, ce qui reste local

- **Part chez OpenAI :** l'audio du micro pendant l'appel, ses transcriptions, la voix générée, les
  consignes de la voix (nom du projet, de l'agent et titre de sa carte), et les réponses de l'agent (`say`, `thinking`).
  À l'ouverture, aussi les derniers échanges avec la cible, pour que la voix les ait en tête (sans les résumer)
  (`session.input`, `voice-context.ts`) : les messages de l'opérateur et la prose de l'agent, lus par la
  même route que la vue de l'agent (donc masqués pareil), débarrassés des blocs de code, chemins, URL et
  ids ; jamais d'appel d'outil, de sortie, de réflexion, de note ni de résumé de compaction. Les plus
  récents dans le budget (128 messages, 8 192 tokens) : on tronque, sans appel de modèle pour résumer.
  Partent aussi, à l'ouverture : la personnalité, la mémoire de base (1 000 caractères au plus), le nom
  des tiroirs et le contenu du seul tiroir du projet appelé. À chaque délégation, le petit modèle texte
  reçoit la même chose, la demande et la fin de la conversation (2 000 caractères) ; un autre tiroir ne
  part que si la conversation l'ouvre.
  De l'historique, rien ne part qui ne soit déjà visible dans la vue de l'agent. Le nettoyage vise l'oral, ce n'est pas
  un filtre de secrets.
- **Reste local :** la clé (fichier 0600 du bridge, jamais dans une réponse), le pane, le dépôt, le
  code ; l'agent ne lit et n'écrit que sur cette machine. Ce que la voix sait du projet, c'est
  cette conversation et ce que l'agent choisit de lui dire.

## Consequences

Un appel coûte du quota OpenAI de l'opérateur (GPT-Live : 0,05 $/min actif). Veille, minutes et
plafond : ADR 0068. Une autre voix (autre fournisseur) serait une nouvelle décision.
