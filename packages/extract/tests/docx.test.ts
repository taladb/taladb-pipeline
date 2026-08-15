import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { ExtractionError, extractDocx } from '../src/index.js'

interface BuildDocxOptions {
  body: string
  styles?: Record<string, string>
  core?: { title?: string; creator?: string; language?: string }
  omitStyles?: boolean
  omitDocument?: boolean
}

const DEFAULT_STYLES = {
  Heading1: 'heading 1',
  Heading2: 'heading 2',
  Title: 'Title',
  Quote: 'Quote',
  ListParagraph: 'List Paragraph',
  Titre1: 'heading 1',
}

function buildDocx(options: BuildDocxOptions): Uint8Array {
  const { body, styles = DEFAULT_STYLES, core, omitStyles, omitDocument } = options
  const files: Record<string, Uint8Array> = {}

  if (!omitDocument) {
    files['word/document.xml'] = strToU8(
      `<?xml version="1.0"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${body}</w:body>
</w:document>`,
    )
  }

  if (!omitStyles) {
    const definitions = Object.entries(styles)
      .map(([id, name]) => `<w:style w:styleId="${id}"><w:name w:val="${name}"/></w:style>`)
      .join('')
    files['word/styles.xml'] = strToU8(
      `<?xml version="1.0"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${definitions}</w:styles>`,
    )
  }

  if (core) {
    files['docProps/core.xml'] = strToU8(
      `<?xml version="1.0"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/">
  ${core.title ? `<dc:title>${core.title}</dc:title>` : ''}
  ${core.creator ? `<dc:creator>${core.creator}</dc:creator>` : ''}
  ${core.language ? `<dc:language>${core.language}</dc:language>` : ''}
</cp:coreProperties>`,
    )
  }

  return zipSync(files)
}

/** A `<w:p>` with an optional style, built from runs. */
const para = (text: string, styleId?: string, extraPr = '') =>
  `<w:p>${
    styleId || extraPr
      ? `<w:pPr>${styleId ? `<w:pStyle w:val="${styleId}"/>` : ''}${extraPr}</w:pPr>`
      : ''
  }<w:r><w:t>${text}</w:t></w:r></w:p>`

