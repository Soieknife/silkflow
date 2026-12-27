/**
 * 仿生阅读 (bionic reading) helpers.
 *
 * Bolds the leading part of each word so the eye can anchor on it. Works for
 * both Latin words (first ~half of the letters) and CJK runs (the first
 * character of every small group).
 */

export interface BionicSegment {
  text: string
  bold: boolean
}

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u
const WORD_RE = /[A-Za-z0-9\u00c0-\u024f]+/gu
const TOKEN_RE =
  /[A-Za-z0-9\u00c0-\u024f]+|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+|\s+|[^\s]+/gu

/** Length of a word's emphasised prefix: about half, at least one letter. */
export function bionicPrefixLength(word: string): number {
  const chars = Array.from(word)
  if (chars.length <= 1) return chars.length
  return Math.max(1, Math.ceil(chars.length * 0.45))
}

/** How many leading CJK characters of a run are emphasised, per group. */
const CJK_GROUP_SIZE = 3

function latinSegments(word: string): BionicSegment[] {
  const chars = Array.from(word)
  const cut = bionicPrefixLength(word)
  return [
    { text: chars.slice(0, cut).join(''), bold: true },
    { text: chars.slice(cut).join(''), bold: false },
  ].filter((segment) => segment.text.length > 0)
}

function cjkSegments(run: string): BionicSegment[] {
  const chars = Array.from(run)
  const out: BionicSegment[] = []
  for (let i = 0; i < chars.length; i += CJK_GROUP_SIZE) {
    const group = chars.slice(i, i + CJK_GROUP_SIZE)
    out.push({ text: group[0]!, bold: true })
    if (group.length > 1)
      out.push({ text: group.slice(1).join(''), bold: false })
  }
  return out
}

/**
 * Splits a text node's content into plain/bold segments.
 * Always returns segments whose concatenated text equals the input.
 */
export function bionicSegments(text: string): BionicSegment[] {
  if (!text) return []
  const out: BionicSegment[] = []
  for (const token of text.match(TOKEN_RE) ?? []) {
    if (CJK_RE.test(token)) {
      out.push(...cjkSegments(token))
    } else if (WORD_RE.test(token)) {
      WORD_RE.lastIndex = 0
      out.push(...latinSegments(token))
    } else {
      out.push({ text: token, bold: false })
    }
    WORD_RE.lastIndex = 0
  }
  return out
}

export const BIONIC_CLASS = 'silkflow-bionic'

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEXTAREA',
  'CODE',
  'PRE',
  'KBD',
  'SAMP',
])

const SHOW_TEXT = 4

/** Wraps the leading part of every word in `<b class="silkflow-bionic">`. */
export function applyBionicToDocument(doc: Document): void {
  const root = doc.body ?? doc.documentElement
  if (!root || !doc.createTreeWalker) return
  const walker = doc.createTreeWalker(root, SHOW_TEXT)
  const nodes: Text[] = []
  let current: Node | null = walker.currentNode
  while (current) {
    if (current.nodeType === 3) {
      const text = current as Text
      const parent = text.parentElement
      if (
        parent &&
        !SKIP_TAGS.has(parent.tagName) &&
        !parent.closest(`.${BIONIC_CLASS}`) &&
        /[\p{L}\p{N}]/u.test(text.data)
      ) {
        nodes.push(text)
      }
    }
    current = walker.nextNode()
  }

  for (const node of nodes) {
    const segments = bionicSegments(node.data)
    if (!segments.some((segment) => segment.bold)) continue
    const fragment = doc.createDocumentFragment()
    for (const segment of segments) {
      if (segment.bold) {
        const bold = doc.createElement('b')
        bold.className = BIONIC_CLASS
        bold.textContent = segment.text
        fragment.appendChild(bold)
      } else {
        fragment.appendChild(doc.createTextNode(segment.text))
      }
    }
    node.parentNode?.replaceChild(fragment, node)
  }
}

/** Reverts `applyBionicToDocument`: unwraps every bionic wrapper. */
export function removeBionicFromDocument(doc: Document): void {
  const root = doc.body ?? doc.documentElement
  if (!root) return
  const wrappers = Array.from(root.querySelectorAll(`b.${BIONIC_CLASS}`))
  for (const wrapper of wrappers) {
    wrapper.replaceWith(doc.createTextNode(wrapper.textContent ?? ''))
  }
  // Merge the text nodes the unwrapping left behind.
  for (const el of Array.from(
    root.querySelectorAll(
      'p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, div, section',
    ),
  )) {
    el.normalize()
  }
}
