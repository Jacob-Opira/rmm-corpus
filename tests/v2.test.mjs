// v2.0 at the receiving address: labels by id with menu versions, tags,
// citations that back several lines, and search across every source.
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

// clean slate
await call("PUT", "/api/labels", { labels: DEFAULTS });
let st = await call("GET", "/api/state");
for (const s of st.data.sources) await call("DELETE", `/api/sources/${s.id}`);
for (const t of (await call("GET", "/api/tags")).data.tags) await call("DELETE", `/api/tags/${t.id}`);

const A = { url: "http://example.test/a/index.html", title: "Book A", author: "A. Author" };
const B = { url: "http://example.test/b/index.html", title: "Book B", author: "B. Author" };
let r = await call("POST", "/api/ingest", { source: A, section: { url: "http://example.test/a/1.html", number: "1", title: "One", ord: 1 },
  blocks: ["Landmarks come first. Then routes. Then a map of the whole.", "Wandering builds the map."] });
const secA = r.data.section_id, srcA = r.data.source_id;
r = await call("POST", "/api/ingest", { source: B, section: { url: "http://example.test/b/1.html", number: "1", title: "Uno", ord: 1 },
  blocks: ["Experts see one pattern where novices see many pieces."] });
const secB = r.data.section_id, srcB = r.data.source_id;
const linesA = (await call("GET", `/api/sections/${secA}/lines`)).data.lines;
const lineB = (await call("GET", `/api/sections/${secB}/lines`)).data.lines[0];
ok("fixture: four lines in A, one in B", linesA.length === 4 && lineB.text.startsWith("Experts"));

// ---- labels by id, menu versions
st = await call("GET", "/api/state");
const v0 = st.data.menu_version;
ok("state: menu with ids, names kept as before", st.data.menu.length === 7 && st.data.menu.every((m) => Number.isInteger(m.id)) && JSON.stringify(st.data.labels) === JSON.stringify(DEFAULTS));
const headline = st.data.menu.find((m) => m.name === "Headline");
const angle = st.data.menu.find((m) => m.name === "Angle");
const lead = st.data.menu.find((m) => m.name === "Lead");
r = await call("POST", `/api/lines/${linesA[0].id}/yields`, { label_id: headline.id, note: "Stage one." });
let y = r.data.line.yields[0];
ok("yield by label id: kind, label and menu version recorded", y.kind === "Headline" && y.label_id === headline.id && y.menu_version === v0 && y.label_now === "Headline", JSON.stringify(y));
r = await call("POST", `/api/lines/${linesA[1].id}/yields`, { kind: "Lead" });
ok("yield by kind name still works", r.data.line.yields[0].label_id === lead.id);

// rename: same id, new name, new version
let menu = st.data.menu.map((m) => (m.id === headline.id ? { id: m.id, name: "Headline / Title" } : m));
r = await call("PUT", "/api/labels", { menu });
ok("rename: new menu version", r.data.menu_version === v0 + 1 && r.data.menu.find((m) => m.id === headline.id).name === "Headline / Title");
r = await call("GET", `/api/sections/${secA}/lines`);
y = r.data.lines[0].yields[0];
ok("rename: the old yield keeps its kind, and shows the name now", y.kind === "Headline" && y.label_now === "Headline / Title" && y.menu_version === v0, JSON.stringify(y));
r = await call("POST", `/api/lines/${linesA[0].id}/yields`, { label_id: headline.id });
ok("rename: a new yield takes the new name and version", r.data.line.yields[1].kind === "Headline / Title" && r.data.line.yields[1].menu_version === v0 + 1);
r = await call("PUT", "/api/labels", { menu: r.data && (await call("GET", "/api/state")).data.menu });
ok("saving the same menu makes no new version", r.data.menu_version === v0 + 1);
r = await call("GET", `/api/search?source=${srcA}&kind=Headline%20%2F%20Title`);
ok("search by current name finds yields made under the old name", r.data.lines.length === 1 && r.data.lines[0].id === linesA[0].id);
r = await call("GET", `/api/search?source=${srcA}&kind=Headline`);
ok("search by the old name still finds them", r.data.lines.length === 1);