describe('extractDocx', () => {
  it('extracts paragraphs in document order', async () => {
    const doc = await extractDocx(buildDocx({ body: para('First.') + para('Second.') }))

    expect(doc.format).toBe('docx')
    expect(doc.blocks.map((b) => b.text)).toEqual(['First.', 'Second.'])
    expect(doc.hasText).toBe(true)
  })

  it('joins multiple runs into one paragraph', async () => {
    const body = '<w:p><w:r><w:t>Hello </w:t></w:r><w:r><w:t>world.</w:t></w:r></w:p>'

    const doc = await extractDocx(buildDocx({ body }))

    expect(doc.blocks.map((b) => b.text)).toEqual(['Hello world.'])
  })

  it('resolves heading levels through the style name, not the style id', async () => {
    // "Titre1" is what a French template produces; only <w:name> is stable.
    const doc = await extractDocx(
      buildDocx({ body: para('Chapitre', 'Titre1') + para('Body.') }),
    )

    expect(doc.blocks[0]).toMatchObject({ kind: 'heading', level: 1, text: 'Chapitre' })
    expect(doc.blocks[1]!.headingPath).toEqual(['Chapitre'])
  })

  it('builds heading paths and closes sections at the same level', async () => {
    const body =
      para('Part One', 'Heading1') +
      para('Chapter A', 'Heading2') +
      para('Alpha.') +
      para('Part Two', 'Heading1') +
      para('Beta.')

    const doc = await extractDocx(buildDocx({ body }))
    const byText = Object.fromEntries(doc.blocks.map((b) => [b.text, b.headingPath]))

    expect(byText['Chapter A']).toEqual(['Part One'])
    expect(byText['Alpha.']).toEqual(['Part One', 'Chapter A'])
    expect(byText['Part Two']).toEqual([])
    expect(byText['Beta.']).toEqual(['Part Two'])
  })

  it('treats Title and Subtitle as headings', async () => {
    const doc = await extractDocx(buildDocx({ body: para('The Report', 'Title') }))

    expect(doc.blocks[0]).toMatchObject({ kind: 'heading', level: 1 })
  })

  it('falls back to outline level when no heading style is applied', async () => {
    const body = para('Outlined', undefined, '<w:outlineLvl w:val="1"/>')

    const doc = await extractDocx(buildDocx({ body }))

    expect(doc.blocks[0]).toMatchObject({ kind: 'heading', level: 2 })
  })

  it('classifies list items, quotes, and table cells', async () => {
    const body =
      para('An item', 'ListParagraph', '<w:numPr><w:ilvl w:val="0"/></w:numPr>') +
      para('A quotation', 'Quote') +
      `<w:tbl><w:tr><w:tc>${para('Cell')}</w:tc></w:tr></w:tbl>`

    const doc = await extractDocx(buildDocx({ body }))

    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ['listitem', 'An item'],
      ['quote', 'A quotation'],
      ['tablecell', 'Cell'],
    ])
  })

  it('keeps tracked insertions and drops tracked deletions', async () => {
    const body =
      '<w:p>' +
      '<w:r><w:t>Keep </w:t></w:r>' +
      '<w:del><w:r><w:delText>removed </w:delText></w:r></w:del>' +
      '<w:ins><w:r><w:t>added.</w:t></w:r></w:ins>' +
      '</w:p>'

    const doc = await extractDocx(buildDocx({ body }))

    expect(doc.blocks[0]!.text).toBe('Keep added.')
  })

  it('turns tabs and breaks into spaces', async () => {
    const body =
      '<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r></w:p>'

    const doc = await extractDocx(buildDocx({ body }))

    expect(doc.blocks[0]!.text).toBe('A B C')
  })

  it('reads core properties', async () => {
    const doc = await extractDocx(
      buildDocx({
        body: para('Body.'),
        core: { title: 'Quarterly Report', creator: 'M. Cruz', language: 'en-PH' },
      }),
    )

    expect(doc.metadata).toEqual({
      title: 'Quarterly Report',
      creator: 'M. Cruz',
      language: 'en-PH',
    })
  })

  it('locates blocks by source paragraph, skipping empty ones', async () => {
    const body = para('First.') + '<w:p/>' + para('Second.')

    const doc = await extractDocx(buildDocx({ body }))

    expect(doc.blocks[0]!.locator).toEqual({
      kind: 'docx',
      blockIndex: 0,
      paragraphIndex: 0,
    })
    // The empty paragraph still consumes an index, so citations survive a round trip.
    expect(doc.blocks[1]!.locator).toMatchObject({ blockIndex: 1, paragraphIndex: 2 })
  })
})

describe('extractDocx — failure reporting', () => {
  it('names the problem for a legacy .doc or password-protected file', async () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0])

    await expect(extractDocx(ole)).rejects.toThrow(/legacy Word \.doc|password-protected/)
  })

  it('throws when the archive has no document.xml', async () => {
    await expect(extractDocx(buildDocx({ body: '', omitDocument: true }))).rejects.toThrow(
      ExtractionError,
    )
  })

  it('throws when the input is not a zip at all', async () => {
    await expect(extractDocx(new TextEncoder().encode('plain text'))).rejects.toThrow(
      /not a \.docx/,
    )
  })

  it('warns when styles.xml is missing rather than silently losing headings', async () => {
    const doc = await extractDocx(
      buildDocx({ body: para('Heading?', 'Heading1'), omitStyles: true }),
    )

    expect(doc.warnings.join(' ')).toMatch(/No word\/styles\.xml/)
    // The raw style id is still a usable fallback.
    expect(doc.blocks[0]).toMatchObject({ kind: 'heading', level: 1 })
  })

  it('distinguishes an empty document from a failed parse', async () => {
    const doc = await extractDocx(buildDocx({ body: '<w:p/><w:p/>' }))

    expect(doc.hasText).toBe(false)
    expect(doc.warnings.join(' ')).toMatch(/Parsed 2 paragraph\(s\) but found no text/)
  })
})
