import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KelpieIcon } from "./kelpie";

describe("KelpieIcon", () => {
  it("draws the V2 head: closed outline with jaw, and the eye", () => {
    const { container } = render(<KelpieIcon />);
    const d = [...container.querySelectorAll("path")].map((p) => p.getAttribute("d"));
    expect(d).toEqual([
      "M6.5 21v-3c0-3-2-4-2-7.5L4 3l4.5 4.5H10L13.5 2.5 15 9l5.6 2.8a1.4 1.4 0 0 1 .2 2.4L18 16c-1.5.9-3 .9-4.5 0",
      "M12.5 11.5h.01",
    ]);
  });
});
