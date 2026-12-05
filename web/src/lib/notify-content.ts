// The ONE place a notification's title and body are composed. All three surfaces render through it —
// the push (notifications.ts / notify-subtitle.ts), the in-app toast (use-transitions.ts) and the
// bell (notification-bell.tsx) — so a better sentence is written once and lands on all three
// (docs/dev/NOTIFY_AUDIT.md §1.3, card N9). Before this, three separate codes composed the same facts at three
// levels of richness, and the push — the only surface that counts with the phone in a pocket — was
// the poorest of the three.
//
// THIS FILE EXISTS TWICE, BYTE FOR BYTE: `bridge/notify-content.ts` and `web/src/lib/notify-content.ts`.
// The bridge and the web app build from separate source trees on purpose (see the header of
// web/src/lib/types.ts), which rules out importing across the boundary. What is new is that the
// duplicate cannot rot — unlike `paneDisplayName`'s, whose bridge copy simply went unread and was
// deleted (docs/dev/NOTIFY_AUDIT.md §2.6): `notify-content.test.ts` diffs the two copies and fails the build
// the moment they drift. Edit one, copy it over the other.
//
// THE TITLE IS « project · what happened »; THE BODY IS THE GESTURE EXPECTED, OR NOTHING
// (docs/dev/notifications-refonte-2026-12.md §5). The only free text that reaches a body is one
// somebody wrote for the operator: an agent's note, the copilot's rephrase of a question. Never a
// transcript line, never a git output. Every sentence here exists in both of the app's languages
// (ADR 0070); the caller says which.
//
// `Review` (a card that landed in review) sends the tap to that card instead of the terminal
// ({@link notifyCardId}) — both read the SAME `cardStatus`, so sentence and destination agree.

export type NotifyLang = "en" | "fr";

/** Why a lot halted, as far as the operator's next gesture differs. */
export type HaltCause = "blocked" | "dirty" | "conflict" | "gate" | "rounds" | "lead" | "pr" | "other";

/** What happened, when the status alone does not say it. Data, not a sentence: each surface renders
 *  it in its own language. */
export type NotifyFact =
  | { kind: "peerBlocked"; peer: string }
  | { kind: "question" | "noteDone" | "note" | "copilotDown" | "cleanupRefused" | "released" | "orchestratorStopped" }
  | { kind: "lotHalted"; cause: HaltCause }
  | { kind: "lotDone"; cards: number; prs?: number[]; merged?: number; blocked?: { cause: HaltCause; title: string }[]; recipes?: number }
  | { kind: "goal"; reason: "half" | "spent" | "claimed" | "paused"; recipes?: number }
  | { kind: "mention"; who: string; thread?: boolean }
  | { kind: "manualMerge"; refused: boolean }
  | { kind: "resumed"; agents: number }
  | { kind: "lateCommits"; commits: number; base: string };

/** Just the corner of an alert the composition reads — a plain shape, so a test passes a literal. */
export interface NotifySubject {
  status: "blocked" | "done" | "stalled" | "note";
  cwd: string;
  cardTitle?: string;
  fact?: NotifyFact;
  /** The pane behind the alert, when there IS one. Its ABSENCE is a fact: a board alert
   *  (bridge/board-notify.ts) is about a card and nothing else, so the tap has one place to go —
   *  see {@link notifyCardId}. Every surface passes it; none of them renders it. */
  paneId?: string;
  /**
   * The herd session, when it isn't the primary one. In-app surfaces only: it says WHERE to go look,
   * which a history row and a toast have room for and a lock screen does not — so the push leaves it
   * unset and the same composition serves both.
   */
  session?: string;
  /**
   * The card this pane backs and its status AS OF THE MOMENT THE ALERT FIRES — not of the transition
   * that armed it: `reconcile()` moves a finished pane's card to `review` after the transition
   * (docs/dev/NOTIFY_AUDIT.md §4.2).
   */
  cardId?: string;
  cardStatus?: string;
}

/**
 * The short repo name behind a pane's cwd. A card pane runs in `<…>/worktrees/<repo>/<branch>`, where
 * the last segment is the BRANCH — hence the `worktrees` anchor rather than a bare basename, which is
 * right everywhere else (a hand-launched pane sits in the checkout itself).
 */
