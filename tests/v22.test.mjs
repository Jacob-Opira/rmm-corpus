// v2.2 at the receiving address: every saved action on record (with what it
// replaced or removed), a source's synopsis, picture and tags, the open
// questions for Upcoming, and the image store's list.
// Runs against a local `wrangler dev`. Invented text only; empties the store.
// For the image list: IMAGES_INDEX=http://127.0.0.1:8799/images.json in .dev.vars
// and `python3 -m http.server 8799 -d tests/fixtures/images` running.
const BASE = process.env.BASE || "http://127.0.0.1:8787";
let fails = 0;
const ok = (name, cond, extra = "") => { if (!cond) { fails++; console.log("FAIL", name, extra); } else console.log("ok  ", name); };
const call = async (method, path, body) => {
  const res = await fetch(BASE + path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  return { status: res.status, data };
};
const DEFAULTS = ["Headline", "Body thesis", "Angle", "Read on the author", "Lead", "Ambiguity", "Seed for other work"];
const last = async (source) => (await call("GET", `/api/history?source=${source}&limit=1`)).data.history[0];

await call("PUT", "/api/labels", { labels: [...DEFAULTS, "Open question"] });
let st = await call("GET", "/api/state");
for (const s of st.data.sources) await call("DELETE", `/api/sources/${s.id}`);
for (const t of (await call("GET", "/api/tags")).data.tags) await call("DELETE", `/api/tags/${t.id}`);

const A = (await call("POST", "/api/ingest", { source: { url: "http://example.test/a/index.html", title: "Book A", author: "A. Author" },
  section: { url: "http://example.test/a/1.html", number: "1", title: "One", ord: 1 }, blocks: ["First line. Second line.", "Third line?"] })).data;
const LA = (await call("GET", `/api/sections/${A.section_id}/lines`)).data.lines;

// ---- the record
let h = await last(A.source_id);
ok("ingest is on record, without the text twice", h.method === "POST" && h.path === "/api/ingest" && h.body.blocks === 2 && h.body.result.section_id === A.section_id, JSON.stringify(h));
await call("POST", `/api/lines/${LA[0].id}/file`);
h = await last(A.source_id);
ok("a verdict is on record, with the status it replaced", h.path === `/api/lines/${LA[0].id}/file` && h.before.line.status === "inbox");
let r = await call("POST", `/api/lines/${LA[1].id}/yields`, { kind: "Headline", note: "Kept forever." });
const yid = r.data.line.yields[0].id;
await call("DELETE", `/api/yields/${yid}`);
h = await last(A.source_id);
ok("a removed yield is archived whole: kind, note, time", h.method === "DELETE" && h.before.yield.id === yid && h.before.yield.note === "Kept forever." && h.before.yield.kind === "Headline" && h.before.yield.created_at);
r = await call("POST", `/api/lines/${LA[2].id}/tags`, { names: ["keep"] });
const tagId = r.data.line.tags[0].id;
await call("DELETE", `/api/lines/${LA[2].id}/tags/${tagId}`);
h = await last(A.source_id);
ok("a tag taken off a line is on record with its name", h.before.tag.name === "keep" && h.before.line_id === LA[2].id);
await call("POST", `/api/lines/${LA[2].id}/join`, { to: LA[1].id });
await call("DELETE", `/api/lines/${LA[2].id}/cluster`);
h = await last(A.source_id);
ok("leaving a cluster is on record with the cluster it left", h.before.cluster_id && h.before.cluster_lines.length === 2);

// re-loading an untouched section keeps the old lines on record
const B = (await call("POST", "/api/ingest", { source: { url: "http://example.test/b/index.html", title: "Book B" },
  section: { url: "http://example.test/b/1.html", number: "1", title: "Uno", ord: 1 }, blocks: ["Old wording."] })).data;
await call("POST", "/api/ingest", { source: { url: "http://example.test/b/index.html", title: "Book B" },
  section: { url: "http://example.test/b/1.html", number: "1", title: "Uno", ord: 1 }, blocks: ["New wording."] });
h = await last(B.source_id);
ok("replaced lines are on record", h.before.section.lines[0].text === "Old wording.");

// removing a section and a source archives everything in them
const A2 = (await call("POST", "/api/ingest", { source: { url: "http://example.test/a/index.html", title: "Book A" },
  section: { url: "http://example.test/a/2.html", number: "2", title: "Two", ord: 2 }, blocks: ["Gone soon."] })).data;
const L2 = (await call("GET", `/api/sections/${A2.section_id}/lines`)).data.lines;
await call("POST", `/api/lines/${L2[0].id}/yields`, { kind: "Angle", phrase: "Gone", note: "still here after" });
await call("DELETE", `/api/sections/${A2.section_id}`);
h = await last(A.source_id);
ok("a removed section is archived whole, yields included", h.path === `/api/sections/${A2.section_id}` && h.before.section.lines[0].text === "Gone soon." && h.before.section.lines[0].yields[0].note === "still here after");
await call("PUT", `/api/sources/${B.source_id}`, { synopsis: "To be removed.", tags: ["revisit"] });
await call("DELETE", `/api/sources/${B.source_id}`);
h = await last(B.source_id);
ok("a removed source is archived whole: fields, tags, sections, lines", h.before.source.title === "Book B" && h.before.source.synopsis === "To be removed." && h.before.source.tags.join() === "revisit" && h.before.sections[0].lines[0].text === "New wording.");
r = await call("GET", "/api/history?limit=500");
ok("the record keeps the removed source's entries", r.data.history.filter((x) => x.source_id === B.source_id).length >= 4);
ok("reading is not on record", !r.data.history.some((x) => x.method === "GET"));
r = await call("GET", `/api/export?source=${A.source_id}`);
ok("export carries the source's record", Array.isArray(r.data.history) && r.data.history.length >= 6 && r.data.history[0].path === "/api/ingest");

// ---- a source's own fields
r = await call("PUT", `/api/sources/${A.source_id}`, { synopsis: "  A book about minds.  ", image: "https://example.test/a.png", tags: "trending, AI" });
ok("synopsis, picture and tags saved", r.data.source.synopsis === "A book about minds." && r.data.source.image === "https://example.test/a.png" && r.data.source.tags.join("|") === "AI|trending");
h = await last(A.source_id);
ok("the edit is on record with the fields it replaced", h.method === "PUT" && h.before.source.synopsis === null && h.before.tags.length === 0);
r = await call("PUT", `/api/sources/${A.source_id}`, { add_tags: ["revisit"], remove_tags: ["trending"] });
ok("a mark on and a mark off, one call each", r.data.source.tags.join("|") === "AI|revisit");
r = await call("PUT", `/api/sources/${A.source_id}`, { title: "Book A, retitled" });
ok("only what is sent changes", r.data.source.title === "Book A, retitled" && r.data.source.synopsis === "A book about minds." && r.data.source.tags.length === 2);
r = await call("PUT", `/api/sources/${A.source_id}`, { title: "  " });
ok("a title cannot be emptied", r.status === 400);
r = await call("PUT", "/api/sources/999999", { synopsis: "x" });
ok("unknown source", r.status === 404);
st = await call("GET", "/api/state");
const sa = st.data.sources.find((s) => s.id === A.source_id);
const work = (await call("GET", `/api/history?source=${A.source_id}&limit=50`)).data.history.find((x) => !x.path.startsWith("/api/sources/"));
ok("state: synopsis, picture, tags and when you last worked on it", sa.synopsis === "A book about minds." && sa.image && sa.tags.includes("revisit") && sa.last_at === work.at);
ok("editing the card is not work on the source", sa.last_at < h.at);
r = await call("GET", "/api/tags");
ok("tags on sources counted, shared with lines", r.data.tags.find((t) => t.name === "revisit").sources === 1);
await call("POST", `/api/lines/${LA[1].id}/tags`, { names: ["Revisit"] });
r = await call("GET", "/api/tags");
ok("one tag for a source and a line", r.data.tags.filter((t) => t.name.toLowerCase() === "revisit").length === 1 && r.data.tags.find((t) => t.name === "revisit").lines === 1);
await call("DELETE", `/api/lines/${LA[1].id}/tags/${r.data.tags.find((t) => t.name === "revisit").id}`);
r = await call("GET", "/api/tags");
ok("taking it off the line leaves it on the source", r.data.tags.some((t) => t.name === "revisit" && t.sources === 1));

// ---- Upcoming: open questions
r = await call("POST", `/api/lines/${LA[2].id}/yields`, { kind: "Open question" });
const Q = (await call("POST", "/api/ingest", { source: { url: "http://example.test/q/index.html", title: "Open questions" },
  section: { url: "http://example.test/q/1.html", number: "1", title: "List", ord: 1 }, blocks: ["Does the corpus need X?", "Is Y still true?"] })).data;
r = await call("GET", "/api/upcoming");
ok("upcoming: the line under Open question", r.data.lines.length === 1 && r.data.lines[0].id === LA[2].id && r.data.lines[0].source_title === "Book A, retitled");
await call("PUT", `/api/sources/${Q.source_id}`, { add_tags: ["upcoming"] });
r = await call("GET", "/api/upcoming");
ok("upcoming: the Inbox lines of a source tagged upcoming", r.data.lines.length === 3 && r.data.lines.some((l) => l.text === "Is Y still true?"));
const QL = (await call("GET", `/api/sections/${Q.section_id}/lines`)).data.lines;
await call("POST", `/api/lines/${QL[0].id}/file`);
r = await call("GET", "/api/upcoming");
ok("upcoming: an entry dealt with leaves the row", r.data.lines.length === 2);

// ---- the image store
r = await call("GET", "/api/images");
ok("images: the store's list, with full addresses", r.status === 200 && (r.data.images.length === 0 ? Boolean(r.data.error) : r.data.images.every((i) => /^https?:\/\//.test(i.url))), JSON.stringify(r.data).slice(0, 200));
if (r.data.images.length) ok("images: names and addresses from the list", r.data.images[0].name === "first picture.png" && r.data.images[0].url.endsWith("/uploads/first%20picture.png"));

// leave the store as the other tests expect it
st = await call("GET", "/api/state");
for (const s of st.data.sources) await call("DELETE", `/api/sources/${s.id}`);
await call("PUT", "/api/labels", { labels: DEFAULTS });
console.log(fails ? `\n${fails} FAILED` : "\nall v2.2 tests passed");
process.exit(fails ? 1 : 0);
