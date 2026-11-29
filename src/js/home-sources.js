// Corpus landing page: your own mission control. Laid out like a network's
// site (a hero, then rows of picture tiles), but the rows follow the work:
//   Last on      — the hero, and every source in progress, latest first
//   Trending     — sources tagged "trending"
//   Upcoming     — open questions: lines under an "Open question" label, and
//                  Inbox lines of sources tagged "upcoming"
//   Revisit      — sources tagged "revisit": stuck or left off, to return to
//   Watch later  — sources not touched yet
//   Published    — sources tagged "published": the material has gone out
//   Completed    — sources with nothing left in the Inbox (mining done)
//   Classics     — sources tagged "classics": set by hand from what is most
//                  read and viewed in the publications (last on the page)
// Rows that need your judgement are tags on the source; the rest fill
// themselves. A source can sit in several rows. If the store cannot be
// reached the block simply stays hidden.
const box = document.getElementById("mine-home");
const list = document.getElementById("mine-home-list");
const heroBox = document.getElementById("home-hero");
const searchInput = document.getElementById("home-search");
const tail = document.getElementById("home-tail");

const MARKS = [
  { tag: "trending", label: "Trending" },
  { tag: "revisit", label: "Revisit" },
  { tag: "upcoming", label: "Upcoming" },
  { tag: "published", label: "Published" },
  { tag: "classics", label: "Classics" },
];

const state = { sources: [], upcoming: [], images: null, imagesError: "" };

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else if (key === "value") node.value = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const has = (source, tag) => (source.tags || []).some((t) => t.toLowerCase() === tag);
const touched = (s) => s.filed + s.mined > 0;
const done = (s) => s.total > 0 && s.inbox === 0 && touched(s);
const byLast = (a, b) => String(b.last_at || "").localeCompare(String(a.last_at || ""));
const mineHref = (s) => `/mine/?source=${s.id}`;
const counts = (s) => `${s.inbox} inbox · ${s.filed} filed · ${s.mined} mined`;

// A picture, or a placeholder with the title's initials on the source's own colour.
function picture(source, className) {
  if (source.image) return el("div", { class: className }, el("img", { src: source.image, alt: "", loading: "lazy" }));
  const hue = (source.id * 67) % 360;
  const initials = source.title.split(/\s+/).filter((w) => /\w/.test(w)).slice(0, 2).map((w) => w.replace(/\W/g, "")[0] || "").join("").toUpperCase();
  return el("div", { class: `${className} is-blank`, style: `--hue:${hue}` }, el("span", {}, initials));
}

function tile(source) {
  return el("li", { class: "item-card home-tile", "data-id": source.id },
    el("a", { href: mineHref(source), title: source.synopsis || source.title },
      picture(source, "home-pic"),
      el("div", { class: "home-info" },
        el("h3", { class: "item-title" }, source.title),
        source.author ? el("p", { class: "home-author" }, source.author) : null,
        el("p", { class: "home-counts" }, counts(source)))),
    el("button", { type: "button", class: "home-edit", title: "Synopsis, picture, tags", "aria-label": `Edit ${source.title}`, onclick: () => openEditor(source) }, "✎"));
}

function questionTile(line) {
  const stamp = `${line.section_number || line.section_title} · ${line.para}.${line.pos}`;
  return el("li", { class: "item-card home-question" },
    el("a", { href: `/mine/?source=${line.source_id}&section=${line.section_id}&line=${line.id}` },
      el("p", { class: "home-qtext" }, line.text),
      el("p", { class: "home-author" }, `${line.source_title} · ${stamp}`)));
}

// A row scrolls sideways when it holds more than the width shows; the arrows
// say so, and the count says how many there are.
function row(title, items, make, note) {
  if (!items.length) return null;
  const strip = el("ul", { class: "home-row" }, items.map(make));
  const step = (dir) => strip.scrollBy({ left: dir * Math.max(strip.clientWidth * 0.8, 240), behavior: "smooth" });
  const back = el("button", { type: "button", class: "home-arrow is-back", "aria-label": `Scroll ${title} back`, hidden: true, onclick: () => step(-1) }, "‹");
  const on = el("button", { type: "button", class: "home-arrow is-on", "aria-label": `Scroll ${title} on`, hidden: true, onclick: () => step(1) }, "›");
  const arrows = () => {
    back.hidden = strip.scrollLeft <= 2;
    on.hidden = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2;
    // Over the middle of the pictures, not over the text under them.
    const pic = strip.querySelector(".home-pic");
    const middle = pic ? pic.offsetHeight / 2 : strip.clientHeight / 2;
    for (const arrow of [back, on]) arrow.style.top = `${Math.max(0, middle - 20)}px`;
  };
  strip.addEventListener("scroll", arrows, { passive: true });
  rowArrows.push(arrows);
  requestAnimationFrame(arrows);
  return el("section", { class: "home-rowbox", "data-row": title },
    el("h2", { class: "home-rowtitle" }, title, el("span", { class: "home-rowcount" }, `· ${items.length}`), note ? el("span", { class: "home-rownote" }, note) : null),
    el("div", { class: "home-rowwrap" }, back, strip, on));
}

