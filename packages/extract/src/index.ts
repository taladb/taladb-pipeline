export type {
  Block,
  BlockKind,
  Chunk,
  DocumentMetadata,
  DocxLocator,
  DomLocator,
  EpubLocator,
  ExtractedDocument,
  Locator,
  PdfLocator,
  SourceFormat,
  TextLocator,
} from './types.js'
export { ExtractionError } from './types.js'

export { extractDocx } from './docx.js'
export { extractEpub } from './epub/extract.js'
export { extractHtml } from './html.js'
export type { ExtractHtmlOptions } from './html.js'
export { extractMarkdown } from './markdown.js'
export type { ExtractMarkdownOptions } from './markdown.js'
export { extractText } from './text.js'
export type { ExtractTextOptions } from './text.js'

export { chunkBlocks } from './chunk.js'
export type { ChunkOptions } from './chunk.js'
