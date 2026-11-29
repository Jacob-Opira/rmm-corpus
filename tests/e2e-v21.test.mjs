// Browser test of what v2.1 adds to the mining view: clusters (b, Shift+B,
// ticks), cluster tags, the Reference/Citation label filling the citation
// field, and subtitles joined into sentences. Invented text only.
import puppeteer from "puppeteer-core";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fails++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const call = (method, path, body) => fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULTS = ["Headline", "Body thesis", "Angle", "Read on the author", "Lead", "Ambiguity", "Seed for other work"];

await call("PUT", "/api/labels", { labels: [...DEFAULTS, "Reference/Citation"] });
let st = await call("GET", "/api/state");
for (const s of st.sources) await call("DELETE", `/api/sources/${s.id}`);
for (const t of (await call("GET", "/api/tags")).tags) await call("DELETE", `/api/tags/${t.id}`);
const S = await call("POST", "/api/ingest", { source: { url: "http://example.test/v/index.html", title: "A Venting Post", author: "V. Speaker" },
  section: { url: "http://example.test/v/1.html", number: "1", title: "Post", ord: 1 },
  blocks: ["I feel betrayed by him.", "I feel personally let down.", "He was a role model to me.", "Anyway, other things.", "He had such a clean name."] });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
const lines = () => page.$$eval(".mine-line", (ls) => ls.map((l) => ({ cls: l.className, text: l.querySelector(".mine-text").textContent,
  chip: (l.querySelector(".mine-clusterchip span:nth-child(2)") || {}).textContent || "", tags: [...l.querySelectorAll(".mine-tag")].map((t) => t.textContent),
  cites: [...l.querySelectorAll(".mine-cite-text")].map((c) => c.textContent), ref: (l.querySelector(".mine-ref") || {}).textContent || "" })));
const msg = () => page.$eval("#mine-msg", (m) => (m.hidden ? "" : m.textContent));

await page.goto(`${BASE}/mine/?source=${S.source_id}&section=${S.section_id}`, { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");

// ---- b: belongs with the line above
await page.keyboard.press("j");
await page.keyboard.press("b");
await page.waitForFunction(() => document.querySelectorAll(".mine-clusterchip").length === 2);
let ls = await lines();
ok("b: the line and the one above form a cluster", ls[0].chip === "In a cluster of 2 lines" && ls[1].chip === "In a cluster of 2 lines" && ls[0].cls.includes("in-cluster"));
ok("b: one key, nothing else asked, cursor stays", (await page.$(".mine-composer")) === null && (await lines()).findIndex((l) => l.cls.includes("is-current")) === 1);
await page.keyboard.press("k");
await page.keyboard.press("b");
await sleep(200);
ok("b on the first line: a plain note", (await msg()).includes("no line above"));

// ---- Shift+B: a line further back, by clicking it
await page.keyboard.press("j"); await page.keyboard.press("j"); await page.keyboard.press("j"); await page.keyboard.press("j");
await page.keyboard.down("Shift"); await page.keyboard.press("B"); await page.keyboard.up("Shift");
ok("Shift+B: asks for the line to click", (await msg()).includes("belongs with"));
await page.keyboard.press("Escape");
ok("Esc: stops asking", (await msg()) === "" && !(await page.$eval("#mine", (m) => m.classList.contains("is-picking"))));
await page.keyboard.down("Shift"); await page.keyboard.press("B"); await page.keyboard.up("Shift");
await page.click(".mine-line:nth-child(1) .mine-text");
await page.waitForFunction(() => document.querySelectorAll(".mine-clusterchip").length === 3);
ls = await lines();
ok("Shift+B then a click: joins the cluster further back, the lines between untouched", ls[4].chip === "In a cluster of 3 lines" && ls[2].chip === "" && ls[3].chip === "");

// ---- Tag the cluster: every line gets the tags
await page.evaluate(() => document.querySelector(".mine-line:nth-child(1) .mine-clusterchip .mine-link").click());
await page.waitForSelector("#mine-tagfield");
ok("Tag the cluster: the field says how many lines", (await page.$eval("#mine-tagfield", (i) => i.placeholder)).includes("all 3 lines"));
await page.keyboard.type("betrayal, venting");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelectorAll(".mine-tag").length === 6);
ls = await lines();
ok("cluster tags on every line in it, not on the others", [0, 1, 4].every((i) => ls[i].tags.join("|") === "#betrayal|#venting") && ls[2].tags.length === 0);

// ---- ticks: x, then Make cluster with tags
await page.click(".mine-line:nth-child(3) .mine-text");
await page.keyboard.press("x");
await page.waitForSelector("#mine-tickbar:not([hidden])");
ok("x: the line ticked, the bar shows", (await page.$eval("#mine-tickbar .mine-tickcount", (s) => s.textContent)) === "1 line ticked" && (await lines())[2].cls.includes("is-ticked"));
ok("one tick: Make cluster waits for a second", await page.$eval("#mine-tickbar .is-primary", (b) => b.disabled));
await page.click(".mine-line:nth-child(4) .mine-tick");
ok("ticking by clicking the box", (await page.$eval("#mine-tickbar .mine-tickcount", (s) => s.textContent)) === "2 lines ticked");
await page.click("#mine-clustertags");
await page.keyboard.type("aside");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelector("#mine-tickbar").hidden);
ls = await lines();
ok("Make cluster: the ticked lines are a cluster with the tag, ticks cleared", ls[2].chip === "In a cluster of 2 lines" && ls[3].tags.join() === "#aside" && !ls[2].cls.includes("is-ticked"));
ok("two clusters, two colours", ls[0].cls.match(/cluster-\d/)[0] !== ls[2].cls.match(/cluster-\d/)[0]);

