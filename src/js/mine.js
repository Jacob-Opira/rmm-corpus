// RMM Corpus: the mining station.
//
// Lines arrive as Inbox. Each one gets a verdict:
//   filed  - noted, nothing to work on now (can be pulled back later)
//   mined  - it yielded something; each yield has a kind, an optional phrase
//            and a note. One line can carry several yields.
// Beside the verdict a line can carry tags (what it is about, an open set) and
// citations (where it came from; one citation can back several lines). The
// label menu is versioned: a yield keeps the kind it was given, and shows the
// label's current name when that has changed since.
// Everything is stored through /api/* (worker/index.js).

const root = document.getElementById("mine");
const STATUSES = ["inbox", "filed", "mined"];
const STATUS_NAMES = { all: "All", inbox: "Inbox", filed: "Filed", mined: "Mined" };

const state = {
  sources: [],
  labels: [],
  menu: [],         // the current label menu: [{ id, name }]
  menuVersion: 0,
  tags: [],         // every tag, for suggestions: [{ id, name, lines }]
  citations: [],    // citations in the open source: [{ id, text, locator, lines }]
  sourceId: null,
  sections: [],
  sectionId: null,
  lines: [],        // lines of the current section
  view: [],         // the lines on screen (a snapshot; verdicts update them in place)
  cursor: 0,
  scope: "section", // "section", "source" or "everything"
  filter: "all",
  query: "",
  more: false,
  composer: null,   // { lineId, mode: "yield" | "tag" | "cite", kind, phrase }
  panel: null,      // "add" | "labels" | "keys" | "tags" | null
  addInto: "this", // Add text: "this" (the open source) or "new"
  ticked: new Set(), // line ids ticked for a cluster
  picking: null,    // line id waiting for "belongs with" to be clicked
};

// ---------------------------------------------------------------- helpers

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, "");
    else node.setAttribute(key, value);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    throw new Error("Could not reach the corpus. If your sign-in has expired, reload the page.");
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw new Error((data && data.error) || `The corpus answered ${res.status}.`);
  if (data === null) throw new Error("Unexpected answer from the corpus. If your sign-in has expired, reload the page.");
  return data;
}

function say(text, isError = false) {
  const msg = document.getElementById("mine-msg");
  if (!msg) return;
  msg.textContent = text || "";
  msg.hidden = !text;
  msg.classList.toggle("is-error", Boolean(isError));
}

async function guard(action) {
  try {
    say("");
    return await action();
  } catch (err) {
    say(err.message || String(err), true);
    return undefined;
  }
}

const source = () => state.sources.find((s) => s.id === state.sourceId) || null;
const section = () => state.sections.find((s) => s.id === state.sectionId) || null;
const currentLine = () => state.view[state.cursor] || null;
const stampOf = (line) => `${line.para}.${line.pos}`;
const sectionName = (sec) => (sec.number ? `${sec.number} · ${sec.title}` : sec.title);

function syncAddress() {
  const params = new URLSearchParams();
  if (state.sourceId) params.set("source", state.sourceId);
  if (state.sectionId) params.set("section", state.sectionId);
  const query = params.toString();
  history.replaceState(null, "", query ? `?${query}` : location.pathname);
}

// ---------------------------------------------------------------- loading

async function loadState() {
  const data = await api("GET", "/api/state");
  state.sources = data.sources;
  state.labels = data.labels;
  state.menu = data.menu || data.labels.map((name) => ({ id: null, name }));
  state.menuVersion = data.menu_version || 0;
  await loadTags();
}

async function loadTags() {
  const data = await api("GET", "/api/tags");
  state.tags = data.tags;
}

async function loadCitations() {
  if (!state.sourceId) { state.citations = []; return; }
  const data = await api("GET", `/api/citations?source=${state.sourceId}`);
  state.citations = data.citations;
}

