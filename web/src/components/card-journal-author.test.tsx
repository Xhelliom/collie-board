import { render } from "@testing-library/react";

import { CardJournal } from "./card-journal";
import { publishIdentities } from "@/lib/identities";
import type { BoardEvent } from "@/lib/board";

const REPO = "/r";
const line = (payload: Record<string, unknown>, repo: string) => {
  const e = { id: 1, ts: 1, type: "card.edited", payload: { reason: "edit", replaced: { title: "a" }, ...payload } } as unknown as BoardEvent;
  const view = render(<CardJournal events={[e]} repo={repo} onRestore={async () => {}} />);
  const text = view.container.textContent ?? "";
  view.unmount();
  return text;
};

afterEach(() => publishIdentities(undefined));

it("signs an edit on a shared repo, and never calls its author « You »", () => {
  publishIdentities({ [REPO]: { me: "me@corp.io", people: [], names: { "pipo@corp.io": { name: "Pipo", initials: "PI", email: "pipo@corp.io" } } } });
  expect(line({ author: { as: "person", by: "pipo@corp.io" } }, REPO)).toContain("Pipo edited the title");
  expect(line({ author: { as: "agent" } }, REPO)).toContain("Agent edited the title");
  expect(line({ author: { as: "orchestrator" } }, REPO)).toContain("Orchestrator edited the title");
  expect(line({}, REPO)).toContain("Edited: the title");
  expect(line({}, REPO)).not.toContain("You");
});

it("keeps « You » on an unshared repo for a person's edit only", () => {
  expect(line({}, "/own")).toContain("You edited the title");
  expect(line({ reason: "revert" }, "/own")).toContain("You edited the title");
  expect(line({ author: { as: "agent" } }, "/own")).toContain("Agent edited the title");
  expect(line({ reason: "folded into the lot" }, "/own")).toContain("Board edited the title");
  expect(line({ reason: "copilot" }, "/own")).toContain("The copilot rewrote the title");
});
