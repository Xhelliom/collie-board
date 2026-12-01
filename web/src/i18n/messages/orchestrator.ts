import { defineMessages } from "../define";

// The project's orchestrator panel (ADR 0021, 0023).
export const orchestrator = defineMessages({
  "orch.pickRepo": {
    en: "Pick a repo (the board's repo filter) to talk to its project's orchestrator.",
    fr: "Choisis un dépôt (filtre « repo » du board) pour discuter avec l'orchestrateur de son projet.",
  },
  "orch.started": { en: "Orchestrator started.", fr: "Orchestrateur démarré." },
  "orch.noting": { en: "It is updating its note…", fr: "Il met sa note à jour…" },
  "orch.renewed": { en: "Orchestrator renewed.", fr: "Orchestrateur renouvelé." },
  "orch.intro": {
    en: "An agent dedicated to this project: it reads the board, proposes phases, lots and a roadmap, and prepares it all without ever launching anything. It uses your quota while it works.",
    fr: "Un agent dédié à ce projet : il lit le board, propose des phases, des lots et une roadmap, et prépare le tout sans jamais rien lancer. Il consomme ton quota tant qu'il travaille.",
  },
  "orch.starting": { en: "Starting…", fr: "Démarrage…" },
  "orch.start": { en: "Start the orchestrator", fr: "Démarrer l'orchestrateur" },
  "orch.title": { en: "Orchestrator", fr: "Orchestrateur" },
  "orch.ctxFull": { en: "Context {pct}% full", fr: "Contexte rempli à {pct} %" },
  "orch.fullscreen": { en: "Open full screen", fr: "Ouvrir en plein écran" },
  "orch.handover": {
    en: "The context is filling up — renew the orchestrator. It writes its note, then a new one starts from that note.",
    fr: "Le contexte se remplit — renouvelle l'orchestrateur. Il écrit sa note, puis un nouveau repart de cette note.",
  },
  "orch.menu": { en: "Orchestrator actions", fr: "Actions de l'orchestrateur" },
  "orch.askNote": { en: "Ask it to take notes", fr: "Lui demander de noter" },
  "orch.restart": { en: "Start afresh", fr: "Repartir à neuf" },
  "orch.restartFailed": { en: "Starting afresh failed: {reason}", fr: "« Repartir à neuf » a échoué : {reason}" },
  "orch.waitingNote": { en: "Waiting for its note…", fr: "En attente de sa note…" },
  "orch.thread": { en: "Orchestrator discussion", fr: "Discussion avec l'orchestrateur" },
  "orch.warmingUp": {
    en: "It is starting… its first reply appears here.",
    fr: "Il démarre… sa première réponse apparaît ici.",
  },
  "orch.memory": { en: "Memory", fr: "Mémoire" },
  "orch.memoryNoted": { en: "Memory · noted {ago}", fr: "Mémoire · notée {ago}" },
  "orch.memoryEmpty": {
    en: "No note yet: it writes one at each milestone, and its successor reads it.",
    fr: "Pas encore de note : il l'écrit à chaque jalon, et c'est elle que lira son successeur.",
  },
  "orch.message": { en: "Message to the orchestrator", fr: "Message à l'orchestrateur" },
  "orch.placeholder": { en: "Tell it what you want to plan…", fr: "Dis-lui ce que tu veux planifier…" },
  "orch.send": { en: "Send", fr: "Envoyer" },
  "orch.auto": { en: "Autonomy", fr: "Autonomie" },
  "orch.autoOn": { en: "Let it launch the next planned lot", fr: "Lui laisser lancer le lot planifié suivant" },
  "orch.autoHint": {
    en: "At the end of a lot only, never on a timer. Validating a phase stays yours.",
    fr: "À la fin d'un lot seulement, jamais sur un minuteur. Valider une phase reste à toi.",
  },
  "orch.autoPerm": {
    en: "For the orchestrator to launch without asking you in its pane, allow this in Claude Code:",
    fr: "Pour que l'orchestrateur lance sans te demander dans son pane, autorise ceci dans Claude Code :",
  },
  "orch.autoPermCopy": { en: "Copy", fr: "Copier" },
  "orch.autoPermHint": {
    en: "In permissions.allow of the repo's .claude/settings.json, or of ~/.claude/settings.json. Another port if COLLIE_BOARD_PORT is set. The board never writes it for you.",
    fr: "Dans permissions.allow du .claude/settings.json du dépôt, ou de ~/.claude/settings.json. Autre port si COLLIE_BOARD_PORT est défini. Le board ne l'écrit jamais à ta place.",
  },
  "orch.autoIdle": { en: "May start a lot when nothing is running", fr: "Peut démarrer un lot quand rien ne tourne" },
  "orch.autoIdleHint": {
    en: "When it asks and none of this project's lots is running. Counted in the chain, same bounds.",
    fr: "Quand il le demande et qu'aucun lot du projet ne tourne. Compté dans l'enchaînement, mêmes bornes.",
  },
  "orch.lots": { en: "Lots in parallel", fr: "Lots en parallèle" },
  "orch.lotsHint": {
    en: "How many of the project's lots the orchestrator may keep open at once. It never opens one that cites a file an open lot already cites. Your own launches stay free.",
    fr: "Combien de lots du projet l'orchestrateur peut garder ouverts à la fois. Il n'en ouvre jamais un qui cite un fichier déjà cité par un lot ouvert. Tes lancements restent libres.",
  },
  "orch.autoChain": { en: "Lots chained without you", fr: "Lots enchaînés sans toi" },
  "orch.autoUnlimited": { en: "Unlimited", fr: "Illimité" },
  "orch.direct": { en: "Integration: merge direct, no PR", fr: "Intégration : merge direct, sans PR" },
  "orch.directHint": {
    en: "Off: a run opens a PR per card (default). On: once the gate is green and the lead agrees, the card is merged into main in the repo's checkout, pushed if there is a remote. A dirty checkout, or one not on main, leaves the card in review.",
    fr: "Éteint : un lot ouvre une PR par carte (défaut). Allumé : gate vert et lead d'accord, la carte est mergée dans main dans le checkout du dépôt, poussée s'il y a un remote. Un checkout sale ou pas sur main laisse la carte en review.",
  },
  "orch.planExport": { en: "Export the plan at the end of each lot", fr: "Exporter le plan à chaque fin de lot" },
  "orch.planExportHint": {
    en: "On (default): when a lot ends, the board opens a « docs(plan) » PR updating docs/plan/ — roadmap, steps and the lot's bilan. You merge it; nothing lands on main without you.",
    fr: "Allumé (défaut) : à la fin d'un lot, le board ouvre une PR « docs(plan) » qui met docs/plan/ à jour — roadmap, étapes et bilan du lot. Tu la merges ; rien n'arrive sur main sans toi.",
  },
  "orch.keptMcp": { en: "Tools kept by the board's agents", fr: "Outils gardés par les agents du board" },
  "orch.keptMcpHint": {
    en: "A card's agent, its lead and the copilot start with the board's own MCP only — your other MCP servers and plugins cost tokens on every call. Tick the ones this project's work needs.",
    fr: "L'agent d'une carte, son lead et le copilote démarrent avec le seul MCP du board — tes autres MCP et plugins coûtent des tokens à chaque appel. Coche ceux dont le travail de ce projet a besoin.",
  },
  "orch.keptMcpNone": { en: "No other MCP server or plugin found.", fr: "Aucun autre MCP ni plugin trouvé." },
  "orch.model": { en: "Default model", fr: "Modèle par défaut" },
  "orch.modelNone": { en: "None", fr: "Aucun" },
  "orch.effort": { en: "Effort", fr: "Effort" },
  "orch.effortNone": { en: "Default effort", fr: "Effort par défaut" },
  "orch.provider": { en: "Provider", fr: "Fournisseur" },
  "orch.providerNone": { en: "No provider", fr: "Aucun fournisseur" },
  "orch.modelHintFile": {
    en: "For the cards of this repo: written beside their worktrees as opencode.json, never in git. Not « New agent » nor the orchestrator, which start in the main checkout. None: OpenCode's own default.",
    fr: "Pour les cartes de ce dépôt : écrit à côté de leurs worktrees (opencode.json), jamais dans git. Ni « Nouvel agent » ni l'orchestrateur, qui démarrent dans le checkout principal. Aucun : le défaut d'OpenCode.",
  },
  "orch.modelHint": {
    en: "For every Claude launch in this repo whose template names no model: cards, « New agent », handoffs, the orchestrator. A template's model wins. None: Claude Code's own default, which changes with each release.",
    fr: "Pour tout lancement Claude de ce dépôt dont le gabarit n'a pas de modèle : cartes, « Nouvel agent », relais, orchestrateur. Le modèle d'un gabarit l'emporte. Aucun : le défaut de Claude Code, qui change à chaque sortie.",
  },
  "orch.leadModelHint": {
    en: "The lead that reviews this repo's cards in a run. None: Sonnet.",
    fr: "Le lead qui relit les cartes de ce dépôt pendant un lot. Aucun : Sonnet.",
  },
  "orch.autoRed": { en: "Stop when a gate or CI is red", fr: "S'arrêter si un gate ou une CI est rouge" },
  "orch.rounds": { en: "Rounds before calling me", fr: "Allers-retours avant de m'appeler" },
  "orch.roundsHint": {
    en: "How many times the lead may send a card back to its worker before it comes to you (1 to 15). Applies to running cards from the next round.",
    fr: "Combien de fois le lead peut renvoyer une carte à son agent avant qu'elle te revienne (1 à 15). S'applique aux cartes en cours dès le prochain tour.",
  },
  "orch.autoSaved": { en: "Autonomy saved.", fr: "Autonomie enregistrée." },
  "orch.autoMissing": {
    en: "The autonomy settings could not be shown on this page.",
    fr: "Les réglages d'autonomie n'ont pas pu être affichés sur cette page.",
  },
  "orch.deliverables": { en: "Deliverables", fr: "Livrables" },
  "orch.deliverablesCount": { en: "Deliverables ({count})", fr: "Livrables ({count})" },
  "orch.deliverablesNew": { en: "Deliverables ({count}, new: {fresh})", fr: "Livrables ({count}, nouveaux : {fresh})" },
});
