# @taladb/embed

Text embeddings for retrieval pipelines — from a model running locally, or from
any embedding API.

TalaDB stores and ranks vectors; it does not produce them. This package fills
that gap, and it does one thing the hand-rolled version usually doesn't: every
provider carries its own `dimensions`, so the width of your vector index cannot
drift from the width of your model.

```bash
npm install @taladb/embed
# for local models:
npm install @huggingface/transformers
```

## On-device

Nothing leaves the browser. The model downloads on first use — about 23 MB
quantised for the default.

```ts
import { localEmbedder } from '@taladb/embed'

const embedder = localEmbedder()          // Xenova/all-MiniLM-L6-v2, 384 dims

await embedder.load()                      // optional: warm the cache up front
const vector = await embedder.embed('how do I get a refund')
```

Pick a different model, and `dimensions` follows automatically:

```ts
const embedder = localEmbedder({ model: 'Xenova/bge-base-en-v1.5' })
embedder.dimensions // 768
```

Show download progress on first run:

```ts
localEmbedder({ onProgress: (p) => console.log(p) })
```

## Remote

Better quality and no download — but the text goes to whoever runs the endpoint,
which forfeits the on-device guarantee. Defaults to the OpenAI-compatible
request and response shape.

```ts
import { remoteEmbedder } from '@taladb/embed'

const embedder = remoteEmbedder({
  url: 'https://api.openai.com/v1/embeddings',
  headers: { Authorization: `Bearer ${key}` },
  model: 'text-embedding-3-small',
  dimensions: 1536,
})
```

For an API with a different shape:

```ts
remoteEmbedder({
  url: 'https://api.example.com/embed',
  dimensions: 384,
  buildBody: (texts) => ({ sentences: texts }),
  parseResponse: (body) => body.vectors,
})
```

## With TalaDB

`vectorIndexOptions` passes the provider's width straight into index creation,
so the two can't disagree:

```ts
import { localEmbedder, vectorIndexOptions } from '@taladb/embed'

const embedder = localEmbedder()

await docs.createFtsIndex('text')
await docs.createVectorIndex('embedding', vectorIndexOptions(embedder))

// Index — embedMany batches, so prefer it over a loop of embed()
const vectors = await embedder.embedMany(passages)
await docs.insertMany(
  passages.map((text, i) => ({ text, embedding: vectors[i] })),
)

// Retrieve
const hits = await docs.hybridSearch(
  { textField: 'text', text: question },
  { vectorField: 'embedding', vector: await embedder.embed(question) },
  8,
)
```

If the index already exists — created on an earlier run — check the widths
agree at startup rather than discovering it on the first insert:

```ts
import { assertDimensions } from '@taladb/embed'

assertDimensions(embedder, 384) // throws DimensionMismatchError if not
```

## Notes

**Changing models is not free.** Vector width is fixed at index creation. A new
model means re-embedding every document and recreating the index.

**Embed on write, never per query result.** One `embed()` per user question,
and one `embedMany()` per batch of documents at ingest time.

**Embedding is CPU-bound.** In a browser, run `localEmbedder` inside a worker so
it doesn't block the main thread.

## API

| Export | Purpose |
| --- | --- |
| `localEmbedder(options?)` | On-device provider via Transformers.js |
| `remoteEmbedder(options)` | HTTP provider, OpenAI-compatible by default |
| `vectorIndexOptions(provider)` | `{ dimensions }` sized to the provider |
| `assertDimensions(provider, n)` | Throw unless the provider is `n` wide |
| `MODEL_DIMENSIONS` | Known models and their output widths |
| `DEFAULT_MODEL` | `Xenova/all-MiniLM-L6-v2` |
| `EmbeddingProvider` | The interface both providers implement |
| `DimensionMismatchError` | Raised on any width disagreement |

Any `{ id, dimensions, embed, embedMany }` object is a valid provider — write
your own if neither built-in fits.

## Licence

MIT OR Apache-2.0
