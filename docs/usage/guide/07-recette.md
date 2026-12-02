# Tester une livraison : la recette

**Statut :** ✅ décidé — 2026-12-02.

1. Onglet **Recette** (« Ce qui a été livré, à vérifier »). Filtres : **À vérifier**, **Tout l'historique**, **Mises de côté**.
2. Ouvre une livraison : chaque étape dit quoi faire et **Ce que tu dois voir**.
3. **Aller voir** ouvre l'écran concerné ; **Me préparer le test** demande à l'orchestrateur de préparer.
4. Donne ton verdict : **C'est bon** · **Pas bon** · **Passer**. **Vérifier une à une** = une étape à la fois (touches O / N / P).

## KO et suivi
**Pas bon** suffit (note facultative : « Qu'est-ce qui s'est passé ? »). Une **carte de correction** est créée dans la phase de la carte, rattachée à elle ; **Ouvrir la carte de correction**.

**Ce qu'on doit voir** : quand toutes les étapes sont bonnes ou passées, la livraison est **Validée** et quitte « À vérifier ». Compteur : « {n} à tester, {ok} OK, {ko} KO ».

**Pièges**
- Un verdict se change : reprends l'étape, choisis un autre bouton.
- **Passer** = réglée, pas réussie.
- **Mettre de côté** une vieille livraison jamais vérifiée ; **Remettre dans la file** la ramène.
- Étape « Caduque » : remplacée, passée automatiquement (**Défaire le tri** pour revenir).
- Aucun orchestrateur → « Me préparer le test » ne répond pas : démarre-le ([01](./01-premiers-pas.md)).
