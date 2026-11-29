// Browser test of the mining view and of the pages that existed before it.
// Invented text only.
import puppeteer from "puppeteer-core";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fails++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const post = (path, body, method = "POST") => fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- fixture
let st = await fetch(BASE + "/api/state").then((r) => r.json());
for (const s of st.sources) await post(`/api/sources/${s.id}`, null, "DELETE");
const SRC = { url: "http://example.test/book/index.html", title: "A Test Book", author: "T. Writer" };
await post("/api/ingest", { source: SRC, section: { url: "http://example.test/book/s0.html", number: "0", title: "Opening", ord: 0 },
  blocks: ["Keep it plain, but not plainer.", "—A. Writer", "This page tries to show how lines work. Can a view be built from small parts? We will find out by clicking.", "A second paragraph begins here. It has two lines."] });
await post("/api/ingest", { source: SRC, section: { url: "http://example.test/book/s1.html", number: "1.1", title: "Building blocks", ord: 1 },
  blocks: ["Every block is small. Together the blocks make a wall."] });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

const lines = () => page.$$eval(".mine-line", (ls) => ls.map((l) => ({ id: l.dataset.id, cls: l.className, stamp: l.querySelector(".mine-stamp").textContent, text: l.querySelector(".mine-text").textContent, yields: [...l.querySelectorAll(".mine-yield")].map((y) => y.textContent) })));
const chips = () => page.$$eval(".mine-chip", (cs) => cs.map((c) => c.textContent));
const cur = async () => (await lines()).findIndex((l) => l.cls.includes("is-current"));
const msg = () => page.$eval("#mine-msg", (m) => (m.hidden ? "" : m.textContent));

// ---- mining view
await page.goto(BASE + "/mine/", { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
let ls = await lines();
ok("view: 6 lines of the first section", ls.length === 6, String(ls.length));
ok("view: stamps are para.pos", ls.map((l) => l.stamp).join(" ") === "1.1 2.1 2.2 2.3 3.1 3.2", ls.map((l) => l.stamp).join(" "));
ok("view: cursor on the first Inbox line", (await cur()) === 0);
ok("view: counts", (await chips()).join("|") === "All 6|Inbox 6|Filed 0|Mined 0", (await chips()).join("|"));
ok("view: section picker lists both, with inbox counts", (await page.$$eval("#mine-section option", (o) => o.map((x) => x.textContent))).join("|") === "0 · Opening  (6 inbox)|1.1 · Building blocks  (2 inbox)");
ok("view: address carries source and section", /source=\d+&section=\d+/.test(page.url()), page.url());

// f: file and move on
await page.keyboard.press("f");
await page.waitForFunction(() => document.querySelector(".mine-line").className.includes("is-filed"));
ok("f: line filed, cursor moved to the next", (await cur()) === 1);
ok("f: counts follow", (await chips()).join("|") === "All 6|Inbox 5|Filed 1|Mined 0", (await chips()).join("|"));

// m: mine with a kind chosen by number and a note
await page.keyboard.press("m");
await page.waitForSelector(".mine-composer");
ok("m: label menu shows seven kinds", (await page.$$eval(".mine-kindbtn", (b) => b.length)) === 7);
await page.keyboard.press("1");
ok("1: first kind picked, focus in the note", (await page.$eval(".mine-kindbtn.is-on", (b) => b.dataset.kind)) === "Headline" && (await page.evaluate(() => document.activeElement.id)) === "mine-notefield");
await page.keyboard.type("Could carry a piece.");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelectorAll(".mine-yield").length === 1 && !document.querySelector(".mine-composer"));
ls = await lines();
ok("Enter: yield saved, line mined, menu closed", ls[1].cls.includes("is-mined") && ls[1].yields[0].includes("Headline") && ls[1].yields[0].includes("Could carry a piece."));
ok("mined: cursor stays on the line", (await cur()) === 1);

// a second yield on the same line, with a phrase selected in the text
await page.evaluate(() => {
  const node = document.querySelector(".mine-line.is-current .mine-text").firstChild;
  const range = document.createRange(); range.setStart(node, 5); range.setEnd(node, 14);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
});
await page.keyboard.press("m");
await page.waitForSelector(".mine-composer");
ok("m with a selection: phrase carried over", (await page.$eval("#mine-phrase", (i) => i.value)) === "page trie", await page.$eval("#mine-phrase", (i) => i.value));
await page.keyboard.press("7");
await page.keyboard.type("For another project.");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelectorAll(".mine-yield").length === 2);
ok("two yields on one line", (await lines())[1].yields.length === 2);

