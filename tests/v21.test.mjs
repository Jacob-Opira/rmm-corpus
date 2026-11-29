// v2.1 at the receiving address: clusters (belongs with, ticked lines, tags
// for every line) and the Reference/Citation label filling the citation field.
// Runs against a local `wrangler dev`. Invented text only; empties the store.
const BASE = process.env.BASE || "http://127.0.0.1:8787";
const HEADERS = process.env.ACCESS ? { "Cf-Access-Jwt-Assertion": "test" } : {};
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fails++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const call = async (method, path, body) => {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...HEADERS }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
};
const DEFAULTS = ["Headline", "Body thesis", "Angle", "Read on the author", "Lead", "Ambiguity", "Seed for other work"];
const lineOf = (r, id) => r.data.lines.find((l) => l.id === id);

await call("PUT", "/api/labels", { labels: [...DEFAULTS, "Reference/Citation"] });
let st = await call("GET", "/api/state");
for (const s of st.data.sources) await call("DELETE", `/api/sources/${s.id}`);
for (const t of (await call("GET", "/api/tags")).data.tags) await call("DELETE", `/api/tags/${t.id}`);

const SRC = { url: "http://example.test/v/index.html", title: "A Venting Post", author: "V. Speaker" };
let r = await call("POST", "/api/ingest", { source: SRC, section: { url: "http://example.test/v/1.html", number: "1", title: "Post", ord: 1 },
  blocks: ["I feel betrayed by him.", "I feel personally let down.", "He was a role model to me.", "Anyway, on to other things.", "He had such a clean name."] });
const sec = r.data.section_id;
const L = (await call("GET", `/api/sections/${sec}/lines`)).data.lines;
ok("fixture: five lines", L.length === 5);

// ---- belongs with
r = await call("POST", `/api/lines/${L[1].id}/join`, { to: L[0].id });
ok("join: two lines form a cluster", r.data.cluster.size === 2 && lineOf(r, L[0].id).cluster.id === r.data.cluster.id && lineOf(r, L[1].id).cluster.size === 2);
const c1 = r.data.cluster.id;
r = await call("POST", `/api/lines/${L[2].id}/join`, { to: L[1].id });
ok("join: a third line joins the same cluster", r.data.cluster.id === c1 && r.data.cluster.size === 3);
r = await call("POST", `/api/lines/${L[4].id}/join`, { to: L[2].id });
ok("join further back: skips the line between", r.data.cluster.id === c1 && r.data.cluster.size === 4);
r = await call("GET", `/api/sections/${sec}/lines`);
ok("the line between stays out", r.data.lines[3].cluster === null && r.data.lines[4].cluster.id === c1);
ok("statuses untouched", r.data.lines.every((l) => l.status === "inbox"));
r = await call("POST", `/api/lines/${L[0].id}/join`, { to: L[0].id });
ok("a line cannot belong with itself", r.status === 400);
r = await call("POST", `/api/lines/${L[0].id}/join`, { to: 999999 });
ok("join: unknown line", r.status === 404);

// ---- tags for the cluster go to every line, and to lines that join later
r = await call("POST", `/api/clusters/${c1}/tags`, { names: ["betrayal", "#Role models"] });
ok("cluster tags: on every line in it", r.data.lines.length === 4 && r.data.lines.every((l) => l.tags.map((t) => t.name).join("|") === "betrayal|Role models"));
r = await call("GET", "/api/search?q=%23betrayal");
ok("#tag finds every line of the cluster", r.data.lines.length === 4);
r = await call("POST", `/api/lines/${L[3].id}/join`, { to: L[4].id });
ok("a line joining later gets the cluster's tags", lineOf(r, L[3].id).tags.length === 2 && r.data.cluster.size === 5);

// ---- leaving
r = await call("DELETE", `/api/lines/${L[3].id}/cluster`);
r = await call("GET", `/api/sections/${sec}/lines`);
ok("leave: the line is out, keeps its tags; the rest stay", r.data.lines[3].cluster === null && r.data.lines[3].tags.length === 2 && r.data.lines[0].cluster.size === 4);
r = await call("DELETE", `/api/lines/${L[3].id}/cluster`);
ok("leave: a line not in a cluster", r.status === 404);
for (const l of [L[4], L[2], L[1]]) await call("DELETE", `/api/lines/${l.id}/cluster`);
r = await call("GET", `/api/sections/${sec}/lines`);
ok("a cluster left with one line is gone", r.data.lines.every((l) => l.cluster === null));

