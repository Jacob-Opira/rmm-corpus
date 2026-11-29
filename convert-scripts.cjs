#!/usr/bin/env node
/**
 * Extract dialogue transcript zips and generate Markdown files
 * for the RMM Corpus scripts section.
 *
 * Usage:
 *   node convert-scripts.cjs /path/to/zips src/content/scripts
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const zipsDir = process.argv[2] || ".";
const outDir = process.argv[3] || "./src/content/scripts";

const showMap = {
  "Dharma & Greg (1997)": "dharma-and-greg",
  "Mike & Molly (2010)": "mike-and-molly",
  "Mom (2013)": "mom",
  "The Big Bang Theory (2007)": "the-big-bang-theory",
  "Two and a Half Men (2003)": "two-and-a-half-men",
};

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function parseFilename(filename) {
  // Example: "The Big Bang Theory (2007) - S01E04 - Dialogue Transcript.txt"
  const match = filename.match(/^(.*?)\s*\((\d{4})\)\s*-\s*S(\d+)E(\d+)/i);
  if (!match) return null;
  return {
    show: match[1].trim(),
    year: match[2],
    season: parseInt(match[3], 10),
    episode: parseInt(match[4], 10),
    raw: filename,
  };
}

// TSDB transcripts open with a ==== banner (TITLE / SERIES / EPISODE / TYPE / SOURCE).
// Lift it into front matter so the body is dialogue only.
function splitHeader(text) {
  const m = text.match(/^=+\n([\s\S]*?)\n=+\n\s*/);
  if (!m) return { header: {}, body: text };
  const header = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.*?)\s*$/);
    if (kv) header[kv[1]] = kv[2];
  }
  return { header, body: text.slice(m[0].length) };
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function processZip(zipPath) {
  const base = path.basename(zipPath, ".zip");
  const slug = showMap[base] || slugify(base);
  const showOut = path.join(outDir, slug);
  ensureDir(showOut);

  const tmp = path.join("/tmp", "script-extract-" + Date.now());
  ensureDir(tmp);
  execSync(`unzip -q -o "${zipPath}" -d "${tmp}"`);

  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith("__MACOSX")) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".txt")) {
        files.push(full);
      }
    }
  }
  walk(tmp);

  let count = 0;
  for (const file of files) {
    const meta = parseFilename(path.basename(file));
    if (!meta) continue;

    const { header, body } = splitHeader(fs.readFileSync(file, "utf8").trim());
    const epSlug = `s${String(meta.season).padStart(2, "0")}e${String(meta.episode).padStart(2, "0")}`;
    const extra =
      (header.SOURCE ? `source: "${header.SOURCE.replace(/"/g, '\\"')}"\n` : "") +
      (header.TYPE ? `transcript_type: "${header.TYPE.replace(/"/g, '\\"')}"\n` : "");
    const md = `---
title: "${epSlug.toUpperCase()}"
show: "${meta.show}"
year: ${meta.year}
season: ${meta.season}
episode: ${meta.episode}
${extra}---

${body}
`;
    fs.writeFileSync(path.join(showOut, `${epSlug}.md`), md);
    count++;
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${base}: ${count} episodes → ${showOut}`);
}

ensureDir(outDir);
const zips = fs.readdirSync(zipsDir).filter((f) => f.endsWith(".zip"));
for (const z of zips) {
  processZip(path.join(zipsDir, z));
}
console.log("Done.");
