import { defineMessages } from "../define";

// The « Aide » agent (ADR 0066): a conversation that answers usage questions from the guide.
export const help = defineMessages({
  "aide.menu": { en: "Help", fr: "Aide" },
  "aide.more": { en: "More actions", fr: "Plus d'actions" },
  "aide.title": { en: "Help", fr: "Aide" },
  "aide.intro": {
    en: "A light agent that has read the usage guide answers your questions about the app, and tells you where to tap. It changes nothing. It stops by itself after 30 min of silence.",
    fr: "Un agent léger qui a lu le guide d'usage répond à tes questions sur l'app et te dit où taper. Il ne change rien. Il s'arrête seul après 30 min sans échange.",
  },
  "aide.start": { en: "Ask for help", fr: "Poser une question" },
  "aide.starting": { en: "Starting…", fr: "Démarrage…" },
  "aide.warmingUp": { en: "Reading the guide…", fr: "Il lit le guide…" },
  "aide.placeholder": { en: "Ask how to do something…", fr: "Demande comment faire…" },
  "aide.message": { en: "Your question", fr: "Ta question" },
  "aide.send": { en: "Send", fr: "Envoyer" },
  "aide.thread": { en: "Help conversation", fr: "Conversation d'aide" },
  "aide.settings": { en: "Stuck? Ask the help agent", fr: "Un doute ? Demande à l'agent d'aide" },
});