// How a tag is written in the search box: #word, or #"two words".
const tagQuery = (name) => (/\s|"/.test(name) ? `#"${name.replace(/"/g, "")}"` : `#${name}`);

async function openSource(id, wantedSection = null, wantedLine = null) {
  state.sourceId = id;
  const data = await api("GET", `/api/sources/${id}/sections`);
  state.sections = data.sections;
  await loadCitations();
  let target = state.sections.find((s) => s.id === wantedSection);
  if (!target) target = state.sections.find((s) => s.inbox > 0) || state.sections[0] || null;
  if (target) await openSection(target.id, wantedLine);
  else { state.sectionId = null; state.lines = []; state.view = []; render(); }
}

async function openSection(id, wantedLine = null) {
  const data = await api("GET", `/api/sections/${id}/lines`);
  state.sectionId = id;
  state.lines = data.lines.map((line) => ({
    ...line,
    section_id: id,
    section_number: data.section.number,
    section_title: data.section.title,
  }));
  state.scope = "section";
  state.query = "";
  state.composer = null;
  if (wantedLine) state.filter = "all";
  await snapshotView();
  let index = wantedLine ? state.view.findIndex((l) => l.id === wantedLine) : -1;
  if (index < 0) index = state.view.findIndex((l) => l.status === "inbox");
  state.cursor = Math.max(index, 0);
  syncAddress();
  render();
  scrollToCursor();
}

// The view is a snapshot: a line stays on screen after its verdict changes,
// so the page does not jump while you work. Choosing a filter takes a new one.
async function snapshotView() {
  state.more = false;
  if (state.scope === "section" && !state.query) {
    state.view = state.lines.filter((l) => state.filter === "all" || l.status === state.filter);
    return;
  }
  // Everything: every source. Otherwise a search covers the open source.
  const params = new URLSearchParams({ source: state.scope === "everything" ? 0 : state.sourceId });
  if (state.query) params.set("q", state.query);
  if (state.filter !== "all") params.set("status", state.filter);
  const data = await api("GET", `/api/search?${params}`);
  // Reuse the objects of the open section so verdicts stay in step.
  const known = new Map(state.lines.map((l) => [l.id, l]));
  state.view = data.lines.map((l) => known.get(l.id) || l);
  state.more = data.more;
}

async function retake() {
  state.composer = null;
  await snapshotView();
  state.cursor = 0;
  render();
}

// ---------------------------------------------------------------- verdicts

function applyLine(updated) {
  const targets = [state.lines.find((l) => l.id === updated.id), state.view.find((l) => l.id === updated.id)];
  const first = targets.find(Boolean);
  if (!first) return;
  const before = first.status;
  for (const target of targets) {
    if (!target) continue;
    target.status = updated.status;
    target.yields = updated.yields;
    target.tags = updated.tags || [];
    target.citations = updated.citations || [];
    target.cluster = updated.cluster || null;
  }
  if (before !== updated.status) {
    const sec = state.sections.find((s) => s.id === first.section_id);
    if (sec) { sec[before] -= 1; sec[updated.status] += 1; }
    const src = state.sources.find((s) => s.id === (first.source_id || (sec ? state.sourceId : null)));
    if (src) { src[before] -= 1; src[updated.status] += 1; }
  }
  refreshLine(first.id);
  renderCounts();
  renderSectionPicker();
}

async function fileLine(line) {
  if (!line) return;
  if (line.status === "mined") { say("This line has yields. Remove them first if you want to file it.", true); return; }
  const data = await guard(() => api("POST", `/api/lines/${line.id}/file`));
  if (!data) return;
  applyLine(data.line);
  moveCursor(1);
}

async function resetLine(line) {
  if (!line) return;
  const data = await guard(() => api("POST", `/api/lines/${line.id}/reset`));
  if (data) applyLine(data.line);
}

async function saveYield(line, label, phrase, note) {
  const data = await guard(() => api("POST", `/api/lines/${line.id}/yields`, { label_id: label.id, kind: label.name, phrase, note }));
  if (!data) return false;
  state.composer = null;
  applyLine(data.line);
  // A Reference/Citation yield with a phrase also made a citation.
  if (phrase && /citation|reference/i.test(label.name)) guard(loadCitations);
  return true;
}

async function removeYield(yieldId) {
  const data = await guard(() => api("DELETE", `/api/yields/${yieldId}`));
  if (data) applyLine(data.line);
}

async function saveTags(line, text) {
  const names = String(text || "").split(",").map((t) => t.replace(/^#+/, "").trim()).filter(Boolean);
  if (!names.length) { say("Type a tag first.", true); return false; }
  const data = await guard(() => api("POST", `/api/lines/${line.id}/tags`, { names }));
  if (!data) return false;
  state.composer = null;
  applyLine(data.line);
  await guard(loadTags);
  return true;
}

async function removeTag(line, tagId) {
  const data = await guard(() => api("DELETE", `/api/lines/${line.id}/tags/${tagId}`));
  if (data) { applyLine(data.line); await guard(loadTags); }
}

// A citation backs the line it is made on and, if asked, the lines after it
// in the same section: one citation for the whole cluster.
async function saveCitation(line, text, locator, extra) {
  const ids = [line.id];
  const start = state.view.findIndex((l) => l.id === line.id);
  for (let i = start + 1; i < state.view.length && ids.length <= extra; i++) {
    if (state.view[i].section_id !== line.section_id) break;
    ids.push(state.view[i].id);
  }
  const data = await guard(() => api("POST", "/api/citations", { text, locator, line_ids: ids }));
  if (!data) return false;
  state.composer = null;
  for (const updated of data.lines) applyLine(updated);
  await guard(loadCitations);
  return true;
}

async function attachCitation(line, citationId) {
  const data = await guard(() => api("POST", `/api/citations/${citationId}/lines`, { line_ids: [line.id] }));
  if (!data) return;
  state.composer = null;
  for (const updated of data.lines) applyLine(updated);
  await guard(loadCitations);
}

async function detachCitation(line, citationId) {
  const data = await guard(() => api("DELETE", `/api/citations/${citationId}/lines/${line.id}`));
  if (data) { applyLine(data.line); await guard(loadCitations); }
}

// ---- clusters: lines that belong together

function applyLines(list) {
  for (const updated of list) applyLine(updated);
}

// The line on screen just above this one.
function lineAbove(line) {
  const index = state.view.findIndex((l) => l.id === line.id);
  return index > 0 ? state.view[index - 1] : null;
}

async function joinTo(line, target) {
  if (!line || !target || line.id === target.id) return;
  const data = await guard(() => api("POST", `/api/lines/${line.id}/join`, { to: target.id }));
  if (!data) return;
  applyLines(data.lines);
  say(`In a cluster of ${data.cluster.size} lines.`);
}

async function joinAbove(line) {
  const above = line && lineAbove(line);
  if (!above) { say("There is no line above this one.", true); return; }
  await joinTo(line, above);
}

// "Belongs with" a line further back: the next line clicked is the one.
function startPicking(line) {
  if (!line) return;
  state.picking = line.id;
  root.classList.add("is-picking");
  say(`Click the line ${stampOf(line)} belongs with. Esc stops.`);
}

function stopPicking() {
  state.picking = null;
  root.classList.remove("is-picking");
}

async function leaveCluster(line) {
  const data = await guard(() => api("DELETE", `/api/lines/${line.id}/cluster`));
  if (data) applyLines(data.lines);
}

function toggleTick(line) {
  if (!line) return;
  if (state.ticked.has(line.id)) state.ticked.delete(line.id);
  else state.ticked.add(line.id);
  refreshLine(line.id);
  renderTickbar();
}

async function makeCluster(tags) {
  const ids = [...state.ticked];
  const data = await guard(() => api("POST", "/api/clusters", { line_ids: ids, tags }));
  if (!data) return;
  state.ticked.clear();
  applyLines(data.lines);
  for (const id of ids) refreshLine(id);
  renderTickbar();
  if (tags && tags.trim()) await guard(loadTags);
  say(`Cluster of ${data.cluster.size} lines saved.`);
}

async function tagCluster(line, text) {
  const names = String(text || "").split(",").map((t) => t.replace(/^#+/, "").trim()).filter(Boolean);
  if (!names.length) { say("Type a tag first.", true); return false; }
  const data = await guard(() => api("POST", `/api/clusters/${line.cluster.id}/tags`, { names }));
  if (!data) return false;
  state.composer = null;
  applyLines(data.lines);
  refreshLine(line.id);
  await guard(loadTags);
  return true;
}

function renderTickbar() {
  const bar = document.getElementById("mine-tickbar");
  if (!bar) return;
  const n = state.ticked.size;
  bar.hidden = n === 0;
  if (!n) { bar.replaceChildren(); return; }
  const tags = el("input", { type: "text", class: "mine-field", id: "mine-clustertags", list: "mine-taglist-bar", autocomplete: "off",
    placeholder: "Tags for the cluster (optional), comma between. Enter saves." });
  const make = () => makeCluster(tags.value);
  tags.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); make(); } });
  bar.replaceChildren(
    el("span", { class: "mine-tickcount" }, `${n} ${n === 1 ? "line" : "lines"} ticked`),
    tags,
    el("datalist", { id: "mine-taglist-bar" }, state.tags.map((t) => el("option", { value: t.name }))),
    el("button", { type: "button", class: "mine-btn is-primary", disabled: n < 2, onclick: make }, "Make cluster"),
    el("button", { type: "button", class: "mine-btn", onclick: () => { const ids = [...state.ticked]; state.ticked.clear(); ids.forEach(refreshLine); renderTickbar(); } }, "Untick all"));
}

// Clicking a tag looks for it everywhere.
async function searchTag(name) {
  state.scope = "everything";
  state.query = tagQuery(name);
  state.filter = "all";
  state.panel = null;
  await retake();
}

// ---------------------------------------------------------------- cursor

function setCursor(index, scroll = true) {
  if (!state.view.length) return;
  const next = Math.min(Math.max(index, 0), state.view.length - 1);
  if (state.composer) { state.composer = null; refreshLine(currentLine().id); }
  const old = root.querySelector(".mine-line.is-current");
  if (old) old.classList.remove("is-current");
  state.cursor = next;
  const node = lineNode(currentLine().id);
  if (node) node.classList.add("is-current");
  if (scroll) scrollToCursor();
}

function moveCursor(step) { setCursor(state.cursor + step); }

function nextInbox() {
  for (let i = state.cursor + 1; i < state.view.length; i++) {
    if (state.view[i].status === "inbox") { setCursor(i); return; }
  }
  say("No more Inbox lines below this one.");
}

function scrollToCursor() {
  const line = currentLine();
  const node = line && lineNode(line.id);
  if (node) node.scrollIntoView({ block: "center", behavior: "auto" });
}

async function stepSection(step) {
  const index = state.sections.findIndex((s) => s.id === state.sectionId);
  const target = state.sections[index + step];
  if (target) await guard(() => openSection(target.id));
}

// ---------------------------------------------------------------- rendering

const lineNode = (id) => root.querySelector(`.mine-line[data-id="${id}"]`);

function render() {
  root.replaceChildren();
  root.append(el("p", { class: "mine-msg", id: "mine-msg", role: "status", hidden: true }));
  if (!state.sources.length) { renderEmpty(); return; }

  // Search first: one box over everything, with its reach beside it.
  root.append(
    el("div", { class: "mine-bar mine-searchbar" },
      el("input", { type: "search", id: "mine-search", placeholder: searchHint(), "aria-label": "Search", autocomplete: "off", value: state.query, oninput: onSearch }),
      el("select", { id: "mine-scope", "aria-label": "Show lines from", onchange: (e) => { state.scope = e.target.value; guard(retake); } },
        el("option", { value: "section", selected: state.scope === "section" }, "This section"),
        el("option", { value: "source", selected: state.scope === "source" }, "Whole source"),
        el("option", { value: "everything", selected: state.scope === "everything" }, "Everything"))),
    el("div", { class: "mine-bar" },
      el("select", { id: "mine-source", "aria-label": "Source", onchange: (e) => guard(() => openSource(Number(e.target.value))) },
        state.sources.map((s) => el("option", { value: s.id, selected: s.id === state.sourceId }, s.author ? `${s.title} — ${s.author}` : s.title))),
      el("select", { id: "mine-section", "aria-label": "Section", onchange: (e) => guard(() => openSection(Number(e.target.value))) }),
      el("button", { type: "button", class: "mine-btn", title: "Previous section  [", onclick: () => stepSection(-1) }, "‹"),
      el("button", { type: "button", class: "mine-btn", title: "Next section  ]", onclick: () => stepSection(1) }, "›")),
    el("div", { class: "mine-bar" },
      el("div", { class: "mine-chips", id: "mine-chips" })),
    el("div", { class: "mine-bar mine-tools" },
      el("button", { type: "button", class: "mine-link", onclick: () => togglePanel("add") }, "Add text"),
      el("button", { type: "button", class: "mine-link", onclick: () => togglePanel("labels") }, "Labels"),
      el("button", { type: "button", class: "mine-link", onclick: () => togglePanel("keys") }, "Keys"),
      el("button", { type: "button", class: "mine-link", onclick: () => togglePanel("tags") }, "Tags"),
      el("a", { class: "mine-link", href: `/api/export?source=${state.sourceId}`, download: "corpus-export.json" }, "Export"),
      el("span", { class: "mine-remove", id: "mine-remove" })),
    el("div", { class: "mine-panel", id: "mine-panel", hidden: true }),
    el("ol", { class: "mine-lines", id: "mine-lines" }),
    el("p", { class: "mine-foot", id: "mine-foot" }),
    el("div", { class: "mine-tickbar", id: "mine-tickbar", hidden: true }));

  renderSectionPicker();
  renderCounts();
  renderRemove();
  renderPanel();
  renderLines();
  renderTickbar();
}

function renderSectionPicker() {
  const select = document.getElementById("mine-section");
  if (!select) return;
  select.replaceChildren(...state.sections.map((sec) =>
    el("option", { value: sec.id, selected: sec.id === state.sectionId },
      `${sectionName(sec)}  (${sec.inbox} inbox)`)));
}

function searchHint() {
  const reach = state.scope === "everything" ? "every source" : "the whole source";
  return `Search ${reach}: lines, notes, labels, #tags, citations`;
}

function counts() {
  const pool = state.scope === "everything" ? state.sources : state.scope === "section" && section() ? [section()] : state.sections;
  const sum = { all: 0, inbox: 0, filed: 0, mined: 0 };
  for (const sec of pool) {
    for (const status of STATUSES) { sum[status] += sec[status]; sum.all += sec[status]; }
  }
  return sum;
}

function renderCounts() {
  const box = document.getElementById("mine-chips");
  if (!box) return;
  const sum = counts();
  box.replaceChildren(...["all", ...STATUSES].map((key) =>
    el("button", {
      type: "button",
      class: `mine-chip chip-${key}${state.filter === key ? " is-on" : ""}`,
      "aria-pressed": state.filter === key ? "true" : "false",
      onclick: () => { state.filter = key; guard(async () => { await retake(); }); },
    }, `${STATUS_NAMES[key]} ${sum[key]}`)));
}

function renderLines() {
  const list = document.getElementById("mine-lines");
  const foot = document.getElementById("mine-foot");
  if (!list) return;
  if (state.cursor >= state.view.length) state.cursor = Math.max(state.view.length - 1, 0);
  list.replaceChildren(...state.view.map((line, index) => buildLine(line, index)));
  if (!state.view.length) {
    foot.textContent = state.query ? "Nothing matches." : "No lines here under this filter.";
  } else if (state.more) {
    foot.textContent = "Showing the first 300 lines. Narrow the search to see the rest.";
  } else {
    foot.textContent = "";
  }
}

function refreshLine(id) {
  const index = state.view.findIndex((l) => l.id === id);
  const node = lineNode(id);
  if (index < 0 || !node) return;
  node.replaceWith(buildLine(state.view[index], index));
  if (state.composer && state.composer.lineId === id) focusComposer();
}

function buildLine(line, index) {
  const previous = state.view[index - 1];
  const newPara = !previous || previous.para !== line.para || previous.section_id !== line.section_id;
  const wholeSource = state.scope !== "section" || Boolean(state.query);
  const elsewhere = line.source_id && line.source_id !== state.sourceId;
  const stamp = wholeSource
    ? el("button", { type: "button", class: "mine-stamp is-jump", title: elsewhere ? `Open this line in ${line.source_title}` : "Open this line in its section",
        onclick: () => guard(() => (elsewhere ? openSource(line.source_id, line.section_id, line.id) : openSection(line.section_id, line.id))) },
        `${line.section_number || line.section_title} · ${stampOf(line)}`)
    : el("span", { class: "mine-stamp" }, stampOf(line));

  const ticked = state.ticked.has(line.id);
  const side = el("div", { class: "mine-side" }, stamp,
    el("input", { type: "checkbox", class: "mine-tick", title: "Tick for a cluster  (x)", "aria-label": `Tick ${stampOf(line)}`, checked: ticked,
      onclick: (e) => { e.stopPropagation(); toggleTick(line); } }));
  const body = el("div", { class: "mine-body" },
    elsewhere ? el("p", { class: "mine-from" }, line.source_author ? `${line.source_title} — ${line.source_author}` : line.source_title) : null,
    el("p", { class: "mine-text" }, line.text));
  // Kept but not mined: shown small, like a footnote to the line.
  if (line.ref && (!previous || previous.ref !== line.ref || previous.section_id !== line.section_id)) body.append(el("p", { class: "mine-ref" }, line.ref.replace(" --> ", " → ")));
  if (line.yields && line.yields.length) {
    body.append(el("ul", { class: "mine-yields" }, line.yields.map((y) =>
      el("li", { class: "mine-yield" },
        el("span", { class: "mine-kind" }, y.kind),
        // The label as it was when the line was mined; its name now, if that changed.
        y.label_now && y.label_now !== y.kind ? el("span", { class: "mine-kindnow", title: "This label has been renamed or merged since" }, `now ${y.label_now}`) : null,
        y.phrase ? el("q", { class: "mine-phrase" }, y.phrase) : null,
        y.note ? el("span", { class: "mine-note" }, y.note) : null,
        el("button", { type: "button", class: "mine-x", title: "Remove this yield", "aria-label": "Remove this yield", onclick: (e) => { e.stopPropagation(); removeYield(y.id); } }, "×")))));
  }
  if (line.cluster) {
    body.append(el("div", { class: "mine-clusterchip" },
      el("span", { class: "mine-clustermark", "aria-hidden": "true" }, "⧉"),
      el("span", {}, `In a cluster of ${line.cluster.size} lines`),
      el("button", { type: "button", class: "mine-link", title: "Tags for every line in the cluster", onclick: (e) => { e.stopPropagation(); setCursor(index, false); openComposer(line, "ctag"); } }, "Tag the cluster"),
      el("button", { type: "button", class: "mine-x", title: "Take this line out of the cluster", "aria-label": "Take this line out of the cluster", onclick: (e) => { e.stopPropagation(); leaveCluster(line); } }, "×")));
  }
  if (line.citations && line.citations.length) {
    body.append(el("ul", { class: "mine-cites" }, line.citations.map((c) =>
      el("li", { class: "mine-cite" },
        el("span", { class: "mine-cite-mark", "aria-hidden": "true" }, "↳"),
        el("span", { class: "mine-cite-text" }, c.text),
        c.locator && c.locator !== c.text ? el("span", { class: "mine-cite-loc" }, c.locator) : null,
        el("button", { type: "button", class: "mine-x", title: "Take this citation off the line", "aria-label": "Take this citation off the line", onclick: (e) => { e.stopPropagation(); detachCitation(line, c.id); } }, "×")))));
  }
  if (line.tags && line.tags.length) {
    body.append(el("ul", { class: "mine-tags" }, line.tags.map((t) =>
      el("li", { class: "mine-tagitem" },
        el("button", { type: "button", class: "mine-tag", title: "Find this tag everywhere", onclick: (e) => { e.stopPropagation(); guard(() => searchTag(t.name)); } }, `#${t.name}`),
        el("button", { type: "button", class: "mine-x", title: "Take this tag off the line", "aria-label": "Take this tag off the line", onclick: (e) => { e.stopPropagation(); removeTag(line, t.id); } }, "×")))));
  }
  if (state.composer && state.composer.lineId === line.id) {
    const mode = state.composer.mode;
    body.append(mode === "tag" || mode === "ctag" ? buildTagComposer(line, mode === "ctag") : mode === "cite" ? buildCiteComposer(line) : buildComposer(line));
  }

  const actions = el("div", { class: "mine-actions" },
    line.status !== "mined" && line.status !== "filed"
      ? el("button", { type: "button", class: "mine-btn", title: "File: noted, moving on  (f)", onclick: (e) => { e.stopPropagation(); setCursor(index, false); fileLine(line); } }, "File")
      : null,
    el("button", { type: "button", class: "mine-btn", title: "Mine: add a yield  (m)", onclick: (e) => { e.stopPropagation(); setCursor(index, false); openComposer(line); } }, "Mine"),
    el("button", { type: "button", class: "mine-btn", title: "Tag  (t)", onclick: (e) => { e.stopPropagation(); setCursor(index, false); openComposer(line, "tag"); } }, "Tag"),
    el("button", { type: "button", class: "mine-btn", title: "Cite  (c)", onclick: (e) => { e.stopPropagation(); setCursor(index, false); openComposer(line, "cite"); } }, "Cite"),
    line.status === "filed"
      ? el("button", { type: "button", class: "mine-btn", title: "Back to Inbox  (u)", onclick: (e) => { e.stopPropagation(); resetLine(line); } }, "Undo")
      : null);

  const clusterClass = line.cluster ? ` in-cluster cluster-${line.cluster.id % 4}` : "";
  const nextLine = state.view[index + 1];
  const continues = line.cluster && nextLine && nextLine.cluster && nextLine.cluster.id === line.cluster.id ? " cluster-continues" : "";
  return el("li", {
    class: `mine-line is-${line.status}${index === state.cursor ? " is-current" : ""}${newPara ? " para-start" : ""}${ticked ? " is-ticked" : ""}${clusterClass}${continues}`,
    "data-id": line.id,
    onclick: () => {
      if (state.picking) {
        const from = state.view.find((l) => l.id === state.picking) || state.lines.find((l) => l.id === state.picking);
        stopPicking();
        if (from && from.id !== line.id) joinTo(from, line);
        else say("");
        return;
      }
      if (index !== state.cursor) setCursor(index, false);
    },
  }, side, body, actions);
}

// ---------------------------------------------------------------- composer

function selectedPhrase(line) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return "";
  const node = lineNode(line.id);
  const text = node && node.querySelector(".mine-text");
  if (!text || !text.contains(selection.anchorNode) || !text.contains(selection.focusNode)) return "";
  return selection.toString().replace(/\s+/g, " ").trim();
}

function openComposer(line, mode = "yield") {
  if (!line) return;
  const phrase = selectedPhrase(line);
  state.composer = { lineId: line.id, mode, kind: null, phrase };
  refreshLine(line.id);
}

function closeComposer() {
  if (!state.composer) return;
  const id = state.composer.lineId;
  state.composer = null;
  refreshLine(id);
}

function buildComposer(line) {
  const draft = state.composer;
  const phrase = el("input", { type: "text", class: "mine-field", id: "mine-phrase", placeholder: "Phrase from the line (optional)", value: draft.phrase || "", autocomplete: "off" });
  const note = el("textarea", { class: "mine-field", id: "mine-notefield", rows: "2", placeholder: "Note. Enter saves, Shift+Enter starts a new line." });
  const kinds = el("div", { class: "mine-kinds", id: "mine-kinds", tabindex: "-1" },
    state.menu.map((label, i) =>
      el("button", { type: "button", class: `mine-kindbtn${draft.kind && draft.kind.name === label.name ? " is-on" : ""}`, "data-kind": label.name, onclick: () => pickKind(label) },
        i < 9 ? el("kbd", {}, String(i + 1)) : null, label.name)));
  const save = async () => {
    if (!state.composer.kind) { say("Pick a kind first: press its number or click it.", true); return; }
    await saveYield(line, state.composer.kind, phrase.value, note.value);
  };
  note.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); }
  });
  phrase.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); note.focus(); }
  });
  return el("div", { class: "mine-composer", onclick: (e) => e.stopPropagation() },
    kinds, phrase, note,
    el("div", { class: "mine-composer-foot" },
      el("button", { type: "button", class: "mine-btn is-primary", onclick: save }, "Save yield"),
      el("button", { type: "button", class: "mine-btn", onclick: closeComposer }, "Cancel")));
}