// ---- leaving a cluster
await page.click(".mine-line:nth-child(5) .mine-clusterchip .mine-x");
await page.waitForFunction(() => !document.querySelector(".mine-line:nth-child(5) .mine-clusterchip"));
ls = await lines();
ok("x on the chip: the line leaves, keeps its tags, the others shrink", ls[0].chip === "In a cluster of 2 lines" && ls[4].tags.length === 2);

// ---- Reference/Citation fills the citation field
await page.click(".mine-line:nth-child(2) .mine-text");
await page.keyboard.press("m");
await page.waitForSelector("#mine-phrase");
await page.keyboard.press("8");
await page.type("#mine-phrase", "(Siegel & White, 1975)");
await page.click(".mine-composer .is-primary");
await page.waitForFunction(() => document.querySelectorAll(".mine-cite").length === 1);
ok("Reference/Citation with a phrase: the citation appears on the line", (await lines())[1].cites[0] === "(Siegel & White, 1975)");
await page.keyboard.press("c");
await page.waitForSelector("#mine-citefield");
await page.keyboard.press("Escape");
await page.keyboard.press("j");
await page.keyboard.press("c");
await page.waitForSelector(".mine-citebtn");
ok("…and is offered on the next line like any citation", (await page.$$eval(".mine-citebtn", (b) => b.map((x) => x.textContent))).includes("(Siegel & White, 1975)"));
await page.keyboard.press("Escape");

// ---- keys
await page.click(".mine-tools .mine-link:nth-child(3)");
const keys = await page.$$eval(".mine-keys tr", (r) => r.map((x) => x.textContent));
ok("keys: b, Shift+B and x listed", keys.some((k) => k.startsWith("bBelongs")) && keys.some((k) => k.startsWith("Shift+B")) && keys.some((k) => k.startsWith("xTick")));
await page.keyboard.press("Escape");

// ---- subtitles joined into sentences, timing spans kept
await page.click(".mine-tools .mine-link:nth-child(1)");
await page.waitForSelector(".mine-panel form");
const srt = [
  "1", "00:00:00,000 --> 00:00:05,500", "The whole office is making history,", "",
  "2", "00:00:05,500 --> 00:00:09,500", "and I literally just want to cry, because I think that", "",
  "3", "00:00:09,500 --> 00:00:14,500", "we have become numb to how much our rights", "",
  "4", "00:00:14,500 --> 00:00:18,500", "have been trampled on. We have become numb to", "",
  "5", "00:00:18,500 --> 00:00:22,500", "our government becoming Big Brother.", "",
  "6", "00:00:22,500 --> 00:00:25,000", "I met Mr.", "",
  "7", "00:00:25,000 --> 00:00:27,000", "Cooper there.", "",
  "8", "00:00:27,000 --> 00:00:29,000", "[applause]", "",
  "9", "00:00:29,000 --> 00:00:31,000", "- Thank you.", "- You're welcome.", "",
].join("\n");
await page.$eval('.mine-panel [name="text"]', (t, v) => { t.value = v; }, srt);
await page.click(".mine-panel .is-primary");
await page.waitForFunction(() => document.querySelector("#mine-msg").textContent.includes("Loaded"));
ls = await lines();
ok("subtitles: cues joined into whole sentences", ls.map((l) => l.text).join("|") === [
  "The whole office is making history, and I literally just want to cry, because I think that we have become numb to how much our rights have been trampled on.",
  "We have become numb to our government becoming Big Brother.",
  "I met Mr. Cooper there.",
  "[applause]",
  "- Thank you.",
  "- You're welcome."].join("|"), JSON.stringify(ls.map((l) => l.text)));
ok("subtitles: each joined sentence keeps its span, first cue to last", ls[0].ref === "00:00:00,000 → 00:00:22,500" && ls[2].ref === "00:00:22,500 → 00:00:27,000", JSON.stringify(ls.map((l) => l.ref)));
ok("subtitles: no cue numbers or timings as lines", !ls.some((l) => /^\d+$/.test(l.text) || l.text.includes("-->")));

// ---- narrow screen with the tick bar up
await page.setViewport({ width: 390, height: 800 });
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
await page.keyboard.press("x");
await page.waitForSelector("#mine-tickbar:not([hidden])");
ok("narrow: no sideways overflow with the tick bar up", await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/v21-narrow.png` });
await page.setViewport({ width: 1280, height: 900 });
await page.goto(`${BASE}/mine/?source=${S.source_id}&section=${S.section_id}`, { waitUntil: "networkidle0" });
await page.waitForSelector(".mine-line");
if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/v21-mining.png`, fullPage: true });

ok("no console or page errors", errors.length === 0, errors.join(" | "));
await browser.close();
st = await call("GET", "/api/state");
for (const s of st.sources) await call("DELETE", `/api/sources/${s.id}`);
await call("PUT", "/api/labels", { labels: DEFAULTS });
console.log(fails ? `\n${fails} FAILED` : "\nall v2.1 browser tests passed");
process.exit(fails ? 1 : 0);
