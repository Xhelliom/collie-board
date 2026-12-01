import { fireEvent, render, screen } from "@testing-library/react";

import type { CardView } from "@/lib/board";
import { PeopleRow } from "./people-row";

const ids = { me: "me@corp", people: ["me@corp", "bob@corp"], names: { "bob@corp": { name: "Bob", initials: "BO", email: "bob@corp" } } };
const card = (status: CardView["status"], c: Partial<CardView>) => ({ id: Math.random().toString(), repoPath: "/r", status, ...c }) as CardView;
const cards = [
  card("working", { createdBy: "bob@corp" }),
  card("review", { assignee: "bob@corp" }),
  card("working", { createdBy: "me@corp" }),
  card("ready", { createdBy: "me@corp" }),
];

describe("PeopleRow", () => {
  it("one pill per person with cards in flight, with the count", () => {
    render(<PeopleRow ids={ids} cards={cards} who={null} onPick={() => {}} />);
    const pills = screen.getAllByRole("button");
    expect(pills.map((b) => b.textContent)).toEqual(["Bob2", "me1"]);
  });
  it("a press filters on that person, a second press lifts it", () => {
    const onPick = vi.fn();
    const { rerender } = render(<PeopleRow ids={ids} cards={cards} who={null} onPick={onPick} />);
    fireEvent.click(screen.getByTitle("bob@corp"));
    expect(onPick).toHaveBeenLastCalledWith("bob@corp");
    rerender(<PeopleRow ids={ids} cards={cards} who="bob@corp" onPick={onPick} />);
    fireEvent.click(screen.getByTitle("bob@corp"));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });
  it("absent on an unshared repo", () => {
    const { container } = render(<PeopleRow ids={undefined} cards={cards} who={null} onPick={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
});