let rowArrows = [];
window.addEventListener("resize", () => rowArrows.forEach((fn) => fn()));

function hero(source) {
  if (!source) { heroBox.hidden = true; heroBox.replaceChildren(); return; }
  heroBox.hidden = false;
  heroBox.replaceChildren(
    picture(source, "home-heropic"),
    el("div", { class: "home-herotext" },
      el("p", { class: "home-kicker" }, "Last on"),
      el("h2", { class: "home-herotitle" }, source.title),
      source.author ? el("p", { class: "home-author" }, source.author) : null,
      source.synopsis
        ? el("p", { class: "home-synopsis" }, source.synopsis)
        : el("p", { class: "home-synopsis is-empty" }, el("button", { type: "button", class: "home-linkbtn", onclick: () => openEditor(source) }, "Add a synopsis")),
      el("p", { class: "home-counts" }, counts(source)),
      el("div", { class: "home-heroactions" },
        el("a", { class: "home-resume", href: mineHref(source) }, "Resume"),
        el("button", { type: "button", class: "home-btn", onclick: () => openEditor(source) }, "Edit"))));
}

function render() {
  rowArrows = [];
  const query = searchInput.value.trim().toLowerCase();
  const sources = state.sources;
  if (!sources.length) {
    hero(null);
    list.replaceChildren(el("ul", { class: "item-list" }, el("li", { class: "item-card" },
      el("a", { href: "/mine/" },
        el("h2", { class: "item-title" }, "Open the mining station"),
        el("p", { class: "item-summary" }, "No source is loaded yet.")))));
    tail.replaceChildren();
    return;
  }
  if (query) {
    // The third search: sources by title, author, synopsis and tags.
    const found = sources.filter((s) => [s.title, s.author, s.synopsis, ...(s.tags || [])].join(" ").toLowerCase().includes(query));
    hero(null);
    list.replaceChildren(found.length
      ? row(`${found.length} ${found.length === 1 ? "source" : "sources"}`, found, tile)
      : el("p", { class: "home-none" }, "No source matches."));
    tail.replaceChildren();
    return;
  }
  const working = sources.filter((s) => touched(s) && !done(s)).sort(byLast);
  const lastOn = working[0] || [...sources].filter(touched).sort(byLast)[0] || null;
  hero(lastOn);
  list.replaceChildren(...[
    row("Trending", sources.filter((s) => has(s, "trending")), tile),
    row("Last on", working, tile),
    row("Upcoming", state.upcoming, questionTile, "open questions"),
    row("Revisit", sources.filter((s) => has(s, "revisit")), tile),
    row("Watch later", sources.filter((s) => !touched(s) && !has(s, "upcoming") && !has(s, "classics")), tile),
  ].filter(Boolean));
  tail.replaceChildren(...[
    row("Published", sources.filter((s) => has(s, "published")), tile),
    row("Completed", sources.filter(done).sort(byLast), tile),
    row("Classics", sources.filter((s) => has(s, "classics")), tile, "most read and viewed"),
  ].filter(Boolean));
}

// ---- the editor: synopsis, picture, tags; the four marks save at once

let editor = null;

function closeEditor() {
  if (editor) { editor.remove(); editor = null; }
}

async function loadImages() {
  if (state.images) return;
  try {
    const data = await api("GET", "/api/images");
    state.images = data.images || [];
    state.imagesError = data.error || "";
  } catch (err) {
    state.images = [];
    state.imagesError = err.message;
  }
}

function replaceSource(updated) {
  const i = state.sources.findIndex((s) => s.id === updated.id);
  if (i >= 0) state.sources[i] = { ...state.sources[i], ...updated };
  return state.sources[i];
}

