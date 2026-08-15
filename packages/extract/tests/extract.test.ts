import { describe, expect, it } from 'vitest'

import { ExtractionError, extractEpub } from '../src/index.js'
import { buildEpub, xhtml } from './helpers.js'

describe('extractEpub', () => {
  it('reads metadata from the package document', async () => {
    const epub = buildEpub({
      title: 'The Long Book',
      creator: 'Jo Rivera',
      language: 'fil',
      chapters: [{ href: 'c1.xhtml', html: xhtml('<p>Hello.</p>') }],
    })

    const doc = await extractEpub(epub)

    expect(doc.format).toBe('epub')
    expect(doc.metadata).toEqual({
      title: 'The Long Book',
      creator: 'Jo Rivera',
      language: 'fil',
      identifier: 'urn:uuid:test',
    })
  })

  it('produces blocks in reading order across spine documents', async () => {
    const epub = buildEpub({
      chapters: [
        { href: 'c1.xhtml', html: xhtml('<p>First.</p><p>Second.</p>') },
        { href: 'c2.xhtml', html: xhtml('<p>Third.</p>') },
      ],
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks.map((b) => b.text)).toEqual(['First.', 'Second.', 'Third.'])
    expect(doc.blocks.map((b) => b.order)).toEqual([0, 1, 2])
    expect(doc.blocks.map((b) => b.locator.spineIndex)).toEqual([0, 0, 1])
    expect(doc.hasText).toBe(true)
    expect(doc.warnings).toEqual([])
  })

  it('classifies block kinds', async () => {
    const epub = buildEpub({
      chapters: [
        {
          href: 'c1.xhtml',
          html: xhtml(
            '<h2>Title</h2><p>Para.</p><ul><li>Item</li></ul>' +
              '<blockquote><p>Quoted.</p></blockquote>' +
              '<figure><img src="x.png"/><figcaption>Caption.</figcaption></figure>',
          ),
        },
      ],
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ['heading', 'Title'],
      ['paragraph', 'Para.'],
      ['listitem', 'Item'],
      ['paragraph', 'Quoted.'],
      ['caption', 'Caption.'],
    ])
  })

  it('attributes text to the innermost block, never twice', async () => {
    const epub = buildEpub({
      chapters: [
        { href: 'c1.xhtml', html: xhtml('<blockquote><p>Only once.</p></blockquote>') },
      ],
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks).toHaveLength(1)
    expect(doc.blocks[0]!.text).toBe('Only once.')
  })

  it('skips script and style content', async () => {
    const epub = buildEpub({
      chapters: [
        {
          href: 'c1.xhtml',
          html: xhtml('<p>Real.</p><script>var hidden = 1</script><style>p{}</style>'),
        },
      ],
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks.map((b) => b.text)).toEqual(['Real.'])
  })

  it('normalises whitespace and decodes entities', async () => {
    const epub = buildEpub({
      chapters: [
        { href: 'c1.xhtml', html: xhtml('<p>A   &amp;   B\n\n   spaced</p>') },
      ],
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks[0]!.text).toBe('A & B spaced')
  })

  it('builds heading paths and closes sections at the same level', async () => {
    const epub = buildEpub({
      chapters: [
        {
          href: 'c1.xhtml',
          html: xhtml(
            '<h1>Part One</h1><h2>Chapter A</h2><p>Alpha.</p>' +
              '<h2>Chapter B</h2><p>Beta.</p>' +
              '<h1>Part Two</h1><p>Gamma.</p>',
          ),
        },
      ],
    })

    const byText = Object.fromEntries(
      (await extractEpub(epub)).blocks.map((b) => [b.text, b.headingPath]),
    )

    expect(byText['Part One']).toEqual([])
    expect(byText['Chapter A']).toEqual(['Part One'])
    expect(byText['Alpha.']).toEqual(['Part One', 'Chapter A'])
    expect(byText['Chapter B']).toEqual(['Part One'])
    expect(byText['Beta.']).toEqual(['Part One', 'Chapter B'])
    expect(byText['Part Two']).toEqual([])
    expect(byText['Gamma.']).toEqual(['Part Two'])
  })

  it('carries the heading path across spine documents', async () => {
    const epub = buildEpub({
      chapters: [
        { href: 'c1.xhtml', html: xhtml('<h1>Part One</h1><p>Alpha.</p>') },
        { href: 'c2.xhtml', html: xhtml('<p>Beta.</p>') },
      ],
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks.find((b) => b.text === 'Beta.')!.headingPath).toEqual(['Part One'])
  })

  it('records a locator with an element path relative to body', async () => {
    const epub = buildEpub({
      chapters: [{ href: 'c1.xhtml', html: xhtml('<p>One.</p><div><p>Two.</p></div>') }],
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks[0]!.locator).toEqual({
      kind: 'epub',
      href: 'OEBPS/c1.xhtml',
      spineIndex: 0,
      blockIndex: 0,
      elementPath: [0],
    })
    expect(doc.blocks[1]!.locator.elementPath).toEqual([1, 0])
  })

  it('resolves hrefs relative to the package document directory', async () => {
    const epub = buildEpub({
      baseDir: 'book/text',
      chapters: [{ href: '../ch/c1.xhtml', html: xhtml('<p>Nested.</p>') }],
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks[0]!.locator.href).toBe('book/ch/c1.xhtml')
  })

  it('decodes percent-encoded hrefs to match zip entry names', async () => {
    // The manifest references the encoded form; the archive stores the decoded one.
    const epub = buildEpub({
      chapters: [{ href: 'chapter%20one.xhtml', html: xhtml('<p>Spaced name.</p>') }],
    })

    const doc = await extractEpub(epub)

    expect(doc.warnings).toEqual([])
    expect(doc.blocks[0]!.text).toBe('Spaced name.')
    expect(doc.blocks[0]!.locator.href).toBe('OEBPS/chapter one.xhtml')
  })
})

describe('extractEpub — failure reporting', () => {
  it('throws when the file is not a zip', async () => {
    await expect(extractEpub(new TextEncoder().encode('not a zip'))).rejects.toThrow(
      ExtractionError,
    )
  })

  it('throws when container.xml is missing', async () => {
    const epub = buildEpub({
      noContainer: true,
      chapters: [{ href: 'c1.xhtml', html: xhtml('<p>Hi.</p>') }],
    })

    await expect(extractEpub(epub)).rejects.toThrow(/container\.xml/)
  })

  it('warns about encryption rather than silently returning nothing', async () => {
    const epub = buildEpub({
      encrypted: true,
      chapters: [{ href: 'c1.xhtml', html: xhtml('<p>Readable anyway.</p>') }],
    })

    const doc = await extractEpub(epub)

    expect(doc.warnings.join(' ')).toMatch(/encrypted or DRM-protected/)
    expect(doc.blocks).toHaveLength(1)
  })

  it('warns about a spine entry missing from the archive and keeps going', async () => {
    const epub = buildEpub({
      chapters: [{ href: 'c1.xhtml', html: xhtml('<p>Present.</p>') }],
      missingChapter: 'gone.xhtml',
    })

    const doc = await extractEpub(epub)

    expect(doc.blocks.map((b) => b.text)).toEqual(['Present.'])
    expect(doc.warnings.join(' ')).toMatch(/gone\.xhtml.*missing/)
  })

  it('distinguishes "no text found" from a short book', async () => {
    const epub = buildEpub({
      chapters: [{ href: 'c1.xhtml', html: xhtml('<img src="page1.png"/>') }],
    })

    const doc = await extractEpub(epub)

    expect(doc.hasText).toBe(false)
    expect(doc.warnings.join(' ')).toMatch(/image-only/)
  })
})
