// Browser test of v2.3 on the landing page: the Published row (a one-click
// mark), Classics last, and rows that show their count and scroll arrows.
// Invented text only; empties the store.
import puppeteer from "puppeteer-core";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fails++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const call = (method, path, body) => fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let st = await call("GET", "/api/state");
for (const s of st.sources) await call("DELETE", `/api/sources/${s.id}`);
const ids = [];
for (let i = 1; i <= 8; i++) {
  const r = await call("POST", "/api/ingest", { source: { url: `http://example.test/s${i}/index.html`, title: `Source ${i}` },
    section: { url: `http://example.test/s${i}/1.html`, number: "1", title: "One", ord: 1 }, blocks: ["First. Second."] });
  const lines = (await call("GET", `/api/sections/${r.section_id}/lines`)).lines;
  await call("POST", `/api/lines/${lines[0].id}/file`);
  ids.push(r.source_id);
}
const done = await call("POST", "/api/ingest", { source: { url: "http://example.test/d/index.html", title: "Done Source" },
  section: { url: "http://example.test/d/1.html", number: "1", title: "One", ord: 1 }, blocks: ["Only."] });
await call("POST", `/api/lines/${(await call("GET", `/api/sections/${done.section_id}/lines`)).lines[0].id}/file`);
await call("PUT", `/api/sources/${ids[7]}`, { add_tags: ["classics"] });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
await page.goto(`${BASE}/`, { waitUntil: "networkidle0" });
await page.waitForSelector(".home-rowbox");
await sleep(200);

const lastOn = '.home-rowbox[data-row="Last on"]';
ok("count beside the row title", (await page.$eval(`${lastOn} .home-rowcount`, (s) => s.textContent)) === "· 8");
ok("a row wider than the page shows › and no ‹", !(await page.$eval(`${lastOn} .is-on`, (b) => b.hidden)) && (await page.$eval(`${lastOn} .is-back`, (b) => b.hidden)));
const place = await page.evaluate((sel) => {
  const arrow = document.querySelector(`${sel} .is-on`).getBoundingClientRect();
  const pic = document.querySelector(`${sel} .home-pic`).getBoundingClientRect();
  return { mid: arrow.top + arrow.height / 2, picTop: pic.top, picBottom: pic.bottom, round: getComputedStyle(document.querySelector(`${sel} .is-on`)).borderRadius };
}, lastOn);
ok("the arrow sits over the middle of the pictures, round", Math.abs(place.mid - (place.picTop + place.picBottom) / 2) < 4 && place.round === "50%", JSON.stringify(place));
await page.click(`${lastOn} .is-on`);
await sleep(700);
ok("› scrolls on, and ‹ appears", (await page.$eval(`${lastOn} .home-row`, (r) => r.scrollLeft)) > 0 && !(await page.$eval(`${lastOn} .is-back`, (b) => b.hidden)));
ok("a row that fits shows no arrows", await page.$eval('.home-rowbox[data-row="Completed"]', (b) => [...b.querySelectorAll(".home-arrow")].every((a) => a.hidden)));

// the Published mark
await page.hover(`.home-tile[data-id="${ids[0]}"]`);
await page.click(`.home-tile[data-id="${ids[0]}"] .home-edit`);
await page.waitForSelector(".home-editor");
ok("editor: Published among the marks", (await page.$$eval(".home-mark", (b) => b.map((x) => x.textContent))).join("|") === "Trending|Revisit|Upcoming|Published|Classics");
await page.evaluate(() => [...document.querySelectorAll(".home-mark")].find((b) => b.textContent === "Published").click());
await page.waitForFunction(() => document.querySelector('.home-rowbox[data-row="Published"]'));
await page.keyboard.press("Escape");
const tail = await page.$$eval("#home-tail .home-rowbox", (b) => b.map((x) => x.dataset.row));
ok("bottom of the page: Published, Completed, then Classics last", tail.join("|") === "Published|Completed|Classics", tail.join("|"));
ok("Classics says what it is", (await page.$eval('.home-rowbox[data-row="Classics"] .home-rownote', (s) => s.textContent)) === "most read and viewed");
ok("Published is a mark, not a state: the source stays in Last on too", (await page.$$eval(`${lastOn} .home-tile`, (t) => t.length)) === 8);
ok("marking a card does not make it Last on", (await page.$eval(".home-herotitle", (h) => h.textContent)) === "Source 8");

await page.setViewport({ width: 390, height: 800 });
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".home-rowbox");
ok("narrow: no sideways overflow", await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
if (process.env.SHOTS) {
  await page.setViewport({ width: 1280, height: 900 });
  await page.reload({ waitUntil: "networkidle0" });
  await sleep(300);
  await page.screenshot({ path: `${process.env.SHOTS}/v23-landing.png`, fullPage: true });
}
ok("no console or page errors", errors.length === 0, errors.join(" | "));
await browser.close();
st = await call("GET", "/api/state");
for (const s of st.sources) await call("DELETE", `/api/sources/${s.id}`);
console.log(fails ? `\n${fails} FAILED` : "\nall v2.3 browser tests passed");
process.exit(fails ? 1 : 0);
