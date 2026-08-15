import type { Block, ExtractedDocument } from './types.js'

export interface ExtractTextOptions {
  title?: string
}

/**
 * Extract plain text into paragraph blocks, split on blank lines.
 *
 * Deliberately dumb: plain text carries no structure to recover, so inventing
 * headings from indentation or capitalisation would guess more than it knows.
 * Every block is a paragraph, located by line.
 */
export function extractText(
  source: string,
  options: ExtractTextOptions = {},
): ExtractedDocument {
  const blocks: Block[] = []
  const lines = source.split(/\r?\n/)

  let buffer: string[] = []
  let startLine = 1
  let charOffset = 0
  let bufferOffset = 0
  let order = 0

  function flush(): void {
    const text = buffer.join(' ').replace(/\s+/g, ' ').trim()
    if (text) {
      blocks.push({
        kind: 'paragraph',
        text,
        order: order++,
        headingPath: [],
        locator: {
          kind: 'text',
          blockIndex: blocks.length,
          line: startLine,
          charOffset: bufferOffset,
        },
      })
    }
    buffer = []
  }

  for (const [index, line] of lines.entries()) {
    if (line.trim() === '') {
      flush()
    } else {
      if (buffer.length === 0) {
        startLine = index + 1
        bufferOffset = charOffset
      }
      buffer.push(line)
    }
    charOffset += line.length + 1
  }
  flush()

  return {
    format: 'text',
    metadata: options.title ? { title: options.title } : {},
    blocks,
    warnings: blocks.length === 0 ? ['The file contains no text.'] : [],
    hasText: blocks.length > 0,
  }
}
