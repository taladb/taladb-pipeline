import { DimensionMismatchError, type EmbeddingProvider } from './types.js'

export interface RemoteEmbedderOptions {
  /** Endpoint to POST to. */
  url: string
  /**
   * Vector width the endpoint returns. Required — unlike a local model there is
   * nothing to infer it from before the first call.
   */
  dimensions: number
  /** Identifier for errors and cache keys. Defaults to the URL's host. */
  id?: string
  /** Extra headers, typically authorisation. */
  headers?: Record<string, string>
  /** Model name sent in the request body, for APIs that take one. */
  model?: string
  /**
   * Texts per request. Most embedding APIs cap batch size; the default is
   * conservative.
   */
  batchSize?: number
  /** Build the request body. Defaults to an OpenAI-compatible shape. */
  buildBody?: (texts: string[], model?: string) => unknown
  /** Pull vectors out of the response. Defaults to an OpenAI-compatible shape. */
  parseResponse?: (body: any) => number[][]
  /** Injectable for tests and for runtimes with a custom fetch. */
  fetch?: typeof globalThis.fetch
}

const defaultBuildBody = (texts: string[], model?: string) => ({
  input: texts,
  ...(model ? { model } : {}),
})

const defaultParseResponse = (body: any): number[][] => {
  if (!Array.isArray(body?.data)) {
    throw new Error(
      'Unexpected embedding response: no `data` array. Pass `parseResponse` for a non-OpenAI-shaped API.',
    )
  }
  return body.data.map((item: { embedding: number[] }) => item.embedding)
}

/**
 * Embeddings from an HTTP endpoint. Better quality than a small local model and
 * no download — but the text is sent to whoever runs the endpoint, which
 * forfeits the on-device guarantee.
 *
 * Defaults to the OpenAI-compatible request and response shape; override
 * `buildBody` and `parseResponse` for anything else.
 */
export function remoteEmbedder(options: RemoteEmbedderOptions): EmbeddingProvider {
  const {
    url,
    dimensions,
    headers = {},
    model,
    batchSize = 64,
    buildBody = defaultBuildBody,
    parseResponse = defaultParseResponse,
  } = options

  const id = options.id ?? (() => {
    try {
      return new URL(url).host
    } catch {
      return url
    }
  })()

  const doFetch = options.fetch ?? globalThis.fetch

  if (typeof doFetch !== 'function') {
    throw new Error('@taladb/embed: no global fetch available — pass `fetch` explicitly.')
  }

  async function embedBatch(texts: string[]): Promise<number[][]> {
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(buildBody(texts, model)),
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(
        `@taladb/embed: ${id} responded ${response.status} ${response.statusText}${
          detail ? ` — ${detail.slice(0, 200)}` : ''
        }`,
      )
    }

    const vectors = parseResponse(await response.json())

    for (const vector of vectors) {
      if (vector.length !== dimensions) {
        throw new DimensionMismatchError(dimensions, vector.length, id)
      }
    }
    return vectors
  }

  return {
    id,
    dimensions,

    async embed(text: string) {
      const [vector] = await embedBatch([text])
      return vector!
    },

    async embedMany(texts: string[]) {
      const results: number[][] = []
      for (let i = 0; i < texts.length; i += batchSize) {
        results.push(...(await embedBatch(texts.slice(i, i + batchSize))))
      }
      return results
    },
  }
}
