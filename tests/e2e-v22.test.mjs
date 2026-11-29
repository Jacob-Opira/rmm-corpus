// Browser test of the v2.2 landing page: the hero (Last on), rows by work
// and by tag, the source search, the editor (marks, synopsis, picture from
// the image store) and Upcoming. Invented text only; empties the store.
// Needs the local image store (see v22.test.mjs) for the picture grid.
import puppeteer from "puppeteer-core";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fails++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const call = (method, path, body) => fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULTS = ["Headline", "Body thesis", "Angle", "Read on the author", "Lead", "Ambiguity", "Seed for other work"];

await call("PUT", "/api/labels", { labels: [...DEFAULTS, "Open question"] });
let st = await call("GET", "/api/state");
for (const s of st.sources) await call("DELETE", `/api/sources/${s.id}`);
for (const t of (await call("GET", "/api/tags")).tags) await call("DELETE", `/api/tags/${t.id}`);
const load = (slug, title, blocks, author) => call("POST", "/api/ingest", { source: { url: `http://example.test/${slug}/index.html`, title, author },
  section: { url: `http://example.test/${slug}/1.html`, number: "1", title: "One", ord: 1 }, blocks });
const lines = async (sec) => (await call("GET", `/api/sections/${sec}/lines`)).lines;

