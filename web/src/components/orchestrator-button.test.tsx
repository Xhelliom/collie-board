import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setPreference } from "@/i18n";
import { server } from "@/test/setup";
import { OrchestratorButton } from "./orchestrator-button";

function mount() {
  const router = createMemoryRouter([{ path: "/", element: <OrchestratorButton repo="/r/app" /> }]);
  render(<RouterProvider router={router} />);
}

beforeEach(() => setPreference("en"));
afterEach(() => setPreference("en"));

describe("OrchestratorButton (outside Project)", () => {
  it("reads its state, greys a stopped orchestrator, and offers to start it in a sheet", async () => {
    server.use(http.get("*/api/orchestrator", () => HttpResponse.json({ paneId: null, running: false, working: false })));
    mount();
    const btn = await screen.findByRole("button", { name: "Open the orchestrator chat" });
    await screen.findByTitle("Orchestrator — stopped");
    expect(btn).toHaveAttribute("data-orch", "stopped");
    await userEvent.click(btn);
    expect(await screen.findByRole("button", { name: "Start the orchestrator" })).toBeInTheDocument();
  });

  it("animates while it works", async () => {
    server.use(
      http.get("*/api/orchestrator", () => HttpResponse.json({ paneId: "w1:p2", running: true, working: true })),
    );
    mount();
    await screen.findByTitle("Orchestrator — Working");
    expect(screen.getByRole("button", { name: "Open the orchestrator chat" })).toHaveAttribute("data-orch", "working");
  });
});