export function repoOf(cwd: string): string {
  const parts = cwd.replace(/\/+$/, "").split("/");
  const i = parts.lastIndexOf("worktrees");
  return (i >= 0 ? parts[i + 1] : undefined) || parts[parts.length - 1] || cwd;
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

const HALT: Record<HaltCause, Record<NotifyLang, string>> = {
  blocked: { en: "Blocked outside the code: unblock, then Resume", fr: "Bloqué hors du code : débloquer puis Reprendre" },
  dirty: { en: "Uncommitted changes: commit, then Resume", fr: "Modifications non commitées : commiter puis Reprendre" },
  conflict: { en: "Merge conflict: resolve it, then Resume", fr: "Conflit de merge : le résoudre puis Reprendre" },
  gate: { en: "Gate not passed: check it, then Resume", fr: "Gate non passé : le vérifier puis Reprendre" },
  rounds: { en: "Too many rounds: read the card, then Resume", fr: "Trop d'allers-retours : relire la carte puis Reprendre" },
  lead: { en: "The lead is silent: check its terminal, then Resume", fr: "Lead muet : voir son terminal puis Reprendre" },
  pr: { en: "PR not merged: open it, then Resume", fr: "PR non mergée : l'ouvrir puis Reprendre" },
  other: { en: "Open the card, fix, then Resume", fr: "Ouvrir la carte, corriger puis Reprendre" },
};

/** Why a finished lot left a card blocked: no gesture here, the lot is over. */
const CAUSE: Record<HaltCause, Record<NotifyLang, string>> = {
  blocked: { en: "blocked outside the code", fr: "bloqué hors du code" },
  dirty: { en: "uncommitted changes", fr: "modifications non commitées" },
  conflict: { en: "merge conflict", fr: "conflit de merge" },
  gate: { en: "gate not passed", fr: "gate non passé" },
  rounds: { en: "too many rounds", fr: "trop d'allers-retours" },
  lead: { en: "silent lead", fr: "lead muet" },
  pr: { en: "PR not merged", fr: "PR non mergée" },
  other: { en: "halted", fr: "arrêtée" },
};

function lotSentence(f: Extract<NotifyFact, { kind: "lotDone" }>, fr: boolean): [fact: string, gesture: string] {
  const lang = fr ? "fr" : "en";
  const prs = f.prs ?? [];
  const fact =
    prs.length === 1
      ? fr ? `PR #${prs[0]} mergée` : `PR #${prs[0]} merged`
      : prs.length
        ? fr ? `${prs.length} PR mergées` : `${prs.length} PRs merged`
        : f.merged
          ? fr ? plural(f.merged, "carte mergée", "cartes mergées") : plural(f.merged, "card merged", "cards merged")
          : fr ? `lot terminé : ${plural(f.cards, "carte", "cartes")}` : `lot finished: ${plural(f.cards, "card", "cards")}`;
  const blocked = f.blocked ?? [];
  const causes = blocked.map((b) => `${CAUSE[b.cause][lang]}${fr ? ` « ${b.title} »` : ` “${b.title}”`}`).join(", ");
  const body = [
    prs.length > 1 ? prs.map((n) => `#${n}`).join(", ") : "",
    blocked.length ? `${fr ? plural(blocked.length, "carte bloquée", "cartes bloquées") : plural(blocked.length, "card blocked", "cards blocked")}${fr ? " : " : ": "}${causes}` : "",
    f.recipes ? recipesToRun(f.recipes, fr) : "",
  ];
  return [fact, body.filter(Boolean).join(" — ")];
}

const recipesToRun = (n: number, fr: boolean) => (fr ? plural(n, "recette à tester", "recettes à tester") : plural(n, "manual test to run", "manual tests to run"));

const GOAL: Record<Extract<NotifyFact, { kind: "goal" }>["reason"], Record<NotifyLang, [fact: string, gesture: string]>> = {
  half: { en: ["goal at half budget", ""], fr: ["objectif à mi-budget", ""] },
  spent: { en: ["goal budget reached", "Validate or extend"], fr: ["budget de l'objectif atteint", "Valider ou rallonger"] },
  claimed: { en: ["goal declared reached", "Validate or restart"], fr: ["objectif déclaré atteint", "Valider ou relancer"] },
  paused: { en: ["goal paused", "Resume or abandon"], fr: ["objectif en pause", "Reprendre ou abandonner"] },
};

/** The two halves of one alert's sentence: what happened, and the gesture expected (or ""). */
function say(a: NotifySubject, subtitle: string | null, lang: NotifyLang): [fact: string, gesture: string] {
  const fr = lang === "fr";
  const card = a.cardTitle ?? "";
  const quoted = card ? (fr ? ` « ${card} »` : ` “${card}”`) : "";
  const text = subtitle ?? "";
  const f = a.fact;
  switch (f?.kind) {
    case "peerBlocked":
      return [fr ? `agent bloqué sur ${f.peer}` : `agent blocked on ${f.peer}`, card];
    case "question":
      return ["question", text];
    case "noteDone":
      return [fr ? "terminé" : "done", text];
    case "note":
      return ["note", text];
    case "copilotDown":
      return [fr ? "ne répond plus" : "not answering", fr ? "Ouvrir son terminal" : "Open its terminal"];
    case "cleanupRefused":
      return [fr ? "nettoyage refusé" : "cleanup refused", fr ? `Vérifier la carte${quoted}` : `Check the card${quoted}`];
    case "released":
      return [fr ? "carte rendue au lead" : "card given back to the lead", card];
    case "orchestratorStopped":
      return [fr ? "orchestrateur arrêté" : "orchestrator stopped", fr ? "Le relancer" : "Restart it"];
    case "lotHalted":
      return [fr ? "lot arrêté" : "lot halted", `${HALT[f.cause][lang]}${quoted}`];
    case "lotDone":
      return lotSentence(f, fr);
    case "goal": {
      const [fact, gesture] = GOAL[f.reason][lang];
      const recipes = f.recipes ? recipesToRun(f.recipes, fr) : "";
      return [fact, [gesture, recipes].filter(Boolean).join(" — ")];
    }
    case "mention":
      return [fr ? `${f.who} t'a mentionné` : `${f.who} mentioned you`, f.thread ? (fr ? "Ouvrir la discussion du projet" : "Open the project thread") : card];
    case "manualMerge":
      return [
        fr ? "PR à merger à la main" : "PR to merge by hand",
        f.refused ? (fr ? "GitHub refuse l'auto-merge" : "GitHub refused auto-merge") : (fr ? "Auto-merge désactivé sur ce dépôt" : "Auto-merge is off for this repo"),
      ];
    case "resumed":
      return [fr ? plural(f.agents, "agent repris", "agents repris") : plural(f.agents, "agent resumed", "agents resumed"), ""];
    case "lateCommits":
      return [
        fr ? plural(f.commits, "commit après le merge", "commits après le merge") : plural(f.commits, "commit after the merge", "commits after the merge"),
        fr ? `Les porter sur ${f.base}${quoted}` : `Bring them to ${f.base}${quoted}`,
      ];
  }
  if (a.status === "blocked") {
    // The copilot's rephrase of the question when there is one; else the gesture alone.
    const gesture = text ? [text, card].filter(Boolean).join(" · ") : fr ? `Répondre${quoted || " à l'agent"}` : `Reply${quoted || " to the agent"}`;
    return [fr ? "agent bloqué" : "agent blocked", gesture];
  }
  if (a.status === "stalled") return [fr ? "carte arrêtée" : "card stopped", fr ? `Relancer${quoted}` : `Relaunch${quoted}`];
  if (a.status === "note") return ["note", text];
  if (a.cardStatus === "review") return [fr ? "carte prête à relire" : "card ready for review", card];
  return [fr ? "agent terminé" : "agent finished", card];
}

/** Whose news it is: the project, or the board itself when there is none. */
function projectOf(a: NotifySubject, lang: NotifyLang): string {
  if (a.fact?.kind === "copilotDown") return lang === "fr" ? "Copilote" : "Copilot";
  return repoOf(a.cwd) || "Herdwise";
}

/**
 * Title + body for a single outstanding alert. `subtitle` is free text written FOR the operator (an
 * agent's note, the copilot's rephrase of a question), or null.
 */
export function notifyContent(a: NotifySubject, subtitle: string | null, lang: NotifyLang): { title: string; body: string } {
  const [fact, gesture] = say(a, subtitle, lang);
  return { title: `${projectOf(a, lang)} · ${fact}`, body: [a.session, gesture].filter((p): p is string => !!p).join(" · ") };
}

/** An alert that asks nothing: it leaves the phone's slot when the next one arrives. */
export function asksNothing(a: NotifySubject): boolean {
  const f = a.fact;
  if (f?.kind === "lotDone") return !f.blocked?.length;
  if (f?.kind === "noteDone") return true;
  if (f?.kind === "goal") return f.reason === "half";
  if (f?.kind === "mention") return false;
  if (a.status === "note") return true;
  return a.status === "done" && !f && a.cardStatus !== "review";
}

/** Lines a summary lists before it says `+N`: the push payload is bounded. */
const SUMMARY_LINES = 8;
const URGENCY: Record<NotifySubject["status"], number> = { blocked: 0, stalled: 1, done: 2, note: 3 };

/** Several alerts in the one slot: how many, then one line each, most urgent first. */
export function summaryContent(alerts: readonly NotifySubject[], lang: NotifyLang): { title: string; body: string } {
  const lines = [...alerts]
    .sort((a, b) => Number(asksNothing(a)) - Number(asksNothing(b)) || URGENCY[a.status] - URGENCY[b.status])
    .map((a) => `${projectOf(a, lang)}${lang === "fr" ? " : " : ": "}${say(a, null, lang)[0]}`);
  const shown = lines.slice(0, SUMMARY_LINES);
  if (lines.length > shown.length) shown.push(`+${lines.length - shown.length}`);
  return { title: lang === "fr" ? `${alerts.length} choses à faire` : `${alerts.length} things to do`, body: shown.join("\n") };
}

/** A newer release: nothing to do from the lock screen, the tap opens Settings. */
export function updateContent(version: string, lang: NotifyLang): { title: string; body: string } {
  return { title: lang === "fr" ? `Herdwise · version ${version} disponible` : `Herdwise · version ${version} available`, body: "" };
}

/**
 * Where a tap should land: the CARD when the notification is about a card to read or when there is
 * no pane to land in at all, else undefined — the pane. Shared by all three surfaces (the push
 * payload, the toast, the bell) so the sentence and the destination stay one decision.
 */
export function notifyCardId(a: NotifySubject): string | undefined {
  if (a.cardStatus === "review") return a.cardId;
  return a.paneId ? undefined : a.cardId;
}