function pickKind(label) {
  if (!state.composer) return;
  state.composer.kind = label;
  for (const button of root.querySelectorAll(".mine-kindbtn")) {
    button.classList.toggle("is-on", button.dataset.kind === label.name);
  }
  const note = document.getElementById("mine-notefield");
  if (note) note.focus();
}

// Tags: type one or several, comma between; earlier tags are suggested.
function buildTagComposer(line, wholeCluster = false) {
  const input = el("input", { type: "text", class: "mine-field", id: "mine-tagfield", list: "mine-taglist", autocomplete: "off",
    placeholder: wholeCluster ? `Tags for all ${line.cluster.size} lines of the cluster, comma between. Enter saves.` : "Tag, or several with a comma between. Enter saves." });
  const list = el("datalist", { id: "mine-taglist" }, state.tags.map((t) => el("option", { value: t.name })));
  const save = () => (wholeCluster ? tagCluster(line, input.value) : saveTags(line, input.value));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
  return el("div", { class: "mine-composer", onclick: (e) => e.stopPropagation() },
    input, list,
    el("div", { class: "mine-composer-foot" },
      el("button", { type: "button", class: "mine-btn is-primary", onclick: save }, "Save tags"),
      el("button", { type: "button", class: "mine-btn", onclick: closeComposer }, "Cancel")));
}

