export function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value
      .filter((tag): tag is string => typeof tag === 'string')
      .slice(0, 5)
  } catch {
    return []
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function safeJsonParse<T>(
  raw: string | null | undefined,
  fallback: T,
): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** SQLite `LIKE` pattern for a case-insensitive-ish substring match. */
export function likePattern(query: string): string {
  return `%${query.replace(/[%_\\]/g, (m) => `\\${m}`)}%`
}

export function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

export function isEpubZip(header: Uint8Array): boolean {
  // Local file header signature "PK\x03\x04"
  return (
    header[0] === 0x50 &&
    header[1] === 0x4b &&
    header[2] === 0x03 &&
    header[3] === 0x04
  )
}

export function isZip(header: Uint8Array): boolean {
  return header[0] === 0x50 && header[1] === 0x4b
}
