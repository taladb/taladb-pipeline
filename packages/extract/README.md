# @taladb/extract

Turn documents into ordered blocks with locators — ready to chunk, embed, and
cite.

Runs anywhere JavaScript does. No native binary, no WASM, no server.

```bash
npm install @taladb/extract
```

## Formats

| Format | Function | Status |
| --- | --- | --- |
| EPUB | `extractEpub(bytes)` | ✅ |
| DOCX | `extractDocx(bytes)` | ✅ |
| Markdown | `extractMarkdown(source)` | ✅ |
| HTML | `extractHtml(source)` | ✅ |
| Plain text | `extractText(source)` | ✅ |
| PDF | — | planned, separate module |
| Legacy `.doc` | — | not supported, and won't be |

Legacy `.doc` is an OLE compound binary, not a ZIP. `extractDocx` detects it and
says so rather than failing obscurely — the same check catches
password-protected Office files, which are also OLE.

## Blocks, not a text blob

Every extractor returns the same shape, so downstream code never branches on
format:

```ts
const doc = await extractEpub(bytes)

doc.blocks[4]
// {
//   kind: 'paragraph',
//   text: 'Refunds are processed within 30 days.',
//   order: 4,
//   headingPath: ['Part One', 'Returns'],
//   locator: { kind: 'epub', href: 'OEBPS/ch2.xhtml', spineIndex: 1,
//              blockIndex: 3, elementPath: [2, 1] },
// }
```

Two things this buys you that a text blob doesn't:

**Citations.** The locator says exactly where a passage came from. EPUB
`elementPath` is the chain an EPUB CFI is built from, so citations can be
upgraded to real CFIs later without re-extracting anything.

**Structure-aware chunking.** Because headings are known, chunks break at
section boundaries and carry their heading path — which gets indexed along with
the text.

## Chunking

```ts
import { extractMarkdown, chunkBlocks } from '@taladb/extract'

const doc = extractMarkdown(source)
const chunks = chunkBlocks(doc.blocks, { targetChars: 1200, overlapChars: 200 })

chunks[0]
// {
//   text: 'Handbook › Refunds\n\nAsk within 30 days.',   ← index this
//   body: 'Ask within 30 days.',                          ← display this
//   headingPath: ['Handbook', 'Refunds'],
//   blockRange: [1, 2],
//   locator: { kind: 'text', blockIndex: 1, line: 3, charOffset: 12 },
// }
```

Chunks break at headings, never mid-block, and overlap at block granularity so
locators stay exact. A block longer than the target is split on sentence
boundaries, keeping its source locator.

| Option | Default | |
| --- | --- | --- |
| `targetChars` | `1200` | Soft upper bound per chunk |
| `overlapChars` | `200` | Trailing context repeated into the next chunk |
| `includeHeadingPath` | `true` | Prefix `text` with the heading path |
| `splitOnHeadings` | `true` | Start a new chunk at every heading |
| `headingSeparator` | `' › '` | Separator between path segments |

## Failure is reported, never silent

Few blocks is ambiguous — a book can be short, encrypted, or badly parsed. So
extraction says which:

```ts
const doc = await extractEpub(bytes)

if (!doc.hasText) {
  console.warn(doc.warnings)
  // ['META-INF/encryption.xml is present — this EPUB is encrypted or DRM-protected…']
  // ['Parsed 12 document(s) but found no text. The EPUB may be image-only…']
}
```

`ExtractionError` is thrown only when the input isn't the format at all — a
corrupt archive, a missing `container.xml`. Everything survivable (a missing
chapter, an unparseable document, DRM) becomes a warning alongside whatever text
was recoverable.

`hasText: false` is also the signal to escalate to OCR, if you have one.

## With TalaDB

```ts
import { extractEpub, chunkBlocks } from '@taladb/extract'
import { localEmbedder, vectorIndexOptions } from '@taladb/embed'

const embedder = localEmbedder()
const doc = await extractEpub(bytes)
const chunks = chunkBlocks(doc.blocks)

await passages.createFtsIndex('text')
await passages.createVectorIndex('embedding', vectorIndexOptions(embedder))

const vectors = await embedder.embedMany(chunks.map((c) => c.text))
await passages.insertMany(
  chunks.map((chunk, i) => ({ ...chunk, embedding: vectors[i] })),
)
```

Storing the whole chunk means `locator` and `headingPath` come back with every
hit, so a result can cite its source without a second lookup.

## Notes

**Markdown gives the best retrieval per unit of effort.** `##` states heading
depth outright where `<h2>` only implies it, so heading paths are exact rather
than inferred.

**DOCX headings come from styles, never from appearance.** Level is resolved
through the style *name* in `styles.xml` — so a French template's `Titre1` is
recognised where matching on the style id alone would miss it. A paragraph that
merely looks like a heading because someone made it big and bold carries no
structure, and is left as a paragraph rather than guessed at.

**Tracked changes resolve to the current text.** Insertions are kept, deletions
dropped, so extraction matches how the document reads now.

**EPUB parsing is synchronous and in-memory.** A large book will occupy the
thread for a moment — run it in a worker in the browser.

**Inline Markdown markup is stripped, not represented.** Bold and links add
tokens without adding retrieval signal. Pass `stripInline: false` to keep them.

## Licence

MIT OR Apache-2.0
