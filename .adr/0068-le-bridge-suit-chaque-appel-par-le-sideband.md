# 0068 — Le bridge suit chaque appel par le sideband : il compte, plafonne et raccroche

**Status:** Accepted
**Date:** 2026-12-02

## Context

GPT-Live se paie à la seconde (0,05 $/min actif, 0,02 $/min en veille). Il faut compter les appels et
tenir un plafond. L'audio va du téléphone à OpenAI (ADR 0067) : compter côté navigateur laisserait un
téléphone fermé ou muet décider de ce qui est dépensé.

## Decision

- À l'ouverture, le bridge s'attache à la session (`wss://api.openai.com/v1/live/sessions/{id}/attach`).
  Sans cette attache, l'appel est refusé : on n'ouvre pas ce qu'on ne peut ni compter ni couper.
- Il y lit `session.paused` / `session.resumed` / `session.closed` (usage final d'OpenAI), envoie
  l'annonce du plafond puis `session.close`. Des minuteries à un coup, aucune boucle de poll.
- La durée est journalisée à la fermeture (`voice.call` sur `repo:<chemin>`), lue par `GET /api/cost`.
- Le plafond porte sur toute la durée (actif + veille), pour toute la machine, par jour local.

## Consequences

Un redémarrage du bridge pendant un appel perd le compte de cet appel. Un appel à cheval sur minuit
compte pour le jour où il finit.
