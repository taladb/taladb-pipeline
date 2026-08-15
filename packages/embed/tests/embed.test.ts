import { describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_MODEL,
  DimensionMismatchError,
  MODEL_DIMENSIONS,
  assertDimensions,
  localEmbedder,
  remoteEmbedder,
  vectorIndexOptions,
} from '../src/index.js'

const vector = (width: number, seed = 0) =>
  Array.from({ length: width }, (_, i) => (i + seed) / width)

const okResponse = (vectors: number[][]) =>
  new Response(JSON.stringify({ data: vectors.map((embedding) => ({ embedding })) }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

describe('vectorIndexOptions', () => {
  it('carries the provider width so an index cannot be created at the wrong size', () => {
    const provider = remoteEmbedder({ url: 'https://api.test/e', dimensions: 768 })
    expect(vectorIndexOptions(provider)).toEqual({ dimensions: 768 })
  })
})

describe('assertDimensions', () => {
  it('passes when the widths agree', () => {
    const provider = remoteEmbedder({ url: 'https://api.test/e', dimensions: 384 })
    expect(() => assertDimensions(provider, 384)).not.toThrow()
  })

  it('throws with both widths named when they disagree', () => {
    const provider = remoteEmbedder({ url: 'https://api.test/e', dimensions: 384 })
    expect(() => assertDimensions(provider, 768)).toThrow(DimensionMismatchError)
    expect(() => assertDimensions(provider, 768)).toThrow(/384-dimension vector, expected 768/)
  })
})

describe('remoteEmbedder', () => {
  it('embeds a single string', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse([vector(384)]))
    const provider = remoteEmbedder({ url: 'https://api.test/e', dimensions: 384, fetch })

    const result = await provider.embed('hello')

    expect(result).toHaveLength(384)
    expect(fetch).toHaveBeenCalledOnce()
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ input: ['hello'] })
  })

  it('splits embedMany into batches of batchSize', async () => {
    const fetch = vi
      .fn()
      .mockImplementation((_url, init) =>
        Promise.resolve(
          okResponse(JSON.parse(init.body).input.map((_: string, i: number) => vector(384, i))),
        ),
      )
    const provider = remoteEmbedder({
      url: 'https://api.test/e',
      dimensions: 384,
      batchSize: 2,
      fetch,
    })

    const result = await provider.embedMany(['a', 'b', 'c', 'd', 'e'])

    expect(result).toHaveLength(5)
    expect(fetch).toHaveBeenCalledTimes(3) // 2 + 2 + 1
  })

  it('sends headers and model when configured', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse([vector(384)]))
    const provider = remoteEmbedder({
      url: 'https://api.test/e',
      dimensions: 384,
      headers: { Authorization: 'Bearer k' },
      model: 'text-embedding-3-small',
      fetch,
    })

    await provider.embed('hello')

    const [, init] = fetch.mock.calls[0]
    expect(init.headers).toMatchObject({ Authorization: 'Bearer k' })
    expect(JSON.parse(init.body).model).toBe('text-embedding-3-small')
  })

  it('rejects a response whose width disagrees with the configured dimensions', async () => {
    const fetch = vi.fn().mockResolvedValue(okResponse([vector(768)]))
    const provider = remoteEmbedder({ url: 'https://api.test/e', dimensions: 384, fetch })

    await expect(provider.embed('hello')).rejects.toThrow(DimensionMismatchError)
  })

  it('surfaces a non-2xx response with status and body', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('rate limited', { status: 429 }))
    const provider = remoteEmbedder({ url: 'https://api.test/e', dimensions: 384, fetch })

    await expect(provider.embed('hello')).rejects.toThrow(/429.*rate limited/s)
  })

  it('supports a non-OpenAI response shape via parseResponse', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ vectors: [vector(384)] }), { status: 200 }),
      )
    const provider = remoteEmbedder({
      url: 'https://api.test/e',
      dimensions: 384,
      parseResponse: (body) => body.vectors,
      fetch,
    })

    await expect(provider.embed('hello')).resolves.toHaveLength(384)
  })

  it('defaults its id to the endpoint host', () => {
    const provider = remoteEmbedder({ url: 'https://api.test/v1/e', dimensions: 384 })
    expect(provider.id).toBe('api.test')
  })

  it('returns an empty array for no input without calling fetch', async () => {
    const fetch = vi.fn()
    const provider = remoteEmbedder({ url: 'https://api.test/e', dimensions: 384, fetch })

    await expect(provider.embedMany([])).resolves.toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('localEmbedder', () => {
  it('infers dimensions from the model registry', () => {
    const provider = localEmbedder()
    expect(provider.id).toBe(DEFAULT_MODEL)
    expect(provider.dimensions).toBe(MODEL_DIMENSIONS[DEFAULT_MODEL])
  })

  it('infers dimensions for a 768-wide model', () => {
    expect(localEmbedder({ model: 'Xenova/bge-base-en-v1.5' }).dimensions).toBe(768)
  })

  it('accepts an unknown model when dimensions are given', () => {
    expect(localEmbedder({ model: 'acme/custom', dimensions: 1024 }).dimensions).toBe(1024)
  })

  it('refuses an unknown model with no dimensions, and names the known ones', () => {
    expect(() => localEmbedder({ model: 'acme/custom' })).toThrow(/Unknown embedding model/)
    expect(() => localEmbedder({ model: 'acme/custom' })).toThrow(/Xenova\/all-MiniLM-L6-v2/)
  })

  it('does not load the model at construction', () => {
    expect(() => localEmbedder()).not.toThrow()
  })
})
