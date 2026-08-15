/** What kind of thing a block is. Drives chunking and display, not styling. */
export type BlockKind =
  | 'heading'
  | 'paragraph'
  | 'listitem'
  | 'quote'
  | 'caption'
  | 'tablecell'
  | 'code'

/**
 * Where a block came from, precisely enough to navigate back to it.
 *
 * Discriminated by `kind` because formats locate things differently — a page
 * and a box for PDF, a spine document and an element path for EPUB, a line for
 * plain text. Citations therefore stay exact instead of collapsing to a lowest
 * common denominator like "character 4,182".
 */
export type Locator = EpubLocator | DomLocator | TextLocator | DocxLocator | PdfLocator

/**
 * `elementPath` is the chain of child-element indices from `<body>`, which is
 * what an EPUB CFI is built from — so citations can be upgraded to real CFIs
 * later without re-extracting anything.
 */
export interface EpubLocator {
  kind: 'epub'
  /** Spine document the block lives in, relative to the archive root. */
  href: string
  /** Position of that document in the spine — the book's reading order. */
  spineIndex: number
  /** Ordinal of this block within its spine document. */
  blockIndex: number
  /** Child-element indices from `<body>` down to the block element. */
  elementPath: number[]
}

/** A standalone HTML document. */
export interface DomLocator {
  kind: 'dom'
  blockIndex: number
  elementPath: number[]
}

/** Plain text and Markdown, where lines are the natural address. */
export interface TextLocator {
  kind: 'text'
  blockIndex: number
  /** 1-based line the block starts on. */
  line: number
  /** 0-based character offset of the block within the source. */
  charOffset: number
}

/**
 * Word documents address by paragraph, not page — pagination is a rendering
 * decision Word makes at layout time and is not present in the file.
 */
export interface DocxLocator {
  kind: 'docx'
  blockIndex: number
  /** Index of the source `<w:p>` in document order. */
  paragraphIndex: number
}

/** Reserved for the PDF module. */
export interface PdfLocator {
  kind: 'pdf'
  /** 1-based page number. */
  page: number
  blockIndex: number
  /** `[x0, y0, x1, y1]` in PDF user space, when known. */
  bbox?: [number, number, number, number]
}

/** One unit of text, in reading order, with where it came from. */
export interface Block {
  kind: BlockKind
  text: string
  /** Position in the book's reading order, across all spine documents. */
  order: number
  /** Heading level 1–6. Only present when `kind` is `heading`. */
  level?: number
  /** Enclosing headings, outermost first — e.g. `['Part One', 'Chapter 3']`. */
  headingPath: string[]
  locator: Locator
}

export interface DocumentMetadata {
  title?: string
  creator?: string
  language?: string
  identifier?: string
}

/**
 * Formats this contract can describe. `epub` is implemented here in TypeScript;
 * `pdf` is expected to arrive as a separate Rust/WASM module producing the same
 * shape, which is why the block model deliberately knows nothing about either.
 */
export type SourceFormat = 'epub' | 'docx' | 'html' | 'markdown' | 'text' | 'pdf'

export interface ExtractedDocument {
  format: SourceFormat
  metadata: DocumentMetadata
  blocks: Block[]
  /**
   * Non-fatal problems: skipped spine entries, unreadable documents, DRM.
   *
   * Extraction returning few blocks is ambiguous on its own — a book can be
   * short, encrypted, or badly parsed. Warnings say which, so a caller never
   * has to guess whether empty output means "nothing there" or "we failed".
   */
  warnings: string[]
  /** False when no block yielded any text at all. */
  hasText: boolean
}

/** A passage ready to embed and index. */
export interface Chunk {
  /** Chunk text, with `headingPath` prepended when `includeHeadingPath` is on. */
  text: string
  /** Just the body text, without the heading prefix. */
  body: string
  headingPath: string[]
  /** `order` of the first and last block in this chunk, inclusive. */
  blockRange: [number, number]
  /** Locator of the first block, for citations. */
  locator: Locator
}

/** Raised when a file is not a readable EPUB at all. */
export class ExtractionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtractionError'
  }
}