// save without a kind is refused; Esc closes
await page.keyboard.press("m");
await page.waitForSelector(".mine-composer");
await page.click(".mine-composer .is-primary");
ok("no kind: refused with a message", (await msg()).includes("Pick a kind"));
await page.keyboard.press("Escape");
ok("Esc: label menu closed", (await page.$(".mine-composer")) === null);

// f on a mined line is refused
await page.keyboard.press("f");
await sleep(150);
ok("f on a mined line: refused", (await msg()).includes("has yields") && (await lines())[1].cls.includes("is-mined"));

// remove a yield
await page.click(".mine-line.is-current .mine-x");
await page.waitForFunction(() => document.querySelectorAll(".mine-yield").length === 1);
ok("x: one yield removed, still mined", (await lines())[1].cls.includes("is-mined"));

// navigation, undo, next inbox
await page.keyboard.press("k");
ok("k: up one", (await cur()) === 0);
await page.keyboard.press("u");
await page.waitForFunction(() => document.querySelector(".mine-line").className.includes("is-inbox"));
ok("u: filed line back to Inbox", (await chips())[1] === "Inbox 5" && (await chips())[2] === "Filed 0");
await page.keyboard.press("f");
await page.waitForFunction(() => document.querySelector(".mine-line").className.includes("is-filed"));
await page.keyboard.press("n");
ok("n: jumps to the next Inbox line", (await cur()) === 2);
await page.keyboard.press("j"); await page.keyboard.press("ArrowDown");
ok("j and arrow: down two", (await cur()) === 4);

// filter chips
await page.click(".chip-filed");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 1);
ok("Filed filter: only the filed line", (await lines())[0].text.startsWith("Keep it plain"));
await page.click(".chip-mined");
await page.waitForFunction(() => document.querySelector(".mine-line")?.className.includes("is-mined"));
ok("Mined filter: only the mined line", (await lines()).length === 1);
await page.click(".chip-all");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 6);

// whole-source scope and search; jump back into a section
await page.select("#mine-scope", "source");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 8);
ls = await lines();
ok("Whole source: 8 lines with section stamps", ls[0].stamp === "0 · 1.1" && ls[7].stamp === "1.1 · 1.2", ls[0].stamp + " / " + ls[7].stamp);
ok("Whole source: counts cover both sections", (await chips())[0] === "All 8");
await page.click(".chip-filed");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 1);
ok("Whole source + Filed: filed lines pulled up from the whole source", (await lines())[0].text.startsWith("Keep it plain"));
await page.click(".chip-all");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 8);
await page.keyboard.press("/");
ok("/: focus in the search box", (await page.evaluate(() => document.activeElement.id)) === "mine-search");
await page.keyboard.type("wall");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 1);
ok("search: one hit in the other section", (await lines())[0].stamp === "1.1 · 1.2");
await page.keyboard.press("Escape");
await page.click(".mine-stamp.is-jump");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 2);
ok("stamp: opens the line in its section", (await cur()) === 1 && (await page.$eval("#mine-section", (s) => s.selectedOptions[0].textContent)).startsWith("1.1"));
ok("stamp: search box cleared, scope back to section", (await page.$eval("#mine-search", (i) => i.value)) === "" && (await page.$eval("#mine-scope", (s) => s.value)) === "section");

// [ and ]
await page.keyboard.press("[");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 6);
ok("[: previous section", true);
await page.keyboard.press("]");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 2);
ok("]: next section", true);

// reload keeps the place
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
ok("reload: same section", (await lines()).length === 2);

// labels panel
// v2.0: one row per label; a new label is added as a row
await page.click(".mine-tools .mine-link:nth-child(2)");
await page.waitForSelector(".mine-panel .mine-labelrow input");
ok("labels: one row per label, cursor in the first", (await page.$$eval(".mine-panel .mine-labelrow input", (i) => i.length)) === 7 && (await page.evaluate(() => document.activeElement.getAttribute("aria-label"))) === "Label 1");
await page.evaluate(() => [...document.querySelectorAll(".mine-panel .mine-link")].find((b) => b.textContent.includes("Add a label")).click());
await page.keyboard.type("Used in");
await page.click(".mine-panel .is-primary");
await page.waitForFunction(() => document.querySelector("#mine-msg").textContent.includes("saved"));
await page.keyboard.press("m");
await page.waitForSelector(".mine-composer");
ok("labels: new kind appears in the menu", (await page.$$eval(".mine-kindbtn", (b) => b.map((x) => x.dataset.kind))).includes("Used in"));
await page.keyboard.press("Escape");

