// The names Collie Board answered to before it became Herdwise (ADR 0076), still accepted so an
// install upgraded in place keeps working: its .env, the agents already running, the skills already
// installed. Each is read only where it is translated here, never elsewhere.

import { join } from "node:path";

const OLD_ENV = "COLLIE_BOARD_";
const NEW_ENV = "HERDWISE_";
const OLD_PANE = "x-collie-pane";
const NEW_PANE = "x-herdwise-pane";

/**
 * Copy every `COLLIE_BOARD_X` into a missing `HERDWISE_X` — the new name wins when both are set —
 * and say once which old names were found. Mutates `env`.
 */
export function adoptLegacyEnv(env: Record<string, string | undefined>, warn: (line: string) => void): void {
  const old = Object.keys(env).filter((k) => k.startsWith(OLD_ENV) && env[k] !== undefined);
  if (!old.length) return;
  for (const k of old) {
    const name = NEW_ENV + k.slice(OLD_ENV.length);
    if (env[name] === undefined) env[name] = env[k];
  }
  warn(`[config] deprecated: ${old.join(", ")} — rename them ${NEW_ENV}… in the plugin .env (the old names still work for now)`);
}

/** An agent launched before the rename still sends `x-collie-pane`: it stays an agent. Mutates `headers`. */
export function adoptLegacyPaneHeader(headers: Headers): void {
  const old = headers.get(OLD_PANE);
  if (old !== null && headers.get(NEW_PANE) === null) headers.set(NEW_PANE, old);
}

/**
 * The board's state dir under `stateHome` (`~/.local/state`): `herdwise`, or `collie-board` while that one
 * alone holds a board.db — an install the update has not migrated yet. Decided on the database, not on the
 * directory: anything (the orchestrator's hook) may create an empty `herdwise` first, and a bridge must
 * never open an empty board beside the real one.
 */
export function stateDirIn(stateHome: string, exists: (p: string) => boolean): string {
  const dir = join(stateHome, "herdwise");
  const old = join(stateHome, "collie-board");
  return !exists(join(dir, "board.db")) && exists(join(old, "board.db")) ? old : dir;
}
