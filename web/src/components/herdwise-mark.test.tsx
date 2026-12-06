import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { render, screen } from "@testing-library/react";

import { HerdwiseMark } from "./herdwise-mark";

describe("HerdwiseMark", () => {
  it("is decorative by default, an image once labelled", () => {
    const { container, rerender } = render(<HerdwiseMark />);
    const el = container.querySelector("svg.herd-mark");
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("img")).toBeNull();
    // The parts the CSS animates: the herder's arc and the three of the herd.
    expect(el?.querySelectorAll(".herd-mark__lead")).toHaveLength(1);
    expect(el?.querySelectorAll(".herd-mark__herd circle")).toHaveLength(3);

    rerender(<HerdwiseMark label="Loading" size="4rem" className="mr-2" />);
    const img = screen.getByRole("img", { name: "Loading" });
    expect(img).toHaveAttribute("width", "4rem");
    expect(img).toHaveClass("mr-2");
  });

  it("holds still under prefers-reduced-motion, in the app and in the first-paint splash", () => {
    const still = /prefers-reduced-motion: reduce\)\s*\{\s*\.herd-mark__lead,\s*\.herd-mark__herd circle\s*\{\s*animation: none/;
    expect(readFileSync(resolve(__dirname, "../index.css"), "utf8")).toMatch(still);
    expect(readFileSync(resolve(__dirname, "../../index.html"), "utf8")).toMatch(still);
  });

  it("leaves no dog behind", () => {
    expect(existsSync(resolve(__dirname, "dog-gallop.tsx"))).toBe(false);
    expect(existsSync(resolve(__dirname, "../../public/dog-gallop.png"))).toBe(false);
    expect(readFileSync(resolve(__dirname, "../../index.html"), "utf8")).not.toMatch(/dog-gallop/);
  });
});
