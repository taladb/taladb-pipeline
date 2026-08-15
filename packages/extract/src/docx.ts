import { unzipSync } from 'fflate'
import { Parser } from 'htmlparser2'

import {
  ExtractionError,
  type Block,
  type BlockKind,
  type DocumentMetadata,
  type ExtractedDocument,
} from './types.js'

const decoder = new TextDecoder('utf-8')

/** OLE compound-file magic: a legacy .doc, or an encrypted Office document. */
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

function localName(name: string): string {
  const colon = name.indexOf(':')
  return colon === -1 ? name : name.slice(colon + 1)
}

/** Read `w:val` regardless of namespace prefix. */
function val(attribs: Record<string, string>): string | undefined {
  for (const [key, value] of Object.entries(attribs)) {
    if (localName(key) === 'val') return value
  }
  return undefined
}

function isOle(data: Uint8Array): boolean {
  return OLE_MAGIC.every((byte, i) => data[i] === byte)
}

/**
 * Map styleId → normalised style name from `word/styles.xml`.
 *
 * Necessary because a heading's styleId is not reliably `Heading1` — localised
 * and template-derived documents use their own ids, and only the `<w:name>`
 * inside the style definition is stable.
 */
function parseStyles(xml: string): Map<string, string> {
  const styles = new Map<string, string>()
  let currentId: string | undefined

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const tag = localName(name)
        if (tag === 'style') {
          currentId = Object.entries(attribs).find(([k]) => localName(k) === 'styleId')?.[1]
        } else if (tag === 'name' && currentId) {
          const styleName = val(attribs)
          if (styleName) styles.set(currentId, styleName.toLowerCase().trim())
        }
      },
      onclosetag(name) {
        if (localName(name) === 'style') currentId = undefined
      },
    },
    { xmlMode: true },
  )
  parser.write(xml)
  parser.end()

  return styles
}

function parseCoreProperties(xml: string): DocumentMetadata {
  const metadata: DocumentMetadata = {}
  let capture: keyof DocumentMetadata | undefined
  let buffer = ''

  const parser = new Parser(
    {
      onopentag(name) {
        const tag = localName(name).toLowerCase()
        if (tag === 'title') capture = 'title'
        else if (tag === 'creator') capture = 'creator'
        else if (tag === 'language') capture = 'language'
        else if (tag === 'identifier') capture = 'identifier'
        if (capture) buffer = ''
      },
      ontext(text) {
        if (capture) buffer += text
      },
      onclosetag() {
        if (capture) {
          const value = buffer.trim()
          if (value && metadata[capture] === undefined) metadata[capture] = value
          capture = undefined
          buffer = ''
        }
      },
    },
    { xmlMode: true },
  )
  parser.write(xml)
  parser.end()

  return metadata
}

const HEADING_NAME = /^heading\s*([1-9])$/

interface ParagraphState {
  texts: string[]
  styleId?: string
  outlineLevel?: number
  isListItem: boolean
}

/**
 * Extract a `.docx` into blocks.
 *
 * Heading level comes from the paragraph's style name (via `styles.xml`) or its
 * `w:outlineLvl`, never from font size — a document that merely *looks* like it
 * has headings has no structure to recover, and guessing would invent one.
 *
 * Tracked deletions are skipped; tracked insertions are kept, so the extracted
 * text matches the document as it currently reads.
 */
