# Dictée vocale et lecture à voix haute

**Statut :** ✅ décidé — 2026-12-02.

Se règle dans **Réglages → Système → Dictée** (carte **Dictée** puis **Lecture à voix haute**). Deux moteurs de dictée : **local** (whisper.cpp, gratuit, sur ta machine) ou **OpenAI** (streaming, payant).

## Utiliser
- **Dicter** (micro) dans un champ de saisie : nouvelle carte, réponse à un agent, commentaire. **Arrêter la dictée** termine.
- **Lire à voix haute** (haut-parleur) à côté d'une réponse d'agent ; **Arrêter la lecture** coupe.

## Moteur local : whisper.cpp
1. **Installer `whisper-cli`** sur la machine qui exécute Collie, dans le `PATH` (binaire `whisper-cli` ou `whisper-cpp`) — paquet de ta distribution ou compilation de whisper.cpp. Redémarre le pont (`herdr plugin action invoke restart --plugin herdr.collie-board`).
2. **Télécharger un modèle à la main** : Réglages → Système → **Dictée** → ligne du modèle → **Télécharger** (`tiny` 78 Mo, `base` 148 Mo, `small` 488 Mo, `large-v3-turbo` 1,6 Go). **Rien n'est téléchargé tout seul.** **Supprimer** libère la place.
3. Le micro apparaît dès qu'un modèle est « installé ».

## OpenAI (payant)
1. Sur platform.openai.com, crée une **clé restreinte** (*Restricted*) avec seulement : **Realtime** et **Model capabilities** (celle-ci couvre la voix et le résumé oral).
2. Fixe une **limite de dépense** mensuelle sur le projet OpenAI de cette clé.
3. Réglages → **Dictée : OpenAI en streaming (payant)** → colle la clé dans **Clé OpenAI** → **Enregistrer** (**Effacer** la retire ; la clé n'est jamais réaffichée) → active l'interrupteur.
4. Lecture : **Voix OpenAI (payant)** et **Résumer pour l'oral (payant)** (2 à 4 phrases parlées) — ils demandent la clé et se règlent **par appareil** ; **Voix OpenAI** est active par défaut tant que l'interrupteur OpenAI l'est. **Timbre de la voix OpenAI** (marin par défaut, cedar, coral, sage, ash, nova) vaut pour tous les appareils. La lecture démarre pendant que l'audio arrive.

**Ce qu'on doit voir** : les mots apparaissent pendant que tu parles. Échec OpenAI → « Dictée OpenAI en échec — moteur local », et la voix du navigateur remplace la voix OpenAI.

**Pièges**
- Pas de bouton micro : aucun modèle téléchargé, ou `whisper-cli` absent du `PATH` du service.
- Le micro exige un **contexte sécurisé** (HTTPS) et l'autorisation du navigateur.
- Clé refusée / 502 : permissions de clé insuffisantes ou limite de dépense atteinte.
- Un modèle déjà dans `~/.local/share/loquivox/models/` est utilisé tel quel (non supprimable ici).
