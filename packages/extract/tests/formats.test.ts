import { describe, expect, it } from 'vitest'

import { extractHtml, extractMarkdown, extractText } from '../src/index.js'

describe('extractText', () => {
  it('splits on blank lines and joins wrapped lines', () => {
    const doc = extractText('First para\nwrapped here.\n\nSecond para.')

    expect(doc.format).toBe('text')
    expect(doc.blocks.map((b) => b.text)).toEqual(['First para wrapped here.', 'Second para.'])
    expect(doc.blocks.every((b) => b.kind === 'paragraph')).toBe(true)
  })

  it('locates blocks by line and character offset', () => {
    const doc = extractText('One.\n\nTwo.')

    expect(doc.blocks[0]!.locator).toEqual({
      kind: 'text',
      blockIndex: 0,
      line: 1,
      charOffset: 0,
    })
    expect(doc.blocks[1]!.locator).toMatchObject({ line: 3, charOffset: 6 })
  })

  it('reports an empty file rather than returning silently', () => {
    const doc = extractText('   \n\n  ')

    expect(doc.hasText).toBe(false)
    expect(doc.warnings).toEqual(['The file contains no text.'])
  })
})

describe('extractMarkdown', () => {
  it('builds exact heading paths from heading levels', () => {
    const doc = extractMarkdown(
      ['# Guide', '', '## Setup', '', 'Install it.', '', '## Usage', '', 'Run it.'].join('\n'),
    )

    const byText = Object.fromEntries(doc.blocks.map((b) => [b.text, b.headingPath]))
    expect(byText['Setup']).toEqual(['Guide'])
    expect(byText['Install it.']).toEqual(['Guide', 'Setup'])
    expect(byText['Usage']).toEqual(['Guide'])
    expect(byText['Run it.']).toEqual(['Guide', 'Usage'])
  })

  it('records heading levels', () => {
    const doc = extractMarkdown('# One\n\n### Three')
    const headings = doc.blocks.filter((b) => b.kind === 'heading')

    expect(headings.map((h) => [h.text, h.level])).toEqual([
      ['One', 1],
      ['Three', 3],
    ])
  })

  it('strips inline markup that adds tokens but no signal', () => {
    const doc = extractMarkdown(
      'See **bold**, _italic_, `code`, [a link](https://x.test) and ![alt](img.png).',
    )

    expect(doc.blocks[0]!.text).toBe('See bold, italic, code, a link and alt.')
  })

  it('keeps inline markup when asked', () => {
    const doc = extractMarkdown('Some **bold** text.', { stripInline: false })
    expect(doc.blocks[0]!.text).toBe('Some **bold** text.')
  })

  it('captures fenced code verbatim', () => {
    const doc = extractMarkdown('```ts\nconst a = **1**\n\nconst b = 2\n```')
    const code = doc.blocks.find((b) => b.kind === 'code')!

    expect(code.text).toBe('const a = **1**\n\nconst b = 2')
  })

  it('warns about an unclosed code fence', () => {
    const doc = extractMarkdown('```\nnever closed')
    expect(doc.warnings.join(' ')).toMatch(/Unclosed code fence/)
  })

  it('classifies lists, quotes, and table rows', () => {
    const doc = extractMarkdown(
      ['- First', '- Second', '', '> Quoted', '', '| a | b |', '| --- | --- |', '| 1 | 2 |'].join(
        '\n',
      ),
    )

    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ['listitem', 'First'],
      ['listitem', 'Second'],
      ['quote', 'Quoted'],
      ['tablecell', 'a | b'],
      ['tablecell', '1 | 2'],
    ])
  })

  it('supports setext headings', () => {
    const doc = extractMarkdown('Title\n=====\n\nBody.')
    expect(doc.blocks[0]).toMatchObject({ kind: 'heading', text: 'Title', level: 1 })
  })

  it('ignores horizontal rules', () => {
    const doc = extractMarkdown('One.\n\n---\n\nTwo.')
    expect(doc.blocks.map((b) => b.text)).toEqual(['One.', 'Two.'])
  })

  it('takes its title from front matter, and skips the front matter itself', () => {
    const doc = extractMarkdown('---\ntitle: From Matter\nauthor: Someone\n---\n\nBody text.')

    expect(doc.metadata.title).toBe('From Matter')
    expect(doc.blocks.map((b) => b.text)).toEqual(['Body text.'])
  })

  it('falls back to the first h1 for a title', () => {
    expect(extractMarkdown('# The Title\n\nBody.').metadata.title).toBe('The Title')
  })

  it('offsets line numbers past the front matter', () => {
    const doc = extractMarkdown('---\ntitle: T\n---\nBody.')
    expect(doc.blocks[0]!.locator).toMatchObject({ kind: 'text', line: 4 })
  })
})

describe('extractHtml', () => {
  it('reuses the EPUB block parser and its heading paths', () => {
    const doc = extractHtml(
      '<html><head><title>Doc</title></head><body><h1>Top</h1><p>Body.</p></body></html>',
    )

    expect(doc.format).toBe('html')
    expect(doc.metadata.title).toBe('Doc')
    expect(doc.blocks.map((b) => [b.kind, b.text])).toEqual([
      ['heading', 'Top'],
      ['paragraph', 'Body.'],
    ])
    expect(doc.blocks[1]!.headingPath).toEqual(['Top'])
  })

  it('uses a dom locator with an element path', () => {
    const doc = extractHtml('<body><p>One.</p><div><p>Two.</p></div></body>')

    expect(doc.blocks[0]!.locator).toEqual({ kind: 'dom', blockIndex: 0, elementPath: [0] })
    expect(doc.blocks[1]!.locator).toMatchObject({ elementPath: [1, 0] })
  })

  it('reports a document with no extractable text', () => {
    const doc = extractHtml('<body><script>var a = 1</script></body>')

    expect(doc.hasText).toBe(false)
    expect(doc.warnings.join(' ')).toMatch(/script-rendered/)
  })
})
