import { t, useT } from "@/i18n";
import { StatusSignal, cardSignal } from "@/components/status-signal";
import { useBack } from "@/hooks/use-back";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLoaderData, useNavigate, useRevalidator, useRouteLoaderData } from "react-router";
import {
  ArrowDown,
  ArrowUp,
  Bug,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Workflow,
  CornerDownRight,
  CornerLeftUp,
  EllipsisVertical,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GripVertical,
  Layers,
  Link2,
  Lock,
  Pencil,
  Play,
  Plus,
  Shuffle,
  Sparkles,
  TerminalSquare,
  Trash2,
  Unlink,
  Zap,
  CircleHelp,
} from "lucide-react";
import { useHelp } from "@/components/help-control";

import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api";
import { AgentIcon } from "@/components/agent-icon";
import { AppHeader } from "@/components/app-header";
import { PinToggle } from "@/components/pin-button";
import { AutoHandoffChoice } from "@/components/auto-handoff";
import { MigrateHcButton } from "@/components/migrate-hc-button";
import { SendButton } from "@/components/ui/chat/send-button";
import { ChatInput } from "@/components/ui/chat/chat-input";
import { buttonVariants, Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BottomSheet } from "@/components/ui/sheet";
import { CollapsibleText } from "@/components/collapsible-text";
import { CardReportSection } from "@/components/card-report";
import { CardCostLine } from "@/components/card-cost";
import { cardReport } from "@/lib/card-report";
import { MarkdownText } from "@/components/markdown-text";
import { StatusBadge } from "@/components/status-badge";
import { StatusAge } from "@/components/status-age";
import { CardDiff } from "@/components/card-diff";
import { CardEditor, LinkPicker } from "@/components/card-editor";
import { AgentKindPicker } from "@/components/agent-kind-picker";
import { CardEnvironment } from "@/components/card-environment";
import { CardPeople } from "@/components/card-people";
import { ClaimedElsewhere } from "@/components/card-claim";
import { claimHolder, useIdentities } from "@/lib/identities";
import { FlowPicker } from "@/components/flow-picker";
import { TemplatePicker } from "@/components/template-picker";
import { NonNominalPanel } from "@/components/non-nominal-panel";
import { editedByHandSince } from "@/components/card-journal";
import { CardHistory } from "@/components/card-history";
import { Panel, PanelLink, PanelPart } from "@/components/card-panel";
import { AgentLine } from "@/components/agent-line";
import { haltSummary } from "@/components/halt-reason";
import { ficheState, criterionVerdicts } from "@/lib/card-fiche";
import { TILE_TONE, tileState } from "@/lib/tile-state";
import { EFFORTS, type Effort } from "@/lib/agent-identity";
import { fetchRecette, type RecetteEntry } from "@/lib/recette";
import { CardComments } from "@/components/card-comments";
import { CardDeliverables } from "@/components/card-deliverables";
import { CardStatusChip } from "@/components/card-status-chip";
import { holdOf } from "@/lib/lot-hold";
import { AwaitingTag } from "@/components/awaiting-tag";
import { HeldControl } from "@/components/held";
import { ContextGauge } from "@/components/context-gauge";
import { CtxBar } from "@/components/ctx-bar";
import { TagChip } from "@/components/tag-chip";
import { Switch } from "@/components/ui/switch";
import { copyUnavailableTitle, useCopy } from "@/hooks/use-copy";
import { useIsDesktop } from "@/hooks/use-media-query";
import { usePendingConfirm } from "@/hooks/use-pending-confirm";
import {
  boardPath,
  cardPath,
  projectPath,
  cardPrompt,
  CARD_STATUS_LABEL,
  boardErrorMessage,
  CHIP_SHELL,
  convertCardToAction,
  createCard,
  deleteCard,
  explainError,
  fetchPhases,
  fetchRepoModels,
  fetchCards,
  fetchIntegration,
  fetchPrStatus,
  finishCardNow,
  handoffCard,
  integrateCard,
  MANUAL_STATUSES,
  patchCard,
  positionFor,
  nextStepCard,
  promptCard,
  refineCard,
  reformulateCard,
  repoName,
  requestCardCommit,
  revertCard,
  reviewCard,
  startCard,
  verdictChip,
  cardThread,
  type CardInput,
  type BoardEvent,
  type CardLink,
  type CardSession,
  type CardStatus,
  type CardView,
  type Integration,
  type PrStatus,
  type TinyTodo,
} from "@/lib/board";
import { dependencyInfo, dependencyMet, integrationHistory, prLabel, prSentence } from "@/lib/board-groups";
import { commandsFor } from "@/lib/agent-commands";
import { ActionRow, DestructiveActionRow } from "@/components/action-sheet-rows";
import type { CardData } from "@/lib/board-loaders";
import { ago as timeAgo } from "@/lib/project-facts";
import { ROOT_ROUTE_ID, type HomeData } from "@/lib/loaders";
import { panePath } from "@/lib/nav";
import { setStatus } from "@/lib/status";
import { DetachAgentRow } from "@/components/card-detach";
import { placeOf } from "@/lib/agent-groups";
import { paneDisplayName, type AgentStatus } from "@/lib/types";

// A card's own page: the durable half (spec, acceptance, history) beside the live half (which pane
// is on it right now, and what that agent is doing). This is the screen that answers "where is this
// task, and what happened in the sessions before this one" — the question Collie's pane mirror
// structurally cannot.

/**
 * The `position` that puts `card` above every other card in its column — the same fractional rank
 * the board's drag computes, with the landing slot fixed at 0. Sub-tasks are excluded: they keep the
 * order of their dictation's sub-task list (ADR 0022), which the container's page reorders, so they
 * are not what "top of the column" is about.
 */
export function topOfColumn(cards: CardView[], card: CardView): number {
  const column = cards
    .filter((c) => c.id !== card.id && !c.parentId && c.status === card.status)
    .map((c) => c.position)
    .sort((a, b) => a - b);
  return positionFor(column, 0);
}

