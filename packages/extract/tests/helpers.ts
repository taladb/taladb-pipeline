import { zipSync, strToU8 } from 'fflate'

import { resolveHref } from '../src/epub/package.js'

export interface EpubChapter {
  href: string
  html: string
}

export interface BuildEpubOptions {
  title?: string
  creator?: string
  language?: string
  identifier?: string
  chapters: EpubChapter[]
  /** Omit META-INF/container.xml. */
  noContainer?: boolean
  /** Add META-INF/encryption.xml to simulate a DRM-protected book. */
  encrypted?: boolean
  /** List a spine entry in the manifest without adding the file. */
  missingChapter?: string
  /** Directory holding the package document. Default `OEBPS`. */
  baseDir?: string
}

/** Build a minimal but structurally valid EPUB in memory. */
export function buildEpub(options: BuildEpubOptions): Uint8Array {
  const {
    title = 'Test Book',
    creator = 'A. Author',
    language = 'en',
    identifier = 'urn:uuid:test',
    chapters,
    noContainer = false,
    encrypted = false,
    missingChapter,
    baseDir = 'OEBPS',
  } = options

  const files: Record<string, Uint8Array> = {}
  const prefix = baseDir ? `${baseDir}/` : ''

  files['mimetype'] = strToU8('application/epub+zip')

  if (!noContainer) {
    files['META-INF/container.xml'] = strToU8(
      `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${prefix}content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    )
  }

  if (encrypted) {
    files['META-INF/encryption.xml'] = strToU8('<encryption/>')
  }

  const manifestItems = chapters
    .map(
      (chapter, i) =>
        `<item id="c${i}" href="${chapter.href}" media-type="application/xhtml+xml"/>`,
    )
    .concat(
      missingChapter
        ? [`<item id="missing" href="${missingChapter}" media-type="application/xhtml+xml"/>`]
        : [],
    )
    .join('\n    ')

  const spineItems = chapters
    .map((_, i) => `<itemref idref="c${i}"/>`)
    .concat(missingChapter ? ['<itemref idref="missing"/>'] : [])
    .join('\n    ')

  files[`${prefix}content.opf`] = strToU8(
    `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${creator}</dc:creator>
    <dc:language>${language}</dc:language>
    <dc:identifier id="uid">${identifier}</dc:identifier>
  </metadata>
  <manifest>
    ${manifestItems}
  </manifest>
  <spine>
    ${spineItems}
  </spine>
</package>`,
  )

  // Files land at the resolved, decoded path — the manifest keeps the raw href,
  // exactly as a real EPUB does with relative and percent-encoded references.
  for (const chapter of chapters) {
    files[resolveHref(baseDir, chapter.href)] = strToU8(chapter.html)
  }

  return zipSync(files)
}

/** Wrap body markup in a minimal XHTML document. */
export function xhtml(body: string, title = 'Chapter'): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${title}</title><style>p { color: red }</style></head>
<body>
${body}
</body>
</html>`
}
