// Collie Board → Herdwise, for an install that was already running (ADR 0076). Run by `start` (so by
// `restart` and `update` too), before the new service is installed:
//
//     bun scripts/migrate-herdwise.ts [--managed]
//
// It stops the old service, moves the plugin's config (its .env) and the board's data to the new names,
// leaving a link at each old path, and swaps the Herdr registration of a linked install. Being part of
// every start, a restart before the update can never run both services. Nothing is deleted: every move
// leaves a link back, and the note it writes says how to undo it. Idempotent — an old path that is
// already a link is done.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const OLD_PLUGIN_ID = "herdr.collie-board";
export const NEW_PLUGIN_ID = "herdr.herdwise";
const OLD_UNIT = "collie-board";
const OLD_TASK = "CollieBoard";
export const NOTE = "MIGRATED-FROM-COLLIE-BOARD.md";

export interface MigrateDeps {
  home: string;
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  /** The checkout, for its install-skill.sh. */
  root: string;
  /** A Herdr-managed checkout: its registration is Herdr's to change, not ours. */
  managed: boolean;
  /** Runs an argv (never a shell); its exit code. Best effort: a failure is reported, never fatal. */
  run: (argv: string[]) => number;
  log: (line: string) => void;
}

/** Old → new, for every directory that carried the name. The first one holds the plugin .env. */
export function migrationDirs(home: string, platform: NodeJS.Platform, env: Record<string, string | undefined>): [string, string][] {
  const herdrConfig =
    platform === "win32"
      ? join(env.APPDATA ?? join(home, "AppData", "Roaming"), "herdr", "plugins", "config")
      : join(home, ".config", "herdr", "plugins", "config");
  return [
    [join(herdrConfig, OLD_PLUGIN_ID), join(herdrConfig, NEW_PLUGIN_ID)],
    [join(home, ".config", "collie-board"), join(home, ".config", "herdwise")],
    [join(home, ".local", "state", "collie-board"), join(home, ".local", "state", "herdwise")],
    [join(home, ".local", "share", "collie-board"), join(home, ".local", "share", "herdwise")],
  ];
}

const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

const SQLITE = ["board.db", "board.db-wal", "board.db-shm"];
const size = (p: string) => (existsSync(p) ? statSync(p).size : 0);

/**
 * Move `from` to `to` and leave a link at `from`. When `to` already exists (Herdr creates the new config
 * dir as soon as it is asked for it), each entry `to` lacks is moved in; an entry both hold stays in
 * `from`, and then no link is made — that one needs a person. The board's database is the exception:
 * when both hold one, the bigger stays in use and the other is renamed aside, never deleted.
 * True when it moved something.
 */
export function moveDir(from: string, to: string, log: (line: string) => void): boolean {
  if (isLink(from) || !existsSync(from)) return false;
  if (!existsSync(to)) {
    mkdirSync(resolve(to, ".."), { recursive: true });
    renameSync(from, to);
  } else {
    if (existsSync(join(from, "board.db")) && existsSync(join(to, "board.db"))) {
      const [keep, aside] = size(join(from, "board.db")) > size(join(to, "board.db")) ? [from, to] : [to, from];
      const stamp = `.aside-${Date.now()}`;
      for (const f of SQLITE) if (existsSync(join(aside, f))) renameSync(join(aside, f), join(to, f + stamp));
      log(`warn: two board databases — kept the bigger one from ${keep}, the other is ${join(to, "board.db" + stamp)}`);
    }
    const clash = readdirSync(from).filter((name) => existsSync(join(to, name)));
    for (const name of readdirSync(from)) if (!clash.includes(name)) renameSync(join(from, name), join(to, name));
    if (clash.length) {
      log(`warn: ${from} and ${to} both hold ${clash.join(", ")} — kept in ${from}, merge them by hand`);
      return true;
    }
    rmdirSync(from);
  }
  try {
    symlinkSync(to, from, "junction"); // `junction`: a Windows link that needs no Developer Mode; ignored elsewhere
    log(`moved ${from} → ${to} (a link stays at the old path)`);
  } catch (e) {
    log(`moved ${from} → ${to} (no link left at the old path: ${(e as Error).message})`);
  }
  return true;
}

const note = (moved: [string, string][], unitWas: boolean) => `# Migrated from Collie Board to Herdwise

The update renamed this install (${new Date().toISOString().slice(0, 10)}). Cards, settings and the .env are
unchanged; only where they live and the names they are reached by changed.

Moved (a link stays at each old path, so the old names still lead here):
${moved.map(([a, b]) => `- \`${a}\` → \`${b}\``).join("\n")}

${unitWas ? "The systemd --user unit `collie-board` was stopped, disabled and removed; `herdwise` replaces it.\n" : ""}Herdr now lists the plugin as \`herdr.herdwise\`.

The old \`COLLIE_BOARD_*\` names in the .env still work (one warning at start); rename them \`HERDWISE_*\`
when convenient.

## Going back

Settings → Updates will not go back past the rename. By hand:

1. \`systemctl --user disable --now herdwise\` (Windows: \`schtasks /Delete /TN Herdwise /F\`).
2. For each line above: remove the link at the old path, then move the new directory back to it.
3. Check out the last Collie Board release in the plugin checkout (\`git checkout v<version>\`), then
   \`herdr plugin unlink herdr.herdwise\`, \`herdr plugin link <checkout>\` and
   \`herdr plugin action invoke start --plugin herdr.collie-board\`.
`;

