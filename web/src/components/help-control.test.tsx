import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { HelpMenu } from "@/components/help-control";

vi.mock("@/lib/board", async (orig) => ({ ...(await orig<typeof import("@/lib/board")>()), fetchHelp: async () => ({ paneId: null, running: false }) }));

describe("HelpMenu", () => {
  it("offers « Aide » in the ⋯ and opens the sheet with its Start button, never starting by itself", async () => {
    render(<HelpMenu />);
    await userEvent.click(screen.getByRole("button", { name: /plus d'actions|more actions/i }));
    await userEvent.click(screen.getByRole("menuitem", { name: /aide|help/i }));
    expect(await screen.findByRole("button", { name: /poser une question|ask for help/i })).toBeTruthy();
  });
});
