import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { render, screen } from "@testing-library/react";

import { HerdwiseMark } from "./herdwise-mark";

const css = readFileSync(resolve(__dirname, "../index.css"), "utf8");
const html = readFileSync(resolve(__dirname, "../../index.html"), "utf8");

describe("HerdwiseMark", () => {
  it("is decorative by default, an image once labelled", () => {
    const { container, rerender } = render(<HerdwiseMark />);
    const el = container.querySelector("span.herd-mark");
    expect(el).toHaveAttribute("aria-hidden", "true");
    expect(el).not.toHaveClass("herd-mark--small");
    expect(screen.queryByRole("img")).toBeNull();

    rerender(<HerdwiseMark label="Loading" size="4rem" className="mr-2" />);
    const img = screen.getByRole("img", { name: "Loading" });
    expect(img).toHaveStyle({ width: "4rem", height: "4rem" });
    expect(img).toHaveClass("mr-2");
  });

  it("switches to the strip drawn for the nav badge when small", () => {
    const { container } = render(<HerdwiseMark size="22px" small />);
    expect(container.querySelector(".herd-mark")).toHaveClass("herd-mark--small");
    expect(css).toMatch(/\.herd-mark--small\s*\{\s*background-image: url\("\/kelpie-gallop-small\.png"\)/);
  });

  it("gallops over the six-frame strip in CSS steps, in the app and in the first-paint splash", () => {
    for (const src of [css, html]) {
      expect(src).toMatch(/url\("\/kelpie-gallop\.png"\)/);
      expect(src).toMatch(/animation: herd-mark-gallop [\d.]+s steps\(6\) infinite/);
    }
    expect(html).toMatch(/<span class="herd-mark"/);
  });

  it("holds still under prefers-reduced-motion, in the app and in the first-paint splash", () => {
    const still = /prefers-reduced-motion: reduce\)\s*\{\s*\.herd-mark\s*\{\s*animation: none/;
    expect(css).toMatch(still);
    expect(html).toMatch(still);
  });

  it("leaves no old loader behind", () => {
    expect(existsSync(resolve(__dirname, "dog-gallop.tsx"))).toBe(false);
    expect(existsSync(resolve(__dirname, "../../public/dog-gallop.png"))).toBe(false);
    expect(html).not.toMatch(/dog-gallop/);
  });
});
