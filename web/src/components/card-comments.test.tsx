import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { publishIdentities } from "@/lib/identities";
import { MemoryRouter } from "react-router";
import { CardComments, citations, mentionChoices, mentionedEmail, messageParts } from "./card-comments";
import { ProjectThreadButton } from "./project-thread";

const c = (id: number, text: string, as = "person") => ({ id, ts: id, by: null, as, text, mentions: [] });

describe("CardComments", () => {
  it("shows the thread in order, an agent's marked, and posts at the bottom", async () => {
    let sent: unknown = null;
    server.use(
      http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments: [c(1, "first"), c(2, "on it", "agent")] })),
      http.post("/api/cards/c1/comments", async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ comment: c(3, "thanks") }, { status: 201 });
      }),
    );
    render(<CardComments thread="/api/cards/c1/comments" repoPath={null} version={0} />);
    await screen.findByText("on it");
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.querySelector("p")?.firstChild?.textContent)).toEqual(["first", "on it"]);
    // Mine on the right; the agent's on the left, named, never taken for a colleague.
    expect(items[0]!.dataset.mine).toBe("true");
    expect(items[1]!.dataset.mine).toBeUndefined();
    expect(items[1]!.textContent).toContain("Agent");

    await userEvent.type(screen.getByRole("textbox"), "thanks");
    await userEvent.click(screen.getByRole("button", { name: "Send the comment" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(3));
    expect(sent).toEqual({ text: "thanks" });
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });

  it("proposes the members after an @ and inserts a handle the bridge resolves", async () => {
    server.use(http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments: [] })));
    const names = {
      "me@corp.io": { name: "Stéphane W", initials: "SW", email: "me@corp.io" },
      "bob@corp.io": { name: "Bob Martin", initials: "BM", email: "bob@corp.io" },
      "bobby@corp.io": { name: "Bob Lee", initials: "BL", email: "bobby@corp.io" },
      "eve@corp.io": { name: "Ève Durand", initials: "ED", email: "eve@corp.io" },
    };
    publishIdentities({ "/r": { me: "me@corp.io", people: Object.keys(names), names } });
    render(<CardComments thread="/api/cards/c1/comments" repoPath="/r" version={0} />);
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    await userEvent.type(box, "salut @ev");
    await userEvent.click(screen.getByRole("button", { name: "@Ève Durand" }));
    expect(box.value).toBe("salut @Ève ");
    // Two Bobs: the whole name, not a first name that names both — never an email; me is never proposed.
    expect(mentionChoices("", { me: "me@corp.io", people: Object.keys(names), names }).map((m) => m.handle)).toEqual([
      "BobMartin",
      "BobLee",
      "Ève",
    ]);
    publishIdentities({});
  });

  it("a project's thread: a cited card, by its title or its /card/ link, is a link to it", async () => {
    const url = "/api/project/comments?repo=%2Fr";
    server.use(http.get("/api/project/comments", () => HttpResponse.json({ comments: [c(1, "voir Refonte du fil et https://b.ts.net/card/k2 svp")] })));
    const cards = [
      { id: "k1", title: "Refonte du fil" },
      { id: "k2", title: "Bulle projet" },
    ];
    render(
      <MemoryRouter>
        <CardComments thread={url} repoPath="/r" cards={cards} />
      </MemoryRouter>,
    );
    expect((await screen.findByRole("link", { name: "Refonte du fil" })).getAttribute("href")).toBe("/card/k1");
    expect(screen.getByRole("link", { name: "Bulle projet" }).getAttribute("href")).toBe("/card/k2");
  });

  it("a mention reads as the member's name, an old @email local part included", async () => {
    const names = {
      "me@corp.io": { name: "Stéphane W", initials: "SW", email: "me@corp.io" },
      "281423231+Pipo-fmry@users.noreply.github.com": { name: "Pipo Fm", initials: "PF", email: "281423231+Pipo-fmry@users.noreply.github.com" },
    };
    const ids = { me: "me@corp.io", people: Object.keys(names), names };
    expect(mentionedEmail("281423231+Pipo-fmry", ids)).toBe("281423231+Pipo-fmry@users.noreply.github.com");
    expect(mentionedEmail("nobody", ids)).toBeNull();
    expect(messageParts("vu @Pipo, (@agent) a@b")).toEqual(["vu ", { mention: "Pipo" }, ", (", { mention: "agent" }, ") a@b"]);
    publishIdentities({ "/r": ids });
    server.use(
      http.get("/api/cards/c1/comments", () =>
        HttpResponse.json({ comments: [{ id: 1, ts: 1, by: "me@corp.io", as: "person", text: "salut @281423231+Pipo-fmry", mentions: [] }] }),
      ),
    );
    render(<CardComments thread="/api/cards/c1/comments" repoPath="/r" />);
    expect(await screen.findByText("@Pipo Fm")).toBeTruthy();
    expect(screen.queryByText(/281423231/)).toBeNull();
    publishIdentities({});
  });

  it("a shared repo: my lines say envoyé then partagé, the header the last sync; an unshared one says nothing", async () => {
    const now = Date.now();
    server.use(
      http.get("/api/cards/c1/comments", () =>
        HttpResponse.json({ comments: [c(1, "old"), c(2, "new"), c(3, "theirs", "agent")], sync: { syncedAt: now - 40_000, retrying: false, pending: [2] } }),
      ),
      http.get("/api/cards/c2/comments", () => HttpResponse.json({ comments: [c(1, "local")] })),
    );
    const { unmount } = render(<CardComments thread="/api/cards/c1/comments" repoPath={null} />);
    await screen.findByText("new");
    expect(screen.getByTestId("thread-sync").textContent).toMatch(/40 s/);
    const [old, fresh, theirs] = screen.getAllByRole("listitem");
    expect(old!.textContent).toMatch(/shared|partagé/);
    expect(fresh!.textContent).toMatch(/sent|envoyé/);
    expect(theirs!.textContent).not.toMatch(/shared|partagé|sent|envoyé/);
    unmount();
    render(<CardComments thread="/api/cards/c2/comments" repoPath={null} />);
    await screen.findByText("local");
    expect(screen.queryByTestId("thread-sync")).toBeNull();
    expect(screen.getByRole("listitem").textContent).not.toMatch(/shared|partagé|sent|envoyé/);
  });

  it("citations: an unknown /card/ id still links, a short title does not", () => {
    expect(citations("cf /card/zz et le fil", [{ id: "a", title: "fil" }])).toEqual(["cf ", { id: "zz", label: "/card/zz" }, " et le fil"]);
  });

  it("the header's bubble opens the project's thread over the view", async () => {
    server.use(
      http.get("/api/project/comments", ({ request }) =>
        HttpResponse.json({ comments: new URL(request.url).searchParams.get("repo") === "/r" ? [c(1, "hello team")] : [] }),
      ),
      http.get("/api/cards", () => HttpResponse.json({ cards: [], counts: {} })),
    );
    render(
      <MemoryRouter>
        <ProjectThreadButton repo="/r" />
      </MemoryRouter>,
    );
    expect(screen.queryByText("hello team")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Project discussion" }));
    await screen.findByText("hello team");
  });
});
