/** One retrieved passage, with enough context to cite it. */
export interface Passage {
  id: string
  text: string
  /** Document the passage came from — a title or filename. */
  source?: string
  /** Enclosing headings, outermost first. */
  headingPath?: string[]
  /** Opaque locator carried through from `@taladb/extract`. */
  locator?: Record<string, unknown>
  /** Fused relevance, meaningful only for ordering within one result set. */
  score?: number
}

/**
 * What the agent is allowed to know about the corpus before querying it.
 *
 * A type alias rather than an interface so it satisfies the MCP SDK's
 * `structuredContent` index signature, which interfaces do not get implicitly.
 */
export type CorpusInfo = {
  collection: string
  /** Number of indexed passages, when the backend can count cheaply. */
  passages?: number
  /** Embedding model the corpus was indexed with. */
  model?: string
  /** Distinct document titles, capped by the backend. */
  sources?: string[]
}

/**
 * Where passages come from.
 *
 * The server talks to this rather than to a database directly, so a corpus can
 * live anywhere — and so the protocol layer is testable without one.
 */
export interface SearchBackend {
  search(query: string, limit: number): Promise<Passage[]>
  get(id: string): Promise<Passage | null>
  describe(): Promise<CorpusInfo>
  close?(): Promise<void>
}
