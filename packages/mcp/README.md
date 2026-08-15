# @taladb/mcp

An MCP server that lets an agent search your documents — where the documents
never leave the machine.

Retrieval runs locally against a [TalaDB](https://github.com/taladb/taladb)
corpus. The agent gets passages and citations; nobody gets your files.

```bash
npm install @taladb/mcp taladb
```

## Tools

| Tool | Purpose |
| --- | --- |
| `search_documents` | Hybrid keyword + semantic search, returns cited passages |
| `get_passage` | Fetch one passage in full by id |
| `describe_corpus` | What's indexed — count, documents, embedding model |

All three are read-only. **Indexing is deliberately not exposed**, so a
confused or compromised agent cannot poison the corpus it reads from.

`describe_corpus` exists because an agent should be able to find out whether a
corpus can answer a question before guessing at one.

## Running it

```jsonc
// claude_desktop_config.json, or any MCP client
{
  "mcpServers": {
    "documents": {
      "command": "npx",
      "args": ["-y", "@taladb/mcp"],
      "env": {
        "TALADB_MCP_DB": "/path/to/corpus.db",
        "TALADB_MCP_COLLECTION": "passages"
      }
    }
  }
}
```

### Configuration

| Variable | Default | |
| --- | --- | --- |
| `TALADB_MCP_DB` | — | **Required.** Path to the database |
| `TALADB_MCP_COLLECTION` | `passages` | Collection to search |
| `TALADB_MCP_MODEL` | `Xenova/all-MiniLM-L6-v2` | Embedding model |
| `TALADB_MCP_TEXT_FIELD` | `text` | Field with the indexed text |
| `TALADB_MCP_VECTOR_FIELD` | `embedding` | Field with the vector |
| `TALADB_MCP_SOURCE_FIELD` | `source` | Field with the document title |
| `TALADB_MCP_DEFAULT_LIMIT` | `8` | Passages per search |
| `TALADB_MCP_MAX_LIMIT` | `25` | Ceiling the agent cannot exceed |
| `TALADB_MCP_CORPUS_DESCRIPTION` | — | Names the corpus in the tool description |
| `TALADB_MCP_EMBED_URL` | — | Use a remote embedding API instead of a local model |
| `TALADB_MCP_EMBED_DIMENSIONS` | — | Required with `TALADB_MCP_EMBED_URL` |
| `TALADB_MCP_EMBED_KEY` | — | Bearer token for that API |

> **The model must match the one the corpus was indexed with.** Different models
> produce incomparable vectors, and a mismatch does not error — it quietly
> returns plausible nonsense. That's why the model is configuration rather than
> a per-call default.

Setting `TALADB_MCP_CORPUS_DESCRIPTION` to something specific ("the Reko
catalogue", "our engineering handbook") measurably helps: it appears in the tool
description the agent reads when deciding whether to call it at all.

## Building the corpus

The server only reads. Index separately, with
[`@taladb/extract`](../extract) and [`@taladb/embed`](../embed):

```ts
import { extractEpub, chunkBlocks } from '@taladb/extract'
import { localEmbedder, vectorIndexOptions } from '@taladb/embed'
import { openDB } from 'taladb'

const embedder = localEmbedder()
const db = await openDB('corpus.db')
const passages = db.collection('passages')

await passages.createFtsIndex('text')
await passages.createVectorIndex('embedding', vectorIndexOptions(embedder))

const doc = await extractEpub(bytes)
const chunks = chunkBlocks(doc.blocks)
const vectors = await embedder.embedMany(chunks.map((c) => c.text))

await passages.insertMany(
  chunks.map((chunk, i) => ({
    text: chunk.text,
    source: doc.metadata.title,
    headingPath: chunk.headingPath,
    locator: chunk.locator,
    embedding: vectors[i],
  })),
)
```

Store `locator` and `headingPath` on the record and they come back with every
hit, so the agent can cite a passage without a second lookup.

## Using it as a library

`createServer` takes any backend, so the corpus doesn't have to be TalaDB:

```ts
import { createServer } from '@taladb/mcp'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

const server = createServer({
  async search(query, limit) {
    /* return Passage[] */
  },
  async get(id) {
    /* return Passage | null */
  },
  async describe() {
    return { collection: 'mine' }
  },
})

await server.connect(new StdioServerTransport())
```

`taladbBackend` is the built-in implementation and takes an already-opened
collection, so the `taladb` version you run is the one your corpus was written
with.

## Notes

**stdout is the transport.** If you extend the binary, log to stderr — anything
else on stdout corrupts the MCP session.

**`taladb` is an optional peer dependency.** The library entry point works
without it; only the `taladb-mcp` binary needs it installed.

## Licence

MIT OR Apache-2.0
