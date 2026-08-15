import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createServer } from '../src/index.js'
import type { Passage, SearchBackend } from '../src/index.js'

const passage = (id: string, text: string, extra: Partial<Passage> = {}): Passage => ({
  id,
  text,
  ...extra,
})

function fakeBackend(overrides: Partial<SearchBackend> = {}): SearchBackend {
  return {
    search: vi.fn(async () => [
      passage('p1', 'Refunds are processed within 30 days.', {
        source: 'Handbook',
        headingPath: ['Policies', 'Returns'],
        locator: { kind: 'text', line: 42 },
        score: 0.031,
      }),
      passage('p2', 'Shipping takes two weeks.', { source: 'Handbook' }),
    ]),
    get: vi.fn(async (id: string) =>
      id === 'p1' ? passage('p1', 'Refunds are processed within 30 days.') : null,
    ),
    describe: vi.fn(async () => ({
      collection: 'passages',
      passages: 120,
      model: 'Xenova/all-MiniLM-L6-v2',
      sources: ['Handbook', 'Terms'],
    })),
    ...overrides,
  }
}

/** Connect a real MCP client to the server over an in-memory transport. */
async function connect(backend: SearchBackend, options = {}) {
  const server = createServer(backend, options)
  const client = new Client({ name: 'test', version: '0.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return { client, server }
}

describe('createServer', () => {
  let backend: SearchBackend

  beforeEach(() => {
    backend = fakeBackend()
  })

  it('advertises exactly the three read-only tools', async () => {
    const { client } = await connect(backend)

    const { tools } = await client.listTools()

    expect(tools.map((t) => t.name).sort()).toEqual([
      'describe_corpus',
      'get_passage',
      'search_documents',
    ])
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true)
  })

  it('returns passages as both prose and structured content', async () => {
    const { client } = await connect(backend)

    const result = await client.callTool({
      name: 'search_documents',
      arguments: { query: 'refund policy' },
    })

    const text = (result.content as Array<{ text: string }>)[0]!.text
    expect(text).toContain('[1] Handbook › Policies › Returns')
    expect(text).toContain('Refunds are processed within 30 days.')
    expect(text).toContain('(id: p1)')

    expect((result.structuredContent as { passages: Passage[] }).passages).toHaveLength(2)
  })

  it('passes the default limit through to the backend', async () => {
    const { client } = await connect(backend, { defaultLimit: 5 })

    await client.callTool({ name: 'search_documents', arguments: { query: 'x' } })

    expect(backend.search).toHaveBeenCalledWith('x', 5)
  })

  it('caps an oversized limit rather than trusting the caller', async () => {
    const { client } = await connect(backend, { maxLimit: 10 })

    // The schema rejects anything above maxLimit outright.
    const result = await client.callTool({
      name: 'search_documents',
      arguments: { query: 'x', limit: 500 },
    })

    expect(result.isError).toBe(true)
    expect(backend.search).not.toHaveBeenCalled()
  })

  it('honours a limit within range', async () => {
    const { client } = await connect(backend)

    await client.callTool({ name: 'search_documents', arguments: { query: 'x', limit: 3 } })

    expect(backend.search).toHaveBeenCalledWith('x', 3)
  })

  it('rejects an empty query', async () => {
    const { client } = await connect(backend)

    const result = await client.callTool({
      name: 'search_documents',
      arguments: { query: '' },
    })

    expect(result.isError).toBe(true)
  })

  it('says so plainly when nothing matches', async () => {
    const { client } = await connect(fakeBackend({ search: vi.fn(async () => []) }))

    const result = await client.callTool({
      name: 'search_documents',
      arguments: { query: 'nothing' },
    })

    expect((result.content as Array<{ text: string }>)[0]!.text).toContain('No passages matched')
  })

  it('labels a passage with no source rather than dropping the citation line', async () => {
    const { client } = await connect(
      fakeBackend({ search: vi.fn(async () => [passage('p9', 'Orphan text.')]) }),
    )

    const result = await client.callTool({
      name: 'search_documents',
      arguments: { query: 'x' },
    })

    expect((result.content as Array<{ text: string }>)[0]!.text).toContain('[1] Untitled')
  })

  it('fetches a passage by id', async () => {
    const { client } = await connect(backend)

    const result = await client.callTool({ name: 'get_passage', arguments: { id: 'p1' } })

    expect((result.structuredContent as { passage: Passage }).passage.id).toBe('p1')
    expect(result.isError).toBeFalsy()
  })

  it('flags a missing passage as an error instead of returning empty text', async () => {
    const { client } = await connect(backend)

    const result = await client.callTool({ name: 'get_passage', arguments: { id: 'nope' } })

    expect(result.isError).toBe(true)
    expect((result.content as Array<{ text: string }>)[0]!.text).toContain('No passage with id')
  })

  it('describes the corpus so an agent can tell whether to ask at all', async () => {
    const { client } = await connect(backend)

    const result = await client.callTool({ name: 'describe_corpus', arguments: {} })

    const text = (result.content as Array<{ text: string }>)[0]!.text
    expect(text).toContain('Passages: 120')
    expect(text).toContain('Embedding model: Xenova/all-MiniLM-L6-v2')
    expect(text).toContain('Handbook')
    expect(result.structuredContent).toMatchObject({ collection: 'passages', passages: 120 })
  })

  it('names the corpus in the search tool description', async () => {
    const { client } = await connect(backend, { corpusDescription: 'the Reko catalogue' })

    const { tools } = await client.listTools()
    const search = tools.find((t) => t.name === 'search_documents')!

    expect(search.description).toContain('the Reko catalogue')
  })

  it('surfaces a backend failure as a tool error, not a crash', async () => {
    const { client } = await connect(
      fakeBackend({
        search: vi.fn(async () => {
          throw new Error('index is corrupt')
        }),
      }),
    )

    const result = await client.callTool({
      name: 'search_documents',
      arguments: { query: 'x' },
    })

    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('index is corrupt')
  })
})