export async function extractDocx(
  data: Uint8Array | ArrayBuffer,
): Promise<ExtractedDocument> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)

  if (isOle(bytes)) {
    throw new ExtractionError(
      'This is an OLE compound file, not a .docx — either a legacy Word .doc ' +
        '(unsupported) or a password-protected Office document. Re-save it as .docx.',
    )
  }

  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch (cause) {
    throw new ExtractionError(
      `Not a readable ZIP archive, so not a .docx: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    )
  }

  const read = (path: string): string | undefined => {
    const entry = files[path]
    return entry ? decoder.decode(entry) : undefined
  }

  const documentXml = read('word/document.xml')
  if (!documentXml) {
    throw new ExtractionError('No word/document.xml in the archive; this is not a .docx.')
  }

  const stylesXml = read('word/styles.xml')
  const styles = stylesXml ? parseStyles(stylesXml) : new Map<string, string>()
  const coreXml = read('docProps/core.xml')
  const metadata = coreXml ? parseCoreProperties(coreXml) : {}

  const warnings: string[] = []
  const blocks: Block[] = []
  const headingStack: string[] = []

  let paragraph: ParagraphState | undefined
  let inParagraphProperties = false
  let inDeletedRun = false
  let captureText = false
  let tableDepth = 0
  let paragraphIndex = 0
  let order = 0

  function styleName(styleId: string | undefined): string {
    if (!styleId) return ''
    return styles.get(styleId) ?? styleId.toLowerCase()
  }

  function classify(state: ParagraphState): { kind: BlockKind; level?: number } {
    const name = styleName(state.styleId)

    const heading = HEADING_NAME.exec(name)
    if (heading) return { kind: 'heading', level: Number(heading[1]) }
    if (name === 'title') return { kind: 'heading', level: 1 }
    if (name === 'subtitle') return { kind: 'heading', level: 2 }

    if (state.outlineLevel !== undefined && state.outlineLevel <= 8) {
      return { kind: 'heading', level: state.outlineLevel + 1 }
    }

    if (tableDepth > 0) return { kind: 'tablecell' }
    if (state.isListItem) return { kind: 'listitem' }
    if (/quote/.test(name)) return { kind: 'quote' }
    if (/code|source|preformatted/.test(name)) return { kind: 'code' }
    if (/caption/.test(name)) return { kind: 'caption' }

    return { kind: 'paragraph' }
  }

  function emit(state: ParagraphState): void {
    const text = state.texts.join('').replace(/\s+/g, ' ').trim()
    const index = paragraphIndex++
    if (!text) return

    const { kind, level } = classify(state)

    if (kind === 'heading' && level !== undefined) {
      headingStack.length = Math.min(headingStack.length, level - 1)
    }

    blocks.push({
      kind,
      text,
      order: order++,
      ...(level !== undefined ? { level } : {}),
      headingPath: [...headingStack],
      locator: { kind: 'docx', blockIndex: blocks.length, paragraphIndex: index },
    })

    if (kind === 'heading' && level !== undefined) {
      headingStack[level - 1] = text
      for (let i = 0; i < headingStack.length; i++) {
        if (headingStack[i] === undefined) headingStack[i] = ''
      }
    }
  }

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const tag = localName(name)

        switch (tag) {
          case 'p':
            paragraph = { texts: [], isListItem: false }
            break
          case 'pPr':
            inParagraphProperties = true
            break
          case 'pStyle':
            if (inParagraphProperties && paragraph) paragraph.styleId = val(attribs)
            break
          case 'numPr':
            if (inParagraphProperties && paragraph) paragraph.isListItem = true
            break
          case 'outlineLvl':
            if (inParagraphProperties && paragraph) {
              const level = Number(val(attribs))
              if (Number.isFinite(level)) paragraph.outlineLevel = level
            }
            break
          case 'tbl':
            tableDepth++
            break
          case 'del':
            inDeletedRun = true
            break
          case 't':
            captureText = !inDeletedRun
            break
          case 'tab':
          case 'br':
            if (paragraph && !inDeletedRun) paragraph.texts.push(' ')
            break
        }
      },

      ontext(text) {
        if (captureText && paragraph) paragraph.texts.push(text)
      },

      onclosetag(name) {
        const tag = localName(name)

        switch (tag) {
          case 'p':
            if (paragraph) emit(paragraph)
            paragraph = undefined
            break
          case 'pPr':
            inParagraphProperties = false
            break
          case 'tbl':
            tableDepth = Math.max(0, tableDepth - 1)
            break
          case 'del':
            inDeletedRun = false
            break
          case 't':
            captureText = false
            break
        }
      },
    },
    { xmlMode: true },
  )

  parser.write(documentXml)
  parser.end()

  if (!stylesXml) {
    warnings.push(
      'No word/styles.xml — heading detection falls back to raw style ids and may miss headings.',
    )
  }

  if (blocks.length === 0) {
    warnings.push(
      `Parsed ${paragraphIndex} paragraph(s) but found no text. The document may be ` +
        'empty, or its content may live entirely in images or text boxes.',
    )
  }

  return {
    format: 'docx',
    metadata,
    blocks,
    warnings,
    hasText: blocks.length > 0,
  }
}