export function CardRoute() {
  const t = useT();
  const data = useLoaderData() as CardData;
  const root = useRouteLoaderData(ROOT_ROUTE_ID) as HomeData | undefined;
  const navigate = useNavigate();
  const back = useBack(boardPath());
  const revalidator = useRevalidator();
  const identities = useIdentities();
  const [starting, setStarting] = useState(false);
  /** Which suggestion is being sent, so only ITS button says "Sending…". A title alone is not a key:
   *  the same suggestion can sit on two reviews of one card — the copilot's, and the one a
   *  conversion filed — and both buttons would light up. See `busyKey`. */
  const [finishing, setFinishing] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const help = useHelp();
  const [confirmRework, setConfirmRework] = useState(false);
  /** Is the copilot correction box open — see the Rework section. */
  const [refining, setRefining] = useState(false);
  /** The "Review again" tap, until the bridge answers — past that `copilotBusy` carries it. */
  const [reviewing, setReviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  // Lifted out of <IntegrationSection> for one reason: "Done" must not be offered on its own while
  // the branch still holds commits. Filing first is the order everybody reaches for and it is the
  // broken one — it ends the session, so the agent that could settle a merge conflict is gone.
  const [integration, setIntegration] = useState<Integration | null | undefined>(undefined);
  /** "Take over" tapped on a card its lot drives: the manual integration gestures come back out. */
  const [takeOver, setTakeOver] = useState(false);

  const detail = data.detail;
  const report = detail ? cardReport(detail.reportEvents ?? [], detail.sessions) : null;
  const card = detail?.card;
  // A launched lot that is not over has this card: the lead reviews, opens the PR and merges.
  const hold = card ? holdOf(card, detail?.lot, !!integrationHistory(detail?.events ?? []).pr) : null;

  // Full CardView objects for a container's sub-tasks — `detail.children` is only `CardLink[]` (id,
  // title, status), too thin for the dense row (tag, dependency, branch, ctx, drag position) the
  // redesign wants. Same fetch CardEditor's LinkPicker already does (`fetchCards()`, ETag-cached),
  // but here it rides the page's OWN poll: keyed on `data` (a new object every loader run), it
  // refetches each tick, because unlike a link picker's one-off choice this list IS the screen.
  const [boardCards, setBoardCards] = useState<CardView[]>([]);
  // A container's list IS the screen, so it rides the poll (`data`); any other card reads it once, for
  // the « Lier » and « Dépend de » pickers of its sub-cards panel.
  const boardKey = detail && detail.children.length > 0 ? data : card?.id;
  useEffect(() => {
    if (!card || !detail) return;
    let cancelled = false;
    void fetchCards()
      .then(({ cards }) => {
        if (!cancelled) setBoardCards(cards);
      })
      .catch(() => {
        // A failed refresh just leaves the list one tick stale — the next poll tries again.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on boardKey: see above
  }, [boardKey]);
  const byId = new Map(boardCards.map((c) => [c.id, c]));
  const childCards = card
    ? boardCards
        .filter((c) => c.parentId === card.id)
        .sort((a, b) => a.position - b.position)
    : [];

  // The card this one would become an action ON, or none. The container first, then the card a
  // copilot follow-up was filed against — which is the whole point of offering this: the copilot
  // judged this one worth a card, and you disagree.
  const actionTarget = detail?.parent ?? detail?.originCard ?? null;

  // One <CardRoute /> serves every /card/:cardId, so this component is NOT remounted when you move
  // from one card to another — an armed confirmation would follow you to the next card and fire on
  // its first tap, which is the exact opposite of a guard. Same reasoning for the "⋯" menu: it must
  // not carry over open.
  useEffect(() => {
    setConfirmRework(false);
    setMenuOpen(false);
    setRefining(false);
    // This screen is NOT remounted between cards, so a request still in flight on the card you
    // just left would otherwise show its own button as busy on the next one.
    setReviewing(false);
    setCommitting(false);
    setTakeOver(false);
  }, [card?.id]);

  // Read once per card, never on the poll: the phase's name, the repo's model, the card's recette.
  const [phaseName, setPhaseName] = useState<string | null>(null);
  useEffect(() => {
    if (!card?.phaseId) return setPhaseName(null);
    const ctl = new AbortController();
    const id = card.phaseId;
    fetchPhases(card.repoPath ?? undefined, ctl.signal).then(
      (r) => setPhaseName(r.phases.find((p) => p.id === id)?.name ?? null),
      () => {},
    );
    return () => ctl.abort();
  }, [card?.phaseId, card?.repoPath]);

  const [repoModel, setRepoModel] = useState<string | null>(null);
  const launchable = !!card && !card.runtime && card.status !== "done" && card.status !== "archived";
  useEffect(() => {
    if (!launchable || !card?.repoPath) return setRepoModel(null);
    const ctl = new AbortController();
    const kind = card.agentKind;
    fetchRepoModels(card.repoPath, ctl.signal).then(({ harnesses }) => {
      // shortcut: no kind chosen reads the first harness the bridge lists, upgrade if the default kind is ever exposed.
      const v = (kind ? harnesses.find((h) => h.kind === kind) : harnesses[0])?.value;
      const effort = v?.effort && (EFFORTS as readonly string[]).includes(v.effort) ? t(`agents.effort.${v.effort as Effort}`) : v?.effort;
      setRepoModel(v?.model ? [v.model, effort].filter(Boolean).join(", ") : null);
    }, () => setRepoModel(null));
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` follows the language, not the card
  }, [launchable, card?.repoPath, card?.agentKind]);

  const [recette, setRecette] = useState<RecetteEntry | null>(null);
  useEffect(() => {
    if (!card?.repoPath || card.status !== "done") return setRecette(null);
    const ctl = new AbortController();
    const id = card.id;
    fetchRecette(card.repoPath, ctl.signal).then(
      ({ groups }) => setRecette(groups.flatMap((g) => g.entries).find((e) => e.cardId === id) ?? null),
      () => setRecette(null),
    );
    return () => ctl.abort();
  }, [card?.id, card?.repoPath, card?.status]);

  async function move(status: CardStatus) {
    if (!card) return;
    await patchCard(card.id, { status });
    revalidator.revalidate();
  }

  /**
   * The mobile half of "where in the column does this card sit". The board's drag writes `position`
   * and is desktop-only, so on a phone the priority inside a column was frozen — "Classer" moves a
   * card ACROSS columns and never within one.
   *
   * `position` alone, never `status`: the bridge routes any status through `setStatus`, which closes
   * the session and journals a move — the same trap board.tsx's drop guards against.
   *
   * ponytail: to the top only, not an arbitrary slot. It is the move you actually make on a phone
   * ("this one next"); if a middle slot ever matters, the same fetch feeds a slot picker.
   */
  async function toTop() {
    if (!card) return;
    try {
      const { cards } = await fetchCards();
      await patchCard(card.id, { position: topOfColumn(cards, card) });
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  }

  // Sub-task management (redesign §4). New sub-task is a POST with the container's own repoPath/
  // baseRef pre-filled — title is the only field the operator supplies. "Lier" instead PATCHes an
  // EXISTING card's parentId; the bridge already refuses a link that would close a loop, so there is
  // no client-side graph walk here either (same rule LinkPicker's own doc comment states).
  async function newSubtask(title: string) {
    if (!card) return;
    try {
      await createCard({ title, parentId: card.id, repoPath: card.repoPath, baseRef: card.baseRef });
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  }

  async function linkExisting(childId: string) {
    if (!card) return;
    try {
      await patchCard(childId, { parentId: card.id });
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  }

  async function detach(childId: string) {
    try {
      await patchCard(childId, { parentId: null });
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  }

  // Reorder: the SAME fractional-rank trick board.tsx's drag uses, one dimension simpler — a
  // sub-task list has no `status` axis to cross, only a position within one list.
  async function reorderSubtask(childId: string, index: number) {
    const neighbours = childCards
      .filter((c) => c.id !== childId)
      .map((c) => c.position);
    try {
      await patchCard(childId, { position: positionFor(neighbours, index) });
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  }

  async function setSubtaskDependsOn(childId: string, dependsOn: string | null) {
    try {
      await patchCard(childId, { dependsOn });
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  }

  // Unlike deleting the container itself (which leaves the board), deleting one of its sub-tasks
  // stays on this page — the container is still here, just with one fewer child.
  async function deleteSubtask(childId: string) {
    await deleteCard(childId);
    revalidator.revalidate();
  }

  // The manual half of what the copilot already decides on its own follow-ups: this sub-task is not
  // worth a card, a worktree and an agent — it is one prompt to the agent THIS card already has. The
  // sub-task goes and comes back as an action row below, exactly where a copilot suggestion sits.
  async function convertSubtask(childId: string) {
    if (!card) return;
    try {
      await convertCardToAction(childId, card.id);
      setStatus(t("card.toast.convertedHere"), "success");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  }

  // The same conversion, done from the review the card was promoted OUT of, and carried through to
  // the end: a suggestion this card's own copilot filed as a card, taken back and handed to the
  // agent that is still here. Two requests rather than one — a failed `finish-now` leaves the action
  // sitting on the review with its own "Finish it now", which is the readable half-way state.
  //
  // Takes no title: the one that goes to `finish-now` is the one the conversion ANSWERS with, since
  // suggestions are matched by exact title and a promoted card that was renamed no longer carries
  // the title of the row you tapped. The card's own id keys the button — it is already unique.
  async function convertAndFinish(childId: string) {
    if (!card || finishing) return;
    setFinishing(childId);
    setStatus(t("card.toast.handing"), "info", null);
    try {
      const { reviewId, todoTitle } = await convertCardToAction(childId, card.id);
      await finishCardNow(card.id, reviewId, todoTitle);
      setStatus(t("card.toast.sentAgent"), "success");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    } finally {
      setFinishing(null);
      revalidator.revalidate();
    }
  }

  // Same conversion, asked from the card that goes: the action lands on its container (or, for a
  // copilot follow-up, on the card it was filed against — the one whose agent did the work). This
  // page is about to stop existing, so it leaves for the card now holding the action.
  async function convertToParent(target: CardLink) {
    if (!card) return;
    try {
      await convertCardToAction(card.id, target.id);
      setStatus(t("card.toast.convertedTo", { title: target.title }), "success");
      navigate(cardPath(target.id));
    } catch (e) {
      setStatus((e as Error).message, "error", null);
      revalidator.revalidate();
    }
  }

  // Start is the one action with real latency: herdr creates a worktree, launches the agent and
  // waits for its TUI to be interactively ready before the request returns (tens of seconds is
  // normal). So it holds a local pending state rather than relying on the poll to notice.
  async function start() {
    if (!card || starting) return;
    setStarting(true);
    setStatus(t("card.toast.starting"), "info", null);
    try {
      await startCard(card.id);
      setStatus(t("card.toast.started"), "success");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    } finally {
      setStarting(false);
      revalidator.revalidate();
    }
  }

  // A suggestion the review kept off the board, done here and now by this card's own agent. Real
  // latency, like `start`: the request holds while the prompt is delivered and confirmed, so it
  // keeps its own pending state rather than waiting for a poll. Keyed by title — that is what
  // identifies a suggestion inside its review, and what the row shows.
  async function finishNow(reviewId: string, title: string) {
    if (!card || finishing) return;
    setFinishing(busyKey(reviewId, title));
    setStatus(t("card.toast.handing"), "info", null);
    try {
      await finishCardNow(card.id, reviewId, title);
      setStatus(t("card.toast.sentAgent"), "success");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    } finally {
      setFinishing(null);
      revalidator.revalidate();
    }
  }

  // Rethrows so the editor keeps the sheet open on failure — linking two cards can now fail for a
  // reason the user can act on ("that would make a loop"), where before a patch only failed if the
  // bridge was unreachable. Silence would look like a save that worked.
  async function save(patch: CardInput) {
    if (!card) return;
    try {
      await patchCard(card.id, patch);
    } catch (e) {
      setStatus((e as Error).message, "error", null);
      throw e;
    } finally {
      revalidator.revalidate();
    }
  }

  // Hand the card back to the copilot. Background, like on create — the card rewrites itself on a
  // later poll rather than holding the request open for an agent turn.
  async function reformulate() {
    if (!card) return;
    try {
      await reformulateCard(card.id);
      setStatus(t("card.toast.sentCopilot"), "info");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  }

  // The other half of "hand it back to the copilot": one correction, applied to the card as it
  // stands. Rethrows nothing — PromptBox surfaces the failure and keeps the text you typed.
  async function refine(instruction: string) {
    if (!card) return;
    await refineCard(card.id, instruction);
    setStatus(t("card.toast.correctionSent"), "info");
    setRefining(false);
    revalidator.revalidate();
  }

  // The third copilot call on this screen, and the only one about the WORK rather than the card's
  // wording: a `partial` verdict is a to-do list you go and do, and nothing said so afterwards. The
  // review re-measures the branch as it stands now (uncommitted work included — bridge/git.ts
  // `diffStat`), so the new verdict judges what is there, not what was there at the first pass. It
  // is still a `--stat` and not the files: what changes between two passes is the shape of the
  // diff, not the copilot's reading depth.
  async function reviewAgain() {
    if (!card) return;
    setReviewing(true);
    try {
      await reviewCard(card.id);
      setStatus(t("card.toast.reviewAgain"), "info");
      // The POST returns the moment the queue accepts it, so clearing here would re-enable the
      // button for the whole poll interval — and the second tap `reviewNow` silently drops still
      // answers `{ok:true}`, telling you a review restarted when none did. Held until the loader
      // comes back with `copilotBusy`, which then carries it.
      await revalidator.revalidate();
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
      revalidator.revalidate();
    } finally {
      setReviewing(false);
    }
  }

  // The agent stopped before `git commit`: one tap asks THIS card's agent to commit what it left
  // uncommitted, in the branch it is still sitting in. The prompt is fixed bridge-side, so this
  // cannot drift into a new assignment — and it is what the review's commit actions do too
  // (`finish-now` on a commit todo sends the same words). Real latency, like `start`: the request
  // holds while the prompt is delivered and confirmed.
  async function askCommit() {
    if (!card || committing) return;
    setCommitting(true);
    setStatus(t("card.toast.commitAsking"), "info", null);
    try {
      await requestCardCommit(card.id);
      setStatus(t("card.toast.commitAsked"), "success");
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    } finally {
      setCommitting(false);
      revalidator.revalidate();
    }
  }

  async function remove() {
    if (!card) return;
    await deleteCard(card.id);
    navigate(boardPath());
  }

  // ── The page: header, then the panels of the card's face (ficheState) ──────────────────────────
  if (!card || !detail) {
    return (
      <div className="mx-auto flex min-h-0 w-full max-w-screen-sm lg:max-w-none flex-1 flex-col">
        <AppHeader onBack={back}>
          <button type="button" onClick={() => navigate(boardPath())} className="text-sm text-muted-foreground">
            {t("fiche.crumbCards")}
          </button>
        </AppHeader>
        <p className="px-1 py-12 text-center text-sm text-muted-foreground">
          {data.error ? t("card.unreachable") : t("card.notFound")}
        </p>
      </div>
    );
  }

  const state = ficheState(card, report);
  const live = card.runtime;
  const agentView = live ? root?.agents.find((a) => a.paneId === live.paneId) : undefined;
  const openPane = (paneId: string) => navigate(panePath(paneId, root?.session));
  const said = tileState(card, { lot: hold, awaiting: detail.awaiting ?? undefined });
  const verdicts = state === "done" ? criterionVerdicts(card.acceptance, [report?.handoffMd, ...(report?.rounds.map((r) => r.bilan) ?? [])]) : [];
  const metCount = verdicts.filter((v) => v?.verdict === "met").length;
  const judged = verdicts.some(Boolean);
  const latestReview = detail.reviews.at(-1) ?? null;
  const olderReviews = detail.reviews.slice(0, -1).reverse();
  const leadTs = (detail.reportEvents ?? []).filter((e) => e.type === "run.decision" || e.type === "run.halted").at(-1)?.ts;
  const recetteSteps = recette?.steps ?? [];
  const toTest = recetteSteps.filter((s) => !s.verdict);
  const hasLinks = !!(detail.parent || detail.originCard || detail.predecessor || detail.children.length > 0);
  // A pane left as a bare shell (`agent: "shell"`, a reboot) holds no agent: relaunchable, unless still starting.
  const canLaunch = (!live || (live.agent === "shell" && card.status !== "starting")) && card.status !== "done" && card.status !== "archived";

  const sendToAgent = async (text: string) => {
    await promptCard(card.id, text);
    revalidator.revalidate();
  };
  const restore = async (eventId: number) => {
    try {
      await revertCard(card.id, eventId);
      setStatus(t("card.toast.restored"), "success");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  };
  const patchField = async (patch: CardInput) => {
    try {
      await patchCard(card.id, patch);
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    }
    revalidator.revalidate();
  };

  const reviewAgainLink = (
    <PanelLink disabled={reviewing || card.copilotBusy} onClick={() => void reviewAgain()}>
      <Sparkles className="size-3.5" />
      {/* Labelled from the local tap, not `copilotBusy` — that is shared with reformulate/refine. */}
      {reviewing ? t("card.review.running") : t("card.review.again")}
    </PanelLink>
  );

  // One review: its verdict, its notes, and — unless the caller lists them elsewhere — its suggestions.
  const reviewBlock = (r: (typeof detail.reviews)[number], withTodos = true) => (
    <div key={r.id} className="flex flex-col gap-2 rounded-xl border bg-background/40 px-3.5 py-3">
      <div className="flex items-center gap-2 text-sm">
        <span className={cn(CHIP_SHELL, verdictChip(r.verdict), "normal-case tracking-normal")}>{r.verdict ?? t("card.review.reviewed")}</span>
        <span className="ml-auto text-xs text-muted-foreground">{timeAgo(r.createdAt)}</span>
      </div>
      {r.notes && (
        <CollapsibleText>
          <MarkdownText text={r.notes} className="text-sm leading-[1.6]" />
        </CollapsibleText>
      )}
      {withTodos && reviewTodos(r)}
    </div>
  );

  // A review's suggestions: a filed card (open it, or take it back as an action), a tiny one (finish
  // it now), or one deleted since.
  const reviewTodos = (r: (typeof detail.reviews)[number]) =>
    r.todos.length > 0 && (
      <div className="flex flex-col gap-1">
        {r.todos.map((todo, i) =>
          todo.card ? (
            <div key={todo.card.id} className="flex flex-col gap-2 rounded-xl border bg-card shadow-(--shadow-2) px-3 py-2">
              <button
                type="button"
                onClick={() => navigate(cardPath(todo.card!.id))}
                className="flex h-10 items-center gap-2 text-left active:scale-[0.99]"
              >
                <CardStatusChip status={todo.card.status} className="px-1.5 normal-case tracking-normal" />
                <span className="min-w-0 flex-1 truncate text-sm">{todo.card.title}</span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
              {/* Taken back as an action while this card's agent is there to receive it, and only
                  before the filed card ever ran — past that it holds work of its own. */}
              {live && convertible(todo.card.status) && (
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("card.tooSmall")}</p>
                  <ConvertNowButton
                    id={todo.card.id}
                    label={t("card.finishInstead")}
                    confirmLabel={t("card.finishConfirm")}
                    busy={finishing === todo.card.id}
                    compact
                    onConfirm={() => void convertAndFinish(todo.card!.id)}
                  />
                </div>
              )}
            </div>
          ) : todo.tiny ? (
            <TinyTodoRow
              key={i}
              title={todo.title}
              todo={todo.tiny}
              live={!!live}
              pending={finishing === busyKey(r.id, todo.title)}
              onFinish={() => void finishNow(r.id, todo.title)}
            />
          ) : (
            <div key={i} className="truncate rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground line-through">
              {todo.title}
            </div>
          ),
        )}
      </div>
    );

  // ── Panels ──────────────────────────────────────────────────────────────────────────────────────

  const reworkButtons = (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-2"
          onClick={() => {
            // Reformulate re-reads the original dictation, so it discards a hand edit: a second tap.
            if (!confirmRework && editedByHandSince(detail.events)) {
              setConfirmRework(true);
              return;
            }
            setConfirmRework(false);
            void reformulate();
          }}
        >
          <Sparkles className="size-4" />
          {confirmRework ? t("card.replaceEdits") : t("card.reformulate")}
        </Button>
        {/* No confirmation here: it starts from the card as it stands, hand edits included. */}
        <Button variant="outline" size="sm" className="h-9 gap-2" onClick={() => setRefining((v) => !v)}>
          <Sparkles className="size-4" />
          {refining ? t("card.correctCancel") : t("card.correct")}
        </Button>
        {confirmRework && (
          <Button variant="ghost" size="sm" className="h-9" onClick={() => setConfirmRework(false)}>
            {t("board.cancel")}
          </Button>
        )}
      </div>
      {confirmRework && (
        <p className="text-xs text-muted-foreground">
          {detail.children.length > 0 ? t("card.rework.warnChildren") : t("card.rework.warnText")}
        </p>
      )}
      {refining && (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">{t("card.refine.hint")}</p>
          <PromptBox placeholder={t("card.refine.placeholder")} sendLabel={t("card.refine.send")} onSend={refine} />
        </div>
      )}
    </div>
  );

  const VERDICT_TONE = { met: "text-status-done", partial: "text-status-working", not: "text-destructive" } as const;
  const askedPanel = (
    <Panel
      title={t("fiche.asked")}
      actions={
        <PanelLink onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" />
          {t("fiche.modify")}
        </PanelLink>
      }
    >
      {/* Here, because it is usually why the card is still a bare title. */}
      {card.copilotBusy && (
        <div className="flex animate-pulse items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
          <Sparkles className="size-3.5 shrink-0" />
          <span>{t("card.copilotBusy")}</span>
        </div>
      )}
      {card.spec && (
        // Not launched: the spec is what you are about to send, unfolded. Afterwards: a summary.
        <CollapsibleText lines={state === "todo" ? 14 : 4} moreLabel={state === "todo" ? undefined : t("fiche.readSpec")}>
          <MarkdownText text={card.spec} className="max-w-[70ch] text-sm leading-[1.6]" />
        </CollapsibleText>
      )}
      {reworkButtons}
      <PanelPart
        title={t("fiche.criteria")}
        count={
          card.acceptance.length === 0
            ? undefined
            : judged
              ? t("fiche.criteria.met", { met: metCount, total: card.acceptance.length })
              : state === "running" || state === "stopped"
                ? t("fiche.criteria.judged")
                : card.acceptance.length
        }
      >
        {card.acceptance.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("fiche.criteria.none")}</p>
        ) : (
          <CollapsibleText>
            <ul className="flex flex-col gap-1.5 text-sm">
              {card.acceptance.map((a, i) => {
                const v = verdicts[i];
                return (
                  <li key={i} className={cn("grid gap-x-2", judged ? "grid-cols-[84px_minmax(0,1fr)]" : "grid-cols-[14px_minmax(0,1fr)]")}>
                    {judged ? (
                      <span className={cn("text-[13px]", v ? VERDICT_TONE[v.verdict] : "text-muted-foreground")}>
                        {t(`fiche.verdict.${v?.verdict ?? "none"}`)}
                      </span>
                    ) : (
                      <span aria-hidden className="text-muted-foreground">
                        ○
                      </span>
                    )}
                    <span className="min-w-0">
                      {a}
                      {v && v.reason !== a && <span className="block text-xs text-muted-foreground">{v.reason}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </CollapsibleText>
        )}
        {state === "todo" && (
          <PanelLink onClick={() => setEditing(true)}>
            <Plus className="size-3.5" />
            {t("fiche.criteria.add")}
          </PanelLink>
        )}
      </PanelPart>
    </Panel>
  );

  const linkRow = (label: string, value: ReactNode) => (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{value}</dd>
    </>
  );
  const linkTo = (link: CardLink, icon: ReactNode, tone?: string) => (
    <button
      type="button"
      onClick={() => navigate(cardPath(link.id))}
      className={cn("inline-flex min-w-0 max-w-full items-center gap-1 text-left", tone)}
    >
      {icon}
      <span className="truncate underline-offset-4 hover:underline">{link.title}</span>
    </button>
  );
  const changeLink = (
    <PanelLink onClick={() => setEditing(true)}>{t("fiche.link.change")}</PanelLink>
  );
  const linksPanel = (
    <Panel title={t("fiche.links")}>
      <dl className="grid grid-cols-[110px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-sm">
        {linkRow(
          t("fiche.link.partOf"),
          <span className="flex min-w-0 items-center gap-3">
            {detail.parent ? linkTo(detail.parent, <Layers className="size-3.5 shrink-0" />) : <span className="text-muted-foreground">{t("fiche.link.none")}</span>}
            {changeLink}
          </span>,
        )}
        {detail.originCard && linkRow(t("fiche.link.from"), linkTo(detail.originCard, <CornerLeftUp className="size-3.5 shrink-0" />))}
        {linkRow(
          t("fiche.link.after"),
          <span className="flex min-w-0 items-center gap-3">
            {detail.predecessor ? (
              // Met gets a quiet green check rather than vanishing: a satisfied dependency stays visible.
              linkTo(
                detail.predecessor,
                dependencyMet(detail.predecessor) ? <Check className="size-3.5 shrink-0" /> : <CornerDownRight className="size-3.5 shrink-0" />,
                dependencyMet(detail.predecessor) ? "text-status-done" : "text-destructive",
              )
            ) : (
              <span className="text-muted-foreground">{t("fiche.link.none")}</span>
            )}
            {changeLink}
          </span>,
        )}
      </dl>
      <PanelPart title={t("fiche.link.subcards")} count={detail.children.length || undefined}>
        <SubtaskList
          container={card}
          childCards={childCards}
          byId={byId}
          session={root?.session}
          onOpen={(id) => navigate(cardPath(id))}
          onReorder={reorderSubtask}
          onNewSubtask={newSubtask}
          onLinkExisting={linkExisting}
          onDetach={detach}
          onDependsOn={setSubtaskDependsOn}
          onDelete={deleteSubtask}
          onConvert={convertSubtask}
          linkable={boardCards.filter((c) => c.id !== card.id && c.parentId !== card.id && !c.parentId)}
          dependsOnCandidates={boardCards.filter((c) => c.id !== card.id)}
        />
      </PanelPart>
    </Panel>
  );

  const launchPanel = canLaunch && (
    <Panel title={t("fiche.launch")}>
      <AgentKindPicker value={card.agentKind} onChange={(kind) => void patchField({ agentKind: kind })} />
      {repoModel && <p className="-mt-1 px-1 text-xs text-muted-foreground">{t("fiche.repoModel", { model: repoModel })}</p>}
      <TemplatePicker value={card.templateId ?? null} onChange={(templateId) => void patchField({ templateId })} />
      <FlowPicker value={card.pipelineId ?? null} onChange={(pipelineId) => void patchField({ pipelineId })} />
      <CardEnvironment
        card={card}
        onChanged={() => revalidator.revalidate()}
        onError={(m) => setStatus(m, "error", null)}
        onEnded={(m) => setStatus(m, "success")}
        prompt={<PromptBox onSend={sendToAgent} />}
      >
        {/* ADR 0048 §7: another pair holds this shared card — greyed with why, and « reprendre la main ». */}
        {claimHolder(card, identities) ? (
          <ClaimedElsewhere card={card} onChanged={() => revalidator.revalidate()} onMessage={(m, tone) => setStatus(m, tone)} />
        ) : (
          <StartButton card={card} pending={starting} onStart={start} predecessor={detail.predecessor} childCount={detail.children.length} />
        )}
      </CardEnvironment>
      {/* The other answer to "start this?": too small for a worktree of its own, and the card it came
          out of still has an agent. Only while nothing has run here yet. */}
      {actionTarget && convertible(card.status) && (
        <div className="flex flex-col gap-1">
          <ConvertNowButton id={card.id} label={t("card.convert")} confirmLabel={t("card.convertConfirm")} onConfirm={() => void convertToParent(actionTarget)} />
          <p className="text-xs text-muted-foreground">{t("card.convertHint", { title: actionTarget.title })}</p>
        </div>
      )}
      {detail.lot && state === "todo" && (
        <p className="text-xs text-muted-foreground">
          {t("fiche.lotNote")}{" "}
          <button type="button" onClick={() => navigate(projectPath(card.repoPath))} className="font-medium underline underline-offset-4 decoration-muted-foreground hover:decoration-foreground">
            {t("lot.open")}
          </button>
        </p>
      )}
    </Panel>
  );

  const moveButtons = (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {MANUAL_STATUSES.filter((s) => s !== card.status).map((s) => (
          <Button key={s} variant="outline" size="sm" className="h-9 rounded-full" onClick={() => move(s)}>
            {CARD_STATUS_LABEL[s]}
          </Button>
        ))}
        {/* Ranks the card WITHIN its column — the one move a phone has no drag for. */}
        {!card.parentId && (
          <Button variant="outline" size="sm" className="h-9 rounded-full" onClick={() => void toTop()}>
            <ArrowUp className="size-3.5" />
            {t("card.toTop")}
          </Button>
        )}
      </div>
      {/* A warning, not a gate: only the operator knows whether work merged outside the app is in. */}
      {integration && integration.ahead > 0 && (
        <p className="text-xs text-muted-foreground">
          {t(integration.pushed ? "card.doneWarnPushed" : "card.doneWarnLocal", { count: integration.ahead, base: integration.base })}
        </p>
      )}
    </div>
  );
  const movePanel = <Panel title={t("fiche.move")}>{moveButtons}</Panel>;

  const agentPanel = (
    <Panel
      title={t("fiche.agent")}
      actions={
        live && (
          <Button size="sm" className="h-9" onClick={() => openPane(live.paneId)}>
            <TerminalSquare className="size-4" />
            {t("fiche.agent.open")}
          </Button>
        )
      }
    >
      {live ? (
        // The common agent identity (state and age, machine, model and effort, last line, gauge)
        // when the herd has the pane; the card's own mirror of it otherwise.
        agentView ? (
          <div className="overflow-hidden rounded-xl border">
            <AgentLine agent={agentView} onOpen={openPane} compact />
          </div>
        ) : (
          <LivePane card={card} onOpen={openPane} />
        )
      ) : card.status === "orphaned" ? (
        <LivePane card={card} onOpen={openPane} />
      ) : (
        <p className="text-sm text-muted-foreground">{t("fiche.agent.gone")}</p>
      )}
      <ContextGauge pct={card.session?.ctxPct} tokens={card.session?.ctxTokens} />
      {live && (
        <>
          <PromptBox onSend={sendToAgent} />
          {card.nextStep && (
            <NextStepButton
              name={card.nextStep.name}
              onNext={async () => {
                try {
                  await nextStepCard(card.id);
                  setStatus(t("card.toast.nextStep", { name: card.nextStep!.name }), "success");
                } catch (e) {
                  setStatus((e as Error).message, "error", null);
                }
                revalidator.revalidate();
              }}
            />
          )}
          {card.status === "review" && (
            <ReviewPass
              card={card}
              onRun={async (command) => {
                await promptCard(card.id, command);
                setStatus(t("card.toast.passSent", { command }), "success");
                revalidator.revalidate();
              }}
            />
          )}
          {/* The agent stopped before `git commit`: one tap asks it, in the branch it sits in. */}
          <RequestCommitRow pending={committing} onAsk={() => void askCommit()} />
          <HandoffButton
            card={card}
            onHandoff={async () => {
              try {
                await handoffCard(card.id);
                setStatus(t("card.toast.handoff"), "info");
              } catch (e) {
                setStatus((e as Error).message, "error", null);
              }
              revalidator.revalidate();
            }}
          />
          <MigrateHcButton
            paneId={card.session?.paneId ?? null}
            watch={card.status}
            onDone={(message, ok) => {
              if (ok) setStatus(message, "success");
              else setStatus(message, "error", null);
              revalidator.revalidate();
            }}
          />
        </>
      )}
    </Panel>
  );

  const agentDonePanel = (
    <Panel
      title={t("fiche.agent")}
      actions={
        card.session?.paneId && (
          <PanelLink onClick={() => openPane(card.session!.paneId!)}>{t("fiche.agent.review")}</PanelLink>
        )
      }
    >
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-muted-foreground/60" />
        {t("fiche.agent.doneLine", { ago: timeAgo(card.updatedAt), sessions: t("fiche.history.sessions", { count: card.sessionCount }) })}
      </p>
    </Panel>
  );

  const relayPanel = live && (
    <Panel title={t("fiche.relay")}>
      <AutoHandoffChoice card={card} onChanged={() => revalidator.revalidate()} bare />
    </Panel>
  );

  // Its lot has it: say so, point at the lot (and its one PR), keep the manual gestures one tap away.
  const holdBox = hold && (
    <div className="flex flex-col gap-2 rounded-xl border border-brand/40 bg-brand/5 p-3 text-sm">
      <p>{t("lot.held", { name: hold.lot.name ?? t("lot.fallbackName") })}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="h-9 rounded-full" onClick={() => navigate(projectPath(card.repoPath))}>
          {t("lot.open")}
        </Button>
        {hold.prUrl && (
          <a href={hold.prUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-sm border bg-background px-3 text-sm font-medium">
            <GitPullRequest className="size-4" />
            {t("lot.pr")}
          </a>
        )}
        {card.branch && (
          <Button variant="ghost" size="sm" className="h-9 rounded-full" aria-expanded={takeOver} onClick={() => setTakeOver((v) => !v)}>
            {takeOver ? t("lot.handBack") : t("lot.takeOver")}
          </Button>
        )}
      </div>
    </div>
  );
  const integrationBody = card.branch && (!hold || takeOver) && (
    <IntegrationSection card={card} events={detail.events} onState={setIntegration} onDone={() => revalidator.revalidate()} bare />
  );
  // No branch left to ask git about: the PR the journal remembers is still one tap.
  const prOnly = !integrationBody && !hold?.prUrl && card.prUrl && (
    <a
      href={card.prUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-[38px] w-full items-center justify-center gap-2 rounded-sm border bg-background text-sm font-medium shadow-xs hover:bg-accent"
    >
      <GitPullRequest className="size-4" />
      {prLabel(card.prUrl)}
    </a>
  );
  const codePanel = (holdBox || integrationBody || prOnly) && (
    <Panel title={t("fiche.code")}>
      {holdBox}
      {integrationBody}
      {prOnly}
    </Panel>
  );

  const diffPanel = (
    <CardDiff
      cardId={card.id}
      statusKey={card.status}
      remote={Boolean(card.environment)}
      alreadyPresent={report?.issue === "present"}
      onSend={live ? sendToAgent : undefined}
    />
  );

  const reviewsPanel = detail.reviews.length > 0 && (
    <Panel title={t("fiche.reviews")} count={detail.reviews.length > 1 ? detail.reviews.length : undefined} actions={reviewAgainLink}>
      <p className="text-xs text-muted-foreground">{t("card.review.moved")}</p>
      {/* Newest first and in front: a re-review exists because the old verdict is the stale one. */}
      {latestReview && reviewBlock(latestReview)}
      {olderReviews.length > 0 && (
        <details className="flex flex-col gap-2">
          <summary className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "w-fit cursor-pointer list-none text-[13px]")}>{t("fiche.reviews.previous", { count: olderReviews.length })}</summary>
          <div className="mt-2 flex flex-col gap-2">{olderReviews.map((r) => reviewBlock(r))}</div>
        </details>
      )}
    </Panel>
  );

  // Finished: the lead's conclusion, what is left and what to check — each said once. The worker's
  // bilan and the copilot's reviews in full sit folded under it.
  const bilanPanel = (report || latestReview) && (
    <Panel
      tone="good"
      title={t("fiche.bilan")}
      count={report?.conclusion && leadTs ? t("fiche.bilan.byLead", { ago: timeAgo(leadTs) }) : undefined}
      actions={reviewAgainLink}
    >
      {report?.conclusion?.reason ? (
        <p className="text-[15px] leading-[1.55]">{report.conclusion.reason}</p>
      ) : (
        !report && latestReview?.notes && (
          <CollapsibleText lines={4}>
            <MarkdownText text={latestReview.notes} className="text-sm leading-[1.6]" />
          </CollapsibleText>
        )
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {latestReview && (
          <span className={cn(CHIP_SHELL, verdictChip(latestReview.verdict), "normal-case tracking-normal")}>
            {t("fiche.bilan.copilot", { verdict: latestReview.verdict ?? t("card.review.reviewed") })}
          </span>
        )}
      </div>
      {((latestReview?.todos.length ?? 0) > 0 || toTest.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {latestReview && latestReview.todos.length > 0 && (
            <div className="flex flex-col gap-2 rounded-xl bg-background/50 p-3">
              <span className="text-sm font-medium">{t("fiche.bilan.notDone")}</span>
              {reviewTodos(latestReview)}
            </div>
          )}
          {toTest.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-xl bg-background/50 p-3 text-sm">
              <span className="font-medium">{t("fiche.bilan.toCheck")}</span>
              {toTest.map((s) => (
                <span key={s.id} className="text-muted-foreground">{s.text}</span>
              ))}
            </div>
          )}
        </div>
      )}
      <details>
        <summary className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "w-fit cursor-pointer list-none text-[13px]")}>{t("fiche.bilan.reports")}</summary>
        <div className="mt-3 flex flex-col gap-3">
          {report && <CardReportSection report={report} />}
          {[...detail.reviews].reverse().map((r) => reviewBlock(r, false))}
        </div>
      </details>
    </Panel>
  );

  const recettePanel = recetteSteps.length > 0 && (
    <Panel title={t("fiche.recette")} count={toTest.length > 0 ? t("fiche.recette.count", { count: toTest.length }) : undefined}>
      <ol className="flex flex-col gap-1.5 text-sm">
        {recetteSteps.map((s) => (
          <li key={s.id} className="flex items-start gap-2">
            {s.verdict?.status === "ok" ? (
              <Check className="mt-0.5 size-4 shrink-0 text-status-done" />
            ) : (
              <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground/50" />
            )}
            <span className="min-w-0">
              {s.text}
              {s.expected && <span className="block text-xs text-muted-foreground">{s.expected}</span>}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );

  const deliverablesPanel = (
    // Refetched when the journal counts another publish — the card's own poll, no timer here.
    <CardDeliverables cardId={card.id} version={detail.events.filter((e) => e.type === "deliverable.published").length} />
  );

  // Refetched when the journal shows a newer comment — a colleague's, once the sync brought it.
  const commentsPanel = (
    <Panel title={t("comments.title")}>
      <CardComments compact thread={cardThread(card.id)} repoPath={card.repoPath} version={Math.max(0, ...detail.events.filter((e) => e.type === "card.comment").map((e) => e.id))} />
    </Panel>
  );

  const historyPanel = (
    <CardHistory
      card={card}
      events={detail.events}
      milestoneEvents={detail.milestoneEvents}
      count={
        [
          detail.sessions.length > 0 ? t("fiche.history.sessions", { count: detail.sessions.length }) : null,
          report && report.rounds.length > 0 ? t("fiche.history.rounds", { count: report.rounds.length }) : null,
        ]
          .filter(Boolean)
          .join(", ") || undefined
      }
      onRestore={restore}
      more={
        <>
          {detail.sessions.length > 0 && <CardCostLine cardId={card.id} />}
          {detail.sessions.length > 0 && (
            <Section label={t("card.section.sessions")}>
              <div className="flex flex-col">
                {detail.sessions.map((s, i) => (
                  <SessionRow key={s.id} session={s} index={i} last={i === detail.sessions.length - 1} />
                ))}
              </div>
            </Section>
          )}
          {/* Finished, the rounds are in the bilan's reports; before that, here. */}
          {report && state !== "done" && (
            <Section label={t("fiche.history.rounds.title")}>
              <CardReportSection report={report} />
            </Section>
          )}
        </>
      }
    />
  );

  // Stopped: why, in plain words, and the ways out — the raw error stays in the history.
  const haltReason = report?.conclusion?.kind === "halted" ? haltSummary(report.conclusion.reason).head.join(" ").slice(0, 240) : null;
  const stoppedPanel = (
    <Panel tone="bad" title={t("fiche.why")}>
      {card.status === "orphaned" ? (
        <NonNominalPanel tone="unknown" title={t("card.orphan.title")}>
          {t("card.orphan.text")}
        </NonNominalPanel>
      ) : (
        <p className="text-sm leading-[1.5]">{haltReason ? t("fiche.why.halted", { reason: haltReason }) : t("fiche.why.blocked")}</p>
      )}
      {live && <RequestCommitRow pending={committing} onAsk={() => void askCommit()} />}
      {canLaunch && (
        <StartButton card={card} pending={starting} onStart={start} predecessor={detail.predecessor} childCount={detail.children.length} />
      )}
      {holdBox}
      {integrationBody}
      <p className="text-xs text-muted-foreground">{t("fiche.why.raw")}</p>
    </Panel>
  );

  const duplicateBox = detail.duplicate && (
    // A question about THIS card's right to exist: answerable before anything else is read.
    <div className="flex flex-col gap-2 rounded-lg border border-dashed px-3 py-2">
      <p className="text-xs text-muted-foreground">{t("card.dup.hint")}</p>
      <button
        type="button"
        onClick={() => navigate(cardPath(detail.duplicate!.id))}
        className="flex min-w-0 items-center gap-1 text-left text-sm underline underline-offset-4"
      >
        <Copy className="size-3.5 shrink-0" />
        <span className="truncate">{detail.duplicate.title}</span>
      </button>
      <Button variant="ghost" size="sm" className="h-9 w-fit" onClick={() => void save({ duplicateOf: null })}>
        {t("card.dup.not")}
      </Button>
    </div>
  );

  const container = detail.children.length > 0 && (
    <ContainerSidebar childCards={childCards} rawInput={card.rawInput} onOpenPane={openPane} />
  );

  // Left: what is happening. Right: what is asked and what was delivered.
  const [left, right]: [ReactNode, ReactNode] =
    state === "todo"
      ? [
          <>{askedPanel}{linksPanel}{commentsPanel}{historyPanel}</>,
          <>{container}{launchPanel}{movePanel}{deliverablesPanel}</>,
        ]
      : state === "running"
        ? [
            <>{agentPanel}{launchPanel}{diffPanel}{reviewsPanel}{commentsPanel}{historyPanel}</>,
            <>{askedPanel}{relayPanel}{codePanel}{container}{deliverablesPanel}{hasLinks && linksPanel}</>,
          ]
        : state === "stopped"
          ? [
              <>{reviewsPanel}{commentsPanel}{historyPanel}</>,
              <>{live && agentPanel}{askedPanel}{diffPanel}{relayPanel}{container}{deliverablesPanel}{hasLinks && linksPanel}</>,
            ]
          : [
              <>{agentDonePanel}{bilanPanel}{commentsPanel}{historyPanel}</>,
              <>{askedPanel}{recettePanel}{deliverablesPanel}{codePanel}{diffPanel}{container}{hasLinks && linksPanel}</>,
            ];

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-screen-sm lg:max-w-none flex-1 flex-col">
      {/* project / Cartes, then the card's own controls: take it over, pin it, its Actions menu. */}
      <AppHeader
        onBack={back}
        rightTrail={
          <>
            {card.session && <HeldControl cardId={card.id} held={!!card.held} className="max-sm:hidden" />}
            <PinToggle target={{ cardId: card.id }} name={card.title} className="size-9" />
          </>
        }
        more={
          <Button variant="outline" size="sm" className="h-9" onClick={() => setMenuOpen(true)} aria-label={t("fiche.actions")}>
            <EllipsisVertical className="size-4" />
          </Button>
        }
      >
        <nav aria-label={t("fiche.crumbCards")} className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-muted-foreground">
          {card.repoPath && (
            <>
              <button type="button" onClick={() => navigate(projectPath(card.repoPath))} className="min-w-0 truncate hover:text-foreground">
                {repoName(card.repoPath)}
              </button>
              <span aria-hidden>/</span>
            </>
          )}
          <button type="button" onClick={() => navigate(boardPath())} className="shrink-0 hover:text-foreground">
            {t("fiche.crumbCards")}
          </button>
        </nav>
      </AppHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pb-24 pt-3 lg:gap-5 lg:px-6 lg:pt-6">
        <header className="flex flex-col gap-2">
          <h1 className="max-w-[46ch] text-[26px] font-semibold leading-[1.15] tracking-[-0.02em]">{card.title}</h1>
          {/* Where it stands, in words: its column, the lot's step, who filed it and for whom, its tags. */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-muted-foreground">
            {hold && <span className="rounded-sm bg-brand/15 px-2 py-0.5 text-xs font-semibold text-brand">{hold.label}</span>}
            {hold?.step ? (
              <span className="rounded-sm bg-status-working/15 px-2 py-0.5 text-xs font-semibold text-status-working">{t(`lot.step.${hold.step}`)}</span>
            ) : (
              <CardStatusChip status={card.status} className="normal-case tracking-normal">{CARD_STATUS_LABEL[card.status]}</CardStatusChip>
            )}
            {/* How long it has sat À relire — the landing's age, whatever else is going on. */}
            {card.status === "review" && <StatusAge since={card.statusSince} signal={cardSignal(card.status)} />}
            {!said.agent && <span className={said.tone === "plain" ? undefined : TILE_TONE[said.tone]}>{said.text}</span>}
            {card.runtime && <StatusBadge status={card.runtime.agentStatus} />}
            {detail.awaiting && card.repoPath && <AwaitingTag awaiting={detail.awaiting} repo={card.repoPath} />}
            {phaseName && <span>{phaseName}</span>}
            {detail.lot && !hold && <span>{t("fiche.lot", { name: detail.lot.name ?? t("lot.fallbackName") })}</span>}
            {/* A container is never checked out: a branch on it is a promise nothing keeps. */}
            {card.branch && !detail.children.length && (
              <span className="flex min-w-0 items-center gap-1 font-mono text-xs">
                <GitBranch className="size-3 shrink-0" />
                <span className="truncate">{card.branch}</span>
              </span>
            )}
            {card.environment && <span>{t("cardEnv.on", { peer: card.environment.peer })}</span>}
            <span>{t("fiche.created", { ago: timeAgo(card.createdAt) })}</span>
            <CardPeople card={card} />
            {card.tag && <TagChip tag={card.tag} />}
          </div>
          {card.session && <HeldControl cardId={card.id} held={!!card.held} className="sm:hidden" />}
        </header>

        {duplicateBox}
        {state === "stopped" && stoppedPanel}

        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start lg:gap-5">
          <div className="flex min-w-0 flex-col gap-4">{left}</div>
          <div className="flex min-w-0 flex-col gap-4">{right}</div>
        </div>
      </div>

      {/* « Actions »: everything about the card as a whole, and what its face leaves out. */}
      <BottomSheet open={menuOpen} onClose={() => setMenuOpen(false)} title={t("fiche.actions")}>
        <div className="flex flex-col gap-1 pb-2">
          <ActionRow
            icon={<Pencil className="size-4 shrink-0 text-muted-foreground" />}
            label={t("card.edit")}
            onClick={() => {
              setMenuOpen(false);
              setEditing(true);
            }}
          />
          <div className="px-3 py-2">
            <CopyPromptButton cardId={card.id} />
          </div>
          {actionTarget && (
            <div className="flex flex-col">
              <ActionRow
                icon={<Zap className="size-4 shrink-0 text-muted-foreground" />}
                label={t("card.convertOn", { title: actionTarget.title })}
                onClick={() => {
                  setMenuOpen(false);
                  void convertToParent(actionTarget);
                }}
              />
              <p className="px-3 pb-1 text-xs text-muted-foreground">{t("card.convertHint", { title: actionTarget.title })}</p>
            </div>
          )}
          {(state !== "todo" || card.environment) && (
            <DetachAgentRow
              cardId={card.id}
              onDone={() => {
                setMenuOpen(false);
                revalidator.revalidate();
              }}
            />
          )}
          {state !== "todo" && (
            <div className="px-3 py-2">
              <Section label={t("fiche.move")}>{moveButtons}</Section>
            </div>
          )}
          <ActionRow
            icon={<CircleHelp className="size-4 shrink-0 text-muted-foreground" />}
            label={help.label}
            onClick={() => {
              setMenuOpen(false);
              help.open();
            }}
          />
        </div>
        <DangerZone cardId={card.id} onDelete={remove} />
      </BottomSheet>

      {help.sheet}
      <CardEditor card={card} open={editing} onClose={() => setEditing(false)} onSave={save} />
    </div>
  );
}

/**
 * The card's id, wrapped in the skill command that reads it, copied in one tap. Asking an agent
 * "is this card still worth doing?" used to mean hunting the id down and rebuilding the command by
 * hand every time. The full line is the `title`, so what lands in the clipboard is never a guess.
 */
export function CopyPromptButton({ cardId }: { cardId: string }) {
  const t = useT();
  const { canCopy, copied, copy } = useCopy();
  const prompt = cardPrompt(cardId);
  return (
    <button
      type="button"
      disabled={!canCopy}
      onClick={() => void copy(prompt)}
      aria-label={t("card.copyPrompt", { prompt })}
      title={canCopy ? prompt : copyUnavailableTitle()}
      className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 active:bg-muted disabled:pointer-events-none disabled:opacity-50"
    >
      {copied ? <Check className="size-3 text-status-done" /> : <Copy className="size-3" />}
      {copied ? t("card.copied") : t("card.prompt")}
    </button>
  );
}

/**
 * Which suggestion the "Sending…" state belongs to. A suggestion is addressed by (review, title) —
 * `finishNow` on the bridge resolves it the same way — and a title on its own is not unique on a
 * card: converting a promoted card files the SAME title on a second review, and both rows would
 * then claim the pending state. The review id is a uuid, so a colon cannot make two pairs collide.
 */
function busyKey(reviewId: string, title: string): string {
  return `${reviewId}:${title}`;
}

/**
 * Can this card still be taken back as an action? Only before anything ran in it. A `working` or
 * `review` card has a branch, a session and a journal behind it — the conversion DELETES the card,
 * so past that point it stops being a two-tap gesture and stays in the "⋯", where the decision is
 * deliberate. Pure + exported so the cut-off is pinned by a test rather than by a JSX condition.
 */
export function liveFirst(status: CardStatus): boolean {
  return status === "starting" || status === "working" || status === "blocked" || status === "review" || status === "orphaned";
}

export function convertible(status: CardStatus): boolean {
  return status === "backlog" || status === "ready";
}

/**
 * Two taps, one card destroyed. Both entries that turn a card into an action ask twice — through the
 * same hook as Delete, and armed under the card's OWN id, because neither this page nor a review
 * block is remounted from one card to the next and an armed confirm must never carry over.
 */
export function ConvertNowButton({
  id,
  label,
  confirmLabel,
  busy,
  compact,
  onConfirm,
}: {
  /** The card that would go — the confirm's key, so it disarms when the screen moves on. */
  id: string;
  label: string;
  confirmLabel: string;
  busy?: boolean;
  /** Sits BESIDE a more common gesture rather than under one: outline, only as wide as its label,
   *  leaving its row to whatever explains it. A full-width secondary button next to a row reads as
   *  that row's main action, and here the main action is opening the card — which the row does. */
  compact?: boolean;
  onConfirm: () => void;
}) {
  const t = useT();
  const { confirm, pending } = usePendingConfirm();
  return (
    <Button
      variant={compact ? "outline" : "secondary"}
      className={cn("h-10 gap-2", compact ? "shrink-0" : "w-full")}
      disabled={busy}
      onClick={() => {
        if (!confirm(id)) return;
        onConfirm();
      }}
    >
      <Zap className="size-4" />
      {busy ? t("card.sending") : pending === id ? confirmLabel : label}
    </Button>
  );
}

/**
 * TOO SMALL FOR A CARD. The one suggestion a review makes and does not file (`TinyTodo`, criterion
 * in bridge/copilot.ts), and the one tap that does it: its spec goes to THIS card's agent — which
 * just did the work it came out of and is still at its prompt in the right worktree.
 *
 * Three states, and the third is the one that matters. Sent: said so, and no second tap, because a
 * second delivery makes the agent do the same edit twice. On offer: the button. No agent left: the
 * SPEC, in full — nothing was filed, so this row is the only place the note still exists, and it
 * has to be readable by the person who now has to do it themselves. That is the price of not making
 * a card, and it is paid here rather than by losing the sentence.
 */
export function TinyTodoRow({
  title,
  todo,
  live,
  pending,
  onFinish,
}: {
  title: string;
  todo: TinyTodo;
  /** Is this card's own agent still there? Mirrors `finishNow`'s open-session gate on the bridge. */
  live: boolean;
  pending: boolean;
  onFinish: () => void;
}) {
  const t = useT();
  const sent = todo.doneAt !== null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed px-3 py-2">
      <div className="flex items-start gap-2">
        {sent ? (
          <Check className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <Zap className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className={cn("min-w-0 flex-1 text-sm", sent && "text-muted-foreground")}>{title}</span>
      </div>
      {sent ? (
        <p className="text-xs text-muted-foreground">{t("card.tiny.sent", { ago: timeAgo(todo.doneAt!) })}</p>
      ) : live ? (
        <>
          <p className="text-xs text-muted-foreground">
            {t("card.tiny.live")}
          </p>
          <Button variant="secondary" onClick={onFinish} disabled={pending} className="h-10 w-full gap-2">
            <Zap className="size-4" />
            {pending ? t("card.sending") : t("card.tiny.finish")}
          </Button>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {t("card.tiny.gone")}
          </p>
          {todo.spec && <MarkdownText text={todo.spec} className="text-xs" />}
        </>
      )}
    </div>
  );
}

/**
 * The agent stopped before `git commit` — ask it to commit, here, now. The counterpart on screen
 * of the review's commit actions (`TinyTodo` rows below do the same through `finish-now`): same
 * fixed prompt bridge-side, same agent, but available without waiting for a review to name the
 * files. Offered whenever the agent is still there — the caller gates on `card.runtime`.
 *
 * Pure UI over `requestCardCommit`: the pending state lives with the caller so the row stays a
 * dumb row, pinnable by a test without a loader behind it.
 */
export function RequestCommitRow({ pending, onAsk }: { pending: boolean; onAsk: () => void }) {
  const t = useT();
  return (
    <div className="flex items-center gap-2 rounded-lg border border-dashed px-3 py-2">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">
        {t("card.commit.hint")}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="h-9 shrink-0 gap-2"
        disabled={pending}
        onClick={onAsk}
      >
        <GitBranch className="size-4" />
        {pending ? t("card.sending") : t("card.commit.ask")}
      </Button>
    </div>
  );
}

/**
 * Start / relaunch. One tap creates the worktree, opens the workspace, launches the agent and sends
 * the spec — the whole point of Phase 2 is that this needs no keyboard.
 *
 * A card with no repo path can't be started (the bridge would refuse anyway), so say so here rather
 * than letting the tap fail: on a phone, an error you could have prevented is a wasted round trip.
 */
function StartButton({
  card,
  pending,
  onStart,
  predecessor,
  childCount,
}: {
  card: CardView;
  pending: boolean;
  onStart: () => void;
  /** The card this one follows, from the detail response — finished or not. */
  predecessor?: CardLink | null;
  /** How many sub-tasks this card holds — non-zero makes it a container. */
  childCount?: number;
}) {
  const t = useT();
  if (card.status === "done" || card.status === "archived") return null;
  const relaunch = card.sessionCount > 0 || !!card.branch;

  // The two refusals the bridge would answer with (`container`, `blocked-by`), said here instead.
  // Both are knowable before the tap, and on a phone a 409 you could have foreseen is a round trip
  // for nothing. The wording is the server's reasoning, not a generic "not allowed".
  if (childCount) {
    return (
      <p className="rounded-xl border border-dashed px-3.5 py-3 text-xs text-muted-foreground">
        {t("card.start.holds", { count: childCount })}
      </p>
    );
  }
  if (predecessor && !dependencyMet(predecessor)) {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-dashed px-3.5 py-3 text-xs text-muted-foreground">
        <Lock className="size-3.5 shrink-0" />
        <span>
          {t("card.start.waiting", { title: predecessor.title })}
        </span>
      </p>
    );
  }
  if (!card.repoPath) {
    return (
      <p className="rounded-xl border border-dashed px-3.5 py-3 text-xs text-muted-foreground">
        {t("card.start.noRepo")}
      </p>
    );
  }
  return (
    <Button onClick={onStart} disabled={pending} className="h-12 w-full gap-2">
      <Play className="size-4" />
      {pending ? t("card.start.starting") : relaunch ? t("card.start.relaunch") : t("card.start.start")}
    </Button>
  );
}

/**
 * A free-text instruction, sent on an explicit tap. A plain textarea on purpose: that box IS the
 * phone's voice input, and Send is explicit so dictated text is reviewable before it goes — the
 * same reasoning as Collie's composer (ARCHITECTURE §4).
 *
 * Two callers, one box: a follow-up for the card's running agent, and a correction for the copilot.
 * Both are "dictate a sentence, tap once, wait" — the only thing that differs is the wording.
 */
export function PromptBox({
  onSend,
  placeholder,
  sendLabel,
}: {
  onSend: (text: string) => Promise<void>;
  placeholder?: string;
  sendLabel?: string;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  async function send() {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    try {
      await onSend(value);
      setText("");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    } finally {
      setSending(false);
    }
  }

  return (
    <div>
      <ChatInput
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={1}
        placeholder={placeholder ?? t("card.prompt.placeholder")}
        send={<SendButton onClick={send} hasContent={text.trim() !== ""} busy={sending} label={sendLabel ?? t("card.prompt.send")} />}
      />
    </div>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{label}</h3>
      {children}
    </section>
  );
}

/** The card's live pane, when one is backing it. Tapping through is how you unblock the agent. */
function LivePane({ card, onOpen }: { card: CardView; onOpen: (paneId: string) => void }) {
  const t = useT();
  if (!card.runtime) {
    if (card.status === "orphaned") {
      return (
        <NonNominalPanel tone="unknown" title={t("card.orphan.title")}>
          {t("card.orphan.text")}
        </NonNominalPanel>
      );
    }
    return null;
  }
  // The same medium-card language the dashboard uses (agent-card.tsx's WorkingCard) — a live pane
  // is a live pane, wherever it's shown. cwd is dropped, as everywhere else now: the workspace says
  // where well enough.
  return (
    <button
      type="button"
      onClick={() => onOpen(card.runtime!.paneId)}
      className="text-left transition-transform active:scale-[0.99]"
    >
      <Card className="flex-row items-center gap-3 rounded-2xl px-3.5 py-3 transition-colors hover:bg-muted/40">
        <AgentIcon agent={card.runtime.agent} className="size-[26px] shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">{paneDisplayName(card.runtime)}</div>
          <div className="truncate font-mono text-[11px] text-muted-foreground">
            {placeOf(card.runtime)}
          </div>
        </div>
        <StatusBadge status={card.runtime.agentStatus} />
      </Card>
    </button>
  );
}

/**
 * One link in the handoff chain. The note is the point of the whole feature — it is what a session
 * knew that the diff can't show — so it is readable in place, collapsed by default so a three-session
 * card still fits on a phone screen.
 */
/**
 * One tick of the "resolve" watch: given whether we're still waiting on the agent, whether we've
 * already seen it take a turn, and its current status, decide what to remember and whether this is
 * the edge — working/blocked, THEN not — that means the turn is over and it's time to re-read the
 * integration state.
 *
 * Pure so the edge detection is reviewable and testable without rendering the component: getting it
 * wrong either fires on the wrong tick (reads a half-finished commit) or never fires at all (the
 * operator is back to remembering to check by hand, the exact friction this exists to remove).
 */
export function resolveWatchStep(
  awaitingResolve: boolean,
  sawAgentTurn: boolean,
  status: AgentStatus | undefined,
): { sawAgentTurn: boolean; refresh: boolean } {
  if (!awaitingResolve) return { sawAgentTurn: false, refresh: false };
  if (status === "working" || status === "blocked") return { sawAgentTurn: true, refresh: false };
  return { sawAgentTurn: false, refresh: sawAgentTurn };
}

/**
 * What happens to the branch once the work is done: merge it, open a PR, hand a conflict back to the
 * agent, or clean the whole thing up.
 *
 * Loaded ON DEMAND, never with the polled card loader: every field here costs git subprocesses, and
 * the card screen re-reads itself every 1.5 s. Re-read after each action instead — the actions are
 * the only thing that changes any of it, apart from the agent committing, which is what the manual
 * refresh is for.
 */
export function IntegrationSection({
  card,
  events,
  onDone,
  onState,
  bare = false,
}: {
  card: CardView;
  events: readonly BoardEvent[];
  onDone: () => void;
  onState: (state: Integration | null | undefined) => void;
  /** Inside a panel that already names it (« Code », « Pourquoi elle s'est arrêtée »): no heading of its own. */
  bare?: boolean;
}) {

  const t = useT();
  const [state, setState] = useState<Integration | null | undefined>(undefined);
  const [pr, setPr] = useState<PrStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The gesture that hit a conflict — a PR's is settled against origin, and ends in another PR tap. */
  const [conflict, setConflict] = useState<"merge" | "pr" | null>(null);
  const [awaitingResolve, setAwaitingResolve] = useState<"merge" | "pr" | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [askingCommit, setAskingCommit] = useState(false);
  const [unexplained, setUnexplained] = useState<{ action: string; error: string } | null>(null);
  const { confirm, pending } = usePendingConfirm();

  // What the journal remembers, which outlives the branch. A merged-and-cleaned-up card has nothing
  // left for git to answer about, and "done" alone never said whether the code actually landed.
  const past = integrationHistory(events);
  // A stable dependency for the PR read below: `past` is rebuilt on every render, its timestamp is not.
  const prOpenedAt = past.pr?.ts ?? null;
  const history =
    past.merged || past.pr || past.cleanedUp || past.discarded ? (
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        {past.merged && (
          <span>
            {t("int.mergedInto", { base: past.merged.base, ago: timeAgo(past.merged.ts) })}
          </span>
        )}
        {past.pr && (
          <span>
            {prSentence(pr, past.pr.ts)}
            {past.pr.url && (
              <>
                {" — "}
                <a href={past.pr.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  {t("int.viewGh")}
                </a>
              </>
            )}
            {/* GitHub's own editor: fine for a trivial conflict, no build and no tests (ADR 0014). */}
            {pr?.conflicting && (
              <>
                {", "}
                <a href={`${pr.url}/conflicts`} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  {t("int.resolveGh")}
                </a>
              </>
            )}
          </span>
        )}
        {/* No claim about WHERE the work went: cleanup takes a branch that is merged OR merely
            pushed, so "cleaned up" alone is all this can honestly say. The merge/PR lines above are
            the evidence, when there is any. */}
        {past.cleanedUp && <span>{t("int.cleaned", { ago: timeAgo(past.cleanedUp) })}</span>}
        {past.reopened && <span>{t("int.reopened", { ago: timeAgo(past.reopened) })}</span>}
        {past.discarded && (
          <span>
            {t("int.discarded", { ago: timeAgo(past.discarded.ts), count: past.discarded.commits })}
          </span>
        )}
      </div>
    ) : null;

  // The PR as a TAP, not a footnote — and it lives out here because the branch's death is exactly
  // when it stops being reachable any other way. Filing a card auto-cleans its worktree, `git` then
  // has nothing left to answer, and everything below this section's `state === null` return used to
  // go with it: the link survived only inside the grey history line, at the bottom of a phone screen
  // under the whole closing report. Same journal url either way — the journal outlives the branch.
  const prLink = past.pr?.url ? (
    <a
      href={past.pr.url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-[38px] w-full items-center justify-center gap-2 rounded-sm border bg-background text-sm font-medium shadow-xs hover:bg-accent hover:text-accent-foreground"
    >
      <GitPullRequest className="size-4" />
      {prLabel(past.pr.url)}
    </a>
  ) : null;

  // ADR 0014, case 2: clean when opened, the PR conflicted after the card was filed and let go of its
  // agent. A card that still HAS an agent gets the conflict handed to it instead (resolve, below).
  const reopen =
    pr?.conflicting && !card.session?.paneId ? (
      <div className="flex flex-col gap-2.5 rounded-lg border border-dashed border-destructive/45 bg-destructive/10 px-3 py-3">
        <p className="text-[13px] font-semibold text-destructive">
          {t("int.noLongerMerges", { label: prLabel(pr.url, "").trim() })}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("int.reopenHint")}
        </p>
        <Button
          variant="outline"
          className="h-[38px] w-full gap-2 rounded-sm bg-background"
          disabled={busy !== null}
          onClick={() => void run("reopen", t("int.lbl.reopened"))}
        >
          <Play className="size-4" />
          {busy === "reopen" ? t("int.startingAgent") : t("int.reopenWith")}
        </Button>
      </div>
    ) : null;

  const load = useCallback(async () => {
    let next: Integration | null = null;
    try {
      next = (await fetchIntegration(card.id)).integration;
    } catch {
      // A card whose repo has moved under us still has to render; the section simply says nothing.
    }
    setState(next);
    onState(next);
  }, [card.id, onState]);

  useEffect(() => {
    void load();
  }, [load]);

  // GitHub, not git — the one read on this screen that leaves the machine, so it is fired AFTER the
  // section has rendered rather than inside `load`, and only when the journal says there is a PR to
  // ask about at all. The line starts as what the journal knows and sharpens when GitHub answers;
  // when it can't (no `gh`, no auth, no remote, offline) the answer is null and the line stays as it
  // was. Bridge-side cache, no timer: the card open and the taps below are the only clock.
  useEffect(() => {
    if (!prOpenedAt) return;
    let live = true;
    fetchPrStatus(card.id)
      .then((r) => live && setPr(r.pr))
      .catch(() => {
        // A card whose PR cannot be looked up still renders; it just keeps the journal's wording.
      });
    return () => {
      live = false;
    };
  }, [card.id, prOpenedAt]);

  // Once "resolve" is sent, the actual merge commit lands seconds or minutes later, in the agent's
  // own time — nothing here waits for it. Rather than leave the operator to remember to come back and
  // recheck, this watches the SAME live `agentStatus` the polling loop already refreshes: the turn
  // that follows a resolve request ends when the agent stops working, so that edge is the honest
  // signal to re-read the integration state. No new poll, no timer — riding the one the page already
  // has.
  const sawAgentTurn = useRef(false);
  useEffect(() => {
    const step = resolveWatchStep(awaitingResolve !== null, sawAgentTurn.current, card.runtime?.agentStatus);
    sawAgentTurn.current = step.sawAgentTurn;
    if (step.refresh) {
      setAwaitingResolve(null);
      void load();
    }
  }, [card.runtime?.agentStatus, awaitingResolve, load]);

  async function run(
    action: "merge" | "pr" | "resolve" | "reopen" | "cleanup" | "discard",
    label: string,
    andDone = false,
  ) {
    setBusy(action);
    const via = conflict ?? "merge";
    try {
      const res = await integrateCard(card.id, action, andDone, action === "resolve" ? via : undefined);
      setConflict(null);
      if (action === "resolve") setAwaitingResolve(via);
      // A reopen is a resolve with a new agent: same wait, and it ends in the same PR tap.
      if (action === "reopen") setAwaitingResolve("pr");
      setStatus(
        action === "pr" && res.url
          ? `${label} — ${res.url}`
          : action === "resolve" || action === "reopen"
            ? t("int.sentRefresh")
            : t("int.done", { label }),
        "success",
      );
      onDone();
    } catch (e) {
      // Out of patience is not a failure: the bridge keeps going (a PR's pre-push hook alone can
      // outlast any budget), so say so and re-read the card — the journal will tell how it ended.
      if (e instanceof DOMException && e.name === "TimeoutError") {
        setStatus(t("int.stillRunning"), "info", 10_000);
        onDone();
        return;
      }
      // The bridge is still on an earlier tap (a push behind a slow pre-push): not a failure either.
      if (e instanceof ApiError && e.kind === "in-progress") {
        setStatus(t("int.alreadyRunning"), "info", 10_000);
        return;
      }
      // A conflict is the one failure with a next step, so the button for it appears here. A failed
      // resolve ("no running agent … the conflict") keeps the gesture the conflict came from.
      const message = boardErrorMessage(e);
      setConflict((was) =>
        /conflict/i.test(message) ? (action === "merge" || action === "pr" ? action : was) : null,
      );
      // Raw git/herdr text is the only kind worth an agent turn: our own refusals are already
      // sentences aimed at a person. `boardErrorMessage` keeps the body, so the kind is in it.
      const raw = e instanceof Error && /"kind":"(git|herdr)"/.test(e.message);
      setUnexplained(raw ? { action, error: message } : null);
      setStatus(message, "error", null);
    } finally {
      setBusy(null);
      void load();
    }
  }

  // Off by default: once the card's wrapup settles, `WrapupCoordinator` cleans up the worktree on its
  // own — same refusals as the manual tap, just without waiting for it. Set here rather than only
  // shown next to the button below: the operator needs to flip it BEFORE that happens, which can be
  // any time after the card is filed, not only while looking at a branch that is already merged.
  async function toggleKeepWorktree(keep: boolean) {
    try {
      await patchCard(card.id, { keepWorktree: keep });
      onDone();
    } catch (e) {
      setStatus(boardErrorMessage(e), "error", null);
    }
  }

  if (state === undefined) return null;
  if (state === null) {
    return (
      <IntegrationFrame bare={bare}>
        {history ? (
          <div className="flex flex-col gap-3">
            {history}
            {reopen}
            {prLink}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{t("int.noBranch")}</p>
        )}
      </IntegrationFrame>
    );
  }

  // The base has every commit: nothing left to integrate. Gates merge and PR, the same way
  // refusalFor's "nothing-to-merge" does.
  const integrated = state.ahead === 0;
  // Nothing here exists ONLY here — the base has it, or a PR push left it on the branch's upstream.
  // THAT is what makes deleting this checkout lose nothing, and it is the rule refusalFor("cleanup")
  // enforces; reading `integrated` for it kept offering Discard alone to work already on a remote.
  const safeToDelete = integrated || state.pushed;
  // What a discard actually takes with it. Commits already pushed are NOT on the list — they
  // outlive the branch, and saying otherwise was this button's one lie.
  const discardLoss =
    [
      state.pushed ? null : t("int.lossCommits", { count: state.ahead }),
      state.branchDirty ? t("int.lossDirty") : null,
    ]
      .filter(Boolean)
      .join(t("int.lossJoin")) || null;
  // Only what genuinely stops a merge. `baseDirty` deliberately isn't here: git merges over
  // uncommitted changes it doesn't touch, and refuses by itself when it would — see refusalFor.
  const mergeBlocker = !state.baseCheckedOut ? t("int.blocker", { base: state.base }) : null;
  // A card that is not filed yet gets the combined gesture. Once it IS done, the same buttons stay
  // for the case this exists to make rare: filed first, integrated afterwards.
  const filing = card.status !== "done" && card.status !== "archived";
  return (
    <IntegrationFrame bare={bare}>
      <div className="flex flex-col gap-3">
        {history}
        {reopen}
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] text-muted-foreground">
            <span>{state.branch}</span>
            <span>→</span>
            <span>{state.base}</span>
          </div>
          <div className="text-[13px] text-muted-foreground">
            {integrated ? (
              t("int.alreadyIn", { base: state.base })
            ) : (
              t("int.notIn", { count: state.ahead, base: state.base })
            )}
            {state.behind > 0 && t("int.behind", { count: state.behind })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed px-3 py-2">
          <div className="min-w-0">
            <div className="text-xs font-medium">{t("int.keep")}</div>
            <p className="text-xs text-muted-foreground">
              {t("int.keepHint")}
            </p>
          </div>
          <Switch
            checked={card.keepWorktree}
            disabled={busy !== null}
            onCheckedChange={(checked) => void toggleKeepWorktree(checked)}
            aria-label={t("int.keep")}
          />
        </div>

        {/* Loudest thing here when true: the card's diff shows this work, but no merge will take it.
            Every foreseeable refusal is stated BEFORE the button, in the same dashed tinted note, and
            the button it blocks renders faded (see the merge/PR buttons below). The commit itself is
            one tap when the agent is still there — same ask as the review's commit actions. */}
        {state.branchDirty && (
          <div className="flex flex-col gap-2 rounded-lg border border-dashed border-status-working/45 bg-status-working/10 px-3 py-2">
            <p className="text-xs text-status-working">
              {t("int.dirty")}
            </p>
            {card.runtime && (
              <Button
                variant="outline"
                size="sm"
                className="h-9 w-fit gap-2 bg-background"
                disabled={busy !== null || askingCommit}
                onClick={() => {
                  setAskingCommit(true);
                  requestCardCommit(card.id)
                    .then(() => setStatus(t("card.toast.commitAsked"), "success"))
                    .catch((e) => setStatus(boardErrorMessage(e), "error", null))
                    .finally(() => {
                      setAskingCommit(false);
                      onDone();
                    });
                }}
              >
                <GitBranch className="size-4" />
                {askingCommit ? t("card.sending") : t("card.commit.ask")}
              </Button>
            )}
          </div>
        )}

        {/* Both of these are refusals the client can see coming. Saying them here rather than
            letting the button fail is the difference between "not yet, because X" and an error. */}
        {!integrated && !state.branchDirty && mergeBlocker && (
          <p className="rounded-lg border border-dashed border-status-working/45 bg-status-working/10 px-3 py-2 text-xs text-status-working">
            {t("int.blockerPr", { blocker: mergeBlocker })}
          </p>
        )}

        {/* A warning, not a blocker: it only matters if the merge touches the same files, and git
            is the one that knows. Said here so a refusal afterwards is not a surprise. Gated on
            baseCheckedOut — `baseDirty` reads the checkout AS IT STANDS, not a checkout of
            `state.base` specifically, so when the two disagree this would name the wrong branch
            (mergeBlocker already explains that case). */}
        {!integrated && state.baseCheckedOut && state.baseDirty && (
          <p className="text-xs text-muted-foreground">
            {t("int.baseDirty", { base: state.base })}
          </p>
        )}

        <div className="flex flex-col gap-2">
          <Button
            variant="success"
            className="h-[38px] w-full gap-2 rounded-sm disabled:opacity-45"
            disabled={busy !== null || integrated || state.branchDirty || mergeBlocker !== null}
            onClick={() => void run("merge", t("int.merged", { base: state.base }), filing)}
          >
            <GitMerge className="size-4" />
            {busy === "merge" ? t("int.merging") : filing ? t("int.mergeDone", { base: state.base }) : t("int.merge", { base: state.base })}
          </Button>
          {/* Once the journal knows a PR's url, the tap that matters is "take me to it" — tapping
              "Open a PR" again would push and hand back that same url. Same `prLink` the branchless
              return above renders, so the tap doesn't vanish when the branch does. */}
          {/* …unless the branch has commits the PR doesn't: a reopened card's settled conflict, say.
              The same PR gesture pushes them, and `gh pr create` answers "already exists" with the
              PR's own url (ADR 0014). */}
          {past.pr?.url && !integrated && !state.pushed && (
            <Button
              variant="outline"
              className="h-[38px] w-full gap-2 rounded-sm disabled:opacity-45"
              disabled={busy !== null || state.branchDirty}
              onClick={() => void run("pr", t("int.prUpdated"), filing)}
            >
              <GitPullRequest className="size-4" />
              {busy === "pr" ? t("int.pushing") : `${prLabel(past.pr.url, t("int.update"))}${filing ? t("int.andDone") : ""}`}
            </Button>
          )}
          {prLink ?? (
            <Button
              variant="outline"
              className="h-[38px] w-full gap-2 rounded-sm disabled:opacity-45"
              disabled={busy !== null || integrated || state.branchDirty}
              onClick={() => void run("pr", t("int.prOpened"), filing)}
            >
              <GitPullRequest className="size-4" />
              {busy === "pr" ? t("int.opening") : filing ? t("int.openPrDone") : t("int.openPr")}
            </Button>
          )}
        </div>

        {/* Shown only for text we relayed verbatim from git or herdr. Off when the copilot is,
            because it costs an agent turn of the user's own quota. */}
        {unexplained && card.copilotBusy === false && (
          <Button
            variant="ghost"
            size="sm"
            className="h-9 w-fit gap-2"
            onClick={() => {
              const asked = unexplained;
              setUnexplained(null);
              explainError(card.id, asked)
                .then(() => setStatus(t("int.askedCopilot"), "info"))
                .catch((e) => setStatus(boardErrorMessage(e), "error", null));
            }}
          >
            <Sparkles className="size-4" />
            {t("int.whatMean")}
          </Button>
        )}

        {/* Shown from the moment "resolve" is sent until the agent's turn ends — see the effect above.
            No button here: the point is exactly that there is nothing left to tap yet. */}
        {awaitingResolve && (
          <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
            {t("int.resolving", {
              action: awaitingResolve === "pr" ? (past.pr?.url ? prLabel(past.pr.url, t("int.update")) : t("int.openPr")) : t("int.mergeWord"),
            })}
          </p>
        )}

        {conflict && (
          <div className="flex flex-col gap-2 rounded-lg border border-dashed px-3 py-2">
            <p className="text-xs text-muted-foreground">
              {conflict === "pr"
                ? t("int.conflictPr", { base: state.base })
                : t("int.conflictMerge", { base: state.base })}
            </p>
            {/* A filed card has no agent any more — its session ended when it was filed. Offering
                "let the agent resolve it" there is offering a button that answers 409, so the honest
                one is the button that brings an agent back. It spends quota, so it stays a tap. */}
            {card.session?.paneId ? (
              <Button
                variant="outline"
                size="sm"
                className="h-9 w-fit gap-2"
                disabled={busy !== null}
                onClick={() => void run("resolve", t("int.lbl.sent"))}
              >
                <Sparkles className="size-4" />
                {busy === "resolve" ? t("card.sending") : t("int.letResolve")}
              </Button>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {t("int.noAgent")}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 w-fit gap-2"
                  disabled={busy !== null || restarting}
                  onClick={() => {
                    setRestarting(true);
                    startCard(card.id)
                      .then(() => setStatus(t("int.agentStarted"), "success"))
                      .catch((e) => setStatus(boardErrorMessage(e), "error", null))
                      .finally(() => {
                        setRestarting(false);
                        onDone();
                      });
                  }}
                >
                  <Play className="size-4" />
                  {restarting ? t("card.start.starting") : t("int.startAgain")}
                </Button>
              </>
            )}
          </div>
        )}

        {/* Not a choice between two buttons — two different gestures. Cleanup frees the worktree and
            closes the session `done`; discard forces it away and closes it `abandoned`. They used to
            be a ternary on "is it merged", which made the pushed-but-not-merged state — the state
            the PR path leaves behind — offer only the destructive one, for commits sitting safely on
            a remote. Both belong there: cleanup leads, discard stays, quieter. */}
        <div className="flex flex-col gap-2">
          {safeToDelete && (
            <>
              {/* The backend refuses this too (`wrapupGate`), but saying so BEFORE the tap beats a
                  surprise error: `session` is already null on a filed card, so without this the
                  screen has nothing else to show that a note is still being written into the
                  checkout this button is about to delete. */}
              {card.wrapupPending && (
                <p className="text-xs text-muted-foreground">
                  {t("int.wrapupPending")}
                </p>
              )}
              {/* The mirror case, and the one that used to say nothing at all: the agent was already
                  gone when the card was filed, so no report was ever asked for — and because the
                  automatic cleanup only ever follows a wrapup it was waiting on, this checkout was
                  left behind in silence. The work is safe (this button only shows once it is), so
                  what is missing is the sentence, not the gesture. */}
              {!card.wrapupPending && past.wrapupUnasked !== null && (
                <p className="text-xs text-muted-foreground">
                  {t("int.wrapupUnasked")}
                </p>
              )}
              <Button
                variant="outline"
                className="h-[38px] w-full gap-2 rounded-sm border-destructive/40 text-destructive"
                disabled={busy !== null || card.wrapupPending}
                onClick={() => {
                  if (!confirm("cleanup")) return;
                  void run("cleanup", t("int.lbl.removed"));
                }}
              >
                <Trash2 className="size-4" />
                {pending === "cleanup" ? t("int.cleanConfirm") : t("int.clean")}
              </Button>
            </>
          )}
          {/* The gesture that can destroy work, so it names what it is about to lose and nothing
              more — a count you can check against the diff above, minus anything the remote already
              has. Second tap to mean it, like every destructive tap on this screen. */}
          {!integrated && (
            <Button
              variant={safeToDelete ? "ghost" : "outline"}
              className={
                safeToDelete
                  ? "h-9 w-fit gap-2 text-destructive"
                  : "h-[38px] w-full gap-2 rounded-sm border-destructive/40 text-destructive"
              }
              disabled={busy !== null}
              onClick={() => {
                if (!confirm("discard")) return;
                void run("discard", t("int.lbl.discarded"));
              }}
            >
              <Trash2 className="size-4" />
              {pending === "discard"
                ? discardLoss
                  ? t("int.throwAway", { loss: discardLoss })
                  : t("int.dropArchive")
                : t("int.discard")}
            </Button>
          )}
        </div>
      </div>
    </IntegrationFrame>
  );
}

function IntegrationFrame({ bare, children }: { bare: boolean; children: ReactNode }) {
  const t = useT();
  return bare ? <div className="flex flex-col gap-3">{children}</div> : <Section label={t("int.section")}>{children}</Section>;
}

/**
 * Delete. The card's one irreversible gesture — the journal goes with it — so it asks the same two
 * taps as every lesser destructive action here (Kill, /clear, worktree cleanup), through the same
 * hook, and disarms itself after 3 s.
 *
 * Armed under the card's own id: this page is not remounted from one card to the next, and an armed
 * confirm carried over would fire on the next card's first tap — the opposite of a guard.
 */
export function DangerZone({ cardId, onDelete }: { cardId: string; onDelete: () => void }) {
  const t = useT();
  const { confirm, pending } = usePendingConfirm();
  return (
    <Section label={t("card.danger.title")}>
      <Button
        variant="outline"
        size="sm"
        className="h-9 gap-2 text-destructive"
        onClick={() => {
          if (!confirm(cardId)) return;
          onDelete();
        }}
      >
        <Trash2 className="size-4" />
        {pending === cardId ? t("card.danger.confirm") : t("card.danger.delete")}
      </Button>
    </Section>
  );
}

/** The disclosure label for a session's note. Pure, so the wording is pinned by a test. */
export function noteLabel(open: boolean, closing: boolean): string {
  if (open) return closing ? t("card.note.hideClosing") : t("card.note.hideHandoff");
  return closing ? t("card.note.closing") : t("card.note.handoff");
}

/**
 * One link in the chain, on the vertical timeline: a 26px gutter carries the session's own agent
 * icon with a connecting line down to the next link, the details sit to its right. The handoff note
 * — what a session knew that the diff can't show, the whole reason the chain exists — renders ALWAYS
 * visible now, not behind a disclosure: it used to take a tap to even see whether there was one.
 */
function SessionRow({
  session,
  index,
  last,
}: {
  session: CardSession;
  index: number;
  /** The most recent session — its line stops here instead of running into empty space below. */
  last: boolean;
}) {
  const t = useT();
  const running = session.endedAt === null;
  const outcome = t(`card.outcome.${running ? "running" : (session.outcome ?? "ended")}`);
  return (
    <div className="flex gap-3">
      <div className="flex w-[26px] shrink-0 flex-col items-center">
        {session.agentKind ? (
          <AgentIcon agent={session.agentKind} className="size-[22px] shrink-0" />
        ) : (
          <div className="size-[22px] shrink-0 rounded-full border bg-muted" />
        )}
        {!last && <div className="mt-1 w-px flex-1 bg-border" />}
      </div>
      <div className={cn("min-w-0 flex-1", !last && "pb-4")}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[13px] font-semibold">{t("card.session", { n: index + 1 })}</span>
          <span
            className={cn(
              "text-[11px] font-semibold",
              running ? "text-status-working" : "text-muted-foreground",
            )}
          >
            {outcome}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {session.ctxPct != null && (
            <span className="flex items-center gap-1.5">
              <CtxBar pct={session.ctxPct} />
              ctx {Math.round(session.ctxPct)}%
            </span>
          )}
          <span>{timeAgo(session.startedAt)}</span>
          {session.handoffRequestedAt != null && (
            <span>{session.endedAt === null ? t("card.pending.handoff") : t("card.pending.closing")}</span>
          )}
        </div>
        {session.handoffMd && (
          <div className="mt-2 rounded-xl border-l-2 border-border/70 bg-card/70 px-2.5 py-2 text-xs leading-[1.55]">
            {/* Same column, two different documents: a note written FOR the next agent, and the
                report an agent writes when the operator files the card. */}
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              {noteLabel(false, session.outcome === "done")}
            </div>
            <CollapsibleText><MarkdownText text={session.handoffMd} /></CollapsibleText>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Hand this session off to a fresh one. Semi-automatic by design: the gauge can nudge (the button
 * goes prominent past the threshold) but a handoff fired mid-refactor costs more than it saves, so
 * the decision is always this tap.
 */
/**
 * The two review passes Claude Code already ships. Nothing here writes a review of its own — it
 * hands the card's OWN agent a slash command, which is why the pass lands on the card's branch and
 * worktree with no path for the UI to get wrong, and why the output is readable in that pane.
 */
const REVIEW_PASSES = [
  { command: "/simplify", label: "card.pass.simplify", Icon: Sparkles },
  { command: "/code-review", label: "card.pass.bugs", Icon: Bug },
] as const;

/**
 * Under the review, the obvious next tap: run a pass over what the card actually changed.
 *
 * Gated on the agent's own catalog rather than assumed — `/simplify` typed into a Codex pane is a
 * line of noise, not a review. A card in review normally still has its pane (review is a landing,
 * not a reading of the pane — see `reconcileOne`), so the missing-agent case is the exception and
 * says what to do about it.
 */
export function ReviewPass({ card, onRun }: { card: CardView; onRun: (command: string) => Promise<void> }) {
  const t = useT();
  const [pending, setPending] = useState<string | null>(null);

  if (!card.runtime) {
    return (
      <p className="rounded-xl border border-dashed px-3.5 py-3 text-xs text-muted-foreground">
        {t("card.pass.gone")}
      </p>
    );
  }
  const catalog = commandsFor(card.runtime.agent);
  const passes = REVIEW_PASSES.filter((p) => catalog.some((c) => c.command === p.command));
  if (passes.length === 0) {
    return (
      <p className="rounded-xl border border-dashed px-3.5 py-3 text-xs text-muted-foreground">
        {t("card.pass.none", { agent: card.runtime.agent })}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {passes.map(({ command, label, Icon }) => (
          <Button
            key={command}
            variant="outline"
            size="sm"
            className="h-9 gap-2"
            disabled={pending !== null}
            onClick={async () => {
              setPending(command);
              try {
                await onRun(command);
              } catch (e) {
                setStatus((e as Error).message, "error", null);
              } finally {
                setPending(null);
              }
            }}
          >
            <Icon className="size-4" />
            {pending === command ? t("card.sending") : t(label)}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("card.pass.hint")}
      </p>
    </div>
  );
}

function NextStepButton({ name, onNext }: { name: string; onNext: () => Promise<void> }) {
  const t = useT();
  const [pending, setPending] = useState(false);
  return (
    <Button
      variant="default"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        try {
          await onNext();
        } finally {
          setPending(false);
        }
      }}
      className="h-11 w-full gap-2"
    >
      <Workflow className="size-4" />
      {pending ? t("card.nextStep.asking") : t("card.nextStep", { name })}
    </Button>
  );
}

function HandoffButton({ card, onHandoff }: { card: CardView; onHandoff: () => Promise<void> }) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const requested = card.session?.handoffRequestedAt != null;
  const worthIt = (card.session?.ctxPct ?? 0) >= 70;

  if (requested) {
    return (
      <p className="rounded-xl border border-dashed px-3.5 py-3 text-xs text-muted-foreground">
        {t("card.handoff.asked")}
      </p>
    );
  }
  return (
    <Button
      variant={worthIt ? "default" : "outline"}
      onClick={async () => {
        setPending(true);
        try {
          await onHandoff();
        } finally {
          setPending(false);
        }
      }}
      disabled={pending}
      className="h-11 w-full gap-2"
    >
      <Shuffle className="size-4" />
      {pending ? t("card.handoff.asking") : t("card.handoff.do")}
    </Button>
  );
}

// ── Sub-task management (redesign §4) ───────────────────────────────────────────────────────────
//
// A container is a card with children; `startCard` refuses it, so everything actionable is per
// child — this whole section is that: a progress bar the parent owns, a dense reorderable row list,
// and the add/link/detach/depends-on/delete actions each row's "⋯" carries.

/** The dot colour for EVERY status (not just loud/named — a dense row needs one for ready/backlog/
 *  done too), matching the tones CardTile and CARD_STATUS_CHIP already use. */
const CARD_DOT: Record<CardStatus, string> = {
  blocked: "bg-status-blocked",
  orphaned: "bg-status-unknown",
  working: "bg-status-working",
  starting: "bg-status-working",
  review: "bg-status-done",
  ready: "bg-status-idle",
  backlog: "bg-muted-foreground/50",
  done: "bg-status-idle",
  archived: "bg-muted-foreground/50",
};

/** Same tones as {@link CARD_DOT}, as text colour — the desktop sub-task row's own status column
 *  (redesign §4: "a 96px status column"), always shown, unlike the mobile chip below which only
 *  renders for a loud (blocked/orphaned) child. */
const CARD_STATUS_TEXT: Record<CardStatus, string> = {
  blocked: "text-status-blocked",
  orphaned: "text-status-unknown",
  working: "text-status-working",
  starting: "text-status-working",
  review: "text-status-done",
  ready: "text-status-idle",
  backlog: "text-muted-foreground",
  done: "text-status-idle",
  archived: "text-muted-foreground",
};

/** Segments in flow order; `ready`/`backlog` render dim so the bar reads as PROGRESS, not a census. */
const PROGRESS_STATUSES: readonly CardStatus[] = [
  "done",
  "review",
  "blocked",
  "working",
  "starting",
  "orphaned",
  "ready",
  "backlog",
];
const PROGRESS_TONE: Record<CardStatus, string> = {
  done: "bg-status-idle",
  review: "bg-status-done",
  blocked: "bg-status-blocked",
  working: "bg-status-working",
  starting: "bg-status-working",
  orphaned: "bg-status-unknown",
  ready: "bg-muted-foreground/25",
  backlog: "bg-muted-foreground/25",
  archived: "bg-muted-foreground/25",
};

/** `<done> / <total> terminées`, then the flow-ordered progress bar, then — only when at least one
 *  child is blocked — a right-aligned "1 attend une réponse" (the copy is the whole point: a bar
 *  alone doesn't say WHO needs you, it says how much is left). */
export function SubtaskProgress({ cards }: { cards: CardView[] }) {
  const t = useT();
  const total = cards.length;
  if (total === 0) return null;
  const done = cards.filter((c) => c.status === "done").length;
  const blocked = cards.filter((c) => c.status === "blocked").length;
  const counts = new Map<CardStatus, number>();
  for (const c of cards) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span>
          <span className="font-semibold tabular-nums text-foreground">{done}</span> {t("card.progress.of", { total })}
        </span>
        {blocked > 0 && (
          <span className="font-semibold text-status-blocked">
            {t("card.progress.waiting", { count: blocked })}
          </span>
        )}
      </div>
      <div className="flex h-1.5 gap-0.5">
        {PROGRESS_STATUSES.filter((s) => counts.has(s)).map((s) => (
          <div
            key={s}
            className={cn("h-full rounded-full", PROGRESS_TONE[s])}
            style={{ width: `${((counts.get(s) ?? 0) / total) * 100}%` }}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * The container's right-column story on desktop (redesign §4, "colonne latérale : avancement +
 * conteneur") — the space `StartButton`'s refusal note would otherwise leave empty, since a
 * container has no pane of its own. Per-status breakdown, one callout per blocked child (there is
 * no live pane to show instead of one), and the dictation Reformuler reads from — moved here from
 * its old spot collapsed under Rework, so there is exactly one "dictée d'origine" on the page, not
 * two disagreeing about how prominent it is. Renders nothing for a leaf card (no children).
 */
function ContainerSidebar({
  childCards,
  rawInput,
  onOpenPane,
}: {
  childCards: CardView[];
  rawInput: string | null | undefined;
  onOpenPane: (paneId: string) => void;
}) {
  const t = useT();
  if (childCards.length === 0) return null;
  const total = childCards.length;
  const done = childCards.filter((c) => c.status === "done").length;
  const blockedChildren = childCards.filter((c) => c.status === "blocked");
  const counts = new Map<CardStatus, number>();
  for (const c of childCards) counts.set(c.status, (counts.get(c.status) ?? 0) + 1);

  return (
    <>
      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="text-sm font-medium">
          {t("card.progress.title")}
        </div>
        <div className="mt-3 flex items-baseline gap-1.5">
          <span className="text-[28px] font-semibold tabular-nums tracking-[-0.02em]">{done}</span>
          <span className="text-[15px] text-muted-foreground">{t("card.progress.of", { total })}</span>
        </div>
        <div className="mt-3 flex h-1.5 gap-0.5">
          {PROGRESS_STATUSES.filter((s) => counts.has(s)).map((s) => (
            <div
              key={s}
              className={cn("h-full rounded-full", PROGRESS_TONE[s])}
              style={{ width: `${((counts.get(s) ?? 0) / total) * 100}%` }}
            />
          ))}
        </div>
        <div className="mt-3.5 flex flex-col gap-1.5">
          {PROGRESS_STATUSES.filter((s) => counts.has(s)).map((s) => (
            <div key={s} className="flex items-center gap-2 text-xs">
              <StatusSignal status={cardSignal(s)} decorative />
              <span className="flex-1 text-foreground">{CARD_STATUS_LABEL[s]}</span>
              <span className="font-semibold tabular-nums text-muted-foreground">{counts.get(s)}</span>
            </div>
          ))}
        </div>
      </div>

      {blockedChildren.map((child) => (
        <div key={child.id} className="rounded-2xl border border-status-blocked/45 bg-status-blocked/8 p-4">
          <span className="inline-flex items-center rounded-sm bg-status-blocked px-2.5 py-[3px] text-xs font-semibold text-status-chip-foreground">
            {CARD_STATUS_LABEL.blocked}
          </span>
          <button
            type="button"
            onClick={() => child.runtime && onOpenPane(child.runtime.paneId)}
            className="mt-2.5 block text-left text-[15px] font-semibold leading-[1.35] hover:underline"
          >
            {child.title}
          </button>
          <p className="mt-2 text-xs leading-[1.5] text-muted-foreground">
            {blockedChildren.length === 1
              ? t("card.sidebar.blockedOne")
              : t("card.sidebar.blockedMany")}
          </p>
        </div>
      ))}

      {rawInput && (
        <div className="rounded-2xl border border-dashed border-border p-4">
          <div className="text-sm font-medium">
            {t("card.sidebar.dictation")}
          </div>
          <p className="mt-2.5 whitespace-pre-wrap text-[13px] leading-[1.55] text-foreground/85">
            {t("card.sidebar.quote", { text: rawInput })}
          </p>
          <p className="mt-2.5 text-[11px] leading-[1.5] text-muted-foreground">
            {t("card.sidebar.reformNote")}
          </p>
        </div>
      )}
    </>
  );
}

interface SubtaskListProps {
  container: CardView;
  childCards: CardView[];
  byId: Map<string, CardView>;
  session: string | undefined;
  onOpen: (childId: string) => void;
  onReorder: (childId: string, index: number) => void;
  onNewSubtask: (title: string) => Promise<void>;
  onLinkExisting: (childId: string) => Promise<void>;
  onDetach: (childId: string) => Promise<void>;
  onDependsOn: (childId: string, dependsOn: string | null) => Promise<void>;
  onDelete: (childId: string) => Promise<void>;
  /** Turn a sub-task into an action on the container — see `convertSubtask`. */
  onConvert: (childId: string) => Promise<void>;
  /** Cards offered by "Lier une carte existante" — unparented cards only (linking one already inside
   *  another container would need a detach first, which this flow doesn't attempt). */
  linkable: CardView[];
  /** Cards offered by a row's "Dépend de…" — any other card, same rule LinkPicker itself follows. */
  dependsOnCandidates: CardView[];
}

function SubtaskList({
  container,
  childCards,
  byId,
  session,
  onOpen,
  onReorder,
  onNewSubtask,
  onLinkExisting,
  onDetach,
  onDependsOn,
  onDelete,
  onConvert,
  linkable,
  dependsOnCandidates,
}: SubtaskListProps) {
  const t = useT();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [linking, setLinking] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [held, setHeld] = useState<string | null>(null);

  async function submitNew() {
    const trimmed = title.trim();
    if (!trimmed) return;
    setTitle("");
    setAdding(false);
    await onNewSubtask(trimmed);
  }

  // Index, not just the card: the "⋯" menu's Monter/Descendre write `position` through the SAME
  // `onReorder(id, index)` the drop below does, so they need the row's slot.
  const menuIndex = childCards.findIndex((c) => c.id === menuFor);
  const menuChild = menuIndex < 0 ? null : childCards[menuIndex];

  return (
    <>
      {/* `lg:hidden`: at that breakpoint `ContainerSidebar` already carries this same figure (bigger,
          plus the per-status breakdown) in the 340px column — showing it twice here too is noise. */}
      <div className="lg:hidden">
        <SubtaskProgress cards={childCards} />
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        {childCards.map((child, i) => {
          const dep = dependencyInfo(child, byId);
          const loud = child.status === "blocked" || child.status === "orphaned";
          const ctxPct = child.session?.ctxPct;
          return (
            <div
              key={child.id}
              // Desktop only, like the board's own drag: HTML5 drag never starts from a touch, so on
              // a phone this row reorders from the "⋯" menu instead (and the grip below is hidden).
              draggable={desktop}
              onDragStart={() => setHeld(child.id)}
              onDragEnd={() => setHeld(null)}
              onDragOver={(e) => {
                if (!held || held === child.id) return;
                e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (held && held !== child.id) onReorder(held, i);
                setHeld(null);
              }}
              className={cn(
                "flex items-start gap-2 py-[11px] pl-1.5 pr-2.5 lg:items-center",
                i > 0 && "border-t border-border/60",
                held === child.id && "opacity-40",
              )}
            >
              <GripVertical className="hidden size-[14px] shrink-0 cursor-grab text-muted-foreground/55 lg:block" />
              <StatusSignal status={cardSignal(child.status)} className="mt-[3px] lg:mt-0" decorative />
              {/* Desktop's own fixed status column — every row says its status here, not just a loud
                  one (mobile keeps the loud-only chip further down, since it has no spare column). */}
              <span
                className={cn(
                  "hidden shrink-0 text-xs font-medium lg:block lg:w-24",
                  CARD_STATUS_TEXT[child.status],
                )}
              >
                {CARD_STATUS_LABEL[child.status]}
              </span>
              <button
                type="button"
                onClick={() => onOpen(child.id)}
                className="min-w-0 flex-1 text-left lg:flex lg:items-center lg:gap-3"
              >
                <span className="flex min-w-0 flex-1 items-baseline gap-1.5 lg:items-center">
                  <span
                    className={cn(
                      "min-w-0 truncate text-sm font-medium leading-[1.35]",
                      child.status === "done" && "text-muted-foreground",
                    )}
                  >
                    {child.title}
                  </span>
                  {/* A sibling of the title, not nested inside its `truncate` span — nested, the tag
                      got clipped away by the ellipsis on anything but a short title. */}
                  {child.tag && (
                    <TagChip tag={child.tag} className="shrink-0 px-[7px] py-px text-[10px]" />
                  )}
                </span>
                {loud && (
                  <span
                    className={cn(
                      "mt-1 inline-block shrink-0 rounded-sm px-2 py-[3px] text-xs font-semibold text-status-chip-foreground lg:mt-0 lg:hidden",
                      CARD_DOT[child.status],
                    )}
                  >
                    {CARD_STATUS_LABEL[child.status]}
                  </span>
                )}
                {dep && (
                  <div
                    className={cn(
                      "mt-1 flex min-w-0 shrink-0 items-center gap-1 text-[11px] lg:mt-0 lg:max-w-[200px]",
                      dep.met ? "text-status-done" : "text-destructive",
                    )}
                  >
                    <Lock className="size-[11px] shrink-0" />
                    <span className="truncate">{t("tile.after", { title: dep.title })}</span>
                  </div>
                )}
                {(child.runtime || child.branch) && (
                  <div className="mt-1 flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground lg:mt-0 lg:w-[150px]">
                    {child.runtime && (
                      <AgentIcon agent={child.runtime.agent} className="size-[14px] shrink-0" />
                    )}
                    {child.branch && <span className="min-w-0 truncate font-mono">{child.branch}</span>}
                    {ctxPct != null && (
                      <span className="ml-auto flex shrink-0 items-center gap-1.5">
                        <CtxBar pct={ctxPct} />
                        {Math.round(ctxPct)}%
                      </span>
                    )}
                  </div>
                )}
              </button>
              <button
                type="button"
                onClick={() => setMenuFor(child.id)}
                aria-label={t("card.more")}
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/60"
              >
                <EllipsisVertical className="size-4" />
              </button>
            </div>
          );
        })}

        {/* Footer of the SAME bordered list, not a container of its own below it — "Nouvelle
            sous-tâche" / "Lier" are one more option among the sub-task rows, not a separate action
            area (redesign §4b). */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 p-2.5">
          {adding ? (
            <form
              className="flex w-full items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void submitNew();
              }}
            >
              <input
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("card.sub.titlePh")}
                className="h-10 min-w-0 flex-1 rounded-sm border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              <Button type="submit" size="sm" className="h-10" disabled={!title.trim()}>
                {t("card.sub.add")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-10"
                onClick={() => {
                  setAdding(false);
                  setTitle("");
                }}
              >
                {t("board.cancel")}
              </Button>
            </form>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="flex min-h-10 items-center gap-1.5 rounded-sm bg-brand/16 px-3.5 text-sm font-semibold text-brand"
              >
                <Plus className="size-4" />
                {t("card.sub.new")}
              </button>
              <Button
                variant="outline"
                size="sm"
                className="h-10 gap-1.5"
                onClick={() => setLinking(true)}
              >
                <Link2 className="size-4" />
                {t("card.sub.link")}
              </Button>
            </>
          )}
        </div>
      </div>

      <BottomSheet open={linking} onClose={() => setLinking(false)} title={t("card.sub.link")}>
        <LinkPicker
          label={t("card.sub.linkLabel")}
          hint={t("card.sub.linkHint")}
          value={null}
          cards={linkable}
          onChange={(id) => {
            setLinking(false);
            if (id) void onLinkExisting(id);
          }}
        />
      </BottomSheet>

      <SubtaskActionsSheet
        child={menuChild}
        index={menuIndex}
        count={childCards.length}
        parentTitle={container.title}
        onReorder={onReorder}
        onClose={() => setMenuFor(null)}
        onOpenPane={(paneId) => navigate(panePath(paneId, session))}
        onDependsOn={onDependsOn}
        onDetach={onDetach}
        onDelete={onDelete}
        onConvert={onConvert}
        candidates={dependsOnCandidates}
      />
    </>
  );
}

interface SubtaskActionsSheetProps {
  child: CardView | null;
  /** The row's slot in the sub-task list, and how many rows there are — what Monter/Descendre move. */
  index: number;
  count: number;
  parentTitle: string;
  onClose: () => void;
  onReorder: (childId: string, index: number) => void;
  onOpenPane: (paneId: string) => void;
  onDependsOn: (childId: string, dependsOn: string | null) => Promise<void>;
  onDetach: (childId: string) => Promise<void>;
  onDelete: (childId: string) => Promise<void>;
  onConvert: (childId: string) => Promise<void>;
  candidates: CardView[];
}

/** A sub-task row's "⋯": open its pane, hand it off, set what it depends on, detach it from the
 *  container (it stays on the board, alone — nothing is deleted), delete it outright — and, on a
 *  phone, move it up or down, which is the only reordering a touch screen gets (the grip's HTML5
 *  drag is desktop-only). Mirrors
 *  PaneActionsSheet's action-list/sub-view shape (action-sheet-rows.tsx) — a Back row into the
 *  "depends on" picker instead of a whole second sheet, same reasoning: a sheet inside a sheet is a
 *  back-button trap on a phone. */
export function SubtaskActionsSheet({
  child,
  index,
  count,
  parentTitle,
  onClose,
  onReorder,
  onOpenPane,
  onDependsOn,
  onDetach,
  onDelete,
  onConvert,
  candidates,
}: SubtaskActionsSheetProps) {
  const t = useT();
  const [mode, setMode] = useState<"actions" | "depends">("actions");
  const [handingOff, setHandingOff] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { pending, confirm, reset } = usePendingConfirm();

  useEffect(() => {
    setMode("actions");
    reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open, not on every reset identity change
  }, [child?.id]);

  async function handoff() {
    if (!child) return;
    setHandingOff(true);
    try {
      await handoffCard(child.id);
      setStatus(t("card.toast.handoff"), "info");
    } catch (e) {
      setStatus((e as Error).message, "error", null);
    } finally {
      setHandingOff(false);
      onClose();
    }
  }

  const confirming = !!child && pending === child.id;

  return (
    <BottomSheet open={child !== null} onClose={onClose} title={child?.title ?? t("card.sub.title")}>
      {!child ? null : mode === "depends" ? (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => setMode("actions")}
            className="flex items-center gap-1 self-start text-xs font-medium text-muted-foreground"
          >
            <ChevronLeft className="size-3.5" />
            {t("card.sub.back")}
          </button>
          <LinkPicker
            label={t("card.sub.dependsOn")}
            hint={t("card.sub.dependsHint")}
            value={child.dependsOn}
            cards={candidates}
            onChange={(id) => {
              void onDependsOn(child.id, id);
              onClose();
            }}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {child.runtime && (
            <ActionRow
              icon={<TerminalSquare className="size-4 shrink-0 text-muted-foreground" />}
              label={t("card.sub.openPane")}
              onClick={() => {
                onOpenPane(child.runtime!.paneId);
                onClose();
              }}
            />
          )}
          {child.runtime && (
            <ActionRow
              icon={<Shuffle className="size-4 shrink-0 text-muted-foreground" />}
              label={
                handingOff
                  ? t("card.sending")
                  : `Handoff${child.session?.ctxPct != null ? `, ctx ${Math.round(child.session.ctxPct)}%` : ""}`
              }
              onClick={() => void handoff()}
            />
          )}
          <div className="flex flex-col gap-1 lg:hidden">
            {index > 0 && (
              <ActionRow
                icon={<ArrowUp className="size-4 shrink-0 text-muted-foreground" />}
                label={t("card.sub.up")}
                onClick={() => onReorder(child.id, index - 1)}
              />
            )}
            {index < count - 1 && (
              <ActionRow
                icon={<ArrowDown className="size-4 shrink-0 text-muted-foreground" />}
                label={t("card.sub.down")}
                onClick={() => onReorder(child.id, index + 1)}
              />
            )}
          </div>
          <ActionRow
            icon={<Link2 className="size-4 shrink-0 text-muted-foreground" />}
            label={t("card.sub.dependsMenu")}
            onClick={() => setMode("depends")}
          />
          <div className="flex flex-col">
            <ActionRow
              icon={<Zap className="size-4 shrink-0 text-muted-foreground" />}
              label={t("card.convert")}
              onClick={() => {
                void onConvert(child.id);
                onClose();
              }}
            />
            <p className="px-3 pb-1 text-xs text-muted-foreground">
              {t("card.sub.convertHint", { parent: parentTitle })}
            </p>
          </div>
          <div className="flex flex-col">
            <ActionRow
              icon={<Unlink className="size-4 shrink-0 text-muted-foreground" />}
              label={t("card.sub.detach")}
              onClick={() => {
                void onDetach(child.id);
                onClose();
              }}
            />
            <p className="px-3 pb-1 text-xs text-muted-foreground">
              {t("card.sub.detachHint", { parent: parentTitle })}
            </p>
          </div>
          <DestructiveActionRow
            icon={<Trash2 className="size-4 shrink-0" />}
            label={t("card.sub.delete")}
            confirmLabel={t("card.sub.deleteConfirm")}
            closingLabel={t("card.sub.deleting")}
            armed={confirming}
            closing={deleting}
            onClick={() => {
              if (!confirm(child.id)) return;
              setDeleting(true);
              void onDelete(child.id).finally(() => {
                setDeleting(false);
                onClose();
              });
            }}
          />
        </div>
      )}
    </BottomSheet>
  );
}

