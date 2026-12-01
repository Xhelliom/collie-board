import { assignedToMe, mainEmail } from "./identities";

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
