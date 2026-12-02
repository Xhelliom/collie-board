// The « for the ear » version of an agent reply: what speaking the raw markdown would spell out
// (fences, hashes, paths, urls) is turned into a sentence or dropped. Pure, no network.

export interface SpeechLabels {
  code: string;
  table: string;
}
const FR: SpeechLabels = { code: "(bloc de code)", table: "(tableau)" };

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// A hex run of 7+ with at least one digit and one letter: a commit hash, not « facade ».
const HASH = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi;
const URL_ = /\bhttps?:\/\/[^\s)>\]]+/g;
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu;
const PATH = /(?:~|\.{1,2})?(?:\/[\w.@+-]+){2,}\/?|[\w.@+-]+(?:\/[\w.@+-]+){2,}/g;

const baseName = (p: string) => p.replace(/\/+$/, "").split("/").pop() ?? p;
const clean = (s: string) => s.replace(UUID, "").replace(HASH, "").replace(URL_, "").replace(PATH, baseName);

export function speechText(md: string, labels: SpeechLabels = FR): string {
  const out: string[] = [];
  let fence = false;
  let table = false;
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fence = !fence;
      if (fence) out.push(`${labels.code}.`);
      continue;
    }
    if (fence) continue;
    if (/^\|.*\|?$/.test(line) || /^[-:| ]{3,}$/.test(line) && table) {
      if (!table) out.push(`${labels.table}.`);
      table = true;
      continue;
    }
    table = false;
    if (!line || /^([-*_])\1{2,}$/.test(line)) continue;
    let s = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s?/, "")
      .replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // a link keeps its text
      // Short inline code is read as is; a long one is a path or a command — handled like prose below.
      .replace(/`([^`]*)`/g, (_, c: string) => c)
      .replace(/\*\*|__|~~|(?<![\w])[*_]|[*_](?![\w])/g, "");
    s = clean(s).replace(EMOJI, "").replace(/\s+/g, " ").trim();
    if (!s || !/[\p{L}\p{N}]/u.test(s)) continue;
    out.push(/[.!?:;…]$/.test(s) ? s : `${s}.`);
  }
  return out.join(" ");
}
