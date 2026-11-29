// Browser test of what v2.0 adds to the mining view: search first and across
// every source, tags, citations, and the versioned label menu.
// Invented text only; empties the local store.
import puppeteer from "puppeteer-core";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fails++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const call = (method, path, body) => fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULTS = ["Headline", "Body thesis", "Angle", "Read on the author", "Lead", "Ambiguity", "Seed for other work"];

// ---- fixture: two sources
await call("PUT", "/api/labels", { labels: DEFAULTS });
let st = await call("GET", "/api/state");
for (const s of st.sources) await call("DELETE", `/api/sources/${s.id}`);
for (const t of (await call("GET", "/api/tags")).tags) await call("DELETE", `/api/tags/${t.id}`);
const B = await call("POST", "/api/ingest", { source: { url: "http://example.test/b/index.html", title: "Book B", author: "B. Author" },
  section: { url: "http://example.test/b/1.html", number: "1", title: "Uno", ord: 1 }, blocks: ["Experts see one pattern where novices see many pieces."] });
const A = await call("POST", "/api/ingest", { source: { url: "http://example.test/a/index.html", title: "Book A", author: "A. Author" },
  section: { url: "http://example.test/a/1.html", number: "1", title: "One", ord: 1 },
  blocks: ["Landmarks come first. Then routes. Then a map of the whole.", "Wandering builds the map."] });
const lineB = (await call("GET", `/api/sections/${B.section_id}/lines`)).lines[0];
await call("POST", `/api/lines/${lineB.id}/tags`, { names: ["Maps"] });
const linesA = (await call("GET", `/api/sections/${A.section_id}/lines`)).lines;
await call("POST", `/api/lines/${linesA[3].id}/yields`, { kind: "Headline", note: "Old name." });
await call("POST", `/api/lines/${linesA[3].id}/yields`, { kind: "Lead", note: "To be folded." });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
const lines = () => page.$$eval(".mine-line", (ls) => ls.map((l) => ({ id: Number(l.dataset.id), cls: l.className, stamp: l.querySelector(".mine-stamp").textContent, text: l.querySelector(".mine-text").textContent,
  from: (l.querySelector(".mine-from") || {}).textContent || "", tags: [...l.querySelectorAll(".mine-tag")].map((t) => t.textContent),
  cites: [...l.querySelectorAll(".mine-cite-text")].map((c) => c.textContent), kinds: [...l.querySelectorAll(".mine-yield")].map((y) => y.textContent) })));
const cur = async () => (await lines()).findIndex((l) => l.cls.includes("is-current"));
const msg = () => page.$eval("#mine-msg", (m) => (m.hidden ? "" : m.textContent));
const clickText = (selector, text) => page.evaluate((s, t) => [...document.querySelectorAll(s)].find((b) => b.textContent.includes(t)).click(), selector, text);

