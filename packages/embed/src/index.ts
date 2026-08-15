export type { EmbeddingProvider } from './types.js'
export { DimensionMismatchError, assertDimensions, vectorIndexOptions } from './types.js'

export { MODEL_DIMENSIONS, DEFAULT_MODEL } from './models.js'
export type { KnownModel } from './models.js'

export { localEmbedder } from './local.js'
export type { LocalEmbedderOptions } from './local.js'

export { remoteEmbedder } from './remote.js'
export type { RemoteEmbedderOptions } from './remote.js'
