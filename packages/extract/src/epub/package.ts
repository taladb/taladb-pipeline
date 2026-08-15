import { Parser } from 'htmlparser2'

import { ExtractionError, type DocumentMetadata } from '../types.js'

export interface SpineEntry {
  id: string
  href: string
  mediaType: string
}

export interface PackageDocument {
  metadata: DocumentMetadata
  spine: SpineEntry[]
}

/** Local name of an element, without namespace prefix, lowercased. */
function localName(name: string): string {
  const colon = name.indexOf(':')
  return (colon === -1 ? name : name.slice(colon + 1)).toLowerCase()
}

/**
 * Resolve an href against the directory holding the package document.
 * EPUB hrefs are relative and may be percent-encoded; zip entry names are not.
 */
export function resolveHref(baseDir: string, href: string): string {
  const clean = href.split('#')[0]!.split('?')[0]!
  let decoded = clean
  try {
    decoded = decodeURIComponent(clean)
  } catch {
    // Malformed escape — fall back to the raw value rather than failing.
  }

  const segments = baseDir ? baseDir.split('/').filter(Boolean) : []
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') segments.pop()
    else segments.push(segment)
  }
  return segments.join('/')
}

/** Directory portion of a path, without trailing slash. */
export function dirname(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '' : path.slice(0, index)
}

/** Read `META-INF/container.xml` and return the path to the package document. */
export function findPackagePath(containerXml: string): string {
  let fullPath: string | undefined

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (localName(name) === 'rootfile' && !fullPath && attribs['full-path']) {
          fullPath = attribs['full-path']
        }
      },
    },
    { xmlMode: true },
  )
  parser.write(containerXml)
  parser.end()

  if (!fullPath) {
    throw new ExtractionError(
      'META-INF/container.xml has no <rootfile full-path="…">; this is not a readable EPUB.',
    )
  }
  return resolveHref('', fullPath)
}

const XHTML_TYPES = new Set([
  'application/xhtml+xml',
  'text/html',
  'application/x-dtbook+xml',
])

/**
 * Parse the package document: metadata, and the spine resolved to zip paths in
 * reading order. Non-document spine entries (images, audio) are dropped.
 */
export function parsePackage(opfXml: string, opfPath: string): PackageDocument {
  const baseDir = dirname(opfPath)

  const manifest = new Map<string, { href: string; mediaType: string }>()
  const spineRefs: string[] = []
  const metadata: DocumentMetadata = {}

  let inMetadata = false
  let capture: keyof DocumentMetadata | undefined
  let buffer = ''

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const tag = localName(name)

        if (tag === 'metadata') inMetadata = true

        if (inMetadata) {
          if (tag === 'title' && metadata.title === undefined) capture = 'title'
          else if (tag === 'creator' && metadata.creator === undefined) capture = 'creator'
          else if (tag === 'language' && metadata.language === undefined) capture = 'language'
          else if (tag === 'identifier' && metadata.identifier === undefined)
            capture = 'identifier'
          if (capture) buffer = ''
        }

        if (tag === 'item' && attribs.id && attribs.href) {
          manifest.set(attribs.id, {
            href: attribs.href,
            mediaType: (attribs['media-type'] ?? '').toLowerCase(),
          })
        }

        if (tag === 'itemref' && attribs.idref) spineRefs.push(attribs.idref)
      },

      ontext(text) {
        if (capture) buffer += text
      },

      onclosetag(name) {
        const tag = localName(name)
        if (capture) {
          const value = buffer.trim()
          if (value) metadata[capture] = value
          capture = undefined
          buffer = ''
        }
        if (tag === 'metadata') inMetadata = false
      },
    },
    { xmlMode: true },
  )
  parser.write(opfXml)
  parser.end()

  const spine: SpineEntry[] = []
  for (const idref of spineRefs) {
    const item = manifest.get(idref)
    if (!item) continue
    if (item.mediaType && !XHTML_TYPES.has(item.mediaType)) continue
    spine.push({
      id: idref,
      href: resolveHref(baseDir, item.href),
      mediaType: item.mediaType,
    })
  }

  return { metadata, spine }
}
