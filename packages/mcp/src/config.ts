import { localEmbedder, remoteEmbedder, type EmbeddingProvider } from '@taladb/embed'

export interface ResolvedConfig {
  databasePath: string
  collection: string
  textField: string
  vectorField: string
  sourceField: string
  defaultLimit: number
  maxLimit: number
  corpusDescription?: string
  embedder: EmbeddingProvider
}

class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

function integer(value: string | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new ConfigError(`${label} must be a positive integer, got "${value}".`)
  }
  return parsed
}

/**
 * Read configuration from the environment.
 *
 * The query must be embedded by the same model the corpus was indexed with —
 * different models produce incomparable vectors, and a mismatch degrades
 * silently into plausible-looking nonsense rather than failing. So the model is
 * configuration, not a default to be guessed at per call.
 */
export function resolveConfig(env: NodeJS.ProcessEnv = process.env): ResolvedConfig {
  const databasePath = env.TALADB_MCP_DB
  if (!databasePath) {
    throw new ConfigError(
      'TALADB_MCP_DB is required — the path to the TalaDB database holding your corpus.',
    )
  }

  const embedUrl = env.TALADB_MCP_EMBED_URL
  let embedder: EmbeddingProvider

  if (embedUrl) {
    const dimensions = Number(env.TALADB_MCP_EMBED_DIMENSIONS)
    if (!Number.isInteger(dimensions) || dimensions < 1) {
      throw new ConfigError(
        'TALADB_MCP_EMBED_DIMENSIONS is required with TALADB_MCP_EMBED_URL, and must ' +
          'match the width the corpus was indexed at.',
      )
    }
    embedder = remoteEmbedder({
      url: embedUrl,
      dimensions,
      ...(env.TALADB_MCP_EMBED_KEY
        ? { headers: { Authorization: `Bearer ${env.TALADB_MCP_EMBED_KEY}` } }
        : {}),
      ...(env.TALADB_MCP_MODEL ? { model: env.TALADB_MCP_MODEL } : {}),
    })
  } else {
    embedder = localEmbedder({
      ...(env.TALADB_MCP_MODEL ? { model: env.TALADB_MCP_MODEL } : {}),
      ...(env.TALADB_MCP_EMBED_DIMENSIONS
        ? { dimensions: Number(env.TALADB_MCP_EMBED_DIMENSIONS) }
        : {}),
    })
  }

  return {
    databasePath,
    collection: env.TALADB_MCP_COLLECTION ?? 'passages',
    textField: env.TALADB_MCP_TEXT_FIELD ?? 'text',
    vectorField: env.TALADB_MCP_VECTOR_FIELD ?? 'embedding',
    sourceField: env.TALADB_MCP_SOURCE_FIELD ?? 'source',
    defaultLimit: integer(env.TALADB_MCP_DEFAULT_LIMIT, 8, 'TALADB_MCP_DEFAULT_LIMIT'),
    maxLimit: integer(env.TALADB_MCP_MAX_LIMIT, 25, 'TALADB_MCP_MAX_LIMIT'),
    ...(env.TALADB_MCP_CORPUS_DESCRIPTION
      ? { corpusDescription: env.TALADB_MCP_CORPUS_DESCRIPTION }
      : {}),
    embedder,
  }
}

export { ConfigError }
