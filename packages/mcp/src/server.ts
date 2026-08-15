import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

import type { Passage, SearchBackend } from './types.js'

export interface ServerOptions {
  /** Server name reported in the MCP handshake. Default `taladb`. */
  name?: string
  version?: string
  /** Default passages returned by `search_documents`. Default 8. */
  defaultLimit?: number
  /** Hard ceiling on passages per call, so an agent cannot drain the corpus. */
  maxLimit?: number
  /** Describes the corpus in the tool description, e.g. "the O'Reilly catalogue". */
  corpusDescription?: string
}

const passageShape = {
  id: z.string(),
  text: z.string(),
  source: z.string().optional(),
  headingPath: z.array(z.string()).optional(),
  locator: z.record(z.unknown()).optional(),
  score: z.number().optional(),
}

/** Render a passage so a citation survives into the model's context. */
function formatPassage(passage: Passage, index: number): string {
  const trail = [passage.source, ...(passage.headingPath ?? [])].filter(Boolean)
  const heading = trail.length > 0 ? trail.join(' › ') : 'Untitled'
  return `[${index + 1}] ${heading}\n${passage.text}\n(id: ${passage.id})`
}

/**
 * Build an MCP server over a corpus.
 *
 * Read-only by design: an agent can search and fetch, never write. Indexing is a
 * separate, deliberate step, which keeps a compromised or confused agent from
 * poisoning the corpus it is reading from.
 */
export function createServer(backend: SearchBackend, options: ServerOptions = {}): McpServer {
  const {
    name = 'taladb',
    version = '0.1.0',
    defaultLimit = 8,
    maxLimit = 25,
    corpusDescription = 'the local document corpus',
  } = options

  const server = new McpServer({ name, version })

  server.registerTool(
    'search_documents',
    {
      title: 'Search documents',
      description:
        `Search ${corpusDescription} and return the most relevant passages. ` +
        'Combines keyword and semantic matching, so both exact identifiers and ' +
        'paraphrases work. Every passage includes its source and heading path, ' +
        'which should be used to cite it. Documents never leave this machine.',
      inputSchema: {
        query: z.string().min(1).describe('What to look for, in natural language or keywords'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(maxLimit)
          .optional()
          .describe(`Passages to return (default ${defaultLimit}, max ${maxLimit})`),
      },
      outputSchema: { passages: z.array(z.object(passageShape)) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, limit }) => {
      const passages = await backend.search(query, Math.min(limit ?? defaultLimit, maxLimit))

      return {
        content: [
          {
            type: 'text' as const,
            text:
              passages.length === 0
                ? `No passages matched "${query}".`
                : passages.map(formatPassage).join('\n\n'),
          },
        ],
        structuredContent: { passages },
      }
    },
  )

  server.registerTool(
    'get_passage',
    {
      title: 'Get passage',
      description:
        'Fetch one passage by the id returned from search_documents — use it to ' +
        'read a result in full before citing it.',
      inputSchema: { id: z.string().min(1).describe('Passage id from a search result') },
      outputSchema: { passage: z.object(passageShape).nullable() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const passage = await backend.get(id)

      return {
        content: [
          {
            type: 'text' as const,
            text: passage ? formatPassage(passage, 0) : `No passage with id "${id}".`,
          },
        ],
        structuredContent: { passage },
        ...(passage ? {} : { isError: true }),
      }
    },
  )

  server.registerTool(
    'describe_corpus',
    {
      title: 'Describe corpus',
      description:
        'Report what is indexed — how many passages, which documents, and which ' +
        'embedding model. Call this first to find out whether this corpus can ' +
        'answer the question at all.',
      inputSchema: {},
      outputSchema: {
        collection: z.string(),
        passages: z.number().optional(),
        model: z.string().optional(),
        sources: z.array(z.string()).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const info = await backend.describe()
      const lines = [
        `Collection: ${info.collection}`,
        info.passages !== undefined ? `Passages: ${info.passages}` : undefined,
        info.model ? `Embedding model: ${info.model}` : undefined,
        info.sources?.length ? `Documents:\n  ${info.sources.join('\n  ')}` : undefined,
      ].filter(Boolean) as string[]

      return {
        content: [{ type: 'text' as const, text: lines.join('\n') }],
        structuredContent: info,
      }
    },
  )

  return server
}
