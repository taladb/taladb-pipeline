import { describe, expect, it } from 'vitest'

import { chunkBlocks, extractMarkdown } from '../src/index.js'
import type { Block } from '../src/index.js'

const block = (text: string, order: number, extra: Partial<Block> = {}): Block => ({
  kind: 'paragraph',
  text,
  order,
  headingPath: [],
  locator: { kind: 'text', blockIndex: order, line: order + 1, charOffset: 0 },
  ...extra,
})

describe('chunkBlocks', () => {
  it('groups blocks up to the target size', () => {
    const blocks = [block('a'.repeat(500), 0), block('b'.repeat(500), 1), block('c'.repeat(500), 2)]

    const chunks = chunkBlocks(blocks, { targetChars: 1200, overlapChars: 0 })

    expect(chunks).toHaveLength(2)
    expect(chunks[0]!.blockRange).toEqual([0, 1])
    expect(chunks[1]!.blockRange).toEqual([2, 2])
  })

  it('keeps a block that fits whole, rather than filling the target exactly', () => {
    const chunks = chunkBlocks([block('short', 0), block('x'.repeat(500), 1)], {
      targetChars: 600,
      overlapChars: 0,
    })

    // 5 + 500 exceeds nothing, but adding both would not; the point is that the
    // 500-character block is never sliced to top up the first chunk.
    expect(chunks.map((c) => c.body)).toEqual(['short\n\n' + 'x'.repeat(500)])
  })

  it('starts a new chunk at a heading', () => {
    const blocks = [
      block('Intro text.', 0),
      block('Chapter Two', 1, { kind: 'heading', level: 1 }),
      block('More text.', 2),
    ]

    const chunks = chunkBlocks(blocks, { targetChars: 5000 })

    expect(chunks).toHaveLength(2)
    expect(chunks[0]!.body).toBe('Intro text.')
    expect(chunks[1]!.body).toBe('Chapter Two\n\nMore text.')
  })

  it('keeps whole blocks as overlap so locators stay exact', () => {
    const blocks = [block('a'.repeat(300), 0), block('b'.repeat(300), 1), block('c'.repeat(300), 2)]

    const chunks = chunkBlocks(blocks, { targetChars: 650, overlapChars: 350 })

    // Second chunk repeats block 1 as context, and its locator points at block 1.
    expect(chunks[1]!.blockRange[0]).toBe(1)
    expect(chunks[1]!.body.startsWith('b'.repeat(300))).toBe(true)
  })

  it('never carries the entire previous chunk forward', () => {
    const blocks = [block('a'.repeat(50), 0), block('b'.repeat(50), 1)]

    const chunks = chunkBlocks(blocks, { targetChars: 60, overlapChars: 10_000 })

    expect(chunks.every((c) => c.body.length > 0)).toBe(true)
    expect(chunks.length).toBeLessThan(5) // terminates rather than looping
  })

  it('prepends the heading path to the indexed text but not the body', () => {
    const blocks = [block('Enterprise pricing starts at 100.', 0, { headingPath: ['Guide', 'Pricing'] })]

    const [chunk] = chunkBlocks(blocks)

    expect(chunk!.text).toBe('Guide › Pricing\n\nEnterprise pricing starts at 100.')
    expect(chunk!.body).toBe('Enterprise pricing starts at 100.')
    expect(chunk!.headingPath).toEqual(['Guide', 'Pricing'])
  })

  it('omits the heading prefix when asked', () => {
    const blocks = [block('Text.', 0, { headingPath: ['A'] })]

    expect(chunkBlocks(blocks, { includeHeadingPath: false })[0]!.text).toBe('Text.')
  })

  it('splits an oversized block on sentence boundaries', () => {
    const sentence = 'This is a sentence that runs on for a while. '
    const blocks = [block(sentence.repeat(40).trim(), 0)]

    const chunks = chunkBlocks(blocks, { targetChars: 300 })

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.body.length <= 300)).toBe(true)
    // Every piece keeps the source block's locator, so citations still resolve.
    expect(chunks.every((c) => c.blockRange[0] === 0)).toBe(true)
  })

  it('breaks a single sentence longer than the target', () => {
    const chunks = chunkBlocks([block('x'.repeat(1000), 0)], { targetChars: 200 })

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.body.length <= 200)).toBe(true)
  })

  it('carries the first block locator onto the chunk', () => {
    const chunks = chunkBlocks([block('One.', 0), block('Two.', 1)], { targetChars: 5000 })

    expect(chunks[0]!.locator).toEqual({
      kind: 'text',
      blockIndex: 0,
      line: 1,
      charOffset: 0,
    })
  })

  it('returns nothing for no blocks', () => {
    expect(chunkBlocks([])).toEqual([])
  })

  it('works end to end from markdown', () => {
    const doc = extractMarkdown(
      ['# Handbook', '', '## Refunds', '', 'Ask within 30 days.', '', '## Shipping', '', 'Two weeks.'].join(
        '\n',
      ),
    )

    const chunks = chunkBlocks(doc.blocks, { targetChars: 5000 })

    expect(chunks.map((c) => c.text)).toEqual([
      'Handbook',
      'Handbook\n\nRefunds\n\nAsk within 30 days.',
      'Handbook\n\nShipping\n\nTwo weeks.',
    ])
  })
})
