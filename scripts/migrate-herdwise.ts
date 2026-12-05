// Collie Board → Herdwise, for an install that was already running (ADR 0076). Run by `update`, between
// the build and the restart, from the freshly checked-out code:
//
//     bun scripts/migrate-herdwise.ts [--managed]
//
// It stops the old service, moves the plugin's config (its .env) and the board's data to the new names,
// leaving a link at each old path, and swaps the Herdr registration of a linked install. The restart
// that follows installs and starts the new service. Nothing is deleted: every move leaves a link back,
// and the note it writes says how to undo it. Idempotent — an old path that is already a link is done.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

/**
 * Move `from` to `to` and leave a link at `from`. When `to` already exists (Herdr creates the new config
 * dir as soon as it is asked for it), each entry `to` lacks is moved in; an entry both hold stays in
 * `from`, and then no link is made — that one needs a person. True when something moved.
 */
export function moveDir(from: string, to: string, log: (line: string) => void): boolean {
  if (isLink(from) || !existsSync(from)) return false;
  if (!existsSync(to)) {
    mkdirSync(resolve(to, ".."), { recursive: true });
    renameSync(from, to);
  } else {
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

const note = (moved: [string, string][], unitWas: boolean, linked: boolean) => `# Migrated from Collie Board to Herdwise

The update renamed this install (${new Date().toISOString().slice(0, 10)}). Cards, settings and the .env are
unchanged; only where they live and the names they are reached by changed.

Moved (a link stays at each old path, so the old names still lead here):
${moved.map(([a, b]) => `- \`${a}\` → \`${b}\``).join("\n")}

${unitWas ? "The systemd --user unit `collie-board` was stopped, disabled and removed; `herdwise` replaces it.\n" : ""}${linked ? "The Herdr registration `herdr.collie-board` was unlinked; `herdr.herdwise` replaces it.\n" : ""}
The old \`COLLIE_BOARD_*\` names in the .env still work (one warning at start); rename them \`HERDWISE_*\`
when convenient.

## Going back

1. \`systemctl --user disable --now herdwise\` (Windows: \`schtasks /Delete /TN Herdwise /F\`).
2. For each line above: remove the link at the old path, then move the new directory back to it.
3. Check out the last Collie Board release in the plugin checkout (\`git checkout v<version>\`), then
   \`herdr plugin unlink herdr.herdwise\`, \`herdr plugin link <checkout>\` and
   \`herdr plugin action invoke start --plugin herdr.collie-board\`.
`;

/** The whole migration; the lines it logged say what it did. Safe to run again: it then does nothing. */
export function migrate(d: MigrateDeps): void {
  const dirs = migrationDirs(d.home, d.platform, d.env);
  const pending = dirs.filter(([from]) => existsSync(from) && !isLink(from));
  if (!pending.length) {
    d.log("herdwise: nothing to migrate");
    return;
  }
  d.log("herdwise: migrating this Collie Board install…");

  // The old service first: the board's database must not move under a bridge that still has it open.
  const unitFile = join(d.home, ".config", "systemd", "user", `${OLD_UNIT}.service`);
  const unitWas = d.platform !== "win32" && existsSync(unitFile);
  if (unitWas) {
    d.run(["systemctl", "--user", "disable", "--now", OLD_UNIT]);
    rmSync(unitFile, { force: true });
    d.run(["systemctl", "--user", "daemon-reload"]);
    d.log(`stopped and removed the old systemd --user unit ${OLD_UNIT}`);
  }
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

  const moved = pending.filter(([from, to]) => moveDir(from, to, d.log));

  let linked = false;
  if (d.managed) {
    d.log(`note: Herdr-managed install — re-register it under its new id yourself:`);
    d.log(`      herdr plugin uninstall ${OLD_PLUGIN_ID} && herdr plugin install Xhelliom/collie-board --yes`);
  } else {
    linked = d.run(["herdr", "plugin", "unlink", OLD_PLUGIN_ID]) === 0;
    // the re-link under the new id is the update's own refresh_registry / applyUpdate, right after
  }

  const oldSkill = join(d.env.CLAUDE_SKILLS_DIR || join(d.home, ".claude", "skills"), "collie-board");
  if (isLink(oldSkill) && d.platform !== "win32") d.run(["bash", join(d.root, "scripts", "install-skill.sh")]);

  const configDir = dirs[0]![1];
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, NOTE), note(moved, unitWas, linked));
  d.log(`✓ migrated — how to go back: ${join(configDir, NOTE)}`);
}

if (import.meta.main) {
  migrate({
    home: homedir(),
    platform: process.platform,
    env: process.env,
    root: resolve(import.meta.dir, ".."),
    managed: process.argv.includes("--managed"),
    run: (argv) => spawnSync(argv[0]!, argv.slice(1), { stdio: "inherit" }).status ?? 1,
    log: (line) => console.log(line),
  });
}