await page.goto(`${BASE}/mine/?source=${A.source_id}`, { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");

// ---- search sits first
ok("search: the first control on the page", await page.evaluate(() => document.querySelector("#mine input, #mine select").id === "mine-search"));
ok("search: reach choices include Everything", (await page.$$eval("#mine-scope option", (o) => o.map((x) => x.value))).join(",") === "section,source,everything");
ok("tools: Add text, Labels, Keys, Tags, Export", (await page.$$eval(".mine-tools .mine-link", (l) => l.map((x) => x.textContent))).slice(0, 5).join(",") === "Add text,Labels,Keys,Tags,Export");

// ---- t: tag the current line
await page.keyboard.press("t");
await page.waitForSelector("#mine-tagfield");
ok("t: tag field open with the cursor in it", (await page.evaluate(() => document.activeElement.id)) === "mine-tagfield");
ok("t: earlier tags suggested", (await page.$$eval("#mine-taglist option", (o) => o.map((x) => x.value))).includes("Maps"));
await page.keyboard.type("maps, knowledge transfer");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelectorAll(".mine-line.is-current .mine-tag").length === 2);
let ls = await lines();
ok("t: two tags on the line, existing one reused, still Inbox", ls[0].tags.join("|") === "#knowledge transfer|#Maps" && ls[0].cls.includes("is-inbox"), JSON.stringify(ls[0]));
ok("t: cursor stays on the line", (await cur()) === 0);

// ---- c: a citation backing this line and the next one
await page.keyboard.press("c");
await page.waitForSelector("#mine-citefield");
ok("c: citation field open with the cursor in it", (await page.evaluate(() => document.activeElement.id)) === "mine-citefield");
await page.keyboard.type("Siegel & White, 1975");
await page.$eval("#mine-citeextra", (i) => { i.value = "1"; });
await page.click(".mine-composer .is-primary");
await page.waitForFunction(() => document.querySelectorAll(".mine-cite").length === 2);
ls = await lines();
ok("c: one citation on this line and the next", ls[0].cites[0] === "Siegel & White, 1975" && ls[1].cites[0] === "Siegel & White, 1975" && ls[2].cites.length === 0, JSON.stringify(ls.map((l) => l.cites)));
await page.keyboard.press("j"); await page.keyboard.press("j");
await page.keyboard.press("c");
await page.waitForSelector(".mine-citebtn");
ok("c on a later line: the earlier citation is offered", (await page.$$eval(".mine-citebtn", (b) => b.map((x) => x.textContent))).join("|") === "Siegel & White, 1975");
await page.click(".mine-citebtn");
await page.waitForFunction(() => document.querySelectorAll(".mine-cite").length === 3);
ok("earlier citation put on this line too", (await lines())[2].cites[0] === "Siegel & White, 1975");
await page.click(".mine-line.is-current .mine-cite .mine-x");
await page.waitForFunction(() => document.querySelectorAll(".mine-cite").length === 2);
ok("x: citation off this line, still on the others", (await lines())[2].cites.length === 0 && (await lines())[0].cites.length === 1);

// ---- clicking a tag looks everywhere
await page.evaluate(() => [...document.querySelectorAll(".mine-tag")].find((t) => t.textContent === "#Maps").click());
await page.waitForFunction(() => document.querySelector("#mine-scope").value === "everything" && document.querySelectorAll(".mine-line").length === 2);
ls = await lines();
ok("tag click: search box carries #Maps, reach is Everything", (await page.$eval("#mine-search", (i) => i.value)) === "#Maps");
ok("tag click: lines from both sources, the other one named", ls.some((l) => l.from === "Book B — B. Author") && ls.some((l) => !l.from));
ok("everything: counts cover every source", (await page.$$eval(".mine-chip", (c) => c.map((x) => x.textContent)))[0] === "All 5");
await page.evaluate(() => [...document.querySelectorAll(".mine-line")].find((l) => l.querySelector(".mine-from")).querySelector(".mine-stamp").click());
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 1);
ok("stamp of a line in another source: opens that source there", (await page.$eval("#mine-source", (s) => s.selectedOptions[0].textContent)).startsWith("Book B") && (await page.$eval("#mine-scope", (s) => s.value)) === "section");

// typing a search with Everything chosen
await page.select("#mine-scope", "everything");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 5);
await page.keyboard.press("/");
await page.keyboard.type("siegel");
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 2);
ok("search everything: finds the lines carrying the citation", (await lines()).every((l) => l.cites[0] === "Siegel & White, 1975"));
await page.$eval("#mine-search", (i) => { i.focus(); i.select(); });
await page.keyboard.type('"map of the"');
await page.waitForFunction(() => document.querySelectorAll(".mine-line").length === 1 && document.querySelector(".mine-line .mine-text").textContent.includes("map of the whole"));
ok("search: a quoted phrase", true);
await page.keyboard.press("Escape");