// Citations: a new one (it can back the lines after this one too), or one
// already made in this source.
function buildCiteComposer(line) {
  const draft = state.composer;
  const text = el("input", { type: "text", class: "mine-field", id: "mine-citefield", autocomplete: "off", value: draft.phrase || "",
    placeholder: "Citation, e.g. Siegel & White, 1975. Enter saves." });
  const locator = el("input", { type: "text", class: "mine-field", id: "mine-citeloc", autocomplete: "off", placeholder: "Where in it (optional): page, section, timestamp" });
  const rest = state.view.slice(state.view.findIndex((l) => l.id === line.id) + 1).filter((l) => l.section_id === line.section_id).length;
  const extra = el("input", { type: "number", class: "mine-field mine-num", id: "mine-citeextra", min: "0", max: String(rest), value: "0" });
  const save = () => saveCitation(line, text.value.trim(), locator.value.trim(), Math.min(Number(extra.value) || 0, rest));
  for (const input of [text, locator, extra]) input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
  const known = state.citations.filter((c) => !(line.citations || []).some((x) => x.id === c.id));
  return el("div", { class: "mine-composer", onclick: (e) => e.stopPropagation() },
    text, locator,
    el("label", { class: "mine-inline" }, "Also backs the next", extra, rest === 1 ? "line in this section" : `lines in this section (up to ${rest})`),
    el("div", { class: "mine-composer-foot" },
      el("button", { type: "button", class: "mine-btn is-primary", onclick: save }, "Save citation"),
      el("button", { type: "button", class: "mine-btn", onclick: closeComposer }, "Cancel")),
    known.length
      ? el("div", { class: "mine-known" },
          el("p", { class: "mine-hint" }, "Or put an earlier citation from this source on this line:"),
          el("div", { class: "mine-kinds" }, known.slice(0, 12).map((c) =>
            el("button", { type: "button", class: "mine-kindbtn mine-citebtn", title: c.locator || "", onclick: () => attachCitation(line, c.id) }, c.text))))
      : null);
}

