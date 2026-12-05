import { render } from "@testing-library/react";

import { AnsiOutput } from "./ansi-output";

// The XSS boundary: pane bytes are only ever React text nodes; the ANSI parse yields styles only.
const ESC = "\x1b";
const HOSTILE = [
  "<img src=x onerror=alert(1)>",
  "<script>alert(1)</script>",
  '<a href="javascript:alert(1)">x</a>',
  '</span></pre><iframe srcdoc="<b>x</b>"></iframe>',
  "<svg onload=alert(1)>&lt;b&gt;",
].join("\n");

/** Everything the mirror put in the DOM is a <pre> of <span>s carrying nothing but a style/class. */
function expectOnlySpans(container: HTMLElement) {
  const pre = container.querySelector("pre")!;
  expect(container.children).toHaveLength(1);
  for (const el of pre.querySelectorAll("*")) {
    expect(el.tagName).toBe("SPAN");
    for (const name of el.getAttributeNames()) expect(["style", "class", "data-find-match"]).toContain(name);
  }
}

const STYLE_PROPS = ["color", "background-color", "font-weight", "font-style", "opacity", "text-decoration"];

describe("AnsiOutput — the XSS boundary", () => {
  it("renders injected HTML as text and creates no element", () => {
    const { container } = render(<AnsiOutput text={HOSTILE} />);
    expectOnlySpans(container);
    expect(container.textContent).toBe(HOSTILE);
  });

  it("stays text when colored and when find splits it", () => {
    const { container } = render(
      <AnsiOutput text={`${ESC}[31m${HOSTILE}${ESC}[0m`} query="alert" currentMatch={0} />,
    );
    expect(container.querySelectorAll("[data-find-match]").length).toBeGreaterThan(0);
    expectOnlySpans(container);
    expect(container.textContent).toBe(HOSTILE);
  });

  it("turns ANSI sequences into colors and weights only", () => {
    const text = [
      `${ESC}[1;31mbold red${ESC}[0m`,
      `${ESC}[38;5;120;48;2;1;2;3mpalette${ESC}[0m`,
      `${ESC}[2;3;4;7;9mmodes${ESC}[0m`,
      `${ESC}]8;;javascript:alert(1)${ESC}\\link${ESC}]8;;${ESC}\\`,
      `${ESC}[2J${ESC}[10;10H${ESC}[?25lmoved`,
    ].join("\n");
    const { container } = render(<AnsiOutput text={text} />);
    expectOnlySpans(container);
    expect(container.textContent).toBe("bold red\npalette\nmodes\nlink\nmoved");

    const spans = [...container.querySelectorAll<HTMLElement>("pre span")];
    for (const span of spans) for (const prop of Array.from(span.style)) {
      expect(STYLE_PROPS.some((p) => prop.startsWith(p))).toBe(true);
    }
    const bold = spans.find((s) => s.textContent === "bold red")!;
    expect(bold.style.fontWeight).toBe("600");
    expect(bold.style.color).toBe("rgb(205, 49, 49)");
  });

  it.each([
    ["a truncated CSI", `ok ${ESC}[31`, "ok "],
    ["a lone ESC at the end", `ok ${ESC}`, "ok "],
    ["an unterminated OSC", `ok ${ESC}]0;title never closed`, "ok "],
    ["an unknown escape", `ok ${ESC}Zdone`, "ok done"],
    ["out-of-range color codes", `${ESC}[38;5;999;48;2;999m ok${ESC}[0m`, " ok"],
    ["CSS in the parameters", `${ESC}[38;2;url(x)mok`, "rl(x)mok"],
  ])("survives %s", (_name, text, shown) => {
    const { container } = render(<AnsiOutput text={text} />);
    expectOnlySpans(container);
    expect(container.textContent).toBe(shown);
  });
});
