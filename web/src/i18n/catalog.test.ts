// @vitest-environment node
import { describe, expect, it } from "vitest";

import { CATALOG } from "./catalog";
import { board } from "./messages/board";
import { card } from "./messages/card";
import { common } from "./messages/common";
import { languageMessages } from "./messages/language";
import { orchestrator } from "./messages/orchestrator";
import { help } from "./messages/help";
import { project } from "./messages/project";
import { prs } from "./messages/prs";
import { recette } from "./messages/recette";
import { docs } from "./messages/docs";
import { sheets } from "./messages/sheets";
import { templates } from "./messages/templates";
import { flows } from "./messages/flows";
import { home } from "./messages/home";
import { settings } from "./messages/settings";
import { gallery } from "./messages/gallery";
import { history } from "./messages/history";
import { spaces } from "./messages/spaces";
import { pane } from "./messages/pane";
import { shell } from "./messages/shell";
import { peers } from "./messages/peers";
import { people } from "./messages/people";
import { goal } from "./messages/goal";
import { about } from "./messages/about";

const forms = (v: string | { one: string; other: string }) => (typeof v === "string" ? [v] : [v.one, v.other]);
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe("the message catalog", () => {
  it("has no key defined in two areas — the spread would let the last one win silently", () => {
    const all = [common, board, card, project, prs, recette, docs, sheets, orchestrator, help, languageMessages, templates, flows, home, settings, gallery, history, spaces, pane, shell, peers, people, goal, about].flatMap((a) => Object.keys(a));
    expect(all.filter((k, i) => all.indexOf(k) !== i)).toEqual([]);
    expect(Object.keys(CATALOG).length).toBe(all.length);
  });

  it("says everything in both languages, with the same placeholders on both sides", () => {
    for (const [key, entry] of Object.entries(CATALOG)) {
      const en = forms(entry.en);
      const fr = forms(entry.fr);
      expect(en.every((s) => s.trim() !== ""), `${key}: empty en`).toBe(true);
      expect(fr.every((s) => s.trim() !== ""), `${key}: empty fr`).toBe(true);
      // A plural entry in one language is a plural entry in the other — `count` picks the form.
      expect(typeof entry.en, `${key}: plural in one language only`).toBe(typeof entry.fr);
      const tags = (v: string | { one: string; other: string }) => forms(v).map((x) => (x.match(/<\/?[cb]>/g) ?? []).join("")).join("|");
      expect(tags(entry.en), `${key}: <c>/<b> tags differ between en and fr`).toBe(tags(entry.fr));
      const wanted = new Set(en.flatMap(params));
      for (const s of fr) expect(params(s).every((p) => wanted.has(p) || p === "count"), `${key}: fr uses a placeholder en does not (${s})`).toBe(true);
      for (const s of en) expect(params(s).every((p) => new Set(fr.flatMap(params)).has(p) || p === "count"), `${key}: en uses a placeholder fr lacks (${s})`).toBe(true);
    }
  });
});