// ---- versioned label menu: rename keeps the label, fold sends it on
await page.goto(`${BASE}/mine/?source=${A.source_id}&section=${A.section_id}`, { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
await page.click(".mine-tools .mine-link:nth-child(2)");
await page.waitForSelector(".mine-labelrow input");
const startVersion = await page.$eval(".mine-panel .mine-hint", (p) => Number(p.textContent.match(/version (\d+)/)[1]));
await page.$eval(".mine-labelrow input", (i) => { i.focus(); i.select(); });
await page.keyboard.type("Headline / Title");
// take Lead off the menu and fold it into Angle
await page.evaluate(() => [...document.querySelectorAll(".mine-labelrow")].find((r) => r.querySelector("input")?.value === "Lead").querySelector("button:last-child").click());
await page.waitForSelector(".mine-off .mine-fold");
ok("take off: Lead listed off the menu with its yields", (await page.$eval(".mine-off", (o) => o.textContent)).includes("Lead") && (await page.$eval(".mine-off", (o) => o.textContent)).includes("1 yields"));
const angleId = await page.$eval(".mine-off .mine-fold", (s) => [...s.options].find((o) => o.textContent === "Fold into Angle").value);
await page.select(".mine-off .mine-fold", angleId);
await page.click(".mine-panel .is-primary");
await page.waitForFunction(() => document.querySelector("#mine-msg").textContent.includes("version"));
ok("save: a new menu version", (await msg()) === `Label menu saved as version ${startVersion + 1}.`, await msg());
await page.waitForFunction(() => document.querySelectorAll(".mine-kindnow").length === 2);
const kinds = (await lines())[3].kinds.join(" / ");
ok("old yields keep their kind and show the name now", kinds.includes("Headline") && kinds.includes("now Headline / Title") && kinds.includes("Lead") && kinds.includes("now Angle"), kinds);
await page.keyboard.press("k"); await page.keyboard.press("k");
await page.keyboard.press("j"); await page.keyboard.press("j"); await page.keyboard.press("j");
await page.keyboard.press("m");
await page.waitForSelector(".mine-composer .mine-kindbtn");
ok("label menu in the composer: renamed, Lead gone", (await page.$$eval(".mine-kindbtn", (b) => b.map((x) => x.dataset.kind))).join("|") === "Headline / Title|Body thesis|Angle|Read on the author|Ambiguity|Seed for other work");
await page.keyboard.press("1");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelectorAll(".mine-line.is-current .mine-yield").length === 3);
ok("a new yield takes the new name, with nothing to point out", (await lines())[3].kinds[2].startsWith("Headline / Title") && !(await lines())[3].kinds[2].includes("now"));
await page.click(".mine-tools .mine-link:nth-child(2)");
await page.waitForSelector(".mine-history");
ok("earlier menus are on record", (await page.$eval(".mine-history summary", (s) => s.textContent)).startsWith("Earlier menus"));
await page.evaluate(() => document.querySelector(".mine-history").open = true);
ok("earlier menus: the old names are there", (await page.$eval(".mine-history ol", (o) => o.textContent)).includes("Headline · Body thesis"));
ok("folded labels are not offered back", !(await page.$$eval(".mine-off .mine-offname", (n) => n.map((x) => x.textContent))).includes("Lead"));
await page.keyboard.press("Escape");

// ---- tags panel
await page.click(".mine-tools .mine-link:nth-child(4)");
await page.waitForSelector(".mine-taglist");
ok("tags panel: every tag with its count", (await page.$eval(".mine-taglist", (l) => l.textContent.replace(/\s+/g, " "))).includes("#Maps2 lines"));
await page.evaluate(() => [...document.querySelectorAll(".mine-tagrow")].find((r) => r.textContent.includes("#knowledge transfer")).querySelector(".mine-link").click());
await page.waitForSelector(".mine-tagrow input");
await page.$eval(".mine-tagrow input", (i) => { i.focus(); i.select(); });
await page.keyboard.type("Knowledge transfer");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelector("#mine-msg").textContent.includes("Renamed"));
ok("tags panel: rename reaches the lines", (await lines())[0].tags.includes("#Knowledge transfer"));
await page.keyboard.press("Escape");

// ---- keys, narrow screen, errors
await page.click(".mine-tools .mine-link:nth-child(3)");
const keys = await page.$$eval(".mine-keys tr", (r) => r.map((x) => x.textContent));
ok("keys: t and c listed", keys.some((k) => k.startsWith("tTag")) && keys.some((k) => k.startsWith("cCite")));
await page.keyboard.press("Escape");
await page.setViewport({ width: 390, height: 800 });
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
await page.keyboard.press("c");
await page.waitForSelector("#mine-citefield");
ok("narrow: no sideways overflow with the citation form open", await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/v2-narrow.png`, fullPage: true });
await page.keyboard.press("Escape");
await page.setViewport({ width: 1280, height: 900 });
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/v2-mining.png`, fullPage: true });

ok("no console or page errors", errors.length === 0, errors.join(" | "));
await browser.close();

// leave the store as the other tests expect it
st = await call("GET", "/api/state");
for (const s of st.sources) await call("DELETE", `/api/sources/${s.id}`);
await call("PUT", "/api/labels", { labels: DEFAULTS });
console.log(fails ? `\n${fails} FAILED` : "\nall v2.0 browser tests passed");
process.exit(fails ? 1 : 0);
