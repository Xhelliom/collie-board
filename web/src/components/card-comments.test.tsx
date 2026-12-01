import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { publishIdentities } from "@/lib/identities";
import { CardComments, mentionChoices } from "./card-comments";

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
    render(<CardComments cardId="c1" repoPath={null} version={0} />);
    await screen.findByText("on it");
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.querySelector("p")?.textContent)).toEqual(["first", "on it"]);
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
    render(<CardComments cardId="c1" repoPath="/r" version={0} />);
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    await userEvent.type(box, "salut @ev");
    await userEvent.click(screen.getByRole("button", { name: "@Ève Durand" }));
    expect(box.value).toBe("salut @Ève ");
    // Two Bobs: the email, not a first name that names both; me is never proposed.
    expect(mentionChoices("", { me: "me@corp.io", people: Object.keys(names), names }).map((m) => m.handle)).toEqual([
      "bob@corp.io",
      "bobby@corp.io",
      "Ève",
    ]);
    publishIdentities({});
  });
});
