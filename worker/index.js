// RMM Corpus: receiving address and store for the mining station.
//
// Static pages are served straight from _site. Only /api/* reaches this
// script (see run_worker_first in wrangler.jsonc). The data lives in one
// SQLite store inside the CorpusStore Durable Object.

import { DurableObject } from "cloudflare:workers";
import { cutBlocks } from "./cut.js";

const DEFAULT_LABELS = [
  "Headline",
  "Body thesis",
  "Angle",
  "Read on the author",
  "Lead",
  "Ambiguity",
  "Seed for other work",
];

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function fail(message, status = 400) {
  return json({ error: message }, status);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    // corpus.rmm.bladeoftheempire.com sits behind Cloudflare Access, which stamps every
    // request it lets through. No stamp means the request did not come through
    // the login, so it is refused. Local development has no login in front;
    // it sets LOCAL_DEV in .dev.vars, a file that is never deployed.
    if (!env.LOCAL_DEV && !request.headers.get("Cf-Access-Jwt-Assertion")) {
      return fail("Not signed in to the corpus.", 401);
    }
    // The pictures in the RMM image store (rmm.bladeoftheempire.com/images.json), for the
    // tiles on the landing page. Read here, not in the store: it is not ours.
    if (url.pathname === "/api/images") return images(env);
    try {
      const store = env.STORE.get(env.STORE.idFromName("corpus"));
      return await store.fetch(request);
    } catch (err) {
      return fail("Store error: " + (err && err.message ? err.message : String(err)), 500);
    }
  },
};

const IMAGES_INDEX = "https://rmm.bladeoftheempire.com/images.json";

async function images(env) {
  const index = env.IMAGES_INDEX || IMAGES_INDEX;
  try {
    const res = await fetch(index, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`the image list answered ${res.status}`);
    const data = await res.json();
    const list = (Array.isArray(data.images) ? data.images : []).map((image) => ({
      name: String(image.name || ""),
      url: new URL(String(image.url || ""), index).href,
    })).filter((image) => image.name && image.url);
    return json({ images: list, from: index });
  } catch (err) {
    return json({ images: [], from: index, error: `The image store could not be read (${err && err.message ? err.message : err}). A picture's address can still be pasted.` });
  }
}