const untouched = await load("w", "Untouched Book", ["Nothing judged yet."], "W. Writer");
const older = await load("o", "Older Work", ["One. Two."]);
await call("POST", `/api/lines/${(await lines(older.section_id))[0].id}/file`);
await sleep(30);
const recent = await load("r", "Recent Work", ["Alpha. Beta. Gamma?"], "R. Author");
const RL = await lines(recent.section_id);
await call("POST", `/api/lines/${RL[0].id}/yields`, { kind: "Headline" });
await call("POST", `/api/lines/${RL[2].id}/yields`, { kind: "Open question" });
const finished = await load("f", "Finished Piece", ["Only line."]);
await call("POST", `/api/lines/${(await lines(finished.section_id))[0].id}/file`);
await call("PUT", `/api/sources/${older.source_id}`, { add_tags: ["trending"] });
await call("PUT", `/api/sources/${recent.source_id}`, { synopsis: "Where the work was left yesterday." });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
// The pasted test address (example.test) cannot load here; that is expected.
page.on("console", (m) => { if (m.type() === "error" && !/ERR_TUNNEL|ERR_NAME_NOT_RESOLVED/.test(m.text())) errors.push(m.text()); });
page.on("response", (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
const rows = () => page.$$eval(".home-rowbox", (bs) => Object.fromEntries(bs.map((b) => [b.dataset.row, [...b.querySelectorAll(".home-tile .item-title, .home-qtext")].map((t) => t.textContent)])));

await page.goto(`${BASE}/`, { waitUntil: "networkidle0" });
await page.waitForSelector("#mine-home:not([hidden]) .home-hero:not([hidden])");

// ---- hero and rows
ok("hero: Last on is the source worked on most recently", (await page.$eval(".home-herotitle", (h) => h.textContent)) === "Recent Work");
ok("hero: its synopsis and a Resume into the station", (await page.$eval(".home-synopsis", (p) => p.textContent)) === "Where the work was left yesterday." && (await page.$eval(".home-resume", (a) => a.getAttribute("href"))) === `/mine/?source=${recent.source_id}`);
let R = await rows();
ok("Trending: the tagged source, at the top", Object.keys(R)[0] === "Trending" && R.Trending.join() === "Older Work", JSON.stringify(R));
ok("Last on: sources in progress, latest first", R["Last on"].join("|") === "Recent Work|Older Work");
ok("Upcoming: the open question, as a card", R.Upcoming.join() === "Gamma?");
ok("Watch later: the untouched source", R["Watch later"].join() === "Untouched Book");
ok("no Revisit or Classics row while nothing is marked", !R.Revisit && !R.Classics);
ok("Completed: at the bottom of the page, below the captured items", (await page.$eval("#home-tail", (t) => t.textContent)).includes("Finished Piece")
  && (await page.evaluate(() => document.querySelector("#item-list").compareDocumentPosition(document.querySelector("#home-tail")) & Node.DOCUMENT_POSITION_FOLLOWING)) > 0);
ok("tiles without a picture show initials", (await page.$eval(`.home-tile[data-id="${untouched.source_id}"] .home-pic.is-blank span`, (s) => s.textContent)) === "UB");

// ---- the third search
await page.keyboard.press("/");
await page.keyboard.type("yesterday");
await sleep(100);
R = await rows();
ok("search: by synopsis, hero and rows step aside", Object.keys(R).length === 1 && Object.values(R)[0].join() === "Recent Work" && (await page.$eval("#home-hero", (h) => h.hidden)));
await page.$eval("#home-search", (i) => { i.value = "#nothing-like-this"; i.dispatchEvent(new Event("input")); });
ok("search: nothing found says so", (await page.$eval(".home-none", (p) => p.textContent)) === "No source matches.");
await page.$eval("#home-search", (i) => { i.value = ""; i.dispatchEvent(new Event("input")); });

// ---- the editor
await page.hover(`.home-tile[data-id="${untouched.source_id}"]`);
await page.click(`.home-tile[data-id="${untouched.source_id}"] .home-edit`);
await page.waitForSelector(".home-editor");
ok("editor: the cursor in the synopsis", (await page.evaluate(() => document.activeElement.name)) === "synopsis");
await page.evaluate(() => [...document.querySelectorAll(".home-mark")].find((b) => b.textContent === "Revisit").click());
await page.waitForFunction(() => [...document.querySelectorAll(".home-rowbox")].some((b) => b.dataset.row === "Revisit"));
ok("a mark saves at once: the source joins Revisit", (await rows()).Revisit.join() === "Untouched Book");
await page.waitForSelector(".home-pick");
ok("picture grid: the image store's pictures", (await page.$$eval(".home-pick", (b) => b.map((x) => x.title))).join("|") === "first picture.png|second.png");
await page.click(".home-pick:nth-of-type(1)");
await page.click('.home-editor [name="synopsis"]');
await page.keyboard.type("A book nobody has opened.");
await page.click(".home-editorfoot .is-primary");
await page.waitForFunction(() => !document.querySelector(".home-editor"));
const tileImg = await page.$eval(`.home-tile[data-id="${untouched.source_id}"] .home-pic img`, (i) => i.getAttribute("src"));
ok("save: the picture is on the tile", tileImg.endsWith("/uploads/first%20picture.png"), tileImg);
st = await call("GET", "/api/state");
const su = st.sources.find((s) => s.id === untouched.source_id);
ok("save: synopsis, picture and the mark kept", su.synopsis === "A book nobody has opened." && su.image.endsWith("first%20picture.png") && su.tags.includes("revisit"));
ok("the record has the edit", (await call("GET", `/api/history?source=${untouched.source_id}&limit=1`)).history[0].method === "PUT");

// paste an address, then Esc closes without saving
await page.hover(`.home-tile[data-id="${older.source_id}"]`);
await page.click(`.home-tile[data-id="${older.source_id}"] .home-edit`);
await page.waitForSelector(".home-editor");
await page.type('.home-editor [name="image"]', "https://example.test/x.png");
ok("a pasted address shows in the preview", (await page.$eval(".home-preview img", (i) => i.getAttribute("src"))) === "https://example.test/x.png");
await page.keyboard.press("Escape");
await sleep(100);
ok("Esc closes without saving", !(await page.$(".home-editor")) && !(await call("GET", "/api/state")).sources.find((s) => s.id === older.source_id).image);

// ---- Upcoming card opens the line
await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }), page.click(".home-question a")]);
await page.waitForSelector(".mine-line.is-current");
ok("an Upcoming card opens its line in the station", (await page.$eval(".mine-line.is-current .mine-text", (t) => t.textContent)) === "Gamma?");
await page.goto(`${BASE}/`, { waitUntil: "networkidle0" });
await page.waitForSelector(".home-hero:not([hidden])");
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/v22-landing.png`, fullPage: true });

// ---- narrow
await page.setViewport({ width: 390, height: 800 });
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".home-hero:not([hidden])");
ok("narrow: no sideways overflow (rows scroll inside themselves)", await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/v22-narrow.png`, fullPage: true });

ok("no console or page errors", errors.length === 0, errors.join(" | "));
await browser.close();
st = await call("GET", "/api/state");
for (const s of st.sources) await call("DELETE", `/api/sources/${s.id}`);
await call("PUT", "/api/labels", { labels: DEFAULTS });
console.log(fails ? `\n${fails} FAILED` : "\nall v2.2 browser tests passed");
process.exit(fails ? 1 : 0);
