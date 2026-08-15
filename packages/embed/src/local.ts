import { DEFAULT_MODEL, MODEL_DIMENSIONS, type KnownModel } from './models.js'
import { DimensionMismatchError, type EmbeddingProvider } from './types.js'

/** Minimal shape of the Transformers.js feature-extraction pipeline we rely on. */
type FeatureExtractor = (
  input: string | string[],
  options: { pooling: 'mean'; normalize: boolean },
) => Promise<{ tolist(): number[][] }>

export interface LocalEmbedderOptions {
  /** Model to load. Defaults to `Xenova/all-MiniLM-L6-v2` (384 dimensions). */
  model?: KnownModel | (string & {})
  /**
   * Vector width. Inferred for models in `MODEL_DIMENSIONS`; required for
   * anything else.
   */
  dimensions?: number
  /** Weight quantisation. `q8` is ~4x smaller than `fp32` at a small quality cost. */
  dtype?: 'fp32' | 'fp16' | 'q8' | 'q4'
  /** Execution backend. Leave unset to let Transformers.js choose. */
  device?: 'wasm' | 'webgpu' | 'cpu' | 'auto'
  /** Download progress, useful for a first-run loading indicator in the browser. */
  onProgress?: (progress: unknown) => void
}

/**
 * Embeddings from a model running locally — in the browser, or in Node.
 * Nothing leaves the device.
 *
 * Requires `@huggingface/transformers` as a peer dependency. The model is
 * fetched on first use, not at construction, so building a provider is cheap
 * and the download can be triggered deliberately with `load()`.
 *
 * ```ts
 * const embedder = localEmbedder()
 * await embedder.load()                    // optional: warm the cache up front
 * const vector = await embedder.embed('hello')
 * ```
 */
export function localEmbedder(options: LocalEmbedderOptions = {}): EmbeddingProvider & {
  load(): Promise<void>
} {
  const model = options.model ?? DEFAULT_MODEL
  const dimensions =
    options.dimensions ?? MODEL_DIMENSIONS[model as KnownModel] ?? undefined

  if (dimensions === undefined) {
    throw new Error(
      `Unknown embedding model "${model}" — pass \`dimensions\` explicitly, or use ` +
        `one of: ${Object.keys(MODEL_DIMENSIONS).join(', ')}.`,
    )
  }

  let extractor: Promise<FeatureExtractor> | undefined

  function loadExtractor(): Promise<FeatureExtractor> {
    if (!extractor) {
      // Specifier held in a variable so bundlers and typecheckers treat the
      // optional peer dependency as genuinely optional.
      const specifier = '@huggingface/transformers'
      extractor = import(/* @vite-ignore */ specifier)
        .then((mod) =>
          mod.pipeline('feature-extraction', model, {
            dtype: options.dtype ?? 'q8',
            ...(options.device ? { device: options.device } : {}),
            ...(options.onProgress ? { progress_callback: options.onProgress } : {}),
          }),
        )
        .catch((cause: unknown) => {
          extractor = undefined
          const detail = cause instanceof Error ? cause.message : String(cause)
          throw new Error(
            `@taladb/embed: could not load "@huggingface/transformers". Install it ` +
              `alongside this package to use localEmbedder(), or use remoteEmbedder() ` +
              `instead. Underlying error: ${detail}`,
          )
        })
    }
    return extractor
  }

  async function run(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return []

    const extract = await loadExtractor()
    const output = await extract(texts, { pooling: 'mean', normalize: true })
    const vectors = output.tolist()

    const width = vectors[0]?.length ?? 0
    if (width !== dimensions) {
      throw new DimensionMismatchError(dimensions, width, model)
    }
    return vectors
  }

  return {
    id: model,
    dimensions,

    async load() {
      await loadExtractor()
    },

    async embed(text: string) {
      const [vector] = await run([text])
      return vector!
    },

    embedMany(texts: string[]) {
      return run(texts)
    },
  }
}
