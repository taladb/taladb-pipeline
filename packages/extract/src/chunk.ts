import type { Block, Chunk } from './types.js'

export interface ChunkOptions {
  /** Soft upper bound on characters per chunk. Default 1200. */
  targetChars?: number
  /**
   * Characters of trailing context repeated at the start of the next chunk, so
   * a passage spanning a boundary is still retrievable. Applied at block
   * granularity, so locators stay exact. Default 200.
   */
  overlapChars?: number
  /** Prefix each chunk with its heading path. Default true. */
  includeHeadingPath?: boolean
  /** Start a new chunk whenever a heading appears. Default true. */
  splitOnHeadings?: boolean
  /** Separator between heading path segments. Default ` › `. */
  headingSeparator?: string
}

/** Split text that is too long to be one chunk, preferring sentence ends. */
function splitLongText(text: string, limit: number): string[] {
  if (text.length <= limit) return [text]

  const sentences = text.split(/(?<=[.!?…])\s+/)
  const parts: string[] = []
  let current = ''

  for (const sentence of sentences) {
    if (current && current.length + sentence.length + 1 > limit) {
      parts.push(current)
      current = ''
    }
    // A single sentence longer than the limit still has to be broken somewhere.
    if (sentence.length > limit) {
      for (let i = 0; i < sentence.length; i += limit) {
        const slice = sentence.slice(i, i + limit)
        if (i + limit >= sentence.length) current = slice
        else parts.push(slice)
      }
      continue
    }
    current = current ? `${current} ${sentence}` : sentence
  }

  if (current) parts.push(current)
  return parts
}

/**
 * Group blocks into passages ready to embed.
 *
 * Chunking follows the document's own structure rather than a fixed character
 * window: chunks break at headings and never mid-block, and each carries the
 * heading path of the section it came from. That prefix is indexed along with
 * the text, which helps both retrievers — a passage about pricing under
 * "Chapter 3 › Enterprise" matches a query naming either.
 */
export function chunkBlocks(blocks: Block[], options: ChunkOptions = {}): Chunk[] {
  const {
    targetChars = 1200,
    overlapChars = 200,
    includeHeadingPath = true,
    splitOnHeadings = true,
    headingSeparator = ' › ',
  } = options

  const chunks: Chunk[] = []
  let current: Block[] = []
  let currentLength = 0

  function prefixFor(block: Block): string {
    if (!includeHeadingPath) return ''
    const path = block.headingPath.filter(Boolean)
    return path.length ? `${path.join(headingSeparator)}\n\n` : ''
  }

  function flush(): void {
    if (current.length === 0) return

    const first = current[0]!
    const last = current[current.length - 1]!
    const body = current.map((block) => block.text).join('\n\n')

    chunks.push({
      text: `${prefixFor(first)}${body}`,
      body,
      headingPath: first.headingPath,
      blockRange: [first.order, last.order],
      locator: first.locator,
    })

    // Seed the next chunk with trailing blocks that fit inside the overlap.
    const carried: Block[] = []
    let carriedLength = 0
    for (let i = current.length - 1; i >= 0; i--) {
      const block = current[i]!
      if (carriedLength + block.text.length > overlapChars) break
      carried.unshift(block)
      carriedLength += block.text.length
    }
    // Never carry the whole chunk, or the next one repeats it wholesale.
    if (carried.length === current.length) carried.shift()

    current = carried
    currentLength = carried.reduce((sum, block) => sum + block.text.length, 0)
  }

  for (const block of blocks) {
    if (splitOnHeadings && block.kind === 'heading' && current.length > 0) {
      flush()
      // A heading opens a new section; overlap from the previous one is noise.
      current = []
      currentLength = 0
    }

    if (block.text.length > targetChars) {
      flush()
      current = []
      currentLength = 0

      for (const part of splitLongText(block.text, targetChars)) {
        chunks.push({
          text: `${prefixFor(block)}${part}`,
          body: part,
          headingPath: block.headingPath,
          blockRange: [block.order, block.order],
          locator: block.locator,
        })
      }
      continue
    }

    if (currentLength + block.text.length > targetChars && current.length > 0) {
      flush()
    }

    current.push(block)
    currentLength += block.text.length
  }

  flush()
  return chunks
}