// take off and fold: Lead folds into Angle
menu = (await call("GET", "/api/state")).data.menu.filter((m) => m.id !== lead.id);
r = await call("PUT", "/api/labels", { menu, merges: [{ from: lead.id, into: angle.id }] });
ok("fold: Lead off the menu, new version", r.data.menu.length === 6 && !r.data.menu.some((m) => m.id === lead.id) && r.data.menu_version === v0 + 2);
r = await call("GET", `/api/sections/${secA}/lines`);
y = r.data.lines[1].yields[0];
ok("fold: the yield keeps 'Lead' and now answers to Angle", y.kind === "Lead" && y.label_now === "Angle" && y.label_id === angle.id, JSON.stringify(y));
r = await call("GET", `/api/search?source=${srcA}&label=${angle.id}`);
ok("search by label id covers what was folded into it", r.data.lines.length === 1 && r.data.lines[0].id === linesA[1].id);
r = await call("GET", "/api/labels/history");
ok("history: every version kept, newest first", r.data.versions.length >= 3 && r.data.versions[0].version > r.data.versions[1].version && r.data.versions.some((v) => v.items.some((i) => i.name === "Headline")));
ok("history: labels with their yields and where they went", r.data.labels.find((l) => l.id === lead.id).now === "Angle" && r.data.labels.find((l) => l.id === headline.id).yields === 2);
r = await call("PUT", "/api/labels", { menu: [...menu, { id: lead.id, name: "Lead" }] });
ok("a folded label put back on the menu stands on its own again", r.data.menu.some((m) => m.id === lead.id));
r = await call("GET", `/api/sections/${secA}/lines`);
ok("unfolded: its yields answer to it again", r.data.lines[1].yields[0].label_now === "Lead" && r.data.lines[1].yields[0].label_id === lead.id);

// a retired label comes back by name with its own id
await call("PUT", "/api/labels", { labels: DEFAULTS.filter((n) => n !== "Ambiguity") });
st = await call("GET", "/api/state");
const ambiguityId = (await call("GET", "/api/labels/history")).data.labels.find((l) => l.name === "Ambiguity").id;
r = await call("PUT", "/api/labels", { labels: [...st.data.labels, "Ambiguity"] });
ok("bring back by name: same label, same id", r.data.menu.find((m) => m.name === "Ambiguity").id === ambiguityId);
r = await call("POST", `/api/lines/${linesA[2].id}/yields`, { kind: "Off the menu" });
ok("an unknown kind is kept as given, off the menu", r.data.line.yields[0].kind === "Off the menu" && !(await call("GET", "/api/state")).data.labels.includes("Off the menu"));
await call("DELETE", `/api/yields/${r.data.line.yields[0].id}`);

// ---- tags
r = await call("POST", `/api/lines/${linesA[3].id}/tags`, { names: ["knowledge transfer", "#Maps"] });
ok("tags: two tags on a line, # dropped, status untouched", r.data.line.tags.map((t) => t.name).join("|") === "knowledge transfer|Maps" && r.data.line.status === "inbox", JSON.stringify(r.data.line));
r = await call("POST", `/api/lines/${lineB.id}/tags`, { name: "maps, Expertise" });
ok("tags: comma-separated, case-insensitive reuse", r.data.line.tags.map((t) => t.name).join("|") === "Expertise|Maps");
r = await call("POST", `/api/lines/${lineB.id}/tags`, { names: ["Maps"] });
ok("tags: the same tag twice is one", r.data.line.tags.length === 2);
r = await call("POST", `/api/lines/${lineB.id}/tags`, { names: ["  "] });
ok("tags: empty refused", r.status === 400);
r = await call("GET", "/api/tags");
ok("tags: list with counts", r.data.tags.find((t) => t.name === "Maps").lines === 2 && r.data.tags.length === 3);
r = await call("GET", "/api/search?q=%23maps");
ok("search #tag across every source", r.data.lines.length === 2 && new Set(r.data.lines.map((l) => l.source_id)).size === 2 && r.data.lines.every((l) => l.source_title));
r = await call("GET", `/api/search?q=${encodeURIComponent('#"knowledge transfer"')}`);
ok("search #\"two words\"", r.data.lines.length === 1 && r.data.lines[0].id === linesA[3].id);
r = await call("GET", "/api/search?q=transfer");
ok("search: a plain word finds a tag too", r.data.lines.length === 1);
r = await call("POST", `/api/lines/${linesA[3].id}/file`);
ok("a tagged line can still be filed", r.data.line.status === "filed" && r.data.line.tags.length === 2);
await call("POST", `/api/lines/${linesA[3].id}/reset`);
const maps = (await call("GET", "/api/tags")).data.tags.find((t) => t.name === "Maps");
const expertise = (await call("GET", "/api/tags")).data.tags.find((t) => t.name === "Expertise");
r = await call("PUT", `/api/tags/${expertise.id}`, { name: "maps" });
ok("renaming a tag to another's name folds them", r.data.merged === true && r.data.tag.id === maps.id);
r = await call("GET", `/api/sections/${secB}/lines`);
ok("fold: the line carries one tag", r.data.lines[0].tags.map((t) => t.name).join("|") === "Maps");
r = await call("PUT", `/api/tags/${maps.id}`, { name: "Mental maps" });
ok("rename a tag", r.data.merged === false && r.data.tag.name === "Mental maps");
r = await call("DELETE", `/api/lines/${lineB.id}/tags/${maps.id}`);
ok("take a tag off a line", r.data.line.tags.length === 0);
const kt = (await call("GET", "/api/tags")).data.tags.find((t) => t.name === "knowledge transfer");
r = await call("DELETE", `/api/tags/${kt.id}`);
ok("remove a tag everywhere", r.status === 200 && !(await call("GET", "/api/tags")).data.tags.some((t) => t.id === kt.id));

