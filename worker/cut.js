// Cuts raw text blocks (paragraphs) into the working unit: the sentence.
// Kept on the server so every source is cut by the same rule, and so the
// rule can change without touching the browser extension.

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "e.g", "i.e",
  "cf", "fig", "no", "vol", "pp", "p", "ch", "ed", "eds", "inc", "ltd", "co",
  "u.s", "u.k", "ph.d", "a.m", "p.m", "approx", "viz", "al",
]);

// A sentence ends at . ! or ? (plus any closing quotes or brackets), followed
// by whitespace and something that can open a sentence.
const BOUNDARY = /([.!?]+)(["'”’)\]]*)\s+(?=[A-Z0-9"“‘'(\[])/g;

export function cutSentences(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return [];
  const out = [];
  let start = 0;
  let m;
  BOUNDARY.lastIndex = 0;
  while ((m = BOUNDARY.exec(t))) {
    const end = m.index + m[1].length + m[2].length;
    if (m[1] === ".") {
      const before = t.slice(start, m.index);
      const word = (before.match(/([A-Za-z][A-Za-z.]*)$/) || ["", ""])[1].toLowerCase();
      if (ABBREVIATIONS.has(word)) continue;
      // A single capital before the full stop is an initial ("M. Minsky"), except "I".
      if (word.length === 1 && word !== "i" && /(^|[\s(\u2014\u2013-])[A-Z]$/.test(before)) continue;
    }
    out.push(t.slice(start, end).trim());
    start = end;
  }
  const rest = t.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

// An attribution line under a quotation ("—Albert Einstein") belongs to the
// line before it, not on its own.
const ATTRIBUTION = /^(—|–|--)\s?\S/;

// A block is a paragraph of text, or { text, ref } when it carries a reference
// that is not itself to be mined (a subtitle cue's timing, say). Every line cut
// from that block keeps the reference.
export function cutBlocks(blocks) {
  const lines = [];
  let para = 0;
  for (const raw of blocks || []) {
    const isObject = raw && typeof raw === "object";
    const block = String((isObject ? raw.text : raw) || "").replace(/\s+/g, " ").trim();
    const ref = isObject && raw.ref ? String(raw.ref).trim() || null : null;
    if (!block) continue;
    if (!ref && ATTRIBUTION.test(block) && block.length <= 80 && lines.length) {
      lines[lines.length - 1].text += " " + block;
      continue;
    }
    para += 1;
    let pos = 0;
    for (const sentence of cutSentences(block)) {
      pos += 1;
      lines.push({ para, pos, text: sentence, ref });
    }
  }
  return lines;
}
