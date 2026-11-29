# RMM Corpus

Private research corpus and staging area for rmm.bladeoftheempire.com.

- **Site**: https://corpus.rmm.bladeoftheempire.com (behind Cloudflare Access)
- **Public editorial site**: https://rmm.bladeoftheempire.com
- **Repo**: Jacob-Opira/rmm-corpus (private)

A copy of the TAIDB Corpus code (v2.3.1, Jacob-Opira-taidb-corpus at 2bb31b6), with its own
store, its own repo and none of TAIDB's material. The two corpora share nothing but the login
service. Changes made to one corpus are carried to the other by hand.

## Sections

- `/` — research items (`src/content/items/`), edited in Sveltia at `/admin`
- `/scripts/` — dialogue transcripts (`src/content/scripts/<show>/sNNeNN.md`), full-text search via Pagefind
- `/mine/` — the mining station: lines of a loaded source arrive as Inbox and get a verdict (filed or mined)

## Stack

- Eleventy 3
- Pagefind (static full-text search, built after Eleventy)
- Sveltia CMS at `/admin`, GitHub login via the `sveltia-cms-auth` worker
- Cloudflare Workers static assets; Cloudflare Access in front
- `worker/index.js` answers `/api/*` only; its data is one SQLite store inside the `CorpusStore` Durable Object

## Commands

```bash
npm install
npm start          # local dev server (no search index)
npm run build      # Eleventy + Pagefind index into _site/
npm run deploy     # build + deploy (manual; normally Workers Builds deploys on push)
```

## Adding transcripts

```bash
node convert-scripts.cjs /path/to/zips src/content/scripts
```

Each zip is named after the show, e.g. `Mom (2013).zip`. The TSDB banner at the top of each
transcript is moved into front matter (`source`, `transcript_type`), so the page body is dialogue only.

## Mining station

A source (a book, say) is loaded section by section. Each section's text is cut into
sentences (`worker/cut.js`) and every sentence becomes a line with status `inbox`.
At `/mine/` each line gets a verdict:

- **filed**: noted, nothing to work on now. A filed line can be pulled back later.
- **mined**: it yielded something. A yield has a kind (from the editable label menu),
  an optional phrase from the line, and a note. One line can carry several yields.

Lines are addressed as section number plus paragraph.position, e.g. `1.1 · 2.3`.

Since v2.0, beside the verdict:

- **Labels** are records with stable ids. The menu is saved as numbered versions, never
  overwritten. Renaming a label keeps its id, so its yields follow the new name; each
  yield still keeps the kind text it was given and the menu version it was made under,
  and shows "now …" when the label's name has changed since. A label taken off the menu
  stays on record and can be brought back or folded into another label.
- **Tags** (press `t`): an open set saying what a line is about. A tag does not change
  the verdict. Click a tag to find it in every source.
- **Citations** (press `c`): where a line came from. One citation can back several lines
  (a cluster); it can be put on more lines later and edited once for all of them.
- **Clusters** (v2.1): lines that belong together, one proposition turned round.
  `b` puts a line with the one above; `Shift+B` then a click puts it with a line further
  back; `x` ticks lines, and Make cluster saves the ticked ones as one, with tags. A
  cluster's tags go to every line in it, also to lines that join later. Each line keeps
  its own verdict and yields.
- **Reference/Citation** (v2.1): a yield under a label whose name has "citation" or
  "reference" in it, with a phrase, puts that phrase in the line's citation field (the
  same citation already in the source is reused). Removing the yield takes it off again.
- **Subtitles** (v2.1): pasted SRT or WebVTT is joined back into sentences by the rules
  of the TSDB Dialogue Transcript Ingestor; a joined sentence keeps the time span from
  its first cue to its last.
- **Landing page** (v2.2): a hero and rows of picture tiles, laid out like a TV
  network's site but ordered by the work. The hero is **Last on** (the source worked on
  most recently, with its synopsis and Resume). Rows: **Trending**, **Last on** (sources in
  progress), **Upcoming** (lines under a label named "Open question", and Inbox lines of
  sources tagged `upcoming`), **Revisit**, **Watch later** (untouched sources), then the
  captured items, **Published**, **Completed** (nothing left in Inbox) and **Classics** (most
  read and viewed, set by hand). Trending, Revisit, Upcoming, Published and Classics are tags
  on the source (`trending`, `revisit`, `upcoming`, `published`, `classics`), set with one click in a tile's editor (✎), which also holds the synopsis,
  other tags and the picture. A search over sources sits at the top (`/`).
- **Pictures** (v2.2): picked from the RMM image store, the site's `src/images/uploads`,
  which rmm.bladeoftheempire.com lists at `/images.json` (set `IMAGES_INDEX` to read another list). A
  picture's address can also be pasted.
- **The record** (v2.2): every saved action is written to `history` with its time and with
  what it replaced or removed (a yield's kind and note, a tag, a whole section or source
  with all its lines). Nothing leaves the corpus without landing there first. Export
  carries a source's record.