// keys panel
await page.click(".mine-tools .mine-link:nth-child(3)");
ok("keys: panel lists the keys", (await page.$$eval(".mine-keys tr", (r) => r.length)) === 15);
await page.keyboard.press("Escape");

// add text (stopgap way in)
await page.click(".mine-tools .mine-link:nth-child(1)");
await page.waitForSelector(".mine-panel form");
ok("add: opens into this source, says which, cursor in the text", (await page.$eval(".mine-panel .mine-hint", (p) => p.textContent)).startsWith("Goes into A Test Book — T. Writer") && (await page.evaluate(() => document.activeElement && document.activeElement.name)) === "text");
ok("add: no source fields to overwrite in this mode", (await page.$$(".mine-panel [name=source_title]")).length === 0);
await page.type('.mine-panel [name="number"]', "1.2");
await page.type('.mine-panel [name="section_title"]', "Pasted section");
await page.type('.mine-panel [name="section_url"]', "http://example.test/book/s2.html");
await page.$eval('.mine-panel [name="text"]', (t) => { t.value = "Heading\nA quoted saying, kept whole.\n—A. Writer\nFirst paragraph starts here. It has two sentences.\n\nThis second paragraph was copied from a file that breaks its lines at a fixed\nwidth, so this line continues the one above. Then it ends."; });
await page.click(".mine-panel .is-primary");
await page.waitForFunction(() => document.querySelector("#mine-msg").textContent.includes("Loaded 6 lines"));
ls = await lines();
ok("add: heading, quotation with attribution, paragraphs and a wrapped paragraph cut correctly",
  ls.map((l) => `${l.stamp}|${l.text}`).join("\n") === [
    "1.1|Heading",
    "2.1|A quoted saying, kept whole. —A. Writer",
    "3.1|First paragraph starts here.",
    "3.2|It has two sentences.",
    "4.1|This second paragraph was copied from a file that breaks its lines at a fixed width, so this line continues the one above.",
    "4.2|Then it ends."].join("\n"), JSON.stringify(ls.map((l) => [l.stamp, l.text])));
ok("add: third section in the picker", (await page.$$eval("#mine-section option", (o) => o.length)) === 3);

// remove section, two steps
await page.click("#mine-remove .mine-link");
ok("remove: asks first", (await page.$eval("#mine-remove", (b) => b.textContent)).includes("Remove “Pasted section”"));
await page.click("#mine-remove .is-danger");
await page.waitForFunction(() => document.querySelectorAll("#mine-section option").length === 2);
ok("remove: section gone, others intact", (await chips()).length === 4);

// add text with only the text filled in
const paste = async (body) => {
  await page.click(".mine-tools .mine-link:nth-child(1)");
  await page.waitForSelector(".mine-panel form");
  await page.$eval('.mine-panel [name="text"]', (t, v) => { t.value = v; }, body);
  await page.click(".mine-panel .is-primary");
  await page.waitForFunction(() => document.querySelector("#mine-msg").textContent.includes("Loaded"));
};
await paste("Only text this time. Nothing else filled in.");
ok("add, text only: lands in the open source as a third section", (await page.$$eval("#mine-section option", (o) => o.length)) === 3);
ok("add, text only: section titled by its first line", (await page.$$eval("#mine-section option", (o) => o.map((x) => x.textContent))).some((t) => t.startsWith("Only text this time. Nothing else filled in.")));
await paste("Only text this time. Nothing else filled in.");
ok("add, text only: the same paste twice is one section", (await page.$$eval("#mine-section option", (o) => o.length)) === 3);
await paste("A different paste. Also text only.");
ok("add, text only: a different paste is a new section", (await page.$$eval("#mine-section option", (o) => o.length)) === 4);
await page.click(".mine-tools .mine-link:nth-child(1)");
await page.waitForSelector(".mine-panel form");
await page.click(".mine-panel .is-primary");
await page.waitForFunction(() => document.querySelector("#mine-msg").textContent.includes("Paste some text first"));
ok("add, nothing filled in: no browser block, a plain note, nothing loaded", (await page.$$eval("#mine-section option", (o) => o.length)) === 4);
await page.click(".mine-panel .mine-composer-foot .mine-btn:not(.is-primary)");
ok("footer: shows the version", /^RMM Corpus v\d+\.\d+$/.test(await page.$eval(".site-foot", (f) => f.textContent)));
// subtitles: timings stay with the lines, cue numbers go
await paste("1\n00:00:00,000 --> 00:00:04,500\nFirst spoken line. Second spoken line.\n\n2\n00:00:04,500 --> 00:00:08,500\nThird spoken line.\n");
ls = await lines();
ok("subtitles: only the spoken lines become lines", ls.map((l) => l.text).join("|") === "First spoken line.|Second spoken line.|Third spoken line.", JSON.stringify(ls.map((l) => l.text)));
ok("subtitles: each cue's timing is kept under its first line", (await page.$$eval(".mine-ref", (r) => r.map((x) => x.textContent))).join("|") === "00:00:00,000 → 00:00:04,500|00:00:04,500 → 00:00:08,500");

