import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { CardComments } from "./card-comments";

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
});
