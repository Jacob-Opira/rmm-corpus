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

## Decisions

- **29 Nov 2026, v2.3.1 (RMM)**: the TAIDB Corpus code copied into its own repo (Jacob-Opira/rmm-corpus), its own Worker (`rmm-corpus`) and its own store, with none of TAIDB's items, scripts, drafts or sources, so neither corpus contaminates the other. Pictures come from the RMM image store (rmm.bladeoftheempire.com/images.json). Behind Cloudflare Access like corpus.taidb.zone; the desk signs in through the same `sveltia-cms-auth` service.
