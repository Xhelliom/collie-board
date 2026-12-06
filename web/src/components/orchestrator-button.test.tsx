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
    // Its face is the kelpie's head as a round avatar — greyed while stopped — and no longer the robot.
    const face = btn.querySelector("img");
    expect(face).toHaveAttribute("src", "/herdwise-mascot-head.svg");
    expect(face).toHaveClass("rounded-full", "grayscale");
    expect(btn.querySelector("[data-orch-ring]")).toBeNull();
    expect(btn.querySelector("svg.lucide-bot")).toBeNull();
    await userEvent.click(btn);
    expect(await screen.findByRole("button", { name: "Start the orchestrator" })).toBeInTheDocument();
  });

  it("turns a blue ring round the avatar while it works", async () => {
    server.use(
      http.get("*/api/orchestrator", () => HttpResponse.json({ paneId: "w1:p2", running: true, working: true })),
    );
    mount();
    await screen.findByTitle("Orchestrator — Working");
    const btn = screen.getByRole("button", { name: "Open the orchestrator chat" });
    expect(btn).toHaveAttribute("data-orch", "working");
    expect(btn.querySelector("img")).not.toHaveClass("grayscale", "animate-pulse", "motion-safe:animate-pulse");
    const ring = btn.querySelector("[data-orch-ring]");
    expect(ring).toHaveClass("animate-spin", "motion-reduce:animate-none", "motion-reduce:border-signal-working");
    expect(btn.querySelector("[role=status], [data-status]")).toBeNull();
    expect(btn).toHaveTextContent("Working");
  });
});
