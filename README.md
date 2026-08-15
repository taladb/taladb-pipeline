# taladb-pipeline

The ingestion and retrieval pipeline around [TalaDB](https://github.com/taladb/taladb) —
the parts that get documents *into* a vector index, and one that exposes the
result to agents.

TalaDB stores and ranks vectors. It deliberately does not produce them, parse
documents, or ship a model runtime. These packages do.

## Packages

| Package | Status | Depends on TalaDB |
| --- | --- | --- |
| [`@taladb/embed`](packages/embed) | **shipping** | no |
| [`@taladb/extract`](packages/extract) | **shipping** | no |
| `@taladb/mcp` | planned | yes |

**`@taladb/embed`** — text embeddings from a local model (Transformers.js) or
any embedding API, with vector width carried on the provider so it cannot drift
from the index.

**`@taladb/extract`** — EPUB, DOCX, Markdown, HTML, and plain text into ordered
blocks with locators, plus structure-aware chunking, so retrieved passages can
cite where they came from. PDF is planned as a separate module, because it is
the one format that does not belong in TypeScript.

**`@taladb/mcp`** — a local corpus exposed as an MCP tool, so an agent can
search documents that never leave the machine.


> **This repo depends on TalaDB. TalaDB never depends on this repo.**

Two of the three packages depend on nothing from TalaDB at all — `embed` and
`extract` are usable with any vector store, or none. Only `@taladb/mcp`
integrates directly.

They share the `@taladb/*` npm scope because they're built for TalaDB users
first, not because they're coupled to it in code.

## Development

```bash
pnpm install
pnpm build
pnpm test
pnpm typecheck
```

Per package:

```bash
pnpm --filter @taladb/embed test
```

## Licence

MIT OR Apache-2.0
