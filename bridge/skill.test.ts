import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isBoardPath } from "./board-routes.ts";

// The collie-board skill (skills/collie-board/SKILL.md) is what an agent reads to use this API. It
// drifted once — a route shipped, the skill did not hear of it — so this pins the two directions:
//   1. every route the skill documents still exists;
//   2. every route the bridge declares is either documented, or listed below as the operator's own
//      (a screen, a setting, plumbing) with the reason it is not the agent's.
// Adding a route fails (2) until you decide which it is. Routes matched by a regex rather than written
// out as a string (a card's `/start`, `/finish-now`…) are outside what this can see.

const ROOT = join(import.meta.dir, "..");
const SKILL = readFileSync(join(ROOT, "skills/collie-board/SKILL.md"), "utf8");

const sources = readdirSync(import.meta.dir)
  .filter((f) => f.endsWith(".ts") && !f.includes(".test."))
  .map((f) => readFileSync(join(import.meta.dir, f), "utf8"));
const allSource = sources.join("\n");

/** Routes written out as a string in the bridge: `"/api/phases/seal"`. */
const declared = new Set<string>();
for (const src of sources) for (const m of src.matchAll(/["`](\/api\/[a-z0-9/_-]+)["`]/g)) declared.add(m[1]!.replace(/\/$/, ""));

/** What the skill documents, with `<id>` placeholders turned into `:p`. */
const documented = new Set<string>();
for (const m of SKILL.matchAll(/\/api\/[A-Za-z0-9/_<>.-]+/g)) documented.add(m[0].replace(/<[^>]*>/g, ":p").replace(/\/$/, ""));

/** Not for an agent: the operator's screens and settings, and the app's own plumbing. */
const OPERATOR_ONLY: Record<string, string> = {
  "/api/backup": "the operator's backup screen",
  "/api/backup/restore": "the operator's restore, which restarts the bridge",
  "/api/board/prefs": "the board's switches (settings screen)",
  "/api/board/usage": "the quota gauge",
  "/api/board/mcp": "the settings screen's MCP setup card",
  "/api/config": "the app's own config for the client",
  "/api/gallery": "the image gallery screen",
  "/api/gallery/file": "the image gallery screen",
  "/api/node": "another Collie's read, token-gated (bridge/node.ts)",
  "/api/node/environments": "another Collie's read, token-gated (bridge/node.ts)",
  "/api/node/snapshot": "another Collie's read, token-gated (bridge/node.ts)",
  "/api/node/diff": "another Collie's action, token-gated (bridge/node.ts)",
  "/api/node/end": "another Collie's action, token-gated (bridge/node.ts)",
  "/api/node/detach": "another Collie's action, token-gated (bridge/node.ts)",
  "/api/node/keys": "another Collie's action, token-gated (bridge/node.ts)",
  "/api/node/launch": "another Collie's action, token-gated (bridge/node.ts)",
  "/api/node/reply": "another Collie's action, token-gated (bridge/node.ts)",
  "/api/node/pair": "another Collie's pairing, open only during the operator's invitation (ADR 0049)",
  "/api/profile": "the operator's « Mon profil » settings (profile.ts) — refused to an agent pane",
  "/api/exit-criteria": "the operator's ticks on the Project page (ADR 0052 §8) — refused to an agent pane",
  "/api/peers": "the operator's Peers settings screen (ADR 0049) — refused to an agent pane",
  "/api/peers/invite": "the operator's Peers settings screen (ADR 0049) — refused to an agent pane",
  "/api/peers/add": "the operator's Peers settings screen (ADR 0049) — refused to an agent pane",
  "/api/peers/revoke": "the operator's Peers settings screen (ADR 0049) — refused to an agent pane",
  "/api/peers/forget": "the operator's Peers settings screen (ADR 0049) — refused to an agent pane",
  "/api/peers/test": "the operator's Peers settings screen (ADR 0049) — refused to an agent pane",
  "/api/peers/environments": "the operator's Peers settings screen (ADR 0049) — refused to an agent pane",
  "/api/peers/grant": "the operator's Peers settings screen (ADR 0049) — refused to an agent pane",
  "/api/board/agents/restart": "the Agents page's « Agents du board » — closes the lead or the copilot; refused to an agent pane",
  "/api/board/launch-engine": "the card's Start button saying a launch falls back to herdr 0.9",
  "/api/notifications/log": "the bell",
  "/api/notifications/log/read-all": "the bell",
  "/api/notifications/prefs": "notification settings",
  "/api/notifications/snooze": "notification settings",
  "/api/panes/migrate-hc": "the pane page's « Migrer vers herdr-core » — it closes a terminal; refused to an agent pane",
  "/api/project/open": "the Project page's « Nouvel agent » / « Nouveau terminal » — refused to an agent pane",
  "/api/project/quick": "the desktop sidebar's quick access",
  "/api/repos/flow": "the operator's default flow per repo (settings)",
  "/api/repos/gate/suggest": "the operator's gate screen asks the copilot (spends quota on a tap)",
  "/api/repos/hide": "the repo picker's own preference",
  "/api/repos/share": "the operator's gesture sharing a repo's board on git (ADR 0048 §1), refused to a pane",
  "/api/repos/share/resend": "the operator's repair resending this pair's journal (ADR 0048 §3), refused to a pane",
  "/api/subscribe": "web push subscription",
  "/api/tab": "herdr tab creation from the app",
  "/api/update/check": "the app's update banner",
  "/api/update/rollback": "the operator's roll back in Settings, which restarts the bridge — refused to an agent pane",
  "/api/update/apply": "the operator's update button in Settings, which restarts the bridge — refused to an agent pane",
  "/api/workspace": "herdr workspace creation from the app",
};

describe("the collie-board skill and the bridge's routes", () => {
  it("documents nothing the bridge no longer serves", () => {
    const missing: string[] = [];
    for (const d of documented) {
      const [, api, root, ...rest] = d.split("/");
      const base = `/${api}/${root}`;
      const served = isBoardPath(d) || [...declared].some((l) => l === d || d.startsWith(`${l}/`) || l === base);
      // A path's words (`launch`, `seal`, `close`…) must still appear in the bridge, or the route was renamed.
      const words = rest.filter((w) => w && !w.startsWith(":"));
      const present = words.every((w) => new RegExp(`\\b${w}\\b`).test(allSource));
      if (!served || !present) missing.push(d);
    }
    expect(missing).toEqual([]);
  });

  // The first test accepts a route as "served" when ANY bridge file spells it — which is how /api/cost, wired in
  // board-routes.ts but missing from BOARD_PREFIXES, answered the SPA's HTML. What counts here is what server.ts
  // actually lets through to a handler: the board's prefixes, or a path it tests itself.
  it("routes every documented route: isBoardPath, or a guard of server.ts", () => {
    const server = readFileSync(join(import.meta.dir, "server.ts"), "utf8");
    // Families server.ts hands to a handler itself, before the board's (handleAboutRoute, handleHerdRoute).
    const guards = ["/api/about", "/api/health", "/api/herd", ...[...server.matchAll(/pathname(?:\s*===\s*|\.startsWith\(\s*)"(\/api\/[^"]+)"/g)].map((m) => m[1]!)];
    const unrouted = [...documented].filter((d) => !isBoardPath(d) && !guards.some((g) => d === g || d.startsWith(g)));
    expect(unrouted).toEqual([]);
  });

  it("knows every route the bridge declares: documented, or listed as the operator's", () => {
    const unknown = [...declared]
      .filter((l) => ![...documented].some((d) => d === l || d.startsWith(`${l}/`)))
      .filter((l) => !(l in OPERATOR_ONLY))
      .sort();
    expect(unknown).toEqual([]);
  });

  it("does not keep a stale allowlist entry for a route that is now documented or gone", () => {
    const stale = Object.keys(OPERATOR_ONLY).filter((l) => !declared.has(l) || [...documented].some((d) => d === l || d.startsWith(`${l}/`)));
    expect(stale).toEqual([]);
  });

  // A query view is invisible to the path scan above, so the one the bridge serves is pinned by hand.
  it("documents the cards list's summary view", () => {
    expect(allSource).toContain(`v !== "summary"`);
    expect(SKILL).toContain("/api/cards?view=summary");
  });
});
