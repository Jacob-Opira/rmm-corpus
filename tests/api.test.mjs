// End-to-end test of the receiving address against a local `wrangler dev`.
// Uses invented text only.
const BASE = process.env.BASE || "http://127.0.0.1:8787";
const HEADERS = process.env.ACCESS ? { "Cf-Access-Jwt-Assertion": "test" } : {};
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fails++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const call = async (method, path, body) => {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json", ...HEADERS }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
};

const SRC = { url: "http://example.test/book/index.html", title: "A Test Book", author: "T. Writer" };
const sec = (n, title) => ({ url: `http://example.test/book/s${n}.html`, number: String(n), title, ord: n });

// clean slate
await call("PUT", "/api/labels", { labels: ["Headline", "Body thesis", "Angle", "Read on the author", "Lead", "Ambiguity", "Seed for other work"] });
let st = await call("GET", "/api/state");
for (const s of st.data.sources) await call("DELETE", `/api/sources/${s.id}`);

// ingest
let r = await call("POST", "/api/ingest", { source: SRC, section: sec(0, "Opening"), blocks: ["Keep it plain, but not plainer.", "—A. Writer", "This is the first line. This is the second? Here is a third!", "A new paragraph starts here."] });
ok("ingest: 200", r.status === 200 && r.data.skipped === false, JSON.stringify(r));
ok("ingest: 5 lines (attribution joined)", r.data.lines === 5, JSON.stringify(r.data));
const sectionId = r.data.section_id, sourceId = r.data.source_id;

r = await call("POST", "/api/ingest", { source: SRC, section: sec(1, "Second"), blocks: ["Only one line here."] });
ok("ingest: second section, same source", r.data.source_id === sourceId && r.data.lines === 1);

r = await call("POST", "/api/ingest", { source: SRC, section: sec(2, "Empty"), blocks: ["   ", ""] });
ok("ingest: empty section skipped", r.data.skipped === true && r.data.lines === 0);
r = await call("POST", "/api/ingest", { source: SRC, section: sec(9, "Timed"), blocks: [{ text: "A timed line.", ref: "00:00:01,000 --> 00:00:02,000" }] });
{ const got = await call("GET", `/api/sections/${r.data.section_id}/lines`);
  ok("ingest: a block's reference is kept on its lines", got.data.lines[0].ref === "00:00:01,000 --> 00:00:02,000", JSON.stringify(got.data.lines[0]));
  await call("DELETE", `/api/sections/${r.data.section_id}`); }
r = await call("POST", "/api/ingest", { source: {}, section: {}, blocks: ["x"] });
ok("ingest: missing addresses refused", r.status === 400);

// state + sections + lines
st = await call("GET", "/api/state");
const s0 = st.data.sources[0];
ok("state: one source, 2 sections, 6 inbox", st.data.sources.length === 1 && s0.sections === 2 && s0.total === 6 && s0.inbox === 6 && s0.filed === 0 && s0.mined === 0, JSON.stringify(s0));
ok("state: seven labels", st.data.labels.length === 7);
r = await call("GET", `/api/sources/${sourceId}/sections`);
ok("sections: ordered, counted", r.data.sections.length === 2 && r.data.sections[0].number === "0" && r.data.sections[0].inbox === 5);
r = await call("GET", `/api/sections/${sectionId}/lines`);
const lines = r.data.lines;
ok("lines: order and addresses", lines.length === 5 && lines[0].para === 1 && lines[0].pos === 1 && lines[1].para === 2 && lines[3].pos === 3 && lines[4].para === 3);
ok("lines: attribution text", lines[0].text === "Keep it plain, but not plainer. —A. Writer", lines[0].text);

