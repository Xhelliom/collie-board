import { act, render, screen } from "@testing-library/react";

import type { CardView } from "@/lib/board";
import { publishIdentities } from "@/lib/identities";
import { CardPeople, CardPeopleTokens } from "./card-people";

const card = (over: Partial<CardView> = {}) =>
  ({ id: "c1", title: "t", status: "ready", repoPath: "/r/s", createdBy: "alice@x", assignee: "bob@work", ...over }) as CardView;
const hue = (el: HTMLElement) => el.style.getPropertyValue("--person-hue");

describe("person tokens", () => {
  beforeEach(() =>
    act(() =>
      publishIdentities({
        "/r/s": {
          me: "me@x",
          people: ["alice@x", "bob@x"],
          names: {
            "alice@x": { name: "Alice Martin", initials: "AM", email: "alice@x" },
            "bob@x": { name: "Bob", initials: "BO", email: "bob@x" },
            "bob@work": { name: "Bob", initials: "BO", email: "bob@x" },
          },
        },
      }),
    ),
  );
  afterEach(() => act(() => publishIdentities({})));

  it("a shared card's tile shows its creator and its assignee", () => {
    render(<CardPeopleTokens card={card()} />);
    expect(screen.getByRole("img", { name: "Alice Martin" })).toHaveTextContent("AM");
    expect(screen.getByRole("img", { name: "Bob" })).toHaveTextContent("BO");
  });

  it("the same person is the same colour everywhere, alias included", () => {
    render(<CardPeopleTokens card={card()} />);
    const tile = hue(screen.getByRole("img", { name: "Bob" }));
    render(<CardPeople card={card({ createdBy: "bob@x", assignee: null })} />);
    const page = screen.getAllByRole("img", { name: "Bob" });
    expect(tile).not.toBe("");
    expect(page.map(hue)).toEqual([tile, tile]);
    expect(screen.getByText("by Bob")).toBeInTheDocument();
  });

  it("shows nothing on an unshared repo", () => {
    const { container } = render(<CardPeopleTokens card={card({ repoPath: "/r/solo" })} />);
    expect(container).toBeEmptyDOMElement();
  });
});