function focusComposer() {
  const mode = state.composer && state.composer.mode;
  const target = mode === "tag" || mode === "ctag" ? document.getElementById("mine-tagfield")
    : mode === "cite" ? document.getElementById("mine-citefield")
    : document.getElementById("mine-kinds");
  if (target) target.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- panels

function togglePanel(name) {
  state.panel = state.panel === name ? null : name;
  renderPanel();
}

function renderPanel() {
  const panel = document.getElementById("mine-panel");
  if (!panel) return;
  panel.hidden = !state.panel;
  panel.replaceChildren();
  if (state.panel === "add") {
    const form = buildAddForm();
    panel.append(form);
    // The cursor is already where typing starts: no click into a field first.
    if (form.firstField) form.firstField.focus({ preventScroll: false });
  }
  if (state.panel === "labels") panel.append(buildLabelsForm());
  if (state.panel === "keys") panel.append(buildKeys());
  if (state.panel === "tags") panel.append(buildTagsPanel());
}

function buildKeys() {
  const rows = [
    ["j or ↓", "Next line"],
    ["k or ↑", "Previous line"],
    ["f", "File the line (noted, moving on) and go to the next"],
    ["m or Enter", "Mine the line: open the label menu"],
    ["1 to 9", "In the label menu: pick that kind"],
    ["t", "Tag the line (several tags: comma between)"],
    ["c", "Cite: where the line came from; one citation can back the next lines too"],
    ["b", "Belongs with the line above: the two form a cluster, or the line joins its cluster"],
    ["Shift+B", "Belongs with a line further back: click that line"],
    ["x", "Tick the line; tick several, then Make cluster (with tags)"],
    ["u", "Undo: a filed line goes back to Inbox"],
    ["n", "Jump to the next Inbox line"],
    ["[ and ]", "Previous and next section"],
    ["/", "Search (#tag finds a tag, \"quotes\" a whole phrase)"],
    ["Esc", "Close the label menu or leave the search box"],
  ];
  return el("div", {},
    el("table", { class: "mine-keys" }, rows.map(([key, what]) => el("tr", {}, el("td", {}, el("kbd", {}, key)), el("td", {}, what)))),
    el("p", { class: "mine-hint" }, "To carry a phrase into a yield, select it in the line with the mouse, then press m."));
}

// The label menu, one row per label. A row keeps its label through a rename,
// so yields made under it follow the new name. Saving makes a new menu
// version; earlier versions stay on record, and every yield keeps the kind
// it was given.
function buildLabelsForm() {
  const box = el("div", { class: "mine-form" }, el("p", { class: "mine-hint" }, "Loading the label menu…"));
  guard(async () => {
    const history = await api("GET", "/api/labels/history");
    const onMenu = new Set(state.menu.map((m) => m.id));
    const draft = {
      rows: state.menu.map((m) => ({ id: m.id, name: m.name })),
      // Off the menu: kept for the yields made under them, can come back or be folded into another.
      off: history.labels.filter((l) => !onMenu.has(l.id) && !l.merged_into).map((l) => ({ id: l.id, name: l.name, yields: l.yields })),
      folds: {},
    };
    const uses = new Map(history.labels.map((l) => [l.id, l.yields]));
    const paint = () => box.replaceChildren(...labelsFormParts(draft, history, uses, paint));
    paint();
    const first = box.querySelector(".mine-labelrow input");
    if (first) first.focus({ preventScroll: true });
  });
  return box;
}

function labelsFormParts(draft, history, uses, paint) {
  const move = (i, step) => {
    const j = i + step;
    if (j < 0 || j >= draft.rows.length) return;
    [draft.rows[i], draft.rows[j]] = [draft.rows[j], draft.rows[i]];
    paint();
  };
  const takeOff = (i) => {
    const [row] = draft.rows.splice(i, 1);
    if (row.id) draft.off.unshift({ id: row.id, name: row.name, yields: uses.get(row.id) || 0 });
    paint();
  };
  const bringBack = (i) => {
    const [label] = draft.off.splice(i, 1);
    delete draft.folds[label.id];
    draft.rows.push({ id: label.id, name: label.name });
    paint();
  };
  const rows = draft.rows.map((row, i) =>
    el("div", { class: "mine-labelrow" },
      i < 9 ? el("kbd", {}, String(i + 1)) : el("span", { class: "mine-nokey" }),
      el("input", { type: "text", class: "mine-field", value: row.name, "aria-label": `Label ${i + 1}`, autocomplete: "off",
        oninput: (e) => { row.name = e.target.value; } }),
      el("span", { class: "mine-hint mine-uses" }, row.id ? `${uses.get(row.id) || 0} yields` : "new"),
      el("button", { type: "button", class: "mine-btn", title: "Move up", disabled: i === 0, onclick: () => move(i, -1) }, "↑"),
      el("button", { type: "button", class: "mine-btn", title: "Move down", disabled: i === draft.rows.length - 1, onclick: () => move(i, 1) }, "↓"),
      el("button", { type: "button", class: "mine-btn", title: "Take off the menu (yields keep it)", onclick: () => takeOff(i) }, "Take off")));
  const add = el("button", { type: "button", class: "mine-link", onclick: () => {
    draft.rows.push({ id: null, name: "" });
    paint();
    const inputs = document.querySelectorAll(".mine-labelrow input");
    if (inputs.length) inputs[inputs.length - 1].focus();
  } }, "+ Add a label");

  const offList = draft.off.length
    ? el("div", { class: "mine-off" },
        el("p", { class: "mine-hint" }, "Off the menu. Yields made under these keep them. Bring one back, or fold it into a label on the menu so that it answers to that name from now on."),
        draft.off.map((label, i) =>
          el("div", { class: "mine-labelrow" },
            el("span", { class: "mine-offname" }, label.name),
            el("span", { class: "mine-hint mine-uses" }, `${label.yields} yields`),
            el("select", { class: "mine-field mine-fold", "aria-label": `Fold ${label.name} into`, onchange: (e) => { if (e.target.value) draft.folds[label.id] = Number(e.target.value); else delete draft.folds[label.id]; } },
              el("option", { value: "" }, "Keep as it is"),
              draft.rows.filter((r) => r.id).map((r) => el("option", { value: r.id, selected: draft.folds[label.id] === r.id }, `Fold into ${r.name}`))),
            el("button", { type: "button", class: "mine-btn", onclick: () => bringBack(i) }, "Bring back"))))
    : null;

  const versions = history.versions;
  const earlier = versions.length > 1
    ? el("details", { class: "mine-history" },
        el("summary", {}, `Earlier menus (${versions.length - 1})`),
        el("ol", {}, versions.slice(1).map((v) =>
          el("li", {}, el("span", { class: "mine-hint" }, `v${v.version} · ${v.created_at.slice(0, 10)} `), v.items.map((x) => x.name).join(" · ")))))
    : null;

  const save = () => guard(async () => {
    const menu = draft.rows.map((r) => ({ id: r.id, name: r.name.trim() })).filter((r) => r.name);
    const merges = Object.entries(draft.folds).map(([from, into]) => ({ from: Number(from), into }));
    const data = await api("PUT", "/api/labels", { menu, merges });
    state.labels = data.labels;
    state.menu = data.menu;
    const changed = data.menu_version !== state.menuVersion;
    state.menuVersion = data.menu_version;
    state.panel = null;
    renderPanel();
    if (merges.length && state.sectionId) await openSection(state.sectionId, currentLine() && currentLine().id);
    say(changed ? `Label menu saved as version ${data.menu_version}.` : "Label menu saved. Nothing changed.");
  });

  return [
    el("p", { class: "mine-hint" }, `Label menu, version ${state.menuVersion}. The first nine get number keys. Renaming a label here carries its yields to the new name; each yield still shows the kind it was given.`),
    el("div", { class: "mine-labelrows" }, rows),
    add,
    offList,
    earlier,
    el("div", { class: "mine-composer-foot" },
      el("button", { type: "button", class: "mine-btn is-primary", onclick: save }, "Save menu"),
      el("button", { type: "button", class: "mine-btn", onclick: () => togglePanel("labels") }, "Cancel")),
  ].filter(Boolean);
}

// Every tag with the number of lines carrying it. Click one to find it
// everywhere; rename it (to another tag's name to fold the two together).
function buildTagsPanel() {
  const box = el("div", { class: "mine-form" });
  const paint = (editing = null, removing = null) => {
    if (!state.tags.length) {
      box.replaceChildren(el("p", { class: "mine-hint" }, "No tags yet. Press t on a line to tag it."));
      return;
    }
    box.replaceChildren(
      el("p", { class: "mine-hint" }, "Click a tag to find it in every source. Renaming a tag to the name of another folds the two together."),
      el("ul", { class: "mine-taglist" }, state.tags.map((t) => {
        if (editing === t.id) {
          const input = el("input", { type: "text", class: "mine-field", value: t.name, "aria-label": "New name", autocomplete: "off" });
          const save = () => guard(async () => {
            const data = await api("PUT", `/api/tags/${t.id}`, { name: input.value });
            await loadTags();
            if (state.sectionId) await openSection(state.sectionId, currentLine() && currentLine().id);
            state.panel = "tags";
            renderPanel();
            say(data.merged ? `Folded into #${data.tag.name}.` : `Renamed to #${data.tag.name}.`);
          });
          input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
          setTimeout(() => input.focus(), 0);
          return el("li", { class: "mine-tagrow" }, input,
            el("button", { type: "button", class: "mine-btn is-primary", onclick: save }, "Save"),
            el("button", { type: "button", class: "mine-btn", onclick: () => paint() }, "Cancel"));
        }
        if (removing === t.id) {
          return el("li", { class: "mine-tagrow" },
            el("span", { class: "mine-hint" }, `Take #${t.name} off all ${t.lines} lines? `),
            el("button", { type: "button", class: "mine-link is-danger", onclick: () => guard(async () => {
              await api("DELETE", `/api/tags/${t.id}`);
              await loadTags();
              if (state.sectionId) await openSection(state.sectionId, currentLine() && currentLine().id);
              state.panel = "tags";
              renderPanel();
              say("Tag removed.");
            }) }, "Yes, remove"),
            el("button", { type: "button", class: "mine-link", onclick: () => paint() }, "No"));
        }
        return el("li", { class: "mine-tagrow" },
          el("button", { type: "button", class: "mine-tag", onclick: () => guard(() => searchTag(t.name)) }, `#${t.name}`),
          el("span", { class: "mine-hint" }, `${t.lines} ${t.lines === 1 ? "line" : "lines"}`),
          el("button", { type: "button", class: "mine-link", onclick: () => paint(t.id) }, "Rename"),
          el("button", { type: "button", class: "mine-link is-quiet", onclick: () => paint(null, t.id) }, "Remove"));
      })));
  };
  guard(async () => { await loadTags(); paint(); });
  return box;
}

// Subtitles (SRT or WebVTT). Cues break sentences in the middle, so they are
// joined back into sentences by the rules of the TSDB Dialogue Transcript
// Ingestor (parseSRTToDialogue, v3.1): a cue joins the one before when it
// starts in lower case or the one before does not end a sentence; a line that
// starts with a dash (a new speaker) or a [bracketed cue] starts afresh. Unlike
// the ingestor, the text is kept as spoken and the timing stays: a joined
// sentence carries the span from its first cue to its last. Cue numbers go.
const TIMING = /^(\d{1,2}:)?\d{2}:\d{2}[,.]\d{3}\s*-->\s*(\d{1,2}:)?\d{2}:\d{2}[,.]\d{3}/;
const ENDS_ABBREVIATION = /\b(Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|U\.S|U\.K|e\.g|i\.e|[ap]\.\s?m)\.["']?$/i;

function splitSubtitles(text) {
  const lines = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim());
  if (!lines.some((line) => TIMING.test(line))) return null;
  const cues = [];
  let cue = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (TIMING.test(line)) {
      // A bare number just before the timing is the cue number.
      if (cue && cue.text.length && /^\d+$/.test(cue.text[cue.text.length - 1]) && lines[i - 1] === cue.text[cue.text.length - 1]) cue.text.pop();
      const [start, end] = line.match(TIMING)[0].split(/\s*-->\s*/);
      cue = { start, end, text: [] };
      cues.push(cue);
      continue;
    }
    if (!cue || !line || /^(WEBVTT|```)/.test(line)) continue;
    cue.text.push(line.replace(/<[^>]+>/g, ""));
  }
  const blocks = [];
  let current = null;
  const close = () => { if (current) blocks.push({ text: current.text, ref: `${current.start} --> ${current.end}` }); current = null; };
  for (const c of cues) {
    for (const raw of c.text) {
      const line = raw.trim();
      if (!line) continue;
      const isDash = /^[-–—]\s*/.test(line);
      const isCue = /^\[.*\]$/.test(line);
      if (isDash || isCue) {
        close();
        current = { text: line, start: c.start, end: c.end };
        if (isCue) close();
        continue;
      }
      if (!current) { current = { text: line, start: c.start, end: c.end }; continue; }
      const startsLower = /^[a-z]/.test(line);
      const endsSentence = /[.?!…]["'”’)]?$/.test(current.text) && !ENDS_ABBREVIATION.test(current.text);
      if (startsLower || !endsSentence) {
        current.text += ` ${line}`;
        current.end = c.end;
      } else {
        close();
        current = { text: line, start: c.start, end: c.end };
      }
    }
  }
  close();
  return blocks.filter((b) => b.text);
}

function blockText(block) {
  return block && typeof block === "object" ? block.text : block;
}

function splitBlocks(text) {
  const subtitles = splitSubtitles(text);
  if (subtitles) return subtitles;
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim());
  // Every line break starts a new paragraph, except where a long line stops
  // mid-sentence: that is a hard-wrapped paragraph (text copied from a PDF),
  // and the next line continues it.
  const blocks = [];
  let current = "";
  let last = "";
  for (const line of lines) {
    if (!line) {
      if (current) blocks.push(current);
      current = "";
      last = "";
      continue;
    }
    const wrapped = current && last.length >= 40 && !/[.?!:;…"'”’)\]]$/.test(last);
    if (wrapped) current += ` ${line}`;
    else {
      if (current) blocks.push(current);
      current = line;
    }
    last = line;
  }
  if (current) blocks.push(current);
  return blocks;
}

function slug(value) {
  return String(value).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pasted";
}

function firstLine(block) {
  const line = String(block || "").trim();
  return line.length > 80 ? `${line.slice(0, 77).replace(/\s+\S*$/, "")}…` : line;
}

async function fingerprint(value) {
  const bytes = new TextEncoder().encode(value);
  if (window.crypto && crypto.subtle) {
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(hash)].slice(0, 6).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  let h = 2166136261;
  for (const b of bytes) h = Math.imul(h ^ b, 16777619) >>> 0;
  return h.toString(16);
}

function buildAddForm() {
  const src = source();
  // Two ways in: more text for the open source, or a new source. A new source
  // starts empty, so nothing from the open one can carry over by accident.
  if (!src) state.addInto = "new";
  const into = state.addInto === "new" || !src ? "new" : "this";
  const field = (name, label, value = "", attrs = {}) => {
    const input = el("input", { type: "text", class: "mine-field", name, value, autocomplete: "off", ...attrs });
    return el("label", {}, label, input);
  };
  const text = el("textarea", { class: "mine-field", name: "text", rows: "8", placeholder: "Paste the text here. Subtitles (SRT) are fine: the timings stay with each line." });
  const form = el("form", { class: "mine-form", onsubmit: (e) => {
      e.preventDefault();
      const data = new FormData(form);
      const get = (key) => String(data.get(key) || "").trim();
      const raw = get("text");
      const blocks = splitBlocks(raw);
      if (!blocks.length) { say("Paste some text first.", true); return; }
      const number = get("number");
      // Nothing is required. Anything left empty fills itself in: a section title
      // from the first line, and addresses the corpus makes up itself.
      let target;
      if (into === "this") target = { url: src.url, title: src.title, author: src.author || "" };
      else {
        const title = get("source_title") || "Pasted text";
        // A new source without an address of its own gets one that can never
        // match another source.
        target = { url: get("source_url") || `corpus:${slug(title)}-${Date.now().toString(36)}`, title, author: get("author") };
      }
      const sectionTitle = get("section_title") || firstLine(blockText(blocks[0]));
      const ord = number !== "" && Number.isFinite(Number(number)) ? Number(number) : (into === "this" ? state.sections.length : 0);
      guard(async () => {
        // Without an address or a number, the section is known by its text:
        // the same paste twice is one section, a different paste is a new one.
        const sectionUrl = get("section_url") || `${target.url}#${number || "t-" + (await fingerprint(raw))}`;
        const result = await api("POST", "/api/ingest", {
          source: target,
          section: { url: sectionUrl, number, title: sectionTitle, ord },
          blocks,
        });
        if (result.skipped) { say(result.reason, true); return; }
        state.panel = null;
        await loadState();
        await openSource(result.source_id, result.section_id);
        say(`Loaded ${result.lines} lines as Inbox.`);
      });
    } });

  const choose = (value) => { state.addInto = value; renderPanel(); };
  const switcher = src
    ? el("div", { class: "mine-switch", role: "group", "aria-label": "Where the text goes" },
        el("button", { type: "button", class: `mine-btn${into === "this" ? " is-on" : ""}`, "aria-pressed": String(into === "this"), onclick: () => choose("this") }, "Into this source"),
        el("button", { type: "button", class: `mine-btn${into === "new" ? " is-on" : ""}`, "aria-pressed": String(into === "new"), onclick: () => choose("new") }, "New source"))
    : null;

  const sectionFields = [
    field("number", "Section number (leave empty if it has none)", "", { placeholder: "e.g. 1.1" }),
    field("section_title", "Section title", "", { placeholder: "Empty: the first line" }),
    field("section_url", "Section address (the web address of the page the text is from)", "", { placeholder: "Copy it from that page's address bar" }),
  ];
  let first;
  if (into === "this") {
    form.append(
      switcher,
      el("p", { class: "mine-hint" }, `Goes into ${src.title}${src.author ? " — " + src.author : ""}. Fill in what you like; empty fields fill themselves in.`),
      el("label", {}, "Text", text),
      el("div", { class: "mine-grid" }, ...sectionFields));
    first = text;
  } else {
    const titleField = field("source_title", "Source title", "", { placeholder: "e.g. The Society of Mind" });
    form.append(
      switcher,
      el("p", { class: "mine-hint" }, "A new source. Fill in what you like; empty fields fill themselves in, and the section takes its title from the first line."),
      el("div", { class: "mine-grid" },
        titleField,
        field("author", "Author", "", { placeholder: "e.g. Marvin Minsky" }),
        field("source_url", "Source address (the web address of the source itself)", "", { placeholder: "e.g. the video's or the book's address" }),
        ...sectionFields),
      el("label", {}, "Text", text));
    first = titleField.querySelector("input");
  }
  form.append(
    el("div", { class: "mine-composer-foot" },
      el("button", { type: "submit", class: "mine-btn is-primary" }, "Cut into lines and load"),
      el("button", { type: "button", class: "mine-btn", onclick: () => togglePanel("add") }, "Cancel")));
  form.firstField = first;
  return form;
}

