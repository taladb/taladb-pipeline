import type { Block, BlockKind, ExtractedDocument } from './types.js'

export interface ExtractMarkdownOptions {
  title?: string
  /** Strip inline emphasis, links, and code spans. Default true. */
  stripInline?: boolean
}

/** Remove inline markup that adds no retrieval signal but pollutes tokens. */
function stripInlineMarkup(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // images → alt text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links → label
    .replace(/`([^`]+)`/g, '$1') // code spans
    .replace(/(\*\*|__)(.*?)\1/g, '$2') // bold
    .replace(/(\*|_)(?=\S)(.*?)(?<=\S)\1/g, '$2') // italics
    .replace(/~~(.*?)~~/g, '$1') // strikethrough
    .trim()
}

const HEADING = /^(#{1,6})\s+(.*)$/
const FENCE = /^(```|~~~)/
const BLOCKQUOTE = /^>\s?(.*)$/
const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d+[.)])\s+(.*)$/
const SETEXT = /^(=+|-{2,})\s*$/
const HORIZONTAL_RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const TABLE_SEPARATOR = /^\s*\|?[\s:|-]+\|[\s:|-]*$/

/**
 * Extract Markdown into blocks.
 *
 * Markdown is the one format where heading structure is unambiguous — `##` says
 * what an `<h2>` only implies — so heading paths built from it are exact rather
 * than inferred. That makes it the cheapest format to get good retrieval from.
 *
 * Block structure only: inline markup is stripped rather than represented,
 * since bold and links add tokens without adding retrieval signal.
 */
export function extractMarkdown(
  source: string,
  options: ExtractMarkdownOptions = {},
): ExtractedDocument {
  const { stripInline = true } = options

  const blocks: Block[] = []
  const headingStack: string[] = []
  const warnings: string[] = []

  let body = source
  let frontMatterTitle: string | undefined
  let lineOffset = 0

  // YAML front matter: consumed, not parsed beyond `title:`.
  const frontMatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source)
  if (frontMatter) {
    const titleLine = /^title:\s*(.+)$/m.exec(frontMatter[1]!)
    frontMatterTitle = titleLine?.[1]?.trim().replace(/^["']|["']$/g, '')
    body = source.slice(frontMatter[0].length)
    lineOffset = frontMatter[0].split(/\r?\n/).length - 1
  }

  const lines = body.split(/\r?\n/)
  const clean = (text: string) => (stripInline ? stripInlineMarkup(text) : text.trim())

  let order = 0
  let paragraph: string[] = []
  let paragraphLine = 0
  let charOffset = 0
  let paragraphOffset = 0

  function push(kind: BlockKind, text: string, line: number, offset: number, level?: number) {
    if (!text) return

    if (kind === 'heading' && level !== undefined) {
      headingStack.length = Math.min(headingStack.length, level - 1)
    }

    blocks.push({
      kind,
      text,
      order: order++,
      ...(level !== undefined ? { level } : {}),
      headingPath: [...headingStack],
      locator: {
        kind: 'text',
        blockIndex: blocks.length,
        line: line + lineOffset,
        charOffset: offset,
      },
    })

    if (kind === 'heading' && level !== undefined) {
      headingStack[level - 1] = text
      for (let i = 0; i < headingStack.length; i++) {
        if (headingStack[i] === undefined) headingStack[i] = ''
      }
    }
  }

  function flushParagraph(): void {
    if (paragraph.length === 0) return
    push('paragraph', clean(paragraph.join(' ')), paragraphLine, paragraphOffset)
    paragraph = []
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!
    const lineNumber = i + 1
    const offset = charOffset
    charOffset += raw.length + 1

    // Fenced code: capture verbatim until the closing fence.
    const fence = FENCE.exec(raw)
    if (fence) {
      flushParagraph()
      const marker = fence[1]!
      const collected: string[] = []
      let closed = false
      i++
      for (; i < lines.length; i++) {
        const inner = lines[i]!
        charOffset += inner.length + 1
        if (inner.startsWith(marker)) {
          closed = true
          break
        }
        collected.push(inner)
      }
      if (!closed) warnings.push(`Unclosed code fence opened on line ${lineNumber + lineOffset}.`)
      push('code', collected.join('\n').trim(), lineNumber, offset)
      continue
    }

    if (raw.trim() === '' || HORIZONTAL_RULE.test(raw) || TABLE_SEPARATOR.test(raw)) {
      flushParagraph()
      continue
    }

    const heading = HEADING.exec(raw)
    if (heading) {
      flushParagraph()
      push('heading', clean(heading[2]!.replace(/\s+#+\s*$/, '')), lineNumber, offset, heading[1]!.length)
      continue
    }

    // Setext: the underline applies to the paragraph line above it.
    const setext = SETEXT.exec(raw)
    if (setext && paragraph.length === 1) {
      const level = setext[1]!.startsWith('=') ? 1 : 2
      push('heading', clean(paragraph[0]!), paragraphLine, paragraphOffset, level)
      paragraph = []
      continue
    }

    const quote = BLOCKQUOTE.exec(raw)
    if (quote) {
      flushParagraph()
      push('quote', clean(quote[1]!), lineNumber, offset)
      continue
    }

    const item = LIST_ITEM.exec(raw)
    if (item) {
      flushParagraph()
      push('listitem', clean(item[1]!), lineNumber, offset)
      continue
    }

    if (raw.trimStart().startsWith('|')) {
      flushParagraph()
      const cells = raw
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => clean(cell))
        .filter(Boolean)
      push('tablecell', cells.join(' | '), lineNumber, offset)
      continue
    }

    if (paragraph.length === 0) {
      paragraphLine = lineNumber
      paragraphOffset = offset
    }
    paragraph.push(raw.trim())
  }

  flushParagraph()

  const title =
    options.title ??
    frontMatterTitle ??
    blocks.find((block) => block.kind === 'heading' && block.level === 1)?.text

  if (blocks.length === 0) warnings.push('The file contains no text.')

  return {
    format: 'markdown',
    metadata: title ? { title } : {},
    blocks,
    warnings,
    hasText: blocks.length > 0,
  }
}
