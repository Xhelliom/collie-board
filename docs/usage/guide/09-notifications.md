# Notifications

**Statut :** ✅ décidé — 2026-12-02.

1. **Réglages** → **Notifications** → interrupteur **Notifications push**, sur chaque appareil (accepter la demande du navigateur).
2. **Me notifier quand** : agent bloqué, carte terminée, carte prête à lancer, lot, mise à jour…
3. **Ne pas déranger** : pause temporaire ; **Reprendre** la lève.
4. La **cloche** de l'en-tête garde l'historique : **Tout marquer comme lu**.

**Ce qu'on doit voir** : un push sur le téléphone quand un agent t'attend.

**Pièges**
- Indisponible en **HTTP simple** : sert Collie en HTTPS (Tailscale).
- « Le pont n'a pas de clés VAPID » : push coupé côté serveur ; voir **Réglages → À propos**.
- « Les notifications sont bloquées pour ce site » : réactive-les dans le navigateur.
- Pendant un lot, ses cartes restent dans la cloche ; l'orchestrateur envoie le seul push.
- Sur iPhone, installe d'abord l'app (PWA) sur l'écran d'accueil.
