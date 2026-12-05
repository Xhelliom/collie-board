import { describe, expect, test } from "bun:test";

import { scrubHtml } from "./scrub.ts";

describe("scrubHtml — block tags go with their subtree", () => {
  for (const tag of ["script", "iframe", "object", "embed", "frame", "frameset", "noscript", "noembed"]) {
    test(`<${tag}>…</${tag}> is dropped`, () => {
      expect(scrubHtml(`a<${tag.toUpperCase()} data-x="1">evil</${tag} >b`)).toBe(
        // embed and frame are void: no subtree, so what follows the tag is ordinary content.
        tag === "embed" || tag === "frame" ? "aevilb" : "ab",
      );
    });
  }

  test("a void <embed> or <frame> does not swallow the rest of the page", () => {
    expect(scrubHtml('<p>a</p><embed src="x"><p>b</p><frame src=y><p>c</p>')).toBe("<p>a</p><p>b</p><p>c</p>");
  });

  test("a block that never closes drops to the end", () => {
    expect(scrubHtml("<p>keep</p><script>never closed <p>x</p>")).toBe("<p>keep</p>");
  });

  test("a script in the middle of a long document: the rest is untouched", () => {
    const half = "<p>line of an ordinary report</p>\n".repeat(2_000);
    expect(scrubHtml(`${half}<script>if (a > b) steal()</script>${half}`)).toBe(half + half);
  });
});

describe("scrubHtml — handlers and stylesheets", () => {
  test.each([
    ['<b onclick="x()" data-x="1">', '<b data-x="1">'],
    ["<img src=x ONERROR=alert(1)>", "<img src=x>"],
    ["<img src=x onload = 'a()'>", "<img src=x>"],
    ['<img src="x"onerror=alert(1)>', '<img src="x">'],
    ["<svg/onload=alert(1)>", "<svg>"],
    ["</p onclick=x()>", "</p>"],
  ])("%s loses its handler", (dirty, clean) => {
    expect(scrubHtml(dirty)).toBe(clean);
  });

  test("an external stylesheet link is dropped, another link stays", () => {
    expect(scrubHtml('<link rel="stylesheet" href="//e/x.css"><link REL=\'alternate stylesheet\' href=y>')).toBe("");
    expect(scrubHtml('<link rel="icon" href="x.png">')).toBe('<link rel="icon" href="x.png">');
  });
});

describe("scrubHtml — what a browser would read as a script is not hidden from the scrubber", () => {
  test.each([
    ['<p x=a"b><script>alert(1)</script>', '<p x=a"b>'],
    ["<p don't><script>alert(1)</script>", "<p don't>"],
    ["<!--><script>alert(1)</script>-->", "<!-->-->"],
    ["<!--x--!><script>alert(1)</script>-->", "<!--x--!>-->"],
    ['<-a t="<script>alert(1)</script>">', '<-a t="">'],
  ])("%s", (dirty, clean) => {
    expect(scrubHtml(dirty)).toBe(clean);
  });
});

describe("scrubHtml — harmless HTML is left byte for byte", () => {
  test("a whole document", () => {
    const page = [
      "<!DOCTYPE html>",
      '<html lang="fr"><head><style>p > a { color: red }</style><!-- note --></head>',
      '<body><a title="x > y, onclick=1" href="/onboarding?on=1">1 < 2</a><br/><input disabled value=on></body></html>',
    ].join("\n");
    expect(scrubHtml(page)).toBe(page);
  });
});
