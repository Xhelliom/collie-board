// HTML scrubbing for agent-authored pages — the one place agent bytes are interpreted as markup.
//
// Extracted from artifacts.ts so both file roots (the card worktree AND the harness scratchpad)
// scrub with the same rule: the survival rule is "a `script` tag names a script even if it once
// contained prose" — everything in these subtrees is dropped, and everything else is kept but
// neutered. The sandboxed iframe / `sandbox` CSP is the second lock; the scrubber is the first,
// and it is the one that keeps the served bytes clean even outside the iframe.

/** Tags whose whole subtree is discarded — each is a script/foreign-content host. */
const SCRUB_BLOCK_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "frame",
  "frameset",
  "noscript",
  "noembed",
]);

/** Block tags with no close tag: only the tag itself goes, or it would swallow the rest of the page. */
const VOID_BLOCK_TAGS = new Set(["embed", "frame"]);

/**
 * One attribute, as a browser tokenizes it: a quote opens a value only right after `=` — anywhere
 * else it is an ordinary character, and treating it as a quote would hide the tags that follow.
 */
const ATTRIBUTE = /[\s/]*[^\s/>][^\s/>=]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/y;

/** Index just past the first `</tag>` close tag at/after `from`, or -1 when the block never closes. */
function closeTagEnd(html: string, tag: string, from: number): number {
  // `g` is load-bearing: without it lastIndex is ignored and the match can land BEFORE `from`,
  // which would send the scanner's cursor backward — an infinite loop on a second block tag.
  const re = new RegExp(`</${tag}\\s*>`, "gi");
  re.lastIndex = from;
  const m = re.exec(html);
  return m === null ? -1 : m.index + m[0]!.length;
}

/** True when a `<link …>` tag is an external stylesheet (`rel` contains `stylesheet`). */
function isStylesheetLink(tag: string): boolean {
  const m = /\brel\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i.exec(tag);
  if (m === null) return false;
  const rel = m[1]!.replace(/^["']|["']$/g, "").toLowerCase();
  return rel.split(/\s+/).includes("stylesheet");
}

/**
 * Scrub agent-written HTML for safe display. Pure + exported so a fixture can pin the rules.
 *
 * Removed: the whole subtree of `script`/`iframe`/`object`/`embed`/`frame`/`frameset` (and the
 * no-script variants), external `<link rel=stylesheet>` tags, and `on*` attributes on any tag that
 * survives. Kept: the document's own inline `<style>` (its `@import`s can't fetch under sandbox) and
 * everything else, on the assumption that the sandboxed context renders it inert.
 *
 * The scanner is a small tag tokenizer, not a regex over the whole document, because agent HTML is
 * arbitrary: a `>` inside quoted attribute values must not end a tag early, and a `>` inside a
 * script body must not defeat the block drop. Script bodies are never tokenized — they are skipped
 * in one `</script>` search, so `if (a > b)` cannot smuggle anything past.
 */
export function scrubHtml(html: string): string {
  const out: string[] = [];
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out.push(html.slice(i));
      break;
    }
    out.push(html.slice(i, lt));

    // Comments stay whole; the doc keeps its annotations.
    if (html.startsWith("<!--", lt)) {
      // From `lt + 2`: a browser also ends a comment at `<!-->`, and at `--!>`.
      const close = /--!?>/g;
      close.lastIndex = lt + 2;
      const end = close.exec(html) === null ? n : close.lastIndex;
      out.push(html.slice(lt, end));
      i = end;
      continue;
    }

    // Declarations (`<!DOCTYPE …>`) and processing instructions (`<?…>`) stay whole.
    const bang = html[lt + 1];
    if (bang === "!" || bang === "?") {
      const gt = html.indexOf(">", lt + 2);
      if (gt === -1) {
        out.push(html.slice(lt));
        break;
      }
      out.push(html.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }

    // Tag name — letters, digits, `:`, `_`, `-` (namespaces, custom elements). A leading `/`
    // marks a CLOSE tag, which is kept verbatim (a block tag's close is consumed by the skip below,
    // so any `</…>` that reaches here is a normal close).
    let j = lt + 1;
    let closing = false;
    if (html[j] === "/") {
      closing = true;
      j++;
    }
    let name = "";
    while (j < n && /[A-Za-z0-9:_-]/.test(html[j]!)) {
      name += html[j]!;
      j++;
    }
    const lower = name.toLowerCase();
    if (!/^[a-z]/.test(lower)) {
      out.push("<"); // a stray `<` that isn't a tag — literal text
      i = lt + 1;
      continue;
    }

    // Walk the attributes to the tag's `>`, leaving the `on*` handlers out. A `>` inside a quoted
    // value doesn't end the tag early — and a value can't smuggle a tag boundary.
    let tagText = html.slice(lt, j);
    let k = j;
    ATTRIBUTE.lastIndex = k;
    for (let m = ATTRIBUTE.exec(html); m !== null; m = ATTRIBUTE.exec(html)) {
      if (!/^[\s/]*on[a-z]+\s*=/i.test(m[0])) tagText += m[0];
      k = ATTRIBUTE.lastIndex;
    }
    const gt = html.indexOf(">", k);
    const tail = gt === -1 ? html.slice(k) : html.slice(k, gt + 1);
    tagText += tail;
    k = gt === -1 ? n : gt;
    const selfClosing = tagText.endsWith("/>");

    if (SCRUB_BLOCK_TAGS.has(lower)) {
      // Drop the whole element. A self-closing one is just its tag; anything else goes through the
      // first matching close tag — content between is discarded untokenized.
      let next = k + 1;
      if (!selfClosing && !VOID_BLOCK_TAGS.has(lower)) {
        const end = closeTagEnd(html, lower, k + 1);
        next = end === -1 ? n : end;
      }
      // Belt: never let the cursor move backward, whatever a pathological document did to the scan.
      i = next > i ? next : k + 1;
      continue;
    }

    if (closing) {
      out.push(tagText);
      i = k + 1;
      continue;
    }

    if (lower === "link" && isStylesheetLink(tagText)) {
      i = k + 1; // external stylesheets don't load in a sandbox, and their CSP is not ours to trust
      continue;
    }

    out.push(tagText);
    i = k + 1;
  }
  return out.join("");
}
