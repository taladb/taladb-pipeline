import type { EmbeddingProvider } from '@taladb/embed'

import type { CorpusInfo, Passage, SearchBackend } from './types.js'

/**
 * The slice of a TalaDB collection this backend uses.
 *
 * Structural rather than imported, so the package carries no hard dependency on
 * `taladb` — the consumer supplies an already-opened collection, and the version
 * they run is the version the corpus was written with.
 */
export interface HybridCollection {
  hybridSearch(
    text: { textField: string; text: string },
    vector: { vectorField: string; vector: number[] },
    topK: number,
    filter?: unknown,
    options?: unknown,
  ): Promise<
    Array<{
      document: Record<string, unknown>
      score: number
      textRank: number | null
      vectorRank: number | null
    }>
  >
  findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null | undefined>
  find(
    filter: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<Array<Record<string, unknown>>>
  countDocuments?(filter?: Record<string, unknown>): Promise<number>
}

export interface TaladbBackendOptions {
  collection: HybridCollection
  /** Embeds the query. Must be the model the corpus was indexed with. */
  embedder: EmbeddingProvider
  /** Collection name, reported to the agent. */
  name?: string
  /** Field holding the indexed text. Default `text`. */
  textField?: string
  /** Field holding the vector. Default `embedding`. */
  vectorField?: string
  /** Field holding the document title. Default `source`. */
  sourceField?: string
  /** Distinct sources to report from `describe`. Default 25; `0` disables. */
  maxSources?: number
}

function asPassage(
  document: Record<string, unknown>,
  fields: { textField: string; sourceField: string },
  score?: number,
): Passage {
  const headingPath = document.headingPath
  const locator = document.locator

  return {
    id: String(document._id ?? ''),
    text: String(document[fields.textField] ?? ''),
    ...(typeof document[fields.sourceField] === 'string'
      ? { source: document[fields.sourceField] as string }
      : {}),
    ...(Array.isArray(headingPath) ? { headingPath: headingPath.map(String) } : {}),
    ...(locator && typeof locator === 'object'
      ? { locator: locator as Record<string, unknown> }
      : {}),
    ...(score !== undefined ? { score } : {}),
  }
}

/**
 * Serve passages from a TalaDB collection using hybrid retrieval.
 *
 * Keyword and vector search fail differently — the first misses paraphrases,
 * the second misses exact identifiers and rare proper nouns — so both run and
 * their rankings are fused. An agent asking "how do refunds work" and one
 * asking for ISBN 9780143127741 are both served well.
 */
export function taladbBackend(options: TaladbBackendOptions): SearchBackend {
  const {
    collection,
    embedder,
    name = 'passages',
    textField = 'text',
    vectorField = 'embedding',
    sourceField = 'source',
    maxSources = 25,
  } = options

  const fields = { textField, sourceField }

  return {
    async search(query, limit) {
      const vector = await embedder.embed(query)

      const results = await collection.hybridSearch(
        { textField, text: query },
        { vectorField, vector },
        limit,
      )

      return results.map((result) => asPassage(result.document, fields, result.score))
    },

    async get(id) {
      const document = await collection.findOne({ _id: id })
      return document ? asPassage(document, fields) : null
    },

    async describe() {
      const info: CorpusInfo = { collection: name, model: embedder.id }

      if (collection.countDocuments) {
        try {
          info.passages = await collection.countDocuments()
        } catch {
          // A count is a convenience, never a reason to fail the call.
        }
      }

      if (maxSources > 0) {
        try {
          const documents = await collection.find({}, { projection: { [sourceField]: 1 } })
          const sources = new Set<string>()
          for (const document of documents) {
            const value = document[sourceField]
            if (typeof value === 'string' && value) sources.add(value)
            if (sources.size >= maxSources) break
          }
          if (sources.size > 0) info.sources = [...sources]
          if (info.passages === undefined) info.passages = documents.length
        } catch {
          // Same — omit rather than fail.
        }
      }

      return info
    },
  }
}
