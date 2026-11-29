# RMM Corpus — Developer Notes

Parked development questions and decisions for corpus.rmm.bladeoftheempire.com. Newest entries at the bottom.
The code's history before 29 Nov 2026 is the TAIDB Corpus's (v2.0–v2.3, see its DEVELOPER-NOTES.md).

## Open questions

| No. | Added | Topic | Entry | Status |
| --- | --- | --- | --- | --- |
| 1 | 29 Nov 2026 | Feeding this corpus from the extension | The TAIDB Annotation extension sends to corpus.taidb.zone only. To capture into this corpus it needs a way to choose the corpus (a switch, or one extension per corpus). Until then, material comes in through Add text on `/mine/` and the desk at `/admin`. | Open |
| 2 | 29 Nov 2026 | Label menu | This store starts with the code's built-in labels, not the menu TAIDB's corpus has grown since. Set the menu in the Labels panel, or say so and the TAIDB menu is carried over. | Open |
| 3 | 29 Nov 2026 | Item fields | The desk's item form is TAIDB's, with one change: the entity list "Models" is "Works" here (films, series, books). The other fields are as in TAIDB. | Open |
| 4 | 29 Nov 2026 | Carrying changes between corpora | The two corpora run the same code separately. A change built for one is carried to the other by hand, checked against both. | Open |
| 5 | 29 Nov 2026 | The desk pill | Dante: "I'm thinking the pill box is all I need." The OppCost Scanner's pill, rebuilt inside the mining station (not as a browser extension), beside the label menu. Select a phrase, press a key: the phrase is filed under that desk. The keys are the site's desks, read from the site's own section list (one list, owned by the site), 1–9 then letters. Decided 29 Nov ("Yes to all of that"): keys are additive (a second key adds a second desk to the same cut, pressing a key again takes it off); the first key pressed is kept as the lead desk; desks can be put on or taken off later, each change on the record; cuts with two or more desks collect in their own row on the landing page (the intersections), and a person who turns up in cuts from different sources is flagged as an intersection too. Which desks: open (see the site's notes, entry 2). | Decided, not built |
| 6 | 29 Nov 2026 | In confidence | Her own rule, in her words (27 Apr 2022): "Do not show this around." An item can be marked in confidence (desk field "In confidence (never to the site without her say)"); it shows a red "in confidence" badge on its card and page, and never goes to the site without her say. Originals she shared sit in `sources/confidential/`, in the repository only, not built and not served. Agreed 29 Nov; first two items filed with it (Exhibits A and B). | Built |

## Decisions

- **29 Nov 2026, v2.3.1 (RMM)**: the TAIDB Corpus code copied into its own repo (Jacob-Opira/rmm-corpus), its own Worker (`rmm-corpus`) and its own store, with none of TAIDB's items, scripts, drafts or sources, so neither corpus contaminates the other. Pictures come from the RMM image store (rmm.bladeoftheempire.com/images.json). Behind Cloudflare Access like corpus.taidb.zone; the desk signs in through the same `sveltia-cms-auth` service.