async function openEditor(source) {
  closeEditor();
  const draft = { image: source.image || "" };
  const title = el("input", { type: "text", class: "home-field", name: "title", value: source.title, "aria-label": "Title" });
  const author = el("input", { type: "text", class: "home-field", name: "author", value: source.author || "", placeholder: "Author", "aria-label": "Author" });
  const synopsis = el("textarea", { class: "home-field", name: "synopsis", rows: "4", placeholder: "Synopsis: what this source is, in a line or two", "aria-label": "Synopsis" });
  synopsis.value = source.synopsis || "";
  const otherTags = el("input", { type: "text", class: "home-field", name: "tags", autocomplete: "off",
    value: (source.tags || []).filter((t) => !MARKS.some((m) => m.tag === t.toLowerCase())).join(", "), placeholder: "Other tags, comma between", "aria-label": "Other tags" });
  const preview = el("div", { class: "home-preview" });
  // Only a full address is shown; a half-typed one would only fetch nonsense.
  const showPreview = () => preview.replaceChildren(picture({ ...source, image: /^(https?:\/\/\S+\.\S+|\/\S+)$/.test(draft.image) ? draft.image : "" }, "home-pic"));
  showPreview();
  const address = el("input", { type: "url", class: "home-field", name: "image", value: draft.image, placeholder: "Or paste a picture's address", "aria-label": "Picture address",
    oninput: (e) => { draft.image = e.target.value.trim(); showPreview(); markPicked(); } });
  const grid = el("div", { class: "home-pickgrid" }, el("p", { class: "home-note" }, "Loading the image store…"));
  const markPicked = () => { for (const b of grid.querySelectorAll(".home-pick")) b.classList.toggle("is-on", b.dataset.url === draft.image); };
  const marks = el("div", { class: "home-marks" }, MARKS.map((mark) =>
    el("button", { type: "button", class: `home-mark${has(source, mark.tag) ? " is-on" : ""}`, "aria-pressed": has(source, mark.tag) ? "true" : "false",
      onclick: async (e) => {
        const on = !has(source, mark.tag);
        try {
          const data = await api("PUT", `/api/sources/${source.id}`, on ? { add_tags: [mark.tag] } : { remove_tags: [mark.tag] });
          source = replaceSource(data.source);
          e.target.classList.toggle("is-on", on);
          e.target.setAttribute("aria-pressed", on ? "true" : "false");
          render();
        } catch (err) { status.textContent = err.message; }
      } }, mark.label)));
  const status = el("p", { class: "home-note", role: "status" });
  const save = async () => {
    const tags = [...(source.tags || []).filter((t) => MARKS.some((m) => m.tag === t.toLowerCase())),
      ...otherTags.value.split(",").map((t) => t.trim()).filter(Boolean)];
    try {
      const data = await api("PUT", `/api/sources/${source.id}`, { title: title.value, author: author.value, synopsis: synopsis.value, image: draft.image, tags });
      replaceSource(data.source);
      closeEditor();
      render();
    } catch (err) { status.textContent = err.message; }
  };
  editor = el("div", { class: "home-editor", role: "dialog", "aria-label": `Edit ${source.title}`, onclick: (e) => { if (e.target === editor) closeEditor(); } },
    el("div", { class: "home-editorbox" },
      el("div", { class: "home-editorhead" },
        el("h2", {}, "Source"),
        el("button", { type: "button", class: "home-btn", onclick: closeEditor, "aria-label": "Close" }, "×")),
      el("p", { class: "home-label" }, "Rows (saved as you click)"), marks,
      el("label", { class: "home-label" }, "Title", title),
      el("label", { class: "home-label" }, "Author", author),
      el("label", { class: "home-label" }, "Synopsis", synopsis),
      el("label", { class: "home-label" }, "Tags", otherTags),
      el("p", { class: "home-label" }, "Picture"),
      el("div", { class: "home-picrow" }, preview,
        el("div", { class: "home-picside" }, address,
          el("button", { type: "button", class: "home-linkbtn", onclick: () => { draft.image = ""; address.value = ""; showPreview(); markPicked(); } }, "No picture"))),
      grid,
      status,
      el("div", { class: "home-editorfoot" },
        el("button", { type: "button", class: "home-btn is-primary", onclick: save }, "Save"),
        el("button", { type: "button", class: "home-btn", onclick: closeEditor }, "Cancel"))));
  document.body.append(editor);
  synopsis.focus();
  await loadImages();
  if (!editor) return;
  grid.replaceChildren(
    state.imagesError ? el("p", { class: "home-note" }, state.imagesError) : null,
    state.images.length ? el("p", { class: "home-note" }, `From the RMM image store (${state.images.length}). Click one to use it.`) : null,
    ...state.images.map((image) =>
      el("button", { type: "button", class: "home-pick", "data-url": image.url, title: image.name,
        onclick: () => { draft.image = image.url; address.value = image.url; showPreview(); markPicked(); } },
        el("img", { src: image.url, alt: image.name, loading: "lazy" }))));
  markPicked();
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && editor) closeEditor();
  if (e.key === "/" && !editor && document.activeElement !== searchInput && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
    e.preventDefault();
    searchInput.focus();
  }
});
searchInput.addEventListener("input", render);

try {
  const [data, upcoming] = await Promise.all([
    api("GET", "/api/state"),
    api("GET", "/api/upcoming").catch(() => ({ lines: [] })),
  ]);
  state.sources = data.sources;
  state.upcoming = upcoming.lines || [];
  render();
  box.hidden = false;
} catch {
  // Leave the block hidden.
}