// new source: empty fields, cursor in the title, the open source untouched
const sourcesBefore = (await fetch(BASE + "/api/state").then((r) => r.json())).sources.length;
await page.click(".mine-tools .mine-link:nth-child(1)");
await page.waitForSelector(".mine-panel form");
await page.click(".mine-switch .mine-btn:nth-child(2)");
ok("new source: fields start empty", (await page.$eval('.mine-panel [name="source_title"]', (i) => i.value)) === "" && (await page.$eval('.mine-panel [name="source_url"]', (i) => i.value)) === "");
ok("new source: cursor already in the title", (await page.evaluate(() => document.activeElement && document.activeElement.name)) === "source_title");
await page.keyboard.type("A Second Thing");
await page.$eval('.mine-panel [name="text"]', (t) => { t.value = "Something else entirely. With two lines."; });
await page.click(".mine-panel .is-primary");
await page.waitForFunction(() => document.querySelector("#mine-msg").textContent.includes("Loaded"));
let after = (await fetch(BASE + "/api/state").then((r) => r.json())).sources;
ok("new source: a separate source, the open one untouched", after.length === sourcesBefore + 1 && after.some((x) => x.title === "A Second Thing"));
// the same title again without an address is still its own source, never merged
await page.click(".mine-tools .mine-link:nth-child(1)");
await page.waitForSelector(".mine-panel form");
ok("new source: the choice is remembered", (await page.$eval(".mine-switch .mine-btn:nth-child(2)", (b) => b.getAttribute("aria-pressed"))) === "true");
await page.keyboard.type("A Second Thing");
await page.$eval('.mine-panel [name="text"]', (t) => { t.value = "A different text. Same title."; });
await page.click(".mine-panel .is-primary");
await page.waitForFunction((n) => true, {}, 0);
await sleep(800);
after = (await fetch(BASE + "/api/state").then((r) => r.json())).sources;
ok("new source: same title, no address: still kept apart", after.filter((x) => x.title === "A Second Thing").length === 2);
for (const x of after) if (x.title === "A Second Thing") await post(`/api/sources/${x.id}`, null, "DELETE");
await page.goto(BASE + "/mine/", { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
await page.click(".mine-tools .mine-link:nth-child(1)");
await page.waitForSelector(".mine-panel form");
await page.click(".mine-switch .mine-btn:nth-child(1)");
await page.click(".mine-panel .mine-composer-foot .mine-btn:not(.is-primary)");

{
  const sid = (await fetch(BASE + "/api/state").then((r) => r.json())).sources[0].id;
  const secs = await fetch(BASE + `/api/sources/${sid}/sections`).then((r) => r.json());
  const list = Array.isArray(secs) ? secs : secs.sections;
  for (const x of list) if (!["Opening", "Building blocks"].includes(x.title)) await post(`/api/sections/${x.id}`, null, "DELETE");
}


await page.goto(BASE + "/mine/", { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mining-view.png` });

// home: Add text is one click away, straight into a new source with the cursor in the title
await page.goto(BASE + "/", { waitUntil: "networkidle0" });
await page.waitForSelector("#mine-home:not([hidden]) .mine-home-add");
await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.click(".mine-home-add")]);
await page.waitForSelector(".mine-panel form");
ok("home Add text: form open in New source", (await page.$eval(".mine-switch .mine-btn:nth-child(2)", (b) => b.getAttribute("aria-pressed"))) === "true");
ok("home Add text: cursor in the title", (await page.evaluate(() => document.activeElement && document.activeElement.name)) === "source_title");
await page.goto(BASE + "/mine/", { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");

// ---- narrow screen
await page.setViewport({ width: 390, height: 800 });
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
ok("narrow: no sideways overflow", await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mining-view-narrow.png` });
await page.setViewport({ width: 1280, height: 900 });

// ---- home block
await page.goto(BASE + "/", { waitUntil: "networkidle0" });
await page.waitForSelector("#mine-home:not([hidden])");
const card = await page.$eval("#mine-home-list .item-card", (c) => c.textContent.replace(/\s+/g, " "));
ok("home: source card with counts", card.includes("A Test Book") && card.includes("inbox") && card.includes("1 mined"), card);
ok("home: card links to the station", (await page.$eval("#mine-home-list a", (a) => a.getAttribute("href"))).startsWith("/mine/?source="));
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/home.png` });

// ---- what existed before
ok("home: items list and its search still there", (await page.$("#item-list")) !== null && (await page.$("#search")) !== null && (await page.$("#status-filter")) !== null);
{
  // Items come from src/content/items: one card each, or the empty notice when there are none.
  const fs = await import("node:fs");
  const files = fs.readdirSync(new URL("../src/content/items/", import.meta.url)).filter((f) => f.endsWith(".md"));
  const cards = await page.$$eval("#item-list .item-card", (c) => c.length);
  const empty = await page.$eval("#item-list", (l) => (l.querySelector(".empty") || {}).textContent || "");
  ok("home: one card per corpus item, or the empty notice", files.length ? cards === files.length : empty === "No items yet. Capture the first primary source.", `${files.length} files, ${cards} cards`);
  if (files.length) {
    // An item whose source is a web address (emails and other sources have no link to open).
    const linked = files.find((f) => /^source_url:\s*"?https?:/m.test(fs.readFileSync(new URL("../src/content/items/" + f, import.meta.url), "utf8"))) || files[0];
    const slug = linked.replace(/\.md$/, "");
    await page.goto(`${BASE}/content/items/${slug}/`, { waitUntil: "networkidle0" });
    const out = await page.$$eval("a[href^='http']", (as) => as.filter((a) => new URL(a.href).hostname !== "corpus.rmm.bladeoftheempire.com").map((a) => a.target));
    ok("item page: links leaving the corpus open in a new window", out.length > 0 && out.every((t) => t === "_blank"), JSON.stringify(out));
    const inside = await page.$$eval("a[href^='/']", (as) => as.map((a) => a.target));
    ok("item page: links within the corpus stay in the same window", inside.every((t) => !t), JSON.stringify(inside));
    await page.goto(BASE + "/", { waitUntil: "networkidle0" });
  }
}
ok("nav: Mining and Scripts links", (await page.$$eval(".site-nav a", (a) => a.map((x) => x.getAttribute("href")))).join(",") === "/,/mine/,/scripts/");
await page.goto(BASE + "/scripts/", { waitUntil: "networkidle0" });
{
  // The scripts section starts empty in this corpus: counts come from src/content/scripts.
  const fs = await import("node:fs");
  const dir = new URL("../src/content/scripts/", import.meta.url);
  const shows = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
  const episodes = shows.reduce((n, d) => n + fs.readdirSync(new URL(d.name + "/", dir)).filter((f) => f.endsWith(".md")).length, 0);
  ok(`scripts: ${shows.length} shows, ${episodes} episodes`, (await page.$$eval(".show-list a", (a) => a.length)) === shows.length && (await page.$eval(".tagline", (t) => t.textContent)).includes(`${episodes} episodes`));
  if (episodes) {
    const word = shows[0].name.split("-")[0];
    await page.type("#search", word);
    await page.waitForFunction(() => document.querySelectorAll("#results .item-card").length > 0, { timeout: 15000 });
    const first = await page.$eval("#results .item-card a", (a) => a.getAttribute("href"));
    await page.goto(BASE + first, { waitUntil: "networkidle0" });
    ok("episode: transcript renders with highlight", (await page.$(".transcript")) !== null && (await page.$$eval("mark.pagefind-highlight", (m) => m.length)) > 0);
  }
}
const admin = await fetch(BASE + "/admin/").then((r) => r.status);
ok("dashboard page answers", admin === 200, String(admin));
const nf = await fetch(BASE + "/no-such-page");
ok("404 page", nf.status === 404 && (await nf.text()).includes("RMM"));

// ---- empty store
st = await fetch(BASE + "/api/state").then((r) => r.json());
for (const s of st.sources) await post(`/api/sources/${s.id}`, null, "DELETE");
await page.goto(BASE + "/mine/", { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-panel form");
ok("empty: notice and the add form", (await page.$eval(".empty", (e) => e.textContent)).startsWith("Nothing loaded yet"));
await page.goto(BASE + "/", { waitUntil: "networkidle0" });
await page.waitForSelector("#mine-home:not([hidden])");
ok("empty: home points to the station", (await page.$eval("#mine-home-list", (c) => c.textContent)).includes("Open the mining station"));

ok("no console or page errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(fails ? `\n${fails} FAILED` : "\nall browser tests passed");
process.exit(fails ? 1 : 0);