function renderRemove() {
  const box = document.getElementById("mine-remove");
  if (!box) return;
  const sec = section();
  box.replaceChildren();
  if (!sec) return;
  const ask = el("button", { type: "button", class: "mine-link is-quiet", onclick: () => {
    box.replaceChildren(
      el("span", { class: "mine-hint" }, `Remove “${sec.title}” with its verdicts and yields? `),
      el("button", { type: "button", class: "mine-link is-danger", onclick: () => guard(async () => {
        await api("DELETE", `/api/sections/${sec.id}`);
        await loadState();
        if (state.sources.some((s) => s.id === state.sourceId)) await openSource(state.sourceId);
        else if (state.sources.length) await openSource(state.sources[0].id);
        else { state.sourceId = null; state.sectionId = null; syncAddress(); render(); }
        say("Section removed.");
      }) }, "Yes, remove"),
      el("button", { type: "button", class: "mine-link", onclick: renderRemove }, "No"));
  } }, "Remove this section");
  box.append(ask);
}

function renderEmpty() {
  state.panel = "add";
  root.append(
    el("p", { class: "empty" }, "Nothing loaded yet. Lines arrive here as Inbox once a source is loaded."),
    el("div", { class: "mine-panel", id: "mine-panel" }));
  renderPanel();
}

