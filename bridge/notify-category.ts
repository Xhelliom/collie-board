// What a bell entry IS, read from its source (status, fact, card column) — never declared by whoever
// raised it. Three, and no more: something is asked of the operator, work landed, or just so you know.

import { asksNothing, type NotifySubject } from "./notify-content.ts";

export type NotifyCategory = "todo" | "shipped" | "info";

export function notifyCategory(a: NotifySubject): NotifyCategory {
  // A card the lead got back asks nothing, but nothing shipped either.
  if (a.fact?.kind === "released") return "info";
  if (!asksNothing(a)) return "todo";
  return a.status === "done" ? "shipped" : "info";
}
