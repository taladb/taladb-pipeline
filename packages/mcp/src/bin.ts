#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

import { taladbBackend, type HybridCollection } from './backend.js'
import { resolveConfig } from './config.js'
import { createServer } from './server.js'

/**
 * stdout is the MCP transport. Anything written there that is not a protocol
 * message corrupts the session, so every diagnostic goes to stderr.
 */
function log(message: string): void {
  process.stderr.write(`[taladb-mcp] ${message}\n`)
}

async function main(): Promise<void> {
  const config = resolveConfig()

  // Imported here rather than at module scope so the library entry point stays
  // usable without `taladb` installed — only the binary requires it.
  let openDB: (path: string) => Promise<{
    collection(name: string): HybridCollection
    close?(): Promise<void>
  }>
  try {
    ;({ openDB } = (await import('taladb')) as never)
  } catch (cause) {
    log(
      'could not load "taladb". Install it alongside @taladb/mcp: npm install taladb\n' +
        `  underlying error: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
    process.exit(1)
  }

  const db = await openDB(config.databasePath)
  const backend = taladbBackend({
    collection: db.collection(config.collection),
    embedder: config.embedder,
    name: config.collection,
    textField: config.textField,
    vectorField: config.vectorField,
    sourceField: config.sourceField,
  })

  const server = createServer(backend, {
    defaultLimit: config.defaultLimit,
    maxLimit: config.maxLimit,
    ...(config.corpusDescription ? { corpusDescription: config.corpusDescription } : {}),
  })

  const shutdown = async () => {
    await server.close().catch(() => {})
    await db.close?.().catch(() => {})
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  await server.connect(new StdioServerTransport())
  log(`serving "${config.collection}" from ${config.databasePath} (${config.embedder.id})`)
}

main().catch((error: unknown) => {
  log(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
