/**
 * Output width of embedding models known to work with Transformers.js.
 *
 * This exists so `localEmbedder({ model })` can infer `dimensions` instead of
 * asking the caller for a number they'd have to look up. Any model not listed
 * still works — pass `dimensions` explicitly.
 */
export const MODEL_DIMENSIONS = {
  'Xenova/all-MiniLM-L6-v2': 384,
  'Xenova/bge-small-en-v1.5': 384,
  'Xenova/gte-small': 384,
  'Xenova/multilingual-e5-small': 384,
  'Xenova/all-mpnet-base-v2': 768,
  'Xenova/bge-base-en-v1.5': 768,
  'Xenova/gte-base': 768,
  'Xenova/multilingual-e5-base': 768,
} as const satisfies Record<string, number>

export type KnownModel = keyof typeof MODEL_DIMENSIONS

/**
 * Default model: 384 dimensions, ~23 MB quantised, English.
 *
 * Chosen because it is small enough to download in a browser without a loading
 * screen that feels broken, and because 384 is the width used throughout
 * TalaDB's own documentation examples.
 */
export const DEFAULT_MODEL: KnownModel = 'Xenova/all-MiniLM-L6-v2'