// ---------------------------------------------------------------- search + keys

let searchTimer = null;
function onSearch(event) {
  const value = event.target.value.trim();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (value === state.query) return;
    state.query = value;
    guard(async () => {
      state.composer = null;
      await snapshotView();
      state.cursor = 0;
      renderLines();
    });
  }, 250);
}

document.addEventListener("keydown", (event) => {
  if (!state.sources.length) return;
  const target = event.target;
  const typing = target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");
  if (event.key === "Escape") {
    if (state.picking) { stopPicking(); say(""); return; }
    if (state.composer) { closeComposer(); return; }
    if (state.panel) { state.panel = null; renderPanel(); return; }
    if (typing) target.blur();
    return;
  }
  if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
  // Leave Enter and Space to a focused button or link.
  const onControl = target instanceof HTMLElement && (target.tagName === "BUTTON" || target.tagName === "A");
  if (onControl && (event.key === "Enter" || event.key === " ")) return;

  if (state.composer) {
    if (state.composer.mode === "yield" && /^[1-9]$/.test(event.key)) {
      const label = state.menu[Number(event.key) - 1];
      if (label) { event.preventDefault(); pickKind(label); }
    }
    return;
  }
  const line = currentLine();
  switch (event.key) {
    case "j": case "ArrowDown": event.preventDefault(); moveCursor(1); break;
    case "k": case "ArrowUp": event.preventDefault(); moveCursor(-1); break;
    case "f": event.preventDefault(); fileLine(line); break;
    case "m": case "Enter": event.preventDefault(); openComposer(line); break;
    case "t": event.preventDefault(); openComposer(line, "tag"); break;
    case "c": event.preventDefault(); openComposer(line, "cite"); break;
    case "b": event.preventDefault(); joinAbove(line); break;
    case "B": event.preventDefault(); startPicking(line); break;
    case "x": event.preventDefault(); toggleTick(line); break;
    case "u": event.preventDefault(); resetLine(line); break;
    case "n": event.preventDefault(); nextInbox(); break;
    case "[": event.preventDefault(); stepSection(-1); break;
    case "]": event.preventDefault(); stepSection(1); break;
    case "/": event.preventDefault(); document.getElementById("mine-search")?.focus(); break;
    default: break;
  }
});

// ---------------------------------------------------------------- start

guard(async () => {
  await loadState();
  if (!state.sources.length) { render(); return; }
  const params = new URLSearchParams(location.search);
  const wantedSource = Number(params.get("source"));
  const wantedSection = Number(params.get("section")) || null;
  const wantedLine = Number(params.get("line")) || null;
  const first = state.sources.find((s) => s.id === wantedSource) || state.sources[0];
  await openSource(first.id, wantedSection, wantedLine);
  // Arriving with ?add=new (the home page's Add text): the form is open at once,
  // in New source, with the cursor in the title.
  if (params.get("add") === "new" || params.get("add") === "this") {
    state.addInto = params.get("add");
    state.panel = "add";
    renderPanel();
    window.scrollTo(0, 0);
  }
});