export class CorpusStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        author TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id INTEGER NOT NULL,
        url TEXT NOT NULL,
        number TEXT,
        title TEXT NOT NULL,
        ord INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE (source_id, url)
      );
      CREATE TABLE IF NOT EXISTS lines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        section_id INTEGER NOT NULL,
        para INTEGER NOT NULL,
        pos INTEGER NOT NULL,
        text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'inbox',
        status_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS lines_by_section ON lines (section_id, para, pos);
      CREATE INDEX IF NOT EXISTS lines_by_status ON lines (status);
      CREATE TABLE IF NOT EXISTS yields (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        line_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        phrase TEXT,
        note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS yields_by_line ON yields (line_id);
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    // v1.2: a line can carry a reference that is kept but not mined
    // (a subtitle cue's timing). Added to stores made before it existed.
    const columns = this.sql.exec("PRAGMA table_info(lines)").toArray().map((c) => c.name);
    if (!columns.includes("ref")) this.sql.exec("ALTER TABLE lines ADD COLUMN ref TEXT");

    // v2.0: labels are records with stable ids, and the menu is kept as
    // numbered versions instead of being overwritten. A yield points to its
    // label and to the menu version in force when it was made; its kind text
    // stays as it was then. Tags (open set) and citations (one citation can
    // back several lines) sit beside the lines.
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS labels (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        merged_into INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS label_menus (
        version INTEGER PRIMARY KEY,
        items TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS line_tags (
        line_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (line_id, tag_id)
      );
      CREATE INDEX IF NOT EXISTS line_tags_by_tag ON line_tags (tag_id);
      CREATE TABLE IF NOT EXISTS citations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        text TEXT NOT NULL,
        locator TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS citation_lines (
        citation_id INTEGER NOT NULL,
        line_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (citation_id, line_id)
      );
      CREATE INDEX IF NOT EXISTS citation_lines_by_line ON citation_lines (line_id);
      CREATE TABLE IF NOT EXISTS clusters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cluster_lines (
        line_id INTEGER PRIMARY KEY,
        cluster_id INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS cluster_lines_by_cluster ON cluster_lines (cluster_id);
      CREATE TABLE IF NOT EXISTS cluster_tags (
        cluster_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        PRIMARY KEY (cluster_id, tag_id)
      );
      CREATE TABLE IF NOT EXISTS source_tags (
        source_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (source_id, tag_id)
      );
      -- v2.2: every saved action, with what it replaced or removed. Nothing
      -- is deleted without its full content landing here first.
      CREATE TABLE IF NOT EXISTS history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        source_id INTEGER,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        body TEXT,
        before TEXT
      );
      CREATE INDEX IF NOT EXISTS history_by_source ON history (source_id, id);
    `);
    const sourceColumns = this.sql.exec("PRAGMA table_info(sources)").toArray().map((c) => c.name);
    if (!sourceColumns.includes("synopsis")) this.sql.exec("ALTER TABLE sources ADD COLUMN synopsis TEXT");
    if (!sourceColumns.includes("image")) this.sql.exec("ALTER TABLE sources ADD COLUMN image TEXT");
    // v2.1: a citation put on a line by a Reference/Citation yield goes with that yield.
    const citeColumns = this.sql.exec("PRAGMA table_info(citation_lines)").toArray().map((c) => c.name);
    if (!citeColumns.includes("yield_id")) this.sql.exec("ALTER TABLE citation_lines ADD COLUMN yield_id INTEGER");
    const yieldColumns = this.sql.exec("PRAGMA table_info(yields)").toArray().map((c) => c.name);
    if (!yieldColumns.includes("label_id")) this.sql.exec("ALTER TABLE yields ADD COLUMN label_id INTEGER");
    if (!yieldColumns.includes("menu_version")) this.sql.exec("ALTER TABLE yields ADD COLUMN menu_version INTEGER");
    this.ctx.storage.transactionSync(() => this.migrateLabels());
  }

  // The first start under v2.0 turns the old menu (a list of names) into label
  // records and menu version 1. Kinds found on yields but missing from the menu
  // become labels that are not on the menu. Yields made before versioning keep
  // their kind text and get no menu version: their menu was never recorded.
  migrateLabels() {
    if (!this.one("SELECT version FROM label_menus LIMIT 1")) {
      let names = DEFAULT_LABELS;
      const row = this.one("SELECT value FROM settings WHERE key = 'labels'");
      if (row) {
        try {
          const list = JSON.parse(row.value);
          if (Array.isArray(list) && list.length) names = list;
        } catch { /* keep the defaults */ }
      }
      const items = [];
      for (const name of names) {
        const label = this.one("INSERT INTO labels (name, created_at) VALUES (?, ?) RETURNING id, name", name, this.now());
        items.push({ id: label.id, name: label.name });
      }
      this.sql.exec("INSERT INTO label_menus (version, items, created_at) VALUES (1, ?, ?)", JSON.stringify(items), this.now());
    }
    // Any yield without a label id (made before v2.0) is linked by its kind text.
    const loose = this.rows("SELECT DISTINCT kind FROM yields WHERE label_id IS NULL");
    for (const { kind } of loose) {
      let label = this.one("SELECT id FROM labels WHERE name = ? AND merged_into IS NULL ORDER BY id LIMIT 1", kind)
        || this.one("SELECT id FROM labels WHERE name = ? ORDER BY id LIMIT 1", kind);
      if (!label) label = this.one("INSERT INTO labels (name, created_at) VALUES (?, ?) RETURNING id", kind, this.now());
      this.sql.exec("UPDATE yields SET label_id = ? WHERE label_id IS NULL AND kind = ?", label.id, kind);
    }
  }

  rows(query, ...params) {
    return this.sql.exec(query, ...params).toArray();
  }

  one(query, ...params) {
    return this.rows(query, ...params)[0] || null;
  }

  now() {
    return new Date().toISOString();
  }

  // ---- Labels ---------------------------------------------------------------

  menuRow() {
    const row = this.one("SELECT version, items, created_at FROM label_menus ORDER BY version DESC LIMIT 1");
    return { version: row.version, items: JSON.parse(row.items), created_at: row.created_at };
  }

  // The current menu as names only, as before v2.0.
  labels() {
    return this.menuRow().items.map((item) => item.name);
  }

  labelTable() {
    const byId = new Map();
    for (const row of this.rows("SELECT id, name, merged_into FROM labels")) byId.set(row.id, row);
    return byId;
  }

  // A label merged into another one answers to the one it was merged into.
  resolve(byId, id) {
    let label = byId.get(id);
    const seen = new Set();
    while (label && label.merged_into && !seen.has(label.id)) {
      seen.add(label.id);
      label = byId.get(label.merged_into) || label;
    }
    return label || null;
  }

  // Every label id that answers to this one: itself and those merged into it.
  family(byId, id) {
    const ids = [];
    for (const label of byId.values()) {
      const top = this.resolve(byId, label.id);
      if (top && top.id === id) ids.push(label.id);
    }
    return ids;
  }

  // Saves a new menu version. `items` is the menu in order: [{ id?, name }].
  // An item without an id reuses a label of that name if there is one (bringing
  // a retired label back), otherwise a new label is made. `merges` folds labels
  // into others: [{ from, into }]. Nothing already saved is rewritten: yields
  // keep their kind text and the menu version they were made under.
  saveMenu(items, merges = []) {
    const current = this.menuRow();
    const byId = this.labelTable();
    const clean = [];
    const seen = new Set();
    for (const item of items) {
      const name = String((item && item.name) || "").trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const id = item && Number(item.id);
      clean.push({ id: Number.isInteger(id) && byId.has(id) ? id : null, name });
    }
    if (!clean.length) return { error: "The label menu cannot be empty." };
    const folds = [];
    for (const merge of merges || []) {
      const from = Number(merge && merge.from);
      const into = Number(merge && merge.into);
      if (!byId.has(from) || !byId.has(into) || from === into) continue;
      folds.push({ from, into });
    }
    let result;
    this.ctx.storage.transactionSync(() => {
      for (const item of clean) {
        if (item.id) {
          if (byId.get(item.id).name !== item.name) this.sql.exec("UPDATE labels SET name = ? WHERE id = ?", item.name, item.id);
          // A folded label put back on the menu stands on its own again.
          if (byId.get(item.id).merged_into) this.sql.exec("UPDATE labels SET merged_into = NULL WHERE id = ?", item.id);
          continue;
        }
        const known = this.one("SELECT id FROM labels WHERE name = ? COLLATE NOCASE AND merged_into IS NULL ORDER BY id LIMIT 1", item.name);
        item.id = known ? known.id : this.one("INSERT INTO labels (name, created_at) VALUES (?, ?) RETURNING id", item.name, this.now()).id;
      }
      // The same label twice in one menu (a reused name next to its own row) counts once.
      const ids = new Set();
      const menu = [];
      for (const item of clean) {
        if (ids.has(item.id)) continue;
        ids.add(item.id);
        menu.push({ id: item.id, name: this.one("SELECT name FROM labels WHERE id = ?", item.id).name });
      }
      for (const fold of folds) {
        if (ids.has(fold.from)) continue; // a label still on the menu is not folded away
        this.sql.exec("UPDATE labels SET merged_into = ? WHERE id = ?", fold.into, fold.from);
      }
      const same = JSON.stringify(menu) === JSON.stringify(current.items);
      const version = same ? current.version : current.version + 1;
      if (!same) this.sql.exec("INSERT INTO label_menus (version, items, created_at) VALUES (?, ?, ?)", version, JSON.stringify(menu), this.now());
      // Kept in step so that an older version of this script still finds a menu.
      this.sql.exec("INSERT INTO settings (key, value) VALUES ('labels', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify(menu.map((m) => m.name)));
      result = { version, items: menu };
    });
    return result;
  }

  // Finds the label a yield is made under: by id, or by name (current menu
  // first, then any label of that name, else a new label off the menu).
  labelFor(body) {
    const byId = this.labelTable();
    const id = Number(body && body.label_id);
    if (Number.isInteger(id) && byId.has(id)) return this.resolve(byId, id);
    const kind = String((body && body.kind) || "").trim();
    if (!kind) return null;
    const onMenu = this.menuRow().items.find((item) => item.name.toLowerCase() === kind.toLowerCase());
    if (onMenu) return byId.get(onMenu.id);
    const known = this.one("SELECT id FROM labels WHERE name = ? COLLATE NOCASE ORDER BY merged_into IS NOT NULL, id LIMIT 1", kind);
    if (known) return this.resolve(byId, known.id);
    return this.one("INSERT INTO labels (name, created_at) VALUES (?, ?) RETURNING id, name, merged_into", kind, this.now());
  }

  // ---- Lines with what hangs on them ---------------------------------------

  // Adds yields, tags and citations to each line, in three queries.
  decorate(lines) {
    if (!lines.length) return lines;
    const ids = JSON.stringify(lines.map((l) => l.id));
    const byId = this.labelTable();
    const yields = new Map();
    const tags = new Map();
    const cites = new Map();
    const push = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
    for (const y of this.rows("SELECT id, line_id, kind, phrase, note, label_id, menu_version FROM yields WHERE line_id IN (SELECT value FROM json_each(?)) ORDER BY id", ids)) {
      const now = y.label_id ? this.resolve(byId, y.label_id) : null;
      push(yields, y.line_id, { id: y.id, kind: y.kind, phrase: y.phrase, note: y.note, label_id: now ? now.id : null, menu_version: y.menu_version, label_now: now ? now.name : y.kind });
    }
    for (const t of this.rows("SELECT lt.line_id, t.id, t.name FROM line_tags lt JOIN tags t ON t.id = lt.tag_id WHERE lt.line_id IN (SELECT value FROM json_each(?)) ORDER BY t.name COLLATE NOCASE", ids)) {
      push(tags, t.line_id, { id: t.id, name: t.name });
    }
    for (const c of this.rows("SELECT cl.line_id, c.id, c.text, c.locator FROM citation_lines cl JOIN citations c ON c.id = cl.citation_id WHERE cl.line_id IN (SELECT value FROM json_each(?)) ORDER BY c.id", ids)) {
      push(cites, c.line_id, { id: c.id, text: c.text, locator: c.locator });
    }
    const clusters = new Map();
    for (const c of this.rows(`SELECT cl.line_id, cl.cluster_id, (SELECT COUNT(*) FROM cluster_lines x WHERE x.cluster_id = cl.cluster_id) AS size
      FROM cluster_lines cl WHERE cl.line_id IN (SELECT value FROM json_each(?))`, ids)) {
      clusters.set(c.line_id, { id: c.cluster_id, size: c.size });
    }
    for (const line of lines) {
      line.yields = yields.get(line.id) || [];
      line.tags = tags.get(line.id) || [];
      line.citations = cites.get(line.id) || [];
      line.cluster = clusters.get(line.id) || null;
    }
    return lines;
  }

  lineWithYields(id) {
    const line = this.one("SELECT id, section_id, para, pos, text, ref, status FROM lines WHERE id = ?", id);
    if (!line) return null;
    return this.decorate([line])[0];
  }

  linesById(ids) {
    const list = this.rows("SELECT id, section_id, para, pos, text, ref, status FROM lines WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id", JSON.stringify(ids));
    return this.decorate(list);
  }

  // Tags and citations on lines that are about to go.
  dropLineExtras(lineQuery, ...params) {
    this.sql.exec(`DELETE FROM line_tags WHERE line_id IN (${lineQuery})`, ...params);
    this.sql.exec(`DELETE FROM citation_lines WHERE line_id IN (${lineQuery})`, ...params);
    this.sql.exec(`DELETE FROM cluster_lines WHERE line_id IN (${lineQuery})`, ...params);
    this.tidyClusters();
    this.dropUnusedTags();
    this.sql.exec("DELETE FROM citations WHERE id NOT IN (SELECT citation_id FROM citation_lines)");
  }

  // A tag no line, source or cluster carries is no longer in use.
  dropUnusedTags() {
    this.sql.exec(`DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM line_tags)
      AND id NOT IN (SELECT tag_id FROM source_tags) AND id NOT IN (SELECT tag_id FROM cluster_tags)`);
  }

  // ---- Clusters ---------------------------------------------------------------
  // A cluster is lines that belong together (one proposition rotated). A line
  // is in at most one cluster. Tags given to a cluster belong to every line in
  // it, also to lines that join later. A cluster left with one line is gone.

  tidyClusters() {
    this.sql.exec(`DELETE FROM cluster_lines WHERE cluster_id IN
      (SELECT cluster_id FROM cluster_lines GROUP BY cluster_id HAVING COUNT(*) < 2)`);
    this.sql.exec("DELETE FROM clusters WHERE id NOT IN (SELECT cluster_id FROM cluster_lines)");
    this.sql.exec("DELETE FROM cluster_tags WHERE cluster_id NOT IN (SELECT id FROM clusters)");
  }

  clusterLineIds(clusterId) {
    return this.rows("SELECT line_id FROM cluster_lines WHERE cluster_id = ? ORDER BY line_id", clusterId).map((r) => r.line_id);
  }

  // Puts lines into a cluster (moving them out of any other) and gives each
  // the cluster's tags.
  addToCluster(clusterId, lineIds) {
    for (const lineId of lineIds) {
      this.sql.exec("INSERT INTO cluster_lines (line_id, cluster_id, created_at) VALUES (?, ?, ?) ON CONFLICT (line_id) DO UPDATE SET cluster_id = excluded.cluster_id", lineId, clusterId, this.now());
    }
    this.sql.exec(`INSERT OR IGNORE INTO line_tags (line_id, tag_id, created_at)
      SELECT cl.line_id, ct.tag_id, ? FROM cluster_lines cl JOIN cluster_tags ct ON ct.cluster_id = cl.cluster_id WHERE cl.cluster_id = ?`, this.now(), clusterId);
  }

  tagCluster(clusterId, names) {
    for (const name of names) {
      const tag = this.one("SELECT id FROM tags WHERE name = ? COLLATE NOCASE", name)
        || this.one("INSERT INTO tags (name, created_at) VALUES (?, ?) RETURNING id", name, this.now());
      this.sql.exec("INSERT OR IGNORE INTO cluster_tags (cluster_id, tag_id) VALUES (?, ?)", clusterId, tag.id);
    }
    this.addToCluster(clusterId, []);
  }

  clusterOf(lineId) {
    const row = this.one("SELECT cluster_id FROM cluster_lines WHERE line_id = ?", lineId);
    return row ? row.cluster_id : null;
  }

  tagNames(body) {
    const raw = Array.isArray(body && body.names) ? body.names : String((body && (body.name || body.names || body.tags)) || "").split(",");
    return raw.map((name) => this.tagName(name)).filter(Boolean);
  }

  knownLines(list) {
    const wanted = (Array.isArray(list) ? list : []).map(Number).filter(Number.isInteger);
    if (!wanted.length) return [];
    return this.rows("SELECT id FROM lines WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id", JSON.stringify(wanted)).map((r) => r.id);
  }

  tagName(value) {
    return String(value || "").replace(/^#+/, "").replace(/\s+/g, " ").trim();
  }

  // Every request that changes something is written to history once it has
  // succeeded, with what it replaced or removed. That is the record; the
  // working tables hold only the current state.
  async fetch(request) {
    const method = request.method.toUpperCase();
    if (method === "GET") return this.handle(request);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    let body = null;
    try {
      const raw = await request.clone().text();
      body = raw.trim() ? JSON.parse(raw) : null;
    } catch { body = null; }
    let before = null;
    try { before = this.before(method, path, body); } catch { before = null; }
    const response = await this.handle(request);
    if (response.ok) {
      let result = null;
      try { result = await response.clone().json(); } catch { result = null; }
      try { this.record(method, path, body, before, result); } catch { /* the action stands even if the record fails */ }
    }
    return response;
  }

  sourceOfLine(lineId) {
    const row = this.one("SELECT c.source_id FROM lines l JOIN sections c ON c.id = l.section_id WHERE l.id = ?", Number(lineId));
    return row ? row.source_id : null;
  }

  sectionExport(sectionId) {
    const section = this.one("SELECT id, source_id, url, number, title, ord, created_at FROM sections WHERE id = ?", sectionId);
    if (!section) return null;
    section.lines = this.decorate(this.rows("SELECT id, para, pos, text, ref, status, status_at, created_at FROM lines WHERE section_id = ? ORDER BY para, pos, id", sectionId));
    return section;
  }

  // What an action is about to replace or remove, kept with its record.
  before(method, path, body) {
    let m;
    if (method === "DELETE" && (m = path.match(/^\/api\/yields\/(\d+)$/))) {
      const y = this.one("SELECT * FROM yields WHERE id = ?", Number(m[1]));
      if (!y) return null;
      return { yield: y, citations: this.rows("SELECT cl.*, ci.text, ci.locator FROM citation_lines cl JOIN citations ci ON ci.id = cl.citation_id WHERE cl.yield_id = ?", y.id) };
    }
    if ((m = path.match(/^\/api\/lines\/(\d+)\/(file|reset)$/))) {
      return { line: this.one("SELECT id, status, status_at FROM lines WHERE id = ?", Number(m[1])) };
    }
    if (method === "DELETE" && (m = path.match(/^\/api\/lines\/(\d+)\/tags\/(\d+)$/))) {
      return { line_id: Number(m[1]), tag: this.one("SELECT id, name FROM tags WHERE id = ?", Number(m[2])) };
    }
    if ((method === "PUT" || method === "DELETE") && (m = path.match(/^\/api\/tags\/(\d+)$/))) {
      const id = Number(m[1]);
      return {
        tag: this.one("SELECT id, name FROM tags WHERE id = ?", id),
        lines: this.rows("SELECT line_id FROM line_tags WHERE tag_id = ?", id).map((r) => r.line_id),
        sources: this.rows("SELECT source_id FROM source_tags WHERE tag_id = ?", id).map((r) => r.source_id),
        clusters: this.rows("SELECT cluster_id FROM cluster_tags WHERE tag_id = ?", id).map((r) => r.cluster_id),
      };
    }
    if (method === "DELETE" && (m = path.match(/^\/api\/lines\/(\d+)\/cluster$/))) {
      const clusterId = this.clusterOf(Number(m[1]));
      return { line_id: Number(m[1]), cluster_id: clusterId, cluster_lines: clusterId ? this.clusterLineIds(clusterId) : [] };
    }
    if (method === "POST" && (m = path.match(/^\/api\/lines\/(\d+)\/join$/))) {
      const ids = [Number(m[1]), Number(body && body.to)];
      return { clusters: Object.fromEntries(ids.map((id) => [id, this.clusterOf(id)])) };
    }
    if (method === "POST" && path === "/api/clusters") {
      const ids = (Array.isArray(body && body.line_ids) ? body.line_ids : []).map(Number);
      return { clusters: Object.fromEntries(ids.map((id) => [id, this.clusterOf(id)])) };
    }
    if (method === "DELETE" && (m = path.match(/^\/api\/citations\/(\d+)\/lines\/(\d+)$/))) {
      return { citation: this.one("SELECT * FROM citations WHERE id = ?", Number(m[1])), link: this.one("SELECT * FROM citation_lines WHERE citation_id = ? AND line_id = ?", Number(m[1]), Number(m[2])) };
    }
    if (method === "PUT" && (m = path.match(/^\/api\/citations\/(\d+)$/))) {
      return { citation: this.one("SELECT * FROM citations WHERE id = ?", Number(m[1])) };
    }
    if (method === "PUT" && path === "/api/labels") {
      return { menu: this.menuRow() };
    }
    if (method === "PUT" && (m = path.match(/^\/api\/sources\/(\d+)$/))) {
      const id = Number(m[1]);
      return { source: this.one("SELECT * FROM sources WHERE id = ?", id), tags: this.sourceTags(id) };
    }
    if (method === "DELETE" && (m = path.match(/^\/api\/sections\/(\d+)$/))) {
      const section = this.sectionExport(Number(m[1]));
      if (!section) return null;
      const others = this.one("SELECT COUNT(*) AS n FROM sections WHERE source_id = ? AND id != ?", section.source_id, section.id).n;
      return { section, source: others ? null : { ...this.one("SELECT * FROM sources WHERE id = ?", section.source_id), tags: this.sourceTags(section.source_id) } };
    }
    if (method === "DELETE" && (m = path.match(/^\/api\/sources\/(\d+)$/))) {
      const id = Number(m[1]);
      const source = this.one("SELECT * FROM sources WHERE id = ?", id);
      if (!source) return null;
      source.tags = this.sourceTags(id);
      return { source, sections: this.rows("SELECT id FROM sections WHERE source_id = ? ORDER BY ord, id", id).map((r) => this.sectionExport(r.id)) };
    }
    if (method === "POST" && path === "/api/ingest") {
      // Loading an untouched section again replaces its lines; the old ones are kept here.
      const source = this.one("SELECT id FROM sources WHERE url = ?", String((body && body.source && body.source.url) || "").trim());
      if (!source) return null;
      const section = this.one("SELECT id FROM sections WHERE source_id = ? AND url = ?", source.id, String((body && body.section && body.section.url) || "").trim());
      if (!section) return null;
      return { section: this.sectionExport(section.id) };
    }
    return null;
  }

  record(method, path, body, before, result) {
    let m;
    let sourceId = null;
    if ((m = path.match(/^\/api\/lines\/(\d+)\b/))) sourceId = this.sourceOfLine(m[1]);
    else if ((m = path.match(/^\/api\/sources\/(\d+)/))) sourceId = Number(m[1]);
    else if (before && before.yield) sourceId = this.sourceOfLine(before.yield.line_id);
    else if (before && before.section) sourceId = before.section.source_id;
    else if (result && result.source_id) sourceId = result.source_id;
    else if (result && result.line && result.line.id) sourceId = this.sourceOfLine(result.line.id);
    else if (result && Array.isArray(result.lines) && result.lines[0]) sourceId = this.sourceOfLine(result.lines[0].id);
    else if (body && Array.isArray(body.line_ids) && body.line_ids.length) sourceId = this.sourceOfLine(body.line_ids[0]);
    // The text of an ingest is already in the lines; the record keeps what was loaded, not the text twice.
    let kept = body;
    if (path === "/api/ingest" && body) kept = { source: body.source, section: body.section, blocks: Array.isArray(body.blocks) ? body.blocks.length : 0, result };
    this.sql.exec("INSERT INTO history (at, source_id, method, path, body, before) VALUES (?, ?, ?, ?, ?, ?)",
      this.now(), sourceId, method, path, kept == null ? null : JSON.stringify(kept), before == null ? null : JSON.stringify(before));
  }

  sourceTags(sourceId) {
    return this.rows("SELECT t.name FROM source_tags st JOIN tags t ON t.id = st.tag_id WHERE st.source_id = ? ORDER BY t.name COLLATE NOCASE", sourceId).map((r) => r.name);
  }

  async handle(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    const method = request.method.toUpperCase();
    let body = null;
    if (method === "POST" || method === "PUT") {
      // A verdict such as "file" carries no body; only a non-empty body must parse.
      const raw = await request.text();
      if (raw.trim()) {
        try {
          body = JSON.parse(raw);
        } catch {
          return fail("The request body is not valid JSON.");
        }
      } else {
        body = {};
      }
    }
    let m;

    // ---- Overview: sources with their counts, and the label menu ----------
    if (method === "GET" && path === "/api/state") {
      const sources = this.rows(`
        SELECT s.id, s.url, s.title, s.author, s.created_at, s.synopsis, s.image,
               (SELECT MAX(at) FROM history h WHERE h.source_id = s.id AND h.path NOT LIKE '/api/sources/%') AS history_at,
               MAX(l.status_at) AS verdict_at,
               (SELECT MAX(y.created_at) FROM yields y JOIN lines l2 ON l2.id = y.line_id JOIN sections c2 ON c2.id = l2.section_id WHERE c2.source_id = s.id) AS yield_at,
               (SELECT COUNT(*) FROM sections c WHERE c.source_id = s.id) AS sections,
               COUNT(l.id) AS total,
               COALESCE(SUM(CASE WHEN l.status = 'inbox' THEN 1 ELSE 0 END), 0) AS inbox,
               COALESCE(SUM(CASE WHEN l.status = 'filed' THEN 1 ELSE 0 END), 0) AS filed,
               COALESCE(SUM(CASE WHEN l.status = 'mined' THEN 1 ELSE 0 END), 0) AS mined
        FROM sources s
        LEFT JOIN sections c ON c.source_id = s.id
        LEFT JOIN lines l ON l.section_id = c.id
        GROUP BY s.id
        ORDER BY s.id DESC
      `);
      for (const source of sources) {
        // When you last worked on it: the latest of its history, its verdicts and
        // its yields. Editing the card (synopsis, picture, marks) is not work on it.
        source.last_at = [source.history_at, source.verdict_at, source.yield_at].filter(Boolean).sort().pop() || null;
        delete source.history_at; delete source.verdict_at; delete source.yield_at;
        source.tags = this.sourceTags(source.id);
      }
      const menu = this.menuRow();
      return json({ sources, labels: menu.items.map((item) => item.name), menu: menu.items, menu_version: menu.version });
    }

    // ---- Sections of one source -------------------------------------------
    if (method === "GET" && (m = path.match(/^\/api\/sources\/(\d+)\/sections$/))) {
      const sections = this.rows(`
        SELECT c.id, c.url, c.number, c.title, c.ord,
               COUNT(l.id) AS total,
               COALESCE(SUM(CASE WHEN l.status = 'inbox' THEN 1 ELSE 0 END), 0) AS inbox,
               COALESCE(SUM(CASE WHEN l.status = 'filed' THEN 1 ELSE 0 END), 0) AS filed,
               COALESCE(SUM(CASE WHEN l.status = 'mined' THEN 1 ELSE 0 END), 0) AS mined
        FROM sections c
        LEFT JOIN lines l ON l.section_id = c.id
        WHERE c.source_id = ?
        GROUP BY c.id
        ORDER BY c.ord, c.id
      `, Number(m[1]));
      return json({ sections });
    }

    // ---- Lines of one section, with their yields ---------------------------
    if (method === "GET" && (m = path.match(/^\/api\/sections\/(\d+)\/lines$/))) {
      const id = Number(m[1]);
      const section = this.one("SELECT id, source_id, url, number, title, ord FROM sections WHERE id = ?", id);
      if (!section) return fail("No such section.", 404);
      const lines = this.decorate(this.rows("SELECT id, para, pos, text, ref, status FROM lines WHERE section_id = ? ORDER BY para, pos, id", id));
      return json({ section, lines });
    }

    // ---- Search: one section's source, or everything -----------------------
    // q: words must all match somewhere (the line, a yield's note, phrase or
    // label, a tag, a citation); "quoted words" match as one phrase; #tag or
    // #"two words" keeps lines carrying that tag. source=0 or no source: every
    // source. Filters: status, kind (label name), label (id), tag (name).
    if (method === "GET" && path === "/api/search") {
      const sourceId = Number(url.searchParams.get("source") || 0);
      const q = (url.searchParams.get("q") || "").trim();
      const status = url.searchParams.get("status") || "";
      const kind = (url.searchParams.get("kind") || "").trim();
      const labelId = Number(url.searchParams.get("label") || 0);
      const tagParam = this.tagName(url.searchParams.get("tag") || "");
      const where = [];
      const params = [];
      if (sourceId) { where.push("c.source_id = ?"); params.push(sourceId); }
      const terms = [];
      const tagTerms = tagParam ? [tagParam] : [];
      const pattern = /#"([^"]*)"|#(\S+)|"([^"]*)"|(\S+)/g;
      let hit;
      while ((hit = pattern.exec(q))) {
        if (hit[1] !== undefined || hit[2] !== undefined) {
          const name = this.tagName(hit[1] !== undefined ? hit[1] : hit[2]);
          if (name) tagTerms.push(name);
        } else {
          const term = (hit[3] !== undefined ? hit[3] : hit[4]).trim();
          if (term) terms.push(term);
        }
      }
      const byId = this.labelTable();
      const esc = (value) => "%" + value.replace(/[\\%_]/g, (ch) => "\\" + ch) + "%";
      for (const term of terms) {
        const like = esc(term);
        // Labels answer to the name they carry now as well as the one they had.
        const lower = term.toLowerCase();
        const named = [];
        for (const label of byId.values()) {
          const now = this.resolve(byId, label.id);
          if (now && now.name.toLowerCase().includes(lower)) named.push(label.id);
        }
        where.push(`(l.text LIKE ? ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM yields y WHERE y.line_id = l.id
            AND (y.note LIKE ? ESCAPE '\\' OR y.phrase LIKE ? ESCAPE '\\' OR y.kind LIKE ? ESCAPE '\\'
              OR y.label_id IN (SELECT value FROM json_each(?))))
          OR EXISTS (SELECT 1 FROM line_tags lt JOIN tags t ON t.id = lt.tag_id WHERE lt.line_id = l.id AND t.name LIKE ? ESCAPE '\\')
          OR EXISTS (SELECT 1 FROM citation_lines cl JOIN citations ci ON ci.id = cl.citation_id WHERE cl.line_id = l.id
            AND (ci.text LIKE ? ESCAPE '\\' OR ci.locator LIKE ? ESCAPE '\\')))`);
        params.push(like, like, like, like, JSON.stringify(named), like, like, like);
      }
      for (const name of tagTerms) {
        where.push("EXISTS (SELECT 1 FROM line_tags lt JOIN tags t ON t.id = lt.tag_id WHERE lt.line_id = l.id AND t.name = ? COLLATE NOCASE)");
        params.push(name);
      }
      if (["inbox", "filed", "mined"].includes(status)) {
        where.push("l.status = ?");
        params.push(status);
      }
      if (kind) {
        const ids = [];
        for (const label of byId.values()) {
          const now = this.resolve(byId, label.id);
          if (now && now.name === kind) ids.push(label.id);
        }
        where.push("EXISTS (SELECT 1 FROM yields y WHERE y.line_id = l.id AND (y.kind = ? OR y.label_id IN (SELECT value FROM json_each(?))))");
        params.push(kind, JSON.stringify(ids));
      }
      if (labelId) {
        where.push("EXISTS (SELECT 1 FROM yields y WHERE y.line_id = l.id AND y.label_id IN (SELECT value FROM json_each(?)))");
        params.push(JSON.stringify(this.family(byId, labelId)));
      }
      const lines = this.rows(`
        SELECT l.id, l.section_id, l.para, l.pos, l.text, l.ref, l.status,
               c.number AS section_number, c.title AS section_title,
               s.id AS source_id, s.title AS source_title, s.author AS source_author
        FROM lines l JOIN sections c ON c.id = l.section_id JOIN sources s ON s.id = c.source_id
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY s.id DESC, c.ord, c.id, l.para, l.pos, l.id
        LIMIT 301
      `, ...params);
      const more = lines.length > 300;
      if (more) lines.pop();
      this.decorate(lines);
      return json({ lines, more });
    }

    // ---- Verdicts -----------------------------------------------------------
    if (method === "POST" && (m = path.match(/^\/api\/lines\/(\d+)\/(file|reset)$/))) {
      const id = Number(m[1]);
      const line = this.one("SELECT id FROM lines WHERE id = ?", id);
      if (!line) return fail("No such line.", 404);
      const count = this.one("SELECT COUNT(*) AS n FROM yields WHERE line_id = ?", id).n;
      if (m[2] === "file") {
        if (count > 0) return fail("This line has yields. Remove them before filing it.", 409);
        this.sql.exec("UPDATE lines SET status = 'filed', status_at = ? WHERE id = ?", this.now(), id);
      } else {
        // Reset pulls a filed line back to the inbox. A mined line keeps its yields.
        this.sql.exec("UPDATE lines SET status = ?, status_at = ? WHERE id = ?", count > 0 ? "mined" : "inbox", this.now(), id);
      }
      return json({ line: this.lineWithYields(id) });
    }

    if (method === "POST" && (m = path.match(/^\/api\/lines\/(\d+)\/yields$/))) {
      const id = Number(m[1]);
      const line = this.one("SELECT id FROM lines WHERE id = ?", id);
      if (!line) return fail("No such line.", 404);
      const phrase = String((body && body.phrase) || "").trim() || null;
      const note = String((body && body.note) || "").trim() || null;
      let missing = false;
      this.ctx.storage.transactionSync(() => {
        const label = this.labelFor(body);
        if (!label) { missing = true; return; }
        const version = this.menuRow().version;
        const made = this.one("INSERT INTO yields (line_id, kind, phrase, note, label_id, menu_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id", id, label.name, phrase, note, label.id, version, this.now());
        // v2.1: a Reference/Citation yield with a phrase puts that phrase in the
        // line's citation field. The same citation already made in this source
        // is reused rather than made twice.
        if (phrase && /citation|reference/i.test(label.name)) {
          const same = this.one(`SELECT ci.id FROM citations ci JOIN citation_lines cl ON cl.citation_id = ci.id
            JOIN lines l ON l.id = cl.line_id JOIN sections c ON c.id = l.section_id
            WHERE ci.text = ? COLLATE NOCASE AND c.source_id = (SELECT c2.source_id FROM lines l2 JOIN sections c2 ON c2.id = l2.section_id WHERE l2.id = ?)
            ORDER BY ci.id LIMIT 1`, phrase, id);
          const citationId = same ? same.id : this.one("INSERT INTO citations (text, locator, created_at) VALUES (?, NULL, ?) RETURNING id", phrase, this.now()).id;
          this.sql.exec("INSERT OR IGNORE INTO citation_lines (citation_id, line_id, created_at, yield_id) VALUES (?, ?, ?, ?)", citationId, id, this.now(), made.id);
        }
        this.sql.exec("UPDATE lines SET status = 'mined', status_at = ? WHERE id = ?", this.now(), id);
      });
      if (missing) return fail("A yield needs a kind.");
      return json({ line: this.lineWithYields(id) });
    }

    if (method === "DELETE" && (m = path.match(/^\/api\/yields\/(\d+)$/))) {
      const yid = Number(m[1]);
      const row = this.one("SELECT line_id FROM yields WHERE id = ?", yid);
      if (!row) return fail("No such yield.", 404);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM yields WHERE id = ?", yid);
        this.sql.exec("DELETE FROM citation_lines WHERE yield_id = ?", yid);
        this.sql.exec("DELETE FROM citations WHERE id NOT IN (SELECT citation_id FROM citation_lines)");
        const left = this.one("SELECT COUNT(*) AS n FROM yields WHERE line_id = ?", row.line_id).n;
        if (left === 0) {
          this.sql.exec("UPDATE lines SET status = 'inbox', status_at = ? WHERE id = ?", this.now(), row.line_id);
        }
      });
      return json({ line: this.lineWithYields(row.line_id) });
    }

    // ---- Label menu ---------------------------------------------------------
    // Either { menu: [{ id?, name }], merges?: [{ from, into }] } (keeps each
    // label's identity through a rename), or { labels: ["name", …] } as before
    // v2.0 (names are matched to the labels that carry them).
    if (method === "PUT" && path === "/api/labels") {
      let items;
      if (Array.isArray(body && body.menu)) items = body.menu;
      else {
        const current = this.menuRow().items;
        const list = Array.isArray(body && body.labels) ? body.labels : [];
        items = list.map((name) => {
          const text = String(name || "").trim();
          const known = current.find((item) => item.name.toLowerCase() === text.toLowerCase());
          return { id: known ? known.id : null, name: text };
        });
      }
      const saved = this.saveMenu(items, body && body.merges);
      if (saved.error) return fail(saved.error);
      return json({ labels: saved.items.map((item) => item.name), menu: saved.items, menu_version: saved.version });
    }

    if (method === "GET" && path === "/api/labels/history") {
      const byId = this.labelTable();
      const versions = this.rows("SELECT version, items, created_at FROM label_menus ORDER BY version DESC")
        .map((row) => ({ version: row.version, created_at: row.created_at, items: JSON.parse(row.items) }));
      const labels = [...byId.values()].map((label) => {
        const now = this.resolve(byId, label.id);
        const used = this.one("SELECT COUNT(*) AS n FROM yields WHERE label_id = ?", label.id).n;
        return { id: label.id, name: label.name, merged_into: label.merged_into, now: now ? now.name : label.name, yields: used };
      });
      return json({ versions, labels });
    }

    // ---- Tags: an open set, on lines ----------------------------------------
    if (method === "GET" && path === "/api/tags") {
      const tags = this.rows(`
        SELECT t.id, t.name,
          (SELECT COUNT(*) FROM line_tags lt WHERE lt.tag_id = t.id) AS lines,
          (SELECT COUNT(*) FROM source_tags st WHERE st.tag_id = t.id) AS sources
        FROM tags t ORDER BY t.name COLLATE NOCASE
      `);
      return json({ tags });
    }

    if (method === "POST" && (m = path.match(/^\/api\/lines\/(\d+)\/tags$/))) {
      const id = Number(m[1]);
      if (!this.one("SELECT id FROM lines WHERE id = ?", id)) return fail("No such line.", 404);
      const raw = Array.isArray(body && body.names) ? body.names : String((body && (body.name || body.names)) || "").split(",");
      const names = raw.map((name) => this.tagName(name)).filter(Boolean);
      if (!names.length) return fail("Type a tag first.");
      this.ctx.storage.transactionSync(() => {
        for (const name of names) {
          const tag = this.one("SELECT id FROM tags WHERE name = ? COLLATE NOCASE", name)
            || this.one("INSERT INTO tags (name, created_at) VALUES (?, ?) RETURNING id", name, this.now());
          this.sql.exec("INSERT OR IGNORE INTO line_tags (line_id, tag_id, created_at) VALUES (?, ?, ?)", id, tag.id, this.now());
        }
      });
      return json({ line: this.lineWithYields(id) });
    }

    if (method === "DELETE" && (m = path.match(/^\/api\/lines\/(\d+)\/tags\/(\d+)$/))) {
      const id = Number(m[1]);
      if (!this.one("SELECT id FROM lines WHERE id = ?", id)) return fail("No such line.", 404);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM line_tags WHERE line_id = ? AND tag_id = ?", id, Number(m[2]));
        this.dropUnusedTags();
      });
      return json({ line: this.lineWithYields(id) });
    }

    // Renaming a tag to a name another tag already has folds the two together.
    if (method === "PUT" && (m = path.match(/^\/api\/tags\/(\d+)$/))) {
      const id = Number(m[1]);
      if (!this.one("SELECT id FROM tags WHERE id = ?", id)) return fail("No such tag.", 404);
      const name = this.tagName(body && body.name);
      if (!name) return fail("A tag needs a name.");
      let into = id;
      this.ctx.storage.transactionSync(() => {
        const other = this.one("SELECT id FROM tags WHERE name = ? COLLATE NOCASE AND id != ?", name, id);
        if (other) {
          this.sql.exec("INSERT OR IGNORE INTO line_tags (line_id, tag_id, created_at) SELECT line_id, ?, created_at FROM line_tags WHERE tag_id = ?", other.id, id);
          this.sql.exec("INSERT OR IGNORE INTO source_tags (source_id, tag_id, created_at) SELECT source_id, ?, created_at FROM source_tags WHERE tag_id = ?", other.id, id);
          this.sql.exec("INSERT OR IGNORE INTO cluster_tags (cluster_id, tag_id) SELECT cluster_id, ? FROM cluster_tags WHERE tag_id = ?", other.id, id);
          this.sql.exec("DELETE FROM line_tags WHERE tag_id = ?", id);
          this.sql.exec("DELETE FROM source_tags WHERE tag_id = ?", id);
          this.sql.exec("DELETE FROM cluster_tags WHERE tag_id = ?", id);
          this.sql.exec("DELETE FROM tags WHERE id = ?", id);
          into = other.id;
        } else {
          this.sql.exec("UPDATE tags SET name = ? WHERE id = ?", name, id);
        }
      });
      return json({ tag: this.one("SELECT id, name FROM tags WHERE id = ?", into), merged: into !== id });
    }

    if (method === "DELETE" && (m = path.match(/^\/api\/tags\/(\d+)$/))) {
      const id = Number(m[1]);
      if (!this.one("SELECT id FROM tags WHERE id = ?", id)) return fail("No such tag.", 404);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM line_tags WHERE tag_id = ?", id);
        this.sql.exec("DELETE FROM source_tags WHERE tag_id = ?", id);
        this.sql.exec("DELETE FROM cluster_tags WHERE tag_id = ?", id);
        this.sql.exec("DELETE FROM tags WHERE id = ?", id);
      });
      return json({ removed: id });
    }

    // ---- A source's own fields: title, author, synopsis, picture, tags -------
    // Only what is sent changes. Tags replace the source's tags; "add_tags"
    // and "remove_tags" change single ones (the landing page's quick marks).
    if (method === "PUT" && (m = path.match(/^\/api\/sources\/(\d+)$/))) {
      const id = Number(m[1]);
      if (!this.one("SELECT id FROM sources WHERE id = ?", id)) return fail("No such source.", 404);
      const text = (value) => { const t = String(value == null ? "" : value).trim(); return t || null; };
      const list = (value) => (Array.isArray(value) ? value : String(value || "").split(",")).map((name) => this.tagName(name)).filter(Boolean);
      if (body && "title" in body && !text(body.title)) return fail("A source needs a title.");
      this.ctx.storage.transactionSync(() => {
        if (body && "title" in body) this.sql.exec("UPDATE sources SET title = ? WHERE id = ?", text(body.title), id);
        if (body && "author" in body) this.sql.exec("UPDATE sources SET author = ? WHERE id = ?", text(body.author), id);
        if (body && "synopsis" in body) this.sql.exec("UPDATE sources SET synopsis = ? WHERE id = ?", text(body.synopsis), id);
        if (body && "image" in body) this.sql.exec("UPDATE sources SET image = ? WHERE id = ?", text(body.image), id);
        const add = (name) => {
          const tag = this.one("SELECT id FROM tags WHERE name = ? COLLATE NOCASE", name)
            || this.one("INSERT INTO tags (name, created_at) VALUES (?, ?) RETURNING id", name, this.now());
          this.sql.exec("INSERT OR IGNORE INTO source_tags (source_id, tag_id, created_at) VALUES (?, ?, ?)", id, tag.id, this.now());
        };
        const drop = (name) => this.sql.exec("DELETE FROM source_tags WHERE source_id = ? AND tag_id IN (SELECT id FROM tags WHERE name = ? COLLATE NOCASE)", id, name);
        if (body && "tags" in body) {
          const wanted = list(body.tags);
          for (const name of this.sourceTags(id)) if (!wanted.some((w) => w.toLowerCase() === name.toLowerCase())) drop(name);
          wanted.forEach(add);
        }
        if (body && body.add_tags) list(body.add_tags).forEach(add);
        if (body && body.remove_tags) list(body.remove_tags).forEach(drop);
        this.dropUnusedTags();
      });
      const source = this.one("SELECT id, url, title, author, synopsis, image, created_at FROM sources WHERE id = ?", id);
      source.tags = this.sourceTags(id);
      return json({ source });
    }

    // ---- The record: every saved action, newest first -----------------------
    if (method === "GET" && path === "/api/history") {
      const sourceId = Number(url.searchParams.get("source") || 0);
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 200, 1), 2000);
      const rows = this.rows(`SELECT id, at, source_id, method, path, body, before FROM history
        ${sourceId ? "WHERE source_id = ?" : ""} ORDER BY id DESC LIMIT ?`, ...(sourceId ? [sourceId, limit] : [limit]));
      for (const row of rows) {
        row.body = row.body ? JSON.parse(row.body) : null;
        row.before = row.before ? JSON.parse(row.before) : null;
      }
      return json({ history: rows });
    }

    // ---- Upcoming: open questions ------------------------------------------
    // Lines carrying a yield under a label named "Open question", and the
    // Inbox lines of sources tagged "upcoming" (a standing list of entries).
    if (method === "GET" && path === "/api/upcoming") {
      const byId = this.labelTable();
      const open = [];
      for (const label of byId.values()) {
        const now = this.resolve(byId, label.id);
        if (now && /open question/i.test(now.name)) open.push(label.id);
      }
      const lines = this.rows(`
        SELECT l.id, l.section_id, l.para, l.pos, l.text, l.ref, l.status,
               c.number AS section_number, c.title AS section_title, s.id AS source_id, s.title AS source_title
        FROM lines l JOIN sections c ON c.id = l.section_id JOIN sources s ON s.id = c.source_id
        WHERE EXISTS (SELECT 1 FROM yields y WHERE y.line_id = l.id AND (y.label_id IN (SELECT value FROM json_each(?)) OR y.kind LIKE '%open question%'))
           OR (l.status = 'inbox' AND s.id IN (SELECT st.source_id FROM source_tags st JOIN tags t ON t.id = st.tag_id WHERE t.name = 'upcoming' COLLATE NOCASE))
        ORDER BY l.id DESC LIMIT 60
      `, JSON.stringify(open));
      return json({ lines: this.decorate(lines) });
    }

    // ---- Clusters ---------------------------------------------------------------
    // This line belongs with that one: it joins that line's cluster, or the two
    // start one.
    if (method === "POST" && (m = path.match(/^\/api\/lines\/(\d+)\/join$/))) {
      const id = Number(m[1]);
      const to = Number(body && body.to);
      if (!this.one("SELECT id FROM lines WHERE id = ?", id) || !this.one("SELECT id FROM lines WHERE id = ?", to)) return fail("No such line.", 404);
      if (id === to) return fail("A line cannot belong with itself.");
      const before = this.clusterOf(id);
      let clusterId;
      this.ctx.storage.transactionSync(() => {
        clusterId = this.clusterOf(to) || before || this.one("INSERT INTO clusters (created_at) VALUES (?) RETURNING id", this.now()).id;
        this.addToCluster(clusterId, [to, id]);
        this.tidyClusters();
      });
      const ids = new Set([...this.clusterLineIds(clusterId), id, to]);
      if (before && before !== clusterId) for (const x of this.clusterLineIds(before)) ids.add(x);
      return json({ cluster: { id: clusterId, size: this.clusterLineIds(clusterId).length }, lines: this.linesById([...ids]) });
    }

    // Ticked lines become one cluster, with the tags given. A ticked line that
    // is already in a cluster brings its whole cluster along.
    if (method === "POST" && path === "/api/clusters") {
      const ids = this.knownLines(body && body.line_ids);
      if (ids.length < 2) return fail("Tick at least two lines.");
      const names = this.tagNames(body);
      const touched = new Set(ids);
      let clusterId;
      this.ctx.storage.transactionSync(() => {
        const existing = ids.map((x) => this.clusterOf(x)).filter(Boolean);
        clusterId = existing.length ? existing[0] : this.one("INSERT INTO clusters (created_at) VALUES (?) RETURNING id", this.now()).id;
        for (const other of new Set(existing)) for (const x of this.clusterLineIds(other)) touched.add(x);
        // The tags of clusters folded in come along.
        for (const other of new Set(existing)) {
          if (other !== clusterId) this.sql.exec("INSERT OR IGNORE INTO cluster_tags (cluster_id, tag_id) SELECT ?, tag_id FROM cluster_tags WHERE cluster_id = ?", clusterId, other);
        }
        // Ticking lines from two clusters folds the clusters together, whole.
        this.addToCluster(clusterId, [...touched]);
        if (names.length) this.tagCluster(clusterId, names);
        this.tidyClusters();
      });
      for (const x of this.clusterLineIds(clusterId)) touched.add(x);
      return json({ cluster: { id: clusterId, size: this.clusterLineIds(clusterId).length }, lines: this.linesById([...touched]) });
    }

    if (method === "POST" && (m = path.match(/^\/api\/clusters\/(\d+)\/tags$/))) {
      const id = Number(m[1]);
      if (!this.one("SELECT id FROM clusters WHERE id = ?", id)) return fail("No such cluster.", 404);
      const names = this.tagNames(body);
      if (!names.length) return fail("Type a tag first.");
      this.ctx.storage.transactionSync(() => this.tagCluster(id, names));
      return json({ lines: this.linesById(this.clusterLineIds(id)) });
    }

    // A line leaves its cluster; it keeps the tags it has.
    if (method === "DELETE" && (m = path.match(/^\/api\/lines\/(\d+)\/cluster$/))) {
      const id = Number(m[1]);
      const clusterId = this.clusterOf(id);
      if (!clusterId) return fail("This line is not in a cluster.", 404);
      const ids = this.clusterLineIds(clusterId);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM cluster_lines WHERE line_id = ?", id);
        this.tidyClusters();
      });
      return json({ lines: this.linesById(ids) });
    }

    // ---- Citations: one citation can back several lines ---------------------
    if (method === "GET" && path === "/api/citations") {
      const sourceId = Number(url.searchParams.get("source") || 0);
      const citations = this.rows(`
        SELECT ci.id, ci.text, ci.locator, COUNT(cl.line_id) AS lines
        FROM citations ci JOIN citation_lines cl ON cl.citation_id = ci.id
        JOIN lines l ON l.id = cl.line_id JOIN sections c ON c.id = l.section_id
        ${sourceId ? "WHERE c.source_id = ?" : ""}
        GROUP BY ci.id ORDER BY ci.id DESC
      `, ...(sourceId ? [sourceId] : []));
      return json({ citations });
    }

    if (method === "POST" && path === "/api/citations") {
      const text = String((body && body.text) || "").trim();
      const locator = String((body && body.locator) || "").trim() || null;
      if (!text && !locator) return fail("A citation needs some text.");
      const ids = this.knownLines(body && body.line_ids);
      if (!ids.length) return fail("A citation needs a line to back.");
      let citation;
      this.ctx.storage.transactionSync(() => {
        citation = this.one("INSERT INTO citations (text, locator, created_at) VALUES (?, ?, ?) RETURNING id, text, locator", text || locator, locator, this.now());
        for (const lineId of ids) this.sql.exec("INSERT OR IGNORE INTO citation_lines (citation_id, line_id, created_at) VALUES (?, ?, ?)", citation.id, lineId, this.now());
      });
      return json({ citation, lines: this.linesById(ids) });
    }

    if (method === "POST" && (m = path.match(/^\/api\/citations\/(\d+)\/lines$/))) {
      const id = Number(m[1]);
      const citation = this.one("SELECT id, text, locator FROM citations WHERE id = ?", id);
      if (!citation) return fail("No such citation.", 404);
      const ids = this.knownLines(body && body.line_ids);
      if (!ids.length) return fail("No such line.", 404);
      this.ctx.storage.transactionSync(() => {
        for (const lineId of ids) this.sql.exec("INSERT OR IGNORE INTO citation_lines (citation_id, line_id, created_at) VALUES (?, ?, ?)", id, lineId, this.now());
      });
      return json({ citation, lines: this.linesById(ids) });
    }

    if (method === "PUT" && (m = path.match(/^\/api\/citations\/(\d+)$/))) {
      const id = Number(m[1]);
      if (!this.one("SELECT id FROM citations WHERE id = ?", id)) return fail("No such citation.", 404);
      const text = String((body && body.text) || "").trim();
      const locator = String((body && body.locator) || "").trim() || null;
      if (!text && !locator) return fail("A citation needs some text.");
      this.sql.exec("UPDATE citations SET text = ?, locator = ? WHERE id = ?", text || locator, locator, id);
      const ids = this.rows("SELECT line_id FROM citation_lines WHERE citation_id = ?", id).map((r) => r.line_id);
      return json({ citation: this.one("SELECT id, text, locator FROM citations WHERE id = ?", id), lines: this.linesById(ids) });
    }

    // Taking a citation off its last line removes it.
    if (method === "DELETE" && (m = path.match(/^\/api\/citations\/(\d+)\/lines\/(\d+)$/))) {
      const id = Number(m[1]);
      const lineId = Number(m[2]);
      if (!this.one("SELECT 1 AS x FROM citation_lines WHERE citation_id = ? AND line_id = ?", id, lineId)) return fail("That line does not carry that citation.", 404);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM citation_lines WHERE citation_id = ? AND line_id = ?", id, lineId);
        this.sql.exec("DELETE FROM citations WHERE id = ? AND id NOT IN (SELECT citation_id FROM citation_lines)", id);
      });
      return json({ line: this.lineWithYields(lineId) });
    }

    // ---- Receiving address: one section at a time ---------------------------
    if (method === "POST" && path === "/api/ingest") {
      const src = (body && body.source) || {};
      const sec = (body && body.section) || {};
      const sourceUrl = String(src.url || "").trim();
      const sectionUrl = String(sec.url || "").trim();
      if (!sourceUrl || !sectionUrl) return fail("Ingest needs a source address and a section address.");
      const lines = cutBlocks(body.blocks);
      if (!lines.length) return json({ skipped: true, reason: "No text found in this section.", lines: 0 });

      let result;
      this.ctx.storage.transactionSync(() => {
        let source = this.one("SELECT id, title FROM sources WHERE url = ?", sourceUrl);
        if (!source) {
          source = this.one(
            "INSERT INTO sources (url, title, author, created_at) VALUES (?, ?, ?, ?) RETURNING id, title",
            sourceUrl, String(src.title || sourceUrl).trim(), src.author ? String(src.author).trim() : null, this.now()
          );
        }
        const title = String(sec.title || sectionUrl).trim();
        const number = sec.number ? String(sec.number).trim() : null;
        const ord = Number.isFinite(Number(sec.ord)) ? Number(sec.ord) : 0;
        let section = this.one("SELECT id FROM sections WHERE source_id = ? AND url = ?", source.id, sectionUrl);
        if (section) {
          const judged = this.one(`SELECT COUNT(*) AS n FROM lines l WHERE l.section_id = ? AND (l.status != 'inbox'
            OR EXISTS (SELECT 1 FROM line_tags lt WHERE lt.line_id = l.id)
            OR EXISTS (SELECT 1 FROM citation_lines cl WHERE cl.line_id = l.id)
            OR EXISTS (SELECT 1 FROM cluster_lines k WHERE k.line_id = l.id))`, section.id).n;
          if (judged > 0) {
            // Never overwrite a section that already carries verdicts.
            result = { source_id: source.id, section_id: section.id, skipped: true, reason: "Already loaded, and it has verdicts. Left untouched.", lines: 0 };
            return;
          }
          this.sql.exec("DELETE FROM lines WHERE section_id = ?", section.id);
          this.sql.exec("UPDATE sections SET title = ?, number = ?, ord = ? WHERE id = ?", title, number, ord, section.id);
        } else {
          section = this.one(
            "INSERT INTO sections (source_id, url, number, title, ord, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
            source.id, sectionUrl, number, title, ord, this.now()
          );
        }
        const stamp = this.now();
        for (const line of lines) {
          this.sql.exec("INSERT INTO lines (section_id, para, pos, text, ref, status, created_at) VALUES (?, ?, ?, ?, ?, 'inbox', ?)", section.id, line.para, line.pos, line.text, line.ref || null, stamp);
        }
        result = { source_id: source.id, section_id: section.id, skipped: false, lines: lines.length };
      });
      return json(result);
    }

    // ---- Housekeeping -------------------------------------------------------
    if (method === "DELETE" && (m = path.match(/^\/api\/sections\/(\d+)$/))) {
      const id = Number(m[1]);
      const section = this.one("SELECT id, source_id FROM sections WHERE id = ?", id);
      if (!section) return fail("No such section.", 404);
      let sourceRemoved = false;
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM yields WHERE line_id IN (SELECT id FROM lines WHERE section_id = ?)", id);
        this.dropLineExtras("SELECT id FROM lines WHERE section_id = ?", id);
        this.sql.exec("DELETE FROM lines WHERE section_id = ?", id);
        this.sql.exec("DELETE FROM sections WHERE id = ?", id);
        // A source with no sections left has nothing to show; remove it too.
        const left = this.one("SELECT COUNT(*) AS n FROM sections WHERE source_id = ?", section.source_id).n;
        if (left === 0) {
          this.sql.exec("DELETE FROM source_tags WHERE source_id = ?", section.source_id);
          this.dropUnusedTags();
          this.sql.exec("DELETE FROM sources WHERE id = ?", section.source_id);
          sourceRemoved = true;
        }
      });
      return json({ removed: id, source_removed: sourceRemoved });
    }

    if (method === "DELETE" && (m = path.match(/^\/api\/sources\/(\d+)$/))) {
      const id = Number(m[1]);
      const source = this.one("SELECT id FROM sources WHERE id = ?", id);
      if (!source) return fail("No such source.", 404);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM yields WHERE line_id IN (SELECT l.id FROM lines l JOIN sections c ON c.id = l.section_id WHERE c.source_id = ?)", id);
        this.dropLineExtras("SELECT l.id FROM lines l JOIN sections c ON c.id = l.section_id WHERE c.source_id = ?", id);
        this.sql.exec("DELETE FROM lines WHERE section_id IN (SELECT id FROM sections WHERE source_id = ?)", id);
        this.sql.exec("DELETE FROM sections WHERE source_id = ?", id);
        this.sql.exec("DELETE FROM source_tags WHERE source_id = ?", id);
        this.dropUnusedTags();
        this.sql.exec("DELETE FROM sources WHERE id = ?", id);
      });
      return json({ removed: id });
    }

    if (method === "GET" && path === "/api/export") {
      const source = Number(url.searchParams.get("source") || 0);
      const src = this.one("SELECT * FROM sources WHERE id = ?", source);
      if (!src) return fail("No such source.", 404);
      const sections = this.rows("SELECT * FROM sections WHERE source_id = ? ORDER BY ord, id", source);
      for (const section of sections) {
        section.lines = this.decorate(this.rows("SELECT id, para, pos, text, ref, status, status_at FROM lines WHERE section_id = ? ORDER BY para, pos, id", section.id));
        for (const line of section.lines) {
          const made = new Map(this.rows("SELECT id, created_at FROM yields WHERE line_id = ?", line.id).map((y) => [y.id, y.created_at]));
          for (const y of line.yields) y.created_at = made.get(y.id);
        }
      }
      const menus = this.rows("SELECT version, items, created_at FROM label_menus ORDER BY version")
        .map((row) => ({ version: row.version, created_at: row.created_at, items: JSON.parse(row.items) }));
      src.tags = this.sourceTags(source);
      const history = this.rows("SELECT id, at, method, path, body, before FROM history WHERE source_id = ? ORDER BY id", source)
        .map((row) => ({ ...row, body: row.body ? JSON.parse(row.body) : null, before: row.before ? JSON.parse(row.before) : null }));
      return json({ exported_at: this.now(), source: src, sections, label_menus: menus, history });
    }

    return fail("Unknown address.", 404);
  }
}
