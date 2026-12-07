import ePub from '@silkflow/epubjs'

/** Minimal surface of the vendored epub.js `Book` we rely on for import. */
interface EpubBookLike {
  loaded: {
    metadata: Promise<{ title?: string; creator?: string | null }>
  }
  coverUrl(): Promise<string | null>
  destroy(): void
}

export interface EpubMetadataResult {
  title: string
  author: string | null
  cover: Blob | null
  coverType: string | null
}

export function isEpubFile(file: File): boolean {
  return /\.epub$/i.test(file.name) || file.type === 'application/epub+zip'
}

/**
 * Reads title/creator/cover in the browser so the upload form is prefilled and
 * the cover can be stored as its own object instead of a base64 payload.
 */
export async function readEpubMetadata(
  file: File,
): Promise<EpubMetadataResult> {
  const buffer = await file.arrayBuffer()
  const factory = ePub as unknown as (input: ArrayBuffer) => EpubBookLike
  const book = factory(buffer)

  try {
    const metadata = await book.loaded.metadata
    let cover: Blob | null = null
    let coverType: string | null = null

    try {
      const url = await book.coverUrl()
      if (url) {
        const response = await fetch(url)
        if (response.ok) {
          cover = await response.blob()
          coverType = cover.type || 'image/jpeg'
        }
        if (url.startsWith('blob:')) URL.revokeObjectURL(url)
      }
    } catch {
      cover = null
    }

    return {
      title: metadata.title?.trim() || file.name.replace(/\.epub$/i, ''),
      author: metadata.creator?.trim() || null,
      cover,
      coverType,
    }
  } finally {
    book.destroy()
  }
}

export function coverExtension(type: string | null): string {
  switch (type) {
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
    default:
      return 'jpg'
  }
}
