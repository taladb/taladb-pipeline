import { describe, expect, it, vi } from 'vitest'

import { taladbBackend, type HybridCollection } from '../src/index.js'

const embedder = {
  id: 'Xenova/all-MiniLM-L6-v2',
  dimensions: 384,
  embed: vi.fn(async () => new Array(384).fill(0.1)),
  embedMany: vi.fn(async (texts: string[]) => texts.map(() => new Array(384).fill(0.1))),
}

function fakeCollection(overrides: Partial<HybridCollection> = {}): HybridCollection {
  return {
    hybridSearch: vi.fn(async () => [
      {
        document: {
          _id: 'abc',
          text: 'Refunds within 30 days.',
          source: 'Handbook',
          headingPath: ['Policies'],
          locator: { kind: 'text', line: 12 },
          embedding: [0.1, 0.2],
        },
        score: 0.032,
        textRank: 0,
        vectorRank: 2,
      },
    ]),
    findOne: vi.fn(async () => ({ _id: 'abc', text: 'Refunds within 30 days.' })),
    find: vi.fn(async () => [{ source: 'Handbook' }, { source: 'Terms' }, { source: 'Handbook' }]),
    ...overrides,
  }
}

describe('taladbBackend', () => {
  it('embeds the query and runs hybrid search on the configured fields', async () => {
    const collection = fakeCollection()
    const backend = taladbBackend({ collection, embedder, textField: 'body', vectorField: 'vec' })

    await backend.search('how do refunds work', 5)

    expect(embedder.embed).toHaveBeenCalledWith('how do refunds work')
    expect(collection.hybridSearch).toHaveBeenCalledWith(
      { textField: 'body', text: 'how do refunds work' },
      { vectorField: 'vec', vector: expect.any(Array) },
      5,
    )
  })

  it('maps a document to a passage and drops the vector', async () => {
    const backend = taladbBackend({ collection: fakeCollection(), embedder })

    const [passage] = await backend.search('refunds', 5)

    expect(passage).toEqual({
      id: 'abc',
      text: 'Refunds within 30 days.',
      source: 'Handbook',
      headingPath: ['Policies'],
      locator: { kind: 'text', line: 12 },
      score: 0.032,
    })
    expect(passage).not.toHaveProperty('embedding')
  })

  it('tolerates documents missing optional fields', async () => {
    const collection = fakeCollection({
      hybridSearch: vi.fn(async () => [
        { document: { _id: 'x', text: 'Bare.' }, score: 1, textRank: 0, vectorRank: null },
      ]),
    })

    const [passage] = await taladbBackend({ collection, embedder }).search('x', 1)

    expect(passage).toEqual({ id: 'x', text: 'Bare.', score: 1 })
  })

  it('fetches by id', async () => {
    const collection = fakeCollection()
    const backend = taladbBackend({ collection, embedder })

    const passage = await backend.get('abc')

    expect(collection.findOne).toHaveBeenCalledWith({ _id: 'abc' })
    expect(passage).toMatchObject({ id: 'abc', text: 'Refunds within 30 days.' })
  })

  it('returns null for an unknown id', async () => {
    const collection = fakeCollection({ findOne: vi.fn(async () => null) })

    expect(await taladbBackend({ collection, embedder }).get('nope')).toBeNull()
  })

  it('reports distinct sources and the model used to index them', async () => {
    const backend = taladbBackend({ collection: fakeCollection(), embedder, name: 'books' })

    const info = await backend.describe()

    expect(info).toEqual({
      collection: 'books',
      model: 'Xenova/all-MiniLM-L6-v2',
      sources: ['Handbook', 'Terms'],
      passages: 3,
    })
  })

  it('prefers countDocuments when the collection provides it', async () => {
    const collection = fakeCollection({ countDocuments: vi.fn(async () => 4096) })

    expect((await taladbBackend({ collection, embedder }).describe()).passages).toBe(4096)
  })

  it('omits the count rather than failing when counting throws', async () => {
    const collection = fakeCollection({
      countDocuments: vi.fn(async () => {
        throw new Error('unsupported')
      }),
      find: vi.fn(async () => {
        throw new Error('unsupported')
      }),
    })

    const info = await taladbBackend({ collection, embedder }).describe()

    expect(info).toEqual({ collection: 'passages', model: 'Xenova/all-MiniLM-L6-v2' })
  })

  it('skips source collection when maxSources is zero', async () => {
    const collection = fakeCollection()

    const info = await taladbBackend({ collection, embedder, maxSources: 0 }).describe()

    expect(collection.find).not.toHaveBeenCalled()
    expect(info.sources).toBeUndefined()
  })
})
