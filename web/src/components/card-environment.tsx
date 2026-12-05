import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { endCardRemote, fetchCardRemote, fetchLaunchEngine, fetchRepoEnvironments, patchCard, type CardEnvironment as Env, type CardRemote, type CardView } from "@/lib/board";

const keyOf = (e: Env | null | undefined) => (e ? `${e.peer}/${e.name}` : "");

// Where the card runs (ADR 0046 §4): this machine, or a paired peer's environment whose origin is
// this repo's. Both reads happen when the card is opened, never on a timer — the peer's live state
// is lot 2's (the unified herd); this only says what it was a moment ago.
// `children` (the Start button) shows only once the card is known not to run on a peer: the bridge
// would refuse a second launch ("already running on …"), and a button that can only fail is a wasted tap.
// `prompt` (the card's prompt box) shows under a session whose pane the peer still has: the follow-up
// goes to that pane through the peer, even after the peer restarted and forgot its launch.
export function CardEnvironment({
  card,
  onChanged,
  onError,
  onEnded,
  prompt,
  children,
}: {
  card: CardView;
  onChanged: () => void;
  onError: (m: string) => void;
  onEnded?: (m: string) => void;
  prompt?: ReactNode;
  children?: ReactNode;
}) {
  const t = useT();
  // undefined: not read yet — Start waits for the answer rather than flash in and out.
  const [remote, setRemote] = useState<CardRemote | null | undefined>(card.environment ? undefined : null);
  const [ending, setEnding] = useState(false);
  const env = card.environment ?? null;
  const envKey = keyOf(env);

  // Re-read when the card's start or end changes its journal, i.e. when its status moves.
  useEffect(() => {
    if (!envKey) return setRemote(null);
    let live = true;
    fetchCardRemote(card.id).then(
      (r) => live && setRemote(r),
      // Never a silent failure: the Start button still shows, and the reason it could not be read too.
      (e) => {
        if (!live) return;
        setRemote(null);
        onError((e as Error).message);
      },
    );
    return () => {
      live = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `onError` is a new function each render: listing it would refetch the remote in a loop
  }, [card.id, envKey, card.status]);

  const session = remote?.session ?? null;
  if (session) {
    const st = remote?.state;
    const state = !st?.reachable
      ? t("cardEnv.unreachable", { error: st?.error ?? "" })
      : st.pane
        ? t("cardEnv.pane", { status: st.pane.status })
        : t("cardEnv.paneGone");
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-border p-3" data-testid="card-remote">
        <p className="text-sm">{t("cardEnv.runningOn", { peer: session.peer, environment: session.environment, branch: session.branch })}</p>
        <p className="text-xs text-muted-foreground">{state}</p>
        {st?.reachable && st.pane && prompt}
        <Button
          variant="outline"
          disabled={ending}
          onClick={async () => {
            setEnding(true);
            try {
              await endCardRemote(card.id);
              onEnded?.(t("cardEnv.ended", { peer: session.peer }));
              setRemote(await fetchCardRemote(card.id));
            } catch (e) {
              onError((e as Error).message);
            }
            setEnding(false);
            onChanged();
          }}
        >
          {t("cardEnv.end", { peer: session.peer })}
        </Button>
      </div>
    );
  }

  if (remote === undefined) return null;
  // A launch here, about to fall back to herdr 0.9: said beside the button that does it.
  const start = children && !env ? <><LaunchFallbackNote />{children}</> : children;
  if (!card.repoPath) return start;
  return (
    <>
      <EnvironmentPicker
        repoPath={card.repoPath}
        value={env}
        // A local session whose pane is gone still holds the card here: the bridge refuses the move.
        lockedReason={card.session ? t("cardEnv.locked") : undefined}
        onChange={async (picked) => {
          try {
            await patchCard(card.id, { environment: picked });
          } catch (err) {
            onError((err as Error).message);
          }
          onChanged();
        }}
      />
      {start}
    </>
  );
}

/** « hc injoignable : lancé sous herdr 0.9 » — only when the default (hc) is not what a launch gets. */
function LaunchFallbackNote() {
  const t = useT();
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    let live = true;
    fetchLaunchEngine().then(
      (r) => live && setFallback(r.fallback),
      () => live && setFallback(false),
    );
    return () => {
      live = false;
    };
  }, []);
  if (!fallback) return null;
  return <p className="px-1 text-xs text-muted-foreground" data-testid="launch-fallback">{t("cardEnv.launchFallback")}</p>;
}

/**
 * « Lancer sur »: this machine, then the peers' environments whose origin is this repo's; an
 * unreachable peer stays listed, greyed with its reason. No peer at all: no picker — nothing changes.
 * Read when it mounts, never polled.
 */
export function EnvironmentPicker({
  repoPath,
  value,
  onChange,
  lockedReason,
}: {
  repoPath: string;
  value: Env | null;
  onChange: (e: Env | null) => void;
  /** Set while a session runs: the picker shows where it runs, and why it can't move. */
  lockedReason?: string;
}) {
  const t = useT();
  const [envs, setEnvs] = useState<Awaited<ReturnType<typeof fetchRepoEnvironments>> | null>(null);
  useEffect(() => {
    let live = true;
    fetchRepoEnvironments(repoPath).then(
      (r) => live && setEnvs(r),
      () => live && setEnvs(null),
    );
    return () => {
      live = false;
    };
  }, [repoPath]);

  const offered = envs?.environments ?? [];
  const unreachable = envs?.unreachable ?? [];
  const denied = envs?.denied ?? [];
  // A peer whose environments are listed greyed below needs no second line saying the same thing.
  const blocked = (envs?.blocked ?? []).filter((b) => !denied.some((d) => d.peer === b.peer));
  if (offered.length === 0 && denied.length === 0 && unreachable.length === 0 && blocked.length === 0 && !value) return null;
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{t("cardEnv.label")}</span>
      <select
        aria-label={t("cardEnv.label")}
        value={keyOf(value)}
        disabled={Boolean(lockedReason)}
        onChange={(e) => {
          const picked = offered.find((o) => keyOf(o) === e.target.value);
          onChange(picked ? { peer: picked.peer, name: picked.name } : null);
        }}
        className="h-11 rounded-lg border border-border bg-background px-3 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
      >
        <option value="">{t("cardEnv.local")}</option>
        {offered.map((o) => (
          <option key={keyOf(o)} value={keyOf(o)}>
            {t("cardEnv.option", { name: o.name, peer: o.peer })}
          </option>
        ))}
        {denied.map((d) => (
          <option key={`-${keyOf(d)}`} value={`-${keyOf(d)}`} disabled>
            {t("cardEnv.deniedOption", { name: d.name, peer: d.peer })}
          </option>
        ))}
        {value && !offered.some((o) => keyOf(o) === keyOf(value)) && (
          <option value={keyOf(value)}>{t("cardEnv.option", { name: value.name, peer: value.peer })}</option>
        )}
        {unreachable.map((u) => (
          <option key={`!${u.peer}`} value={`!${u.peer}`} disabled>
            {t("cardEnv.unreachableOption", { peer: u.peer, error: u.error })}
          </option>
        ))}
        {blocked.map((b) => (
          <option key={`?${b.peer}`} value={`?${b.peer}`} disabled>
            {t(`cardEnv.blocked.${b.reason}`, { peer: b.peer })}
          </option>
        ))}
      </select>
      <p className="px-1 text-xs text-muted-foreground">{lockedReason ?? t("cardEnv.hint")}</p>
    </label>
  );
}