/** Set while the old registration could not be removed (Herdr down): no re-link until it is, or Herdr lists the plugin twice. */
export const UNLINK_PENDING = "herdr-unlink-pending";

/**
 * Herdr re-reads the manifest from disk, so after the pull it already answers to `herdr.herdwise` — but
 * its registry still stores the entry under the old id, and a `link` beside it adds a second entry
 * (measured on herdr 0.9.5, ADR 0076). So: unlink the old id, and only then link the new one.
 */
function reRegister(d: MigrateDeps, configDir: string) {
  const pending = join(configDir, UNLINK_PENDING);
  if (d.run(["herdr", "plugin", "unlink", OLD_PLUGIN_ID]) !== 0) {
    writeFileSync(pending, "");
    d.log(`note: Herdr did not answer — run \`herdr plugin unlink ${OLD_PLUGIN_ID} && herdr plugin link ${d.root}\` once it is up (the next start retries)`);
    return;
  }
  rmSync(pending, { force: true });
  d.run(["herdr", "plugin", "link", d.root]);
}

/**
 * The whole migration; the lines it logged say what it did. Safe to run again: it then does nothing but
 * retry a registration Herdr was not up for. A step that fails is reported and the others still run — the
 * start that follows must find a machine it can start, so the old unit is removed last, and only when
 * everything moved. False when something needs a person.
 */
export function migrate(d: MigrateDeps): boolean {
  const dirs = migrationDirs(d.home, d.platform, d.env);
  const configDir = dirs[0]![1];
  const pending = dirs.filter(([from]) => existsSync(from) && !isLink(from));
  if (!pending.length) {
    if (!d.managed && existsSync(join(configDir, UNLINK_PENDING))) reRegister(d, configDir);
    return true;
  }
  d.log("herdwise: migrating this Collie Board install…");

  // The old service stops first: the board's database must not move under a bridge that has it open.
  const unitFile = join(d.home, ".config", "systemd", "user", `${OLD_UNIT}.service`);
  const unitWas = d.platform !== "win32" && existsSync(unitFile);
  if (unitWas) d.run(["systemctl", "--user", "disable", "--now", OLD_UNIT]);
  for (const [from] of dirs) {
    const pid = join(from, "collie.pid"); // the no-systemd fallback (and Windows' supervisor)
    if (!isLink(from) && existsSync(pid)) {
      const n = readFileSync(pid, "utf8").trim();
      if (/^\d+$/.test(n)) d.run(d.platform === "win32" ? ["taskkill", "/PID", n, "/T", "/F"] : ["kill", n]);
      rmSync(pid, { force: true });
    }
  }
  if (d.platform === "win32") {
    d.run(["schtasks", "/End", "/TN", OLD_TASK]);
    d.run(["schtasks", "/Delete", "/TN", OLD_TASK, "/F"]);
  }

  let ok = true;
  const moved: [string, string][] = [];
  for (const [from, to] of pending) {
    try {
      if (moveDir(from, to, d.log)) moved.push([from, to]);
      if (existsSync(from) && !isLink(from)) ok = false; // a clash kept something at the old path
    } catch (e) {
      ok = false;
      d.log(`error: could not move ${from} → ${to}: ${(e as Error).message}`);
    }
  }

  mkdirSync(configDir, { recursive: true });
  if (d.managed) {
    d.log(`note: Herdr-managed install — if \`herdr plugin list\` does not show ${NEW_PLUGIN_ID}, reinstall it:`);
    d.log(`      herdr plugin uninstall ${OLD_PLUGIN_ID} && herdr plugin install Xhelliom/collie-board --yes`);
  } else {
    reRegister(d, configDir);
  }

  const oldSkill = join(d.env.CLAUDE_SKILLS_DIR || join(d.home, ".claude", "skills"), "collie-board");
  if (isLink(oldSkill) && d.platform !== "win32") d.run(["bash", join(d.root, "scripts", "install-skill.sh")]);

  writeFileSync(join(configDir, NOTE), note(moved, unitWas && ok));
  if (unitWas && ok) {
    rmSync(unitFile, { force: true });
    d.run(["systemctl", "--user", "daemon-reload"]);
    d.log(`removed the old systemd --user unit ${OLD_UNIT}`);
  } else if (unitWas) {
    d.log(`warn: kept the old unit file ${unitFile} (disabled) until the move above is sorted out`);
  }
  d.log(ok ? `✓ migrated — how to go back: ${join(configDir, NOTE)}` : `⚠ migrated in part — see the lines above, and ${join(configDir, NOTE)}`);
  return ok;
}

if (import.meta.main) {
  const ok = migrate({
    home: homedir(),
    platform: process.platform,
    env: process.env,
    root: resolve(import.meta.dir, ".."),
    managed: process.argv.includes("--managed"),
    run: (argv) => spawnSync(argv[0]!, argv.slice(1), { stdio: "inherit" }).status ?? 1,
    log: (line) => console.log(line),
  });
  process.exit(ok ? 0 : 1);
}