- **Search** sits first on the page, and reaches this source or every source (Everything).
  All words must match somewhere: the line, a yield's note, phrase or label (old or current
  name), a tag, a citation. `"quoted words"` match as one phrase; `#tag` or `#"two words"`
  keeps lines carrying that tag.

### Receiving address

`POST /api/ingest` takes one section at a time:

```json
{
  "source":  { "url": "<contents page address>", "title": "…", "author": "…" },
  "section": { "url": "<section page address>", "number": "1.1", "title": "…", "ord": 1 },
  "blocks":  ["first paragraph of text", "second paragraph", "…"]
}
```

- The source is recognised by its `url`, the section by its `url` within the source.
- Loading a section again refreshes it, unless any of its lines already has a verdict;
  then it is left untouched and the answer says so.
- The loader (the TAIDB Annotation extension, once it can send to this corpus) and the "Add text" form
  on `/mine/` both use this address.

Loading a section again also leaves it untouched when any of its lines carries a tag,
a citation or a cluster.

Other addresses: `GET /api/state`, `GET /api/sources/:id/sections`,
`GET /api/sections/:id/lines`, `GET /api/search`, `POST /api/lines/:id/file|reset`,
`POST /api/lines/:id/yields`, `DELETE /api/yields/:id`, `PUT /api/labels`,
`GET /api/labels/history`, `GET /api/tags`, `POST /api/lines/:id/tags`,
`DELETE /api/lines/:id/tags/:tagId`, `PUT|DELETE /api/tags/:id`,
`GET|POST /api/citations`, `POST /api/citations/:id/lines`, `PUT /api/citations/:id`,
`DELETE /api/citations/:id/lines/:lineId`, `POST /api/lines/:id/join` (`{ "to": lineId }`),
`POST /api/clusters` (`{ "line_ids": [...], "tags": "a, b" }`), `POST /api/clusters/:id/tags`,
`DELETE /api/lines/:id/cluster`, `PUT /api/sources/:id` (`title`, `author`, `synopsis`, `image`,
`tags`, `add_tags`, `remove_tags`), `GET /api/history?source=:id`, `GET /api/upcoming`,
`GET /api/images`, `GET /api/export?source=:id`,
`DELETE /api/sections/:id`, `DELETE /api/sources/:id`.

`PUT /api/labels` takes `{ "menu": [{ "id": 3, "name": "…" }, { "name": "new one" }], "merges": [{ "from": 5, "into": 3 }] }`
(identity kept through a rename), or `{ "labels": ["…"] }` as before v2.0 (names matched
to the labels that carry them). A yield is made with `{ "label_id": 3 }` or `{ "kind": "…" }`.

On its first start, v2.0 turns the old menu into label records and menu version 1, links
every existing yield to its label by its kind text, and makes kinds that were on yields
but not on the menu into labels off the menu. Nothing already stored is rewritten.

### Sign-in

corpus.rmm.bladeoftheempire.com sits behind Cloudflare Access, which stamps every request it lets
through (`Cf-Access-Jwt-Assertion`). `/api/*` refuses requests without the stamp.
`workers_dev` and `preview_urls` stay off so there is no way in around the login.

### Local run and tests

```bash
echo "LOCAL_DEV=1" > .dev.vars   # local only, never deployed; lifts the sign-in check
npm run build && npx wrangler dev --port 8787

node tests/cut.test.mjs          # the sentence cutter
node tests/api.test.mjs          # the receiving address, against the local run
node tests/v2.test.mjs           # v2.0 at the receiving address: labels, tags, citations, search
node tests/e2e.test.mjs          # the mining view and the older pages, in headless Chrome
                                 # (needs `npm i puppeteer-core`; CHROME=<path> if not /usr/bin/google-chrome)
node tests/e2e-v2.test.mjs       # what v2.0 adds to the mining view, in headless Chrome
node tests/v21.test.mjs          # v2.1 at the receiving address: clusters, citation label
node tests/e2e-v21.test.mjs      # v2.1 in the mining view: b, Shift+B, ticks, subtitles
node tests/v22.test.mjs          # v2.2 at the receiving address: the record, source fields, upcoming
node tests/e2e-v22.test.mjs      # v2.2 landing page: hero, rows, search, editor, pictures
node tests/e2e-v23.test.mjs      # v2.3 landing page: Published, Classics last, row arrows
```

The v2.2 tests read a small image store of their own. Put
`IMAGES_INDEX=http://127.0.0.1:8799/images.json` in `.dev.vars` and run
`python3 -m http.server 8799 -d tests/fixtures/images` beside `wrangler dev`.

`npm run build` empties `_site`, so restart `wrangler dev` after a build.
The tests use invented text and empty the local store. Never point them at the live site.
Run all ten before every change is pushed, `e2e.test.mjs` first and on a fresh local store
(`rm -rf .wrangler/state`, then restart `wrangler dev`): it expects the built-in label menu.
