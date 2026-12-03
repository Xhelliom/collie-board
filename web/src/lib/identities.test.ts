import type { CardView } from "./board";
import { assignedToMe, cardPerson, mainEmail, matchesWho, personName } from "./identities";

// ADR 0064: this pair's own email may be an alias of a `.collie/people.toml` person.
describe("identities — an alias is the same person", () => {
  const ids = {
    "/r/s": {
      me: "me@home",
      people: ["me@corp"],
      names: { "me@home": { name: "Me", initials: "ME", email: "me@corp" }, "me@corp": { name: "Me", initials: "ME", email: "me@corp" } },
    },
  };
  it("mainEmail folds an alias, leaves an unknown email alone", () => {
    expect(mainEmail("me@home", ids["/r/s"])).toBe("me@corp");
    expect(mainEmail("x@y", ids["/r/s"])).toBe("x@y");
  });
  it("« à moi » holds a card assigned to my main email or my alias", () => {
    expect(assignedToMe({ repoPath: "/r/s", assignee: "me@corp" }, ids)).toBe(true);
    expect(assignedToMe({ repoPath: "/r/s", assignee: "me@home" }, ids)).toBe(true);
    expect(assignedToMe({ repoPath: "/r/s", assignee: "bob@corp" }, ids)).toBe(false);
    expect(assignedToMe({ repoPath: "/r/s", assignee: null }, ids)).toBe(false);
  });
});

describe("identities — whose a card is", () => {
  const ids = {
    "/r/s": {
      me: "me@corp",
      people: ["me@corp", "bob@corp"],
      names: { "bob@home": { name: "Bob", initials: "BO", email: "bob@corp" } },
    },
  };
  const card = (c: Partial<CardView>) => ({ repoPath: "/r/s", assignee: null, createdBy: null, claim: null, ...c });
  it("where it runs beats the assignee, which beats the author; an alias folds", () => {
    expect(cardPerson(card({ createdBy: "me@corp", assignee: "bob@home" }), ids["/r/s"])).toBe("bob@corp");
    expect(cardPerson(card({ assignee: "me@corp", claim: { pair: "p", by: "bob@corp", at: 1 } }), ids["/r/s"])).toBe("bob@corp");
    expect(cardPerson(card({}), ids["/r/s"])).toBe(null);
  });
  it("`who=<email>` keeps that person's cards, and nothing on an unshared repo", () => {
    expect(matchesWho(card({ createdBy: "bob@home" }), "bob@corp", ids)).toBe(true);
    expect(matchesWho(card({ createdBy: "me@corp" }), "bob@corp", ids)).toBe(false);
    expect(matchesWho({ ...card({ createdBy: "bob@corp" }), repoPath: "/x" }, "bob@corp", ids)).toBe(false);
    expect(matchesWho(card({}), null, ids)).toBe(true);
  });
});

describe("personName", () => {
  it("is the member's name, this pair included, else the local part — GitHub's masked number dropped", () => {
    const names = { "me@corp.io": { name: "Stéphane Wetterwald", initials: "SW", email: "me@corp.io" } };
    expect(personName("me@corp.io", { names })).toBe("Stéphane Wetterwald");
    expect(personName("12345+alice@users.noreply.github.com")).toBe("alice");
    expect(personName("12+bob@corp.io")).toBe("12+bob");
  });
});
