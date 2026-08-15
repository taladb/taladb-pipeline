# TalaDB Pipeline — local-first RAG toolkit for JavaScript

[![Licence: MIT OR Apache-2.0](https://img.shields.io/badge/licence-MIT%20OR%20Apache--2.0-blue.svg)](#licence)
[![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](#requirements)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)](#requirements)

**Extract documents, embed them, and search them — entirely on the user's
device.** A TypeScript toolkit for building retrieval-augmented generation (RAG)
and semantic search over PDFs, EPUBs, Word documents, and Markdown, with no
server, no cloud API, and no document ever leaving the machine.

Built to sit around [TalaDB](https://github.com/taladb/taladb), the embedded
vector database for browser, React Native, and Node.js.

---

## Why this exists

TalaDB stores and ranks vectors. It deliberately does not parse documents,
produce embeddings, or ship a model runtime. This repository provides the two
ends of the pipeline it does not — plus a way to hand the result to an AI agent.

Most retrieval stacks assume a server: Python parsers, a hosted embedding API, a
managed vector store. That assumption rules out every use case where the
document is confidential, licensed, or simply offline. This toolkit is for those
cases.

## Packages

| Package | Description | TalaDB required |
| --- | --- | --- |
| [`@taladb/extract`](packages/extract) | Parse EPUB, DOCX, Markdown, HTML, and plain text into ordered blocks with citable locators, plus structure-aware chunking | No |
| [`@taladb/embed`](packages/embed) | Text embeddings from a local Transformers.js model or any embedding API, with vector width carried on the provider | No |
| [`@taladb/mcp`](packages/mcp) | Model Context Protocol server exposing a local corpus to AI agents as read-only search | Yes |

`extract` and `embed` depend on nothing from TalaDB and work with any vector
store — or none at all.

## Quick start

```bash
npm install @taladb/extract @taladb/embed taladb
npm install @huggingface/transformers   # for on-device embeddings
```

The complete pipeline — document in, cited answer out:

```ts
import { extractEpub, chunkBlocks } from '@taladb/extract'
import { localEmbedder, vectorIndexOptions } from '@taladb/embed'
import { openDB } from 'taladb'

const embedder = localEmbedder()          // 384-dim, ~23 MB, runs locally
const db = await openDB('corpus.db')
const passages = db.collection('passages')

await passages.createFtsIndex('text')
await passages.createVectorIndex('embedding', vectorIndexOptions(embedder))

// Index a document
const doc = await extractEpub(bytes)
const chunks = chunkBlocks(doc.blocks)
const vectors = await embedder.embedMany(chunks.map((c) => c.text))

await passages.insertMany(
  chunks.map((chunk, i) => ({ ...chunk, embedding: vectors[i] })),
)

// Answer a question
const hits = await passages.hybridSearch(
  { textField: 'text', text: question },
  { vectorField: 'embedding', vector: await embedder.embed(question) },
  8,
)
```

Nothing in that snippet makes a network request after the model is cached.

## Features

- **Five document formats** — EPUB, DOCX, Markdown, HTML, and plain text, all
  producing one `Block` contract so downstream code never branches on format.
- **Citable results** — every block carries a locator: an EPUB element path, a
  Word paragraph index, a line and character offset. Retrieved passages can
  point back at exactly where they came from.
- **Structure-aware chunking** — chunks break at headings, never mid-block, and
  carry their heading path into the indexed text, which improves both keyword
  and semantic matching.
- **On-device or remote embeddings** — the same interface either way, with
  vector width carried on the provider so an index can never drift from the
  model that fills it.
- **Agent-ready** — an MCP server exposing read-only search, so Claude and other
  MCP clients can query documents that stay on the machine.
- **Runs everywhere JavaScript does** — browser, Node.js, and React Native. No
  native binary, no WASM toolchain, no Python.
- **Honest failure reporting** — encryption, missing chapters, and image-only
  documents are reported as warnings rather than returning silently empty.

## When to use this

Good fit when the corpus is **small, private, or offline**:

- Search inside a licensed ebook or document the rights holder will not let you
  upload to a third-party service
- Clinical, legal, or financial documents under confidentiality or data-residency
  rules
- Offline field applications — manuals and references with no connectivity
- Developer documentation search that works on a plane
- Any product where "your documents never leave your device" is a requirement
  rather than a preference

Not a fit when the corpus is large and public. A catalogue of millions of
records with merchandising rules and search analytics wants a hosted search
engine; this toolkit is for corpora that fit on the device.

## Documentation

- [`@taladb/extract` — formats, blocks, locators, chunking](packages/extract/README.md)
- [`@taladb/embed` — local and remote providers, dimension safety](packages/embed/README.md)
- [`@taladb/mcp` — tools, configuration, agent setup](packages/mcp/README.md)
- [TalaDB documentation](https://taladb.github.io/taladb/)

## Architecture

One rule holds the repository together:

> **This repository depends on TalaDB. TalaDB never depends on this repository.**

TalaDB 0.11.0 narrowed itself to an embedded document and vector database and
dropped replication to reduce the surface that hardening has to cover. A
document parser in that Cargo workspace would re-widen it and slow the test loop
for work unrelated to the database — so the pipeline lives here instead.

The packages share the `@taladb/*` npm scope because they are built for TalaDB
users first, not because they are coupled to it in code.

### Roadmap

| Capability | Status |
| --- | --- |
| EPUB, DOCX, Markdown, HTML, text extraction | Shipping |
| Structure-aware chunking | Shipping |
| Local and remote embeddings | Shipping |
| MCP server | Shipping |
| PDF extraction | Planned — separate module, Rust/WASM |
| OCR for scanned documents and images | Planned — separate package, opt-in |
| Legacy `.doc` | Not supported; detected and reported |

## Requirements

- Node.js 18 or later
- TypeScript 5 or later for type definitions
- [`taladb`](https://www.npmjs.com/package/taladb) 0.10.2+ for `@taladb/mcp`
- `@huggingface/transformers` 3+ for on-device embeddings (optional)

## Development

```bash
pnpm install
pnpm build      # all packages
pnpm test       # 100 tests
pnpm typecheck
```

Work on a single package:

```bash
pnpm --filter @taladb/extract test
```

## Contributing

Issues and pull requests are welcome. Please open an issue before starting
substantial work so the direction can be agreed first.

## Licence

Licensed under either of [Apache License 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT) at your option.
