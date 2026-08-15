import { Parser } from 'htmlparser2'

import type { Block, BlockKind, Locator } from '../types.js'

const BLOCK_KINDS: Record<string, BlockKind> = {
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  p: 'paragraph',
  li: 'listitem',
  dt: 'paragraph',
  dd: 'paragraph',
  blockquote: 'quote',
  figcaption: 'caption',
  caption: 'caption',
  td: 'tablecell',
  th: 'tablecell',
  pre: 'code',
}

/** Elements whose contents are never prose. */
const SKIP = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'svg', 'noscript'])

interface OpenBlock {
  tag: string
  kind: BlockKind
  level?: number
  text: string
  elementPath: number[]
}

export interface ParseContext {
  /** Reading-order counter, carried across spine documents. */
  startOrder: number
  /** Heading stack carried across spine documents, so parts span chapters. */
  headingStack: string[]
  /** Builds the format-specific locator for each emitted block. */
  makeLocator: (blockIndex: number, elementPath: number[]) => Locator
}

/**
 * Turn one spine document into blocks.
 *
 * Text is attributed to the *innermost* open block element, so a `<p>` inside a
 * `<blockquote>` produces one paragraph block rather than the same words twice.
 * A block element that ends up with no text of its own is dropped.
 */
export function parseBlocks(html: string, context: ParseContext): Block[] {
  const blocks: Block[] = []
  const openBlocks: OpenBlock[] = []
  const pathStack: number[] = []
  const counters: number[] = [0]
  const headingStack = context.headingStack

  let order = context.startOrder
  let blockIndex = 0
  let skipDepth = 0
  let bodyDepth = 0

  function emit(open: OpenBlock): void {
    const text =
      open.kind === 'code'
        ? open.text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
        : open.text.replace(/\s+/g, ' ').trim()

    if (!text) return

    const isHeading = open.kind === 'heading'
    const level = open.level

    // Close out sections at this level or deeper *before* capturing the path,
    // so a second <h1> reports no ancestors rather than the previous chapter's.
    if (isHeading && level !== undefined) {
      headingStack.length = Math.min(headingStack.length, level - 1)
    }

    const headingPath = [...headingStack]

    blocks.push({
      kind: open.kind,
      text,
      order: order++,
      ...(isHeading && level !== undefined ? { level } : {}),
      headingPath,
      locator: context.makeLocator(blockIndex++, open.elementPath),
    })

    if (isHeading && level !== undefined) {
      headingStack[level - 1] = text
      // Fill any gap left by skipped levels (h1 then h3) so the path stays dense.
      for (let i = 0; i < headingStack.length; i++) {
        if (headingStack[i] === undefined) headingStack[i] = ''
      }
    }
  }

  const parser = new Parser(
    {
      onopentag(name) {
        if (skipDepth > 0) {
          skipDepth++
          return
        }
        if (SKIP.has(name)) {
          skipDepth = 1
          return
        }

        const depth = pathStack.length
        const index = counters[depth] ?? 0
        counters[depth] = index + 1
        counters[depth + 1] = 0
        pathStack.push(index)

        if (name === 'body') {
          bodyDepth = pathStack.length
          return
        }

        const kind = BLOCK_KINDS[name]
        if (kind) {
          openBlocks.push({
            tag: name,
            kind,
            ...(kind === 'heading' ? { level: Number(name[1]) } : {}),
            text: '',
            elementPath: pathStack.slice(bodyDepth),
          })
        }
      },

      ontext(text) {
        if (skipDepth > 0) return
        const innermost = openBlocks[openBlocks.length - 1]
        if (innermost) innermost.text += text
      },

      onclosetag(name) {
        if (skipDepth > 0) {
          skipDepth--
          return
        }

        pathStack.pop()

        const innermost = openBlocks[openBlocks.length - 1]
        if (innermost && innermost.tag === name) {
          emit(openBlocks.pop()!)
        }
      },
    },
    { decodeEntities: true, lowerCaseTags: true },
  )

  parser.write(html)
  parser.end()

  // Anything still open at EOF (malformed markup) is still worth keeping.
  while (openBlocks.length) emit(openBlocks.pop()!)

  return blocks
}
