import { describe, expect, it } from "bun:test";

import { enableAutoMerge, type GitRunner } from "./git.ts";
import { humanMessage, mergePlanFor, REBASE_OFF_NOTE } from "./merge-plan.ts";

const a = { title: "Historique lisible", spec: "Pourquoi : le détail se perd.\n\n1. Quoi : un commit par carte.\n- Ensuite.\n- Pas celle-ci.", category: "feature" as const };
const b = { title: "fix(lot): base de fusion", spec: null, category: "bug" as const };

describe("humanMessage (ADR 0075)", () => {
  it("a conventional title from the category, and 3 lines of the spec without list marks", () => {
    expect(humanMessage(a)).toEqual({ subject: "feat: Historique lisible", body: "Pourquoi : le détail se perd.\nQuoi : un commit par carte.\nEnsuite." });
  });
  it("keeps a title already conventional, and an empty body without spec", () => {
    expect(humanMessage(b)).toEqual({ subject: "fix(lot): base de fusion", body: "" });
    expect(humanMessage({ title: "Corriger", spec: null, category: "bug" }).subject).toBe("fix: Corriger");
  });
});

describe("mergePlanFor — the merge mode (ADR 0075)", () => {
  it("a lot of several cards merges in rebase when the repo allows it", () => {
    expect(mergePlanFor([a, b], ["squash", "rebase"])).toEqual({ mode: "rebase" });
  });
  it("one card: squash under its human message, whatever the repo allows", () => {
    expect(mergePlanFor([a], ["squash", "rebase"])).toEqual({ mode: "squash", ...humanMessage(a) });
  });
  it("rebase not allowed (or unreadable): squash with a note, never an error", () => {
    for (const allowed of [["squash", "merge"], []] as const) {
      const plan = mergePlanFor([a, b], [...allowed], "Historique");
      expect(plan).toEqual({ mode: "squash", subject: "feat: Historique", body: "- feat: Historique lisible\n- fix(lot): base de fusion", note: REBASE_OFF_NOTE });
    }
  });
});

describe("enableAutoMerge — what gh is given", () => {
  const capture = () => {
    const calls: string[][] = [];
    const gh: GitRunner = async (args) => (calls.push(args), { ok: true, stdout: "", stderr: "" });
    return { calls, gh };
  };
  it("a squash carries its subject and body; a rebase carries none", async () => {
    const { calls, gh } = capture();
    await enableAutoMerge("/r", "board/x", gh, [], "squash", { subject: "feat: x", body: "why" });
    await enableAutoMerge("/r", "board/lot", gh, ["--auto"], "rebase", { subject: "ignored" });
    expect(calls).toEqual([
      ["pr", "merge", "board/x", "--squash", "--subject", "feat: x", "--body", "why"],
      ["pr", "merge", "board/lot", "--auto", "--rebase"],
    ]);
  });
});
