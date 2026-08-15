import { unzipSync } from 'fflate'

import { ExtractionError, type Block, type ExtractedDocument } from '../types.js'
import { parseBlocks } from './blocks.js'
import { findPackagePath, parsePackage } from './package.js'

const decoder = new TextDecoder('utf-8')

function toUint8(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data)
}

/**
 * Extract an EPUB into ordered blocks with locators.
 *
 * Throws `ExtractionError` only when the file is not a readable EPUB at all.
 * Everything survivable — an unreadable chapter, a missing spine entry,
 * encryption — is reported in `warnings` with whatever text was recoverable,
 * because silently returning fewer blocks is indistinguishable from a short book.
 *
 * ```ts
 * const doc = await extractEpub(bytes)
 * if (!doc.hasText) console.warn(doc.warnings)
 * ```
 */
export async function extractEpub(
  data: Uint8Array | ArrayBuffer,
): Promise<ExtractedDocument> {
  const warnings: string[] = []

  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(toUint8(data))
  } catch (cause) {
    throw new ExtractionError(
      `Not a readable ZIP archive, so not an EPUB: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    )
  }

  const read = (path: string): string | undefined => {
    const bytes = files[path]
    return bytes ? decoder.decode(bytes) : undefined
  }

  if (files['META-INF/encryption.xml']) {
    warnings.push(
      'META-INF/encryption.xml is present — this EPUB is encrypted or DRM-protected. ' +
        'Extracted text is likely to be empty or unreadable.',
    )
  }

  const containerXml = read('META-INF/container.xml')
  if (!containerXml) {
    throw new ExtractionError(
      'No META-INF/container.xml in the archive; this is not a readable EPUB.',
    )
  }

  const opfPath = findPackagePath(containerXml)
  const opfXml = read(opfPath)
  if (!opfXml) {
    throw new ExtractionError(
      `container.xml points at "${opfPath}", which is not in the archive.`,
    )
  }

  const { metadata, spine } = parsePackage(opfXml, opfPath)
  if (spine.length === 0) {
    warnings.push('The spine is empty — the package document lists no readable documents.')
  }

  const blocks: Block[] = []
  const headingStack: string[] = []

  for (const [spineIndex, entry] of spine.entries()) {
    const html = read(entry.href)
    if (html === undefined) {
      warnings.push(`Spine entry "${entry.href}" is listed in the manifest but missing.`)
      continue
    }

    try {
      blocks.push(
        ...parseBlocks(html, {
          startOrder: blocks.length,
          headingStack,
          makeLocator: (blockIndex, elementPath) => ({
            kind: 'epub',
            href: entry.href,
            spineIndex,
            blockIndex,
            elementPath,
          }),
        }),
      )
    } catch (cause) {
      warnings.push(
        `Failed to parse "${entry.href}": ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      )
    }
  }

  if (blocks.length === 0 && spine.length > 0) {
    warnings.push(
      `Parsed ${spine.length} document(s) but found no text. The EPUB may be ` +
        'image-only (a scanned or comic book), or encrypted.',
    )
  }

  return {
    format: 'epub',
    metadata,
    blocks,
    warnings,
    hasText: blocks.length > 0,
  }
}