// ---- ticked lines
r = await call("POST", "/api/clusters", { line_ids: [L[0].id], tags: "x" });
ok("ticks: at least two lines", r.status === 400);
r = await call("POST", "/api/clusters", { line_ids: [L[0].id, L[2].id, L[4].id], tags: "grounds, venting" });
const c2 = r.data.cluster.id;
ok("ticks: one cluster, tags on every line", r.data.cluster.size === 3 && [L[0], L[2], L[4]].every((l) => lineOf(r, l.id).tags.some((t) => t.name === "grounds") && lineOf(r, l.id).tags.some((t) => t.name === "venting")));
await call("POST", `/api/lines/${L[3].id}/join`, { to: L[1].id });
r = await call("POST", "/api/clusters", { line_ids: [L[1].id, L[2].id] });
ok("ticks across two clusters fold them into one, everyone along", r.data.cluster.size === 5, JSON.stringify(r.data.cluster));
ok("folded: the tags of the first cluster reach the lines from the second", lineOf(r, L[3].id).tags.some((t) => t.name === "grounds"));

// ---- Reference/Citation fills the citation field
r = await call("POST", `/api/lines/${L[0].id}/yields`, { kind: "Reference/Citation", phrase: "(Siegel & White, 1975)" });
ok("citation label with a phrase: the phrase is the citation", r.data.line.citations.length === 1 && r.data.line.citations[0].text === "(Siegel & White, 1975)");
const cid = r.data.line.citations[0].id;
const yid = r.data.line.yields[0].id;
r = await call("POST", `/api/lines/${L[1].id}/yields`, { kind: "Reference/Citation", phrase: "(siegel & white, 1975)" });
ok("the same citation in this source is reused", r.data.line.citations[0].id === cid);
r = await call("POST", `/api/lines/${L[2].id}/yields`, { kind: "Reference/Citation" });
ok("citation label without a phrase: no citation", r.data.line.citations.length === 0 && r.data.line.yields.length === 1);
r = await call("POST", `/api/lines/${L[3].id}/yields`, { kind: "Angle", phrase: "role model" });
ok("another label with a phrase: no citation", r.data.line.citations.length === 0);
r = await call("DELETE", `/api/yields/${yid}`);
ok("removing the yield takes its citation off the line", r.data.line.citations.length === 0);
r = await call("GET", `/api/citations?source=${(await call("GET", "/api/state")).data.sources[0].id}`);
ok("the citation stays where another yield put it", r.data.citations.length === 1 && r.data.citations[0].lines === 1);
await call("PUT", "/api/labels", { menu: (await call("GET", "/api/state")).data.menu.map((m) => (m.name === "Reference/Citation" ? { id: m.id, name: "Citation / Reference" } : m)) });
r = await call("POST", `/api/lines/${L[4].id}/yields`, { kind: "Citation / Reference", phrase: "Tolman, 1948" });
ok("still works after the label is renamed", r.data.line.citations[0].text === "Tolman, 1948");

// ---- re-ingest, housekeeping
const S2 = await call("POST", "/api/ingest", { source: SRC, section: { url: "http://example.test/v/2.html", number: "2", title: "Two", ord: 2 }, blocks: ["One. Two."] });
const L2 = (await call("GET", `/api/sections/${S2.data.section_id}/lines`)).data.lines;
await call("POST", `/api/lines/${L2[1].id}/join`, { to: L2[0].id });
r = await call("POST", "/api/ingest", { source: SRC, section: { url: "http://example.test/v/2.html", number: "2", title: "Two", ord: 2 }, blocks: ["Replaced."] });
ok("re-ingest: a section with a cluster is left untouched", r.data.skipped === true);
r = await call("GET", `/api/export?source=${S2.data.source_id}`);
ok("export: clusters travel along", r.data.sections[1].lines[0].cluster && r.data.sections[1].lines[0].cluster.size === 2);
await call("DELETE", `/api/sections/${sec}`);
r = await call("GET", `/api/sections/${S2.data.section_id}/lines`);
ok("removing one section leaves the other's cluster", r.data.lines[0].cluster.size === 2);
await call("DELETE", `/api/sources/${S2.data.source_id}`);
r = await call("GET", "/api/tags");
ok("removing everything leaves no tags behind", r.data.tags.length === 0);
await call("PUT", "/api/labels", { labels: DEFAULTS });

console.log(fails ? `\n${fails} FAILED` : "\nall v2.1 tests passed");
process.exit(fails ? 1 : 0);