// ---- citations: one citation, several lines
r = await call("POST", "/api/citations", { text: "Siegel & White, 1975", locator: "p. 10", line_ids: [linesA[0].id, linesA[1].id] });
const cite = r.data.citation;
ok("citation: one citation backs two lines", r.data.lines.length === 2 && r.data.lines.every((l) => l.citations.length === 1 && l.citations[0].id === cite.id && l.citations[0].locator === "p. 10"));
ok("citation: status untouched", r.data.lines[0].status === "mined");
r = await call("POST", "/api/citations", { text: "", line_ids: [linesA[0].id] });
ok("citation: needs some text", r.status === 400);
r = await call("POST", "/api/citations", { text: "Nowhere", line_ids: [999999] });
ok("citation: needs a line", r.status === 400);
r = await call("POST", `/api/citations/${cite.id}/lines`, { line_ids: [linesA[2].id] });
ok("citation: put on one more line", r.data.lines[0].citations[0].id === cite.id);
r = await call("GET", `/api/citations?source=${srcA}`);
ok("citations of a source, with how many lines", r.data.citations.length === 1 && r.data.citations[0].lines === 3);
r = await call("GET", `/api/citations?source=${srcB}`);
ok("citations of the other source: none", r.data.citations.length === 0);
r = await call("GET", "/api/search?q=siegel");
ok("search finds the citation's lines", r.data.lines.length === 3);
r = await call("PUT", `/api/citations/${cite.id}`, { text: "Siegel & White (1975)", locator: "" });
ok("citation: edited once, every line follows", r.data.lines.length === 3 && r.data.lines.every((l) => l.citations[0].text === "Siegel & White (1975)" && l.citations[0].locator === null));
r = await call("DELETE", `/api/citations/${cite.id}/lines/${linesA[2].id}`);
ok("citation: off one line, still on the others", r.data.line.citations.length === 0 && (await call("GET", `/api/citations?source=${srcA}`)).data.citations[0].lines === 2);

// ---- search
r = await call("GET", `/api/search?source=${srcA}&q=map%20whole`);
ok("search: every word must match", r.data.lines.length === 1 && r.data.lines[0].text.includes("map of the whole"));
r = await call("GET", `/api/search?source=${srcA}&q=${encodeURIComponent('"whole map"')}`);
ok("search: quoted words match as one phrase", r.data.lines.length === 0);
r = await call("GET", `/api/search?source=${srcA}&q=${encodeURIComponent('"map of the"')}`);
ok("search: quoted phrase found", r.data.lines.length === 1);
r = await call("GET", "/api/search?q=pieces");
ok("search with no source: every source", r.data.lines.length === 1 && r.data.lines[0].source_id === srcB);
r = await call("GET", `/api/search?source=${srcA}&q=pieces`);
ok("search with a source: that source only", r.data.lines.length === 0);
r = await call("GET", `/api/search?q=${encodeURIComponent("Headline / Title")}`);
ok("search by a label's name now finds yields made under its old name", r.data.lines.length === 1 && r.data.lines[0].id === linesA[0].id);

// ---- re-ingest, export, housekeeping
await call("POST", `/api/lines/${lineB.id}/tags`, { names: ["Kept"] });
r = await call("POST", "/api/ingest", { source: B, section: { url: "http://example.test/b/1.html", number: "1", title: "Uno", ord: 1 }, blocks: ["Replacement."] });
ok("re-ingest: a section with a tagged Inbox line is left untouched", r.data.skipped === true);
await call("POST", "/api/citations", { text: "Only on B", line_ids: [lineB.id] });
r = await call("GET", `/api/export?source=${srcA}`);
const ex = r.data.sections[0].lines;
ok("export: labels, versions, tags and citations travel along", ex[0].yields[0].kind === "Headline" && ex[0].yields[0].label_now === "Headline / Title" && ex[0].yields[0].created_at && ex[0].citations.length === 1 && Array.isArray(r.data.label_menus) && r.data.label_menus.length >= 3);
r = await call("DELETE", `/api/sources/${srcB}`);
r = await call("GET", "/api/tags");
ok("removing a source removes tags only it used", !r.data.tags.some((t) => t.name === "Kept"));
r = await call("GET", "/api/citations");
ok("removing a source removes citations only it used", !r.data.citations.some((c) => c.text === "Only on B") && r.data.citations.some((c) => c.text.startsWith("Siegel")));
r = await call("DELETE", `/api/sections/${secA}`);
r = await call("GET", "/api/citations");
ok("removing a section removes its citations", r.data.citations.length === 0);
await call("PUT", "/api/labels", { labels: DEFAULTS });

console.log(fails ? `\n${fails} FAILED` : "\nall v2.0 tests passed");
process.exit(fails ? 1 : 0);
