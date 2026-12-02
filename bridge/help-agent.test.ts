import { describe, expect, it } from "bun:test";

import { findHelp, helpPrompt, HelpIdleStopper, HELP_IDLE_MS, HELP_LABEL } from "./help-agent.ts";
import type { EngineSnapshot } from "./state-engine.ts";

const ROOT = "/opt/collie";
const snap = (status: string, over: Partial<EngineSnapshot> = {}, label = HELP_LABEL): EngineSnapshot =>
  ({ bridge: "connected", agents: [{ paneId: "p1", workspaceLabel: label, cwd: ROOT, status }], shellPanes: [], ...over }) as unknown as EngineSnapshot;

describe("helpPrompt", () => {
  it("sends it to the guide, in French, and forbids the operator's gestures", () => {
    const p = helpPrompt(ROOT);
    expect(p).toContain("/opt/collie/docs/usage/guide");
    expect(p).toContain("JAMAIS un geste réservé");
    expect(p).toContain("aucun fichier");
  });
});

describe("findHelp", () => {
  it("finds it by label and install folder only", () => {
    expect(findHelp(snap("idle"), ROOT)).toBe("p1");
    expect(findHelp(snap("idle", {}, "autre"), ROOT)).toBeNull();
    expect(findHelp(snap("idle"), "/ailleurs")).toBeNull();
  });
});

describe("HelpIdleStopper", () => {
  const make = () => {
    let now = 1_000;
    const closed: string[] = [];
    const s = new HelpIdleStopper({ closePane: async (id: string) => void closed.push(id) }, () => now, HELP_IDLE_MS, ROOT);
    return { s, closed, at: (t: number) => (now = t) };
  };
  it("closes it after 30 min without an exchange", async () => {
    const { s, closed, at } = make();
    await s.update(snap("idle"));
    at(1_000 + HELP_IDLE_MS - 1);
    await s.update(snap("idle"));
    expect(closed).toEqual([]);
    at(1_000 + HELP_IDLE_MS);
    await s.update(snap("idle"));
    expect(closed).toEqual(["p1"]);
  });
  it("an exchange (working) restarts the clock", async () => {
    const { s, closed, at } = make();
    await s.update(snap("idle"));
    at(1_000 + HELP_IDLE_MS - 1);
    await s.update(snap("working"));
    at(1_000 + HELP_IDLE_MS + 5);
    await s.update(snap("idle"));
    expect(closed).toEqual([]);
  });
  it("ignores a disconnected snapshot", async () => {
    const { s, closed, at } = make();
    await s.update(snap("idle"));
    at(1_000 + 2 * HELP_IDLE_MS);
    await s.update(snap("idle", { bridge: "disconnected" }));
    expect(closed).toEqual([]);
  });
});
