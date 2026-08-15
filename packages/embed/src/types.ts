/**
 * A source of text embeddings.
 *
 * `dimensions` is part of the interface on purpose. The width of the vectors a
 * model produces has to match the width a vector index was created with, and a
 * provider is the only thing that actually knows it — so it carries it rather
 * than leaving the caller to remember a number.
 */
export interface EmbeddingProvider {
  /** Identifies the model or endpoint. Useful for cache keys and debugging. */
  readonly id: string
  /** Width of the vectors this provider returns. */
  readonly dimensions: number
  /** Embed one string. */
  embed(text: string): Promise<number[]>
  /** Embed many strings. Providers batch this; prefer it for indexing. */
  embedMany(texts: string[]): Promise<number[][]>
}

/** Thrown when a provider returns vectors of an unexpected width. */
export class DimensionMismatchError extends Error {
  constructor(
    readonly expected: number,
    readonly actual: number,
    readonly providerId: string,
  ) {
    super(
      `${providerId} returned a ${actual}-dimension vector, expected ${expected}. ` +
        `If you changed models, every stored vector must be re-embedded and the ` +
        `vector index recreated at the new width.`,
    )
    this.name = 'DimensionMismatchError'
  }
}

/**
 * Options for creating a vector index sized to this provider.
 *
 * Pass it straight through so the index width and the model width cannot drift:
 *
 * ```ts
 * await docs.createVectorIndex('embedding', vectorIndexOptions(embedder))
 * ```
 */
export function vectorIndexOptions(provider: EmbeddingProvider): { dimensions: number } {
  return { dimensions: provider.dimensions }
}

/**
 * Throw unless a provider's width matches what an existing index expects.
 * Use when the index was created earlier — at app start, say — and you want a
 * clear failure now rather than a rejected insert later.
 */
export function assertDimensions(provider: EmbeddingProvider, expected: number): void {
  if (provider.dimensions !== expected) {
    throw new DimensionMismatchError(expected, provider.dimensions, provider.id)
  }
}
