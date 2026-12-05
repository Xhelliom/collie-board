import { describe, expect, it } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { migrate, NOTE } from "./migrate-herdwise.ts";
import { canSymlink } from "./test-env.ts";

// A dry run on a throwaway home: the real files move, every command is only recorded.
function oldInstall() {
  const home = mkdtempSync(join(tmpdir(), "herdwise-migrate-"));
  const cfg = join(home, ".config", "herdr", "plugins", "config");
  mkdirSync(join(cfg, "herdr.collie-board"), { recursive: true });
  writeFileSync(join(cfg, "herdr.collie-board", ".env"), "COLLIE_BOARD_PORT=9000\n");
  mkdirSync(join(cfg, "herdr.herdwise")); // Herdr makes it as soon as it is asked for it
  mkdirSync(join(home, ".local", "state", "collie-board", "deliverables"), { recursive: true });
  writeFileSync(join(home, ".local", "state", "collie-board", "board.db"), "cards");
  mkdirSync(join(home, ".config", "systemd", "user"), { recursive: true });
  writeFileSync(join(home, ".config", "systemd", "user", "collie-board.service"), "[Unit]\n");
  mkdirSync(join(home, ".claude", "skills"), { recursive: true });
  symlinkSync("/old/checkout/skills/collie-board", join(home, ".claude", "skills", "collie-board"));
  const calls: string[] = [];
  const lines: string[] = [];
  const deps = { home, platform: "linux" as const, env: {}, root: "/checkout", managed: false, run: (a: string[]) => (calls.push(a.join(" ")), 0), log: (l: string) => lines.push(l) };
  return { home, cfg, calls, lines, deps };
}

describe.skipIf(!canSymlink)("migrate (Collie Board → Herdwise)", () => {
  it("moves the .env and the cards to the new names, a link at each old path, and swaps unit and registration", () => {
    const { home, cfg, calls, deps } = oldInstall();
    migrate(deps);
    expect(readFileSync(join(cfg, "herdr.herdwise", ".env"), "utf8")).toBe("COLLIE_BOARD_PORT=9000\n");
    expect(lstatSync(join(cfg, "herdr.collie-board")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(cfg, "herdr.collie-board", ".env"), "utf8")).toContain("9000"); // the old path still leads here
    expect(readFileSync(join(home, ".local", "state", "herdwise", "board.db"), "utf8")).toBe("cards");
    expect(existsSync(join(home, ".local", "state", "herdwise", "deliverables"))).toBe(true);
    expect(lstatSync(join(home, ".local", "state", "collie-board")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(home, ".config", "systemd", "user", "collie-board.service"))).toBe(false);
    expect(calls).toEqual([
      "systemctl --user disable --now collie-board",
      "systemctl --user daemon-reload",
      "herdr plugin unlink herdr.collie-board",
      "bash /checkout/scripts/install-skill.sh",
    ]);
    expect(readFileSync(join(cfg, "herdr.herdwise", NOTE), "utf8")).toContain("## Going back");
  });

  it("is idempotent: a second run touches nothing", () => {
    const { calls, lines, deps } = oldInstall();
    migrate(deps);
    calls.length = 0;
    migrate(deps);
    expect(calls).toEqual([]);
    expect(lines.at(-1)).toBe("herdwise: nothing to migrate");
  });

  it("never overwrites: a file both dirs hold stays at the old path, and no link hides it", () => {
    const { cfg, lines, deps } = oldInstall();
    writeFileSync(join(cfg, "herdr.herdwise", ".env"), "HERDWISE_PORT=1\n");
    migrate(deps);
    expect(readFileSync(join(cfg, "herdr.herdwise", ".env"), "utf8")).toBe("HERDWISE_PORT=1\n");
    expect(readFileSync(join(cfg, "herdr.collie-board", ".env"), "utf8")).toContain("9000");
    expect(lstatSync(join(cfg, "herdr.collie-board")).isSymbolicLink()).toBe(false);
    expect(lines.some((l) => l.includes("merge them by hand"))).toBe(true);
  });

  it("leaves a Herdr-managed install's registration to Herdr, and says what to run", () => {
    const { calls, lines, deps } = oldInstall();
    migrate({ ...deps, managed: true });
    expect(calls.some((c) => c.startsWith("herdr plugin"))).toBe(false);
    expect(lines.some((l) => l.includes("herdr plugin uninstall herdr.collie-board"))).toBe(true);
  });
});
