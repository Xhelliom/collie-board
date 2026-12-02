import { defineMessages } from "../define";

// Words the whole board shares. Area-specific text lives in its own file.
export const common = defineMessages({
  "common.loading": { en: "Loading…", fr: "Chargement…" },
  "common.cards": {
    en: { one: "{count} card", other: "{count} cards" },
    fr: { one: "{count} carte", other: "{count} cartes" },
  },
  "fold.more": {
    en: { one: "Show {count} more", other: "Show {count} more" },
    fr: { one: "Voir {count} autre", other: "Voir les {count} autres" },
  },
  "dictation.start": { en: "Dictate", fr: "Dicter" },
  "dictation.fallback": { en: "OpenAI dictation failed — using the local engine", fr: "Dictée OpenAI en échec — moteur local" },
  "speak.start": { en: "Read aloud", fr: "Lire à voix haute" },
  "speak.stop": { en: "Stop reading", fr: "Arrêter la lecture" },
  "speak.code": { en: "(code block)", fr: "(bloc de code)" },
  "speak.table": { en: "(table)", fr: "(tableau)" },
  "dictation.stop": { en: "Stop dictation", fr: "Arrêter la dictée" },
  "common.back": { en: "Back", fr: "Retour" },
  "common.close": { en: "Close", fr: "Fermer" },
  "common.saved": { en: "Saved ✓", fr: "Enregistré ✓" },
  "error.saveFailed": { en: "Setting not saved: {error}", fr: "Réglage non enregistré : {error}" },
  "lightbox.label": { en: "Image viewer", fr: "Visionneuse d'images" },
  "notifications.title": { en: "Notifications", fr: "Notifications" },
  "notifications.titleCount": { en: "Notifications ({count})", fr: "Notifications ({count})" },
  "notifications.failed": { en: "Couldn't read the history.", fr: "Impossible de lire l'historique." },
  "notifications.empty": {
    en: "Nothing has pinged yet. Alerts land here as they fire — including the ones you slept through.",
    fr: "Rien n'a encore sonné. Les alertes arrivent ici au fil de l'eau — y compris celles que tu as dormies.",
  },
  "fold.less": { en: "Show less", fr: "Voir moins" },
  // A card's column. Lane names below must repeat a column's name only on the lane's FIRST column
  // (lib/board.test.ts), so "Actives" is not "En cours".
  "status.blocked": { en: "Needs you", fr: "À toi" },
  // The state signal's spoken name (status-signal.tsx): the shape says it, this says it to a reader.
  "signal.working": { en: "Working", fr: "Travaille" },
  "signal.blocked": { en: "Waiting for you", fr: "T'attend" },
  "signal.stuck": { en: "Stuck", fr: "Bloqué" },
  "signal.done": { en: "Done", fr: "Fini" },
  "signal.review": { en: "To review", fr: "À relire" },
  "signal.idle": { en: "Idle", fr: "Au repos" },
  "signal.unknown": { en: "Unknown", fr: "Inconnu" },
  // Actor tokens (actor-token.tsx): the letter on the square, then who it stands for.
  "actor.letter.agent": { en: "A", fr: "A" },
  "actor.letter.lead": { en: "L", fr: "L" },
  "actor.letter.copilot": { en: "C", fr: "C" },
  "actor.letter.orchestrator": { en: "O", fr: "O" },
  "actor.letter.board": { en: "B", fr: "B" },
  "actor.letter.you": { en: "Y", fr: "T" },
  "status.review": { en: "To review", fr: "À relire" },
  "status.working": { en: "In progress", fr: "En cours" },
  "status.starting": { en: "Starting", fr: "Démarrage" },
  "status.orphaned": { en: "Orphaned", fr: "Orpheline" },
  "status.ready": { en: "Ready", fr: "Prête" },
  "status.backlog": { en: "Backlog", fr: "Backlog" },
  "status.done": { en: "Done", fr: "Terminée" },
  "status.archived": { en: "Archived", fr: "Archivée" },
  "lane.todo": { en: "To do", fr: "À faire" },
  "lane.doing": { en: "In progress", fr: "En cours" },
  "lane.review": { en: "To review", fr: "À relire" },
  "lane.done": { en: "Done", fr: "Fini" },
});