// verdicts
r = await call("POST", `/api/lines/${lines[0].id}/file`);
ok("file: line becomes filed", r.data.line.status === "filed");
r = await call("POST", `/api/lines/${lines[1].id}/yields`, { kind: "Headline", phrase: "the first line", note: "Could carry a piece." });
ok("yield: line becomes mined", r.data.line.status === "mined" && r.data.line.yields.length === 1 && r.data.line.yields[0].phrase === "the first line");
r = await call("POST", `/api/lines/${lines[1].id}/yields`, { kind: "Seed for other work", note: "For another project." });
ok("yield: a second yield on the same line", r.data.line.yields.length === 2);
const yieldIds = r.data.line.yields.map((y) => y.id);
r = await call("POST", `/api/lines/${lines[1].id}/yields`, { note: "no kind" });
ok("yield: kind required", r.status === 400);
r = await call("POST", `/api/lines/${lines[1].id}/file`);
ok("file: refused while the line has yields", r.status === 409);
r = await call("POST", `/api/lines/${lines[0].id}/yields`, { kind: "Angle", note: "Pulled back on a later pass." });
ok("filed line can be pulled back and mined", r.data.line.status === "mined");
const pulledYield = r.data.line.yields[0].id;
r = await call("DELETE", `/api/yields/${pulledYield}`);
ok("removing the last yield returns the line to inbox", r.data.line.status === "inbox" && r.data.line.yields.length === 0);
r = await call("POST", `/api/lines/${lines[0].id}/file`);
r = await call("POST", `/api/lines/${lines[0].id}/reset`);
ok("reset: filed goes back to inbox", r.data.line.status === "inbox");
r = await call("POST", `/api/lines/${lines[1].id}/reset`);
ok("reset: mined line keeps its yields and stays mined", r.data.line.status === "mined" && r.data.line.yields.length === 2);
r = await call("DELETE", `/api/yields/${yieldIds[0]}`);
ok("removing one of two yields keeps it mined", r.data.line.status === "mined" && r.data.line.yields.length === 1);
r = await call("POST", `/api/lines/999999/file`);
ok("unknown line: 404", r.status === 404);
await call("POST", `/api/lines/${lines[2].id}/file`);

// re-ingest protection
r = await call("POST", "/api/ingest", { source: SRC, section: sec(0, "Opening"), blocks: ["Different text entirely."] });
ok("re-ingest: a section with verdicts is left untouched", r.data.skipped === true);
r = await call("GET", `/api/sections/${sectionId}/lines`);
ok("re-ingest: lines unchanged", r.data.lines.length === 5 && r.data.lines[1].status === "mined");
r = await call("POST", "/api/ingest", { source: SRC, section: sec(1, "Second, retitled"), blocks: ["Replaced line one. Replaced line two."] });
ok("re-ingest: an untouched section is refreshed, not duplicated", r.data.skipped === false && r.data.lines === 2);
r = await call("GET", `/api/sources/${sourceId}/sections`);
ok("re-ingest: still two sections", r.data.sections.length === 2 && r.data.sections[1].title === "Second, retitled" && r.data.sections[1].total === 2);

// search
r = await call("GET", `/api/search?source=${sourceId}&q=second`);
ok("search: text match across sections", r.data.lines.length === 1 && r.data.lines[0].section_number === "0", JSON.stringify(r.data.lines.map((l) => l.text)));
r = await call("GET", `/api/search?source=${sourceId}&q=another%20project`);
ok("search: matches a yield's note", r.data.lines.length === 1 && r.data.lines[0].id === lines[1].id);
r = await call("GET", `/api/search?source=${sourceId}&status=filed`);
ok("search: filed lines only", r.data.lines.length === 1 && r.data.lines[0].id === lines[2].id);
r = await call("GET", `/api/search?source=${sourceId}&kind=Seed%20for%20other%20work`);
ok("search: by kind", r.data.lines.length === 1);
r = await call("GET", `/api/search?source=${sourceId}&q=100%25`);
ok("search: wildcard characters are literal", r.data.lines.length === 0);

// labels
r = await call("PUT", "/api/labels", { labels: ["Headline", " Used in ", "Headline", ""] });
ok("labels: cleaned and saved", JSON.stringify(r.data.labels) === JSON.stringify(["Headline", "Used in"]));
r = await call("PUT", "/api/labels", { labels: [] });
ok("labels: empty menu refused", r.status === 400);
st = await call("GET", "/api/state");
ok("labels: persisted", st.data.labels.length === 2);
await call("PUT", "/api/labels", { labels: ["Headline", "Body thesis", "Angle", "Read on the author", "Lead", "Ambiguity", "Seed for other work"] });

// export
r = await call("GET", `/api/export?source=${sourceId}`);
ok("export: whole source with verdicts and yields", r.data.sections.length === 2 && r.data.sections[0].lines[1].yields.length === 1 && r.data.source.title === "A Test Book");

// housekeeping
r = await call("DELETE", `/api/sections/${r.data.sections[1].id}`);
ok("remove section: source stays", r.data.source_removed === false);
r = await call("DELETE", `/api/sections/${sectionId}`);
ok("remove last section: source goes too", r.data.source_removed === true);
st = await call("GET", "/api/state");
ok("clean again", st.data.sources.length === 0);
r = await call("GET", "/api/nothing");
ok("unknown address: 404", r.status === 404);
r = await fetch(BASE + "/api/ingest", { method: "POST", headers: { "content-type": "application/json", ...HEADERS }, body: "{not json" });
ok("bad JSON: 400", r.status === 400);

console.log(fails ? `\n${fails} FAILED` : "\nall receiving-address tests passed");
process.exit(fails ? 1 : 0);
