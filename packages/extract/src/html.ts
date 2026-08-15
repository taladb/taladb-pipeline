import { parseBlocks } from './epub/blocks.js'
import type { ExtractedDocument } from './types.js'

export interface ExtractHtmlOptions {
  /** Title to record when the markup has no usable one. */
  title?: string
}

/**
 * Extract a standalone HTML document into blocks.
 *
 * Same parser the EPUB path uses, so heading paths, block classification, and
 * element paths behave identically — the difference is only the locator, which
 * has no spine to point into.
 */
export function extractHtml(
  html: string,
  options: ExtractHtmlOptions = {},
): ExtractedDocument {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const title = options.title ?? titleMatch?.[1]?.replace(/\s+/g, ' ').trim()

  const blocks = parseBlocks(html, {
    startOrder: 0,
    headingStack: [],
    makeLocator: (blockIndex, elementPath) => ({ kind: 'dom', blockIndex, elementPath }),
  })

  const warnings: string[] = []
  if (blocks.length === 0) {
    warnings.push('No text found — the document may be empty, or entirely script-rendered.')
  }

  return {
    format: 'html',
    metadata: title ? { title } : {},
    blocks,
    warnings,
    hasText: blocks.length > 0,
  }
}
