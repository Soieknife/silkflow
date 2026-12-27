import type { Annotation, ReaderSettings } from '@shared/types'

import ePub from '@silkflow/epubjs'
import type { Book, Rendition } from '@silkflow/epubjs'
import { RenditionSpread } from '@silkflow/epubjs/types/rendition'

import { applyBionicToDocument, removeBionicFromDocument } from './bionic'

export interface ThemeColors {
  background: string
  text: string
  muted: string
  accent: string
}

export const READER_THEMES: Record<ReaderSettings['theme'], ThemeColors> = {
  light: {
    background: '#fffdf8',
    text: '#26241f',
    muted: '#6e6a64',
    accent: '#2e5c4f',
  },
  sepia: {
    background: '#f3e9d7',
    text: '#3b3125',
    muted: '#7a6a55',
    accent: '#8a5a2b',
  },
  dark: {
    background: '#171614',
    text: '#c9c3b8',
    muted: '#8c867c',
    accent: '#8fbcac',
  },
}

export interface TocEntry {
  id: string
  label: string
  href: string
  level: number
}

export interface RelocatedInfo {
  cfi: string
  href: string
  percentage: number
  chapterLabel: string | null
  atStart: boolean
  atEnd: boolean
}

export interface SelectionInfo {
  cfi: string
  text: string
  rect: { left: number; top: number; width: number; height: number }
}

export interface SearchHit {
  cfi: string
  excerpt: string
  label: string
  href: string
}

export interface FootnoteInfo {
  text: string
  rect: { left: number; top: number; width: number; height: number }
}

interface NavItemLike {
  id?: string
  href?: string
  label?: string
  subitems?: NavItemLike[]
}

interface EngineOptions {
  container: HTMLElement
  flow: ReaderSettings['flow']
  initialCfi?: string | null
  onRelocated?: (info: RelocatedInfo) => void
  onRendered?: () => void
  onCenterTap?: () => void
  onSelection?: (info: SelectionInfo | null) => void
  onImage?: (src: string) => void
  onFootnote?: (info: FootnoteInfo) => void
  onAnnotationClick?: (annotation: Annotation) => void
  onHistoryChange?: (depth: number) => void
  onError?: (error: Error) => void
}

function normaliseHref(href: string | undefined): string {
  if (!href) return ''
  const clean = href.split('#')[0] ?? ''
  try {
    return decodeURI(clean)
  } catch {
    return clean
  }
}

export function hrefMatches(a: string, b: string): boolean {
  const left = normaliseHref(a)
  const right = normaliseHref(b)
  if (!left || !right) return false
  return left === right || left.endsWith(right) || right.endsWith(left)
}

function stripLabel(label: string | undefined): string {
  return (label ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Thin, single-purpose wrapper around epub.js: one book, one rendition,
 * paginated or scrolled. All React state lives outside; this class only
 * manages the engine and reports locations.
 */
export class EpubEngine {
  private book: Book | null = null
  private rendition: Rendition | null = null
  private tocItems: TocEntry[] = []
  private destroyed = false
  private firstContentIndex = 0
  private history: string[] = []
  private resizeObserver: ResizeObserver | null = null
  private resizeTimer: number | undefined
  private lastSize = { width: 0, height: 0 }
  private currentIndex = 0
  private currentPage = 1
  private currentTotal = 1
  private bouncing = false
  private locationsReady = false
  readonly options: EngineOptions
  private settings: ReaderSettings

  constructor(options: EngineOptions, settings: ReaderSettings) {
    this.options = options
    this.settings = settings
  }

  get toc(): TocEntry[] {
    return this.tocItems
  }

  async open(data: ArrayBuffer): Promise<void> {
    const factory = ePub as unknown as (input: ArrayBuffer) => Book
    const book = factory(data)
    this.book = book

    // Wait for packaging (spine + manifest) before touching spine items.
    await (book as unknown as { opened?: Promise<unknown> }).opened
    this.normaliseDirection(book)

    const scrolled = this.options.flow === 'scrolled'
    const rendition = book.renderTo(this.options.container, {
      width: '100%',
      height: '100%',
      manager: scrolled ? 'continuous' : 'default',
      flow: scrolled ? 'scrolled' : 'paginated',
      spread: RenditionSpread.None,
      minSpreadWidth: 2000,
      gap: 0,
      allowScriptedContent: false,
    } as unknown as Parameters<typeof book.renderTo>[1])
    this.rendition = rendition
    this.observeSize()

    rendition.on('relocated', (location: unknown) =>
      this.reportLocation(location),
    )
    rendition.on('rendered', () => {
      this.applyStylesToContents()
      this.syncBionicToContents()
      this.options.onRendered?.()
    })
    rendition.on('attached', () => {
      this.applyStylesToContents()
      this.syncBionicToContents()
    })

    rendition.hooks.content.register((contents: unknown) => {
      this.decorateContents(contents as ContentLike)
    })

    // Many EPUBs put a cover-only XHTML page first; opening it shows a
    // half-empty spread. Start at the first real content section instead.
    const startIndex = this.coverOnlyStartIndex()
    this.firstContentIndex = Math.min(
      startIndex,
      Math.max(0, this.spineLength() - 1),
    )
    const contentHref =
      this.firstContentIndex > 0
        ? this.book.spine.get(this.firstContentIndex)?.href
        : undefined

    const saved = this.options.initialCfi
    const savedIsCover = saved ? this.isBeforeContent(saved) : false
    const target = saved && !savedIsCover ? saved : contentHref

    await rendition.display(target ?? undefined)
    await this.loadToc()
    this.applyStylesToContents()
    this.reportLocation(rendition.location)

    // Build text-length-based locations in the background so progress reflects
    // how much of the book was actually read (not how many spine items there
    // are). Until it finishes, reportLocation falls back to a spine estimate.
    const locations = (
      book as unknown as {
        locations?: {
          generate?: (chars: number) => Promise<unknown>
        }
      }
    ).locations
    locations?.generate?.(1200).then(() => {
      if (this.destroyed) return
      this.locationsReady = true
      this.reportLocation(this.rendition?.location)
    })
  }

  private normaliseDirection(book: Book) {
    try {
      const metadata = (
        book as unknown as {
          package?: { metadata?: { direction?: string; language?: string } }
        }
      ).package?.metadata
      if (!metadata || metadata.direction !== 'rtl') return
      const language = (metadata.language ?? '').toLowerCase()
      // Chinese EPUBs occasionally carry a stray rtl flag, which reverses tap
      // zones and page order. Horizontal Chinese books read left-to-right.
      if (language.startsWith('zh')) metadata.direction = 'ltr'
    } catch {
      // metadata is optional
    }
  }

  private observeSize() {
    const container = this.options.container
    if (!container) return
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver?.disconnect()
      this.resizeObserver = new ResizeObserver(() => this.scheduleResize())
      this.resizeObserver.observe(container)
    }
    window.visualViewport?.addEventListener('resize', this.scheduleResize)
    window.addEventListener('orientationchange', this.scheduleResize)
  }

  private readonly scheduleResize = () => {
    window.clearTimeout(this.resizeTimer)
    this.resizeTimer = window.setTimeout(() => this.resize(), 140)
  }

  /** Re-measures the viewport; keeps paginated columns in sync after rotation. */
  resize() {
    const { clientWidth, clientHeight } = this.options.container
    if (!clientWidth || !clientHeight) return
    if (
      Math.abs(clientWidth - this.lastSize.width) < 2 &&
      Math.abs(clientHeight - this.lastSize.height) < 2
    ) {
      return
    }
    this.lastSize = { width: clientWidth, height: clientHeight }
    try {
      this.rendition?.resize(clientWidth, clientHeight)
      if (this.settings.flow === 'paginated') {
        const cfi = this.currentCfi()
        if (cfi) {
          window.setTimeout(() => {
            if (!this.destroyed) void this.rendition?.display(cfi)
          }, 90)
        }
      }
    } catch {
      // rendition may be between displays
    }
  }

  /** True when a CFI points into a leading cover-only spine item. */
  private isBeforeContent(cfi: string): boolean {
    if (this.firstContentIndex <= 0) return false
    try {
      const section = this.book?.spine.get(cfi) as unknown as {
        index?: number
      } | null
      return Boolean(
        section &&
        typeof section.index === 'number' &&
        section.index < this.firstContentIndex,
      )
    } catch {
      return false
    }
  }

  /** Number of leading spine items that only contain the cover. */
  private coverOnlyStartIndex(): number {
    if (!this.book) return 0
    const spine = (
      this.book as unknown as {
        spine?: { get?: (index: number) => { href?: string } | null }
      }
    ).spine
    const first = spine?.get?.(0)
    if (!first?.href) return 0
    const second = spine?.get?.(1)
    if (
      second?.href &&
      /cover|titlepage|title-page/i.test(first.href) &&
      !/cover/i.test(second.href)
    ) {
      return 1
    }
    return 0
  }

  private async loadToc() {
    if (!this.book) return
    try {
      const navigation = await this.book.loaded.navigation
      const flat: TocEntry[] = []
      const walk = (items: NavItemLike[] = [], level: number) => {
        for (const item of items) {
          if (item.href) {
            flat.push({
              id: item.id || item.href,
              label: stripLabel(item.label) || '未命名章节',
              href: item.href,
              level,
            })
          }
          if (item.subitems?.length) walk(item.subitems, level + 1)
        }
      }
      walk(navigation.toc as NavItemLike[], 0)
      this.tocItems = flat
    } catch {
      this.tocItems = []
    }
  }

  private spineLength(): number {
    const length = (this.book as unknown as { spine?: { length?: number } })
      ?.spine?.length
    return typeof length === 'number' && length > 0 ? length : 1
  }

  private reportLocation(rawLocation: unknown) {
    if (this.destroyed) return
    this.options.onSelection?.(null)
    const location = rawLocation as
      | {
          start?: {
            index?: number
            href?: string
            cfi?: string
            displayed?: { page?: number; total?: number }
          }
          atStart?: boolean
          atEnd?: boolean
        }
      | undefined
    const start = location?.start
    if (!start?.cfi) return

    const index = Number(start.index ?? 0)
    const page = Number(start.displayed?.page ?? 1)
    const total = Number(start.displayed?.total ?? 1)
    this.currentIndex = index
    this.currentPage = page
    this.currentTotal = total

    // Never surface the cover/title-page spine items in paginated mode. Some
    // EPUBs mark them non-linear, which makes `prev()` at the first page land
    // there and strand the reader outside the book. In scrolled mode the cover
    // is just the top of the document, so the reader may scroll back to it.
    if (
      this.options.flow === 'paginated' &&
      index < this.firstContentIndex &&
      !this.bouncing
    ) {
      const href = this.book?.spine.get(this.firstContentIndex)?.href
      if (href) {
        this.bouncing = true
        void this.rendition
          ?.display(href)
          .catch(() => undefined)
          .finally(() => {
            this.bouncing = false
          })
        return
      }
    }

    const safeTotal = Math.max(1, total)
    const safePage = Math.min(Math.max(1, page), safeTotal)
    const fraction =
      this.options.flow === 'scrolled'
        ? this.scrolledFraction(index)
        : safeTotal > 1
          ? (safePage - 1) / safeTotal
          : 0
    const span = Math.max(1, this.spineLength() - this.firstContentIndex)
    const spinePercentage = Math.min(
      1,
      Math.max(
        0,
        (Math.max(0, index - this.firstContentIndex) + fraction) / span,
      ),
    )
    const href = start.href ?? ''
    const chapter = this.tocItems.find((item) => hrefMatches(item.href, href))

    // Prefer text-length-based progress once the book locations are ready;
    // it weights content by its actual length instead of by spine-item count.
    let percentage = spinePercentage
    if (this.locationsReady) {
      const located = (
        this.book as unknown as {
          locations?: { percentageFromCfi?: (cfi: string) => number | null }
        }
      ).locations?.percentageFromCfi?.(start.cfi)
      if (typeof located === 'number' && Number.isFinite(located)) {
        percentage = Math.min(1, Math.max(0, located))
      }
    }

    this.options.onRelocated?.({
      cfi: start.cfi,
      href,
      percentage,
      chapterLabel: chapter?.label ?? null,
      atStart: index <= this.firstContentIndex,
      atEnd: index >= this.spineLength() - 1,
    })
  }

  /**
   * Fraction (0..1) through the section currently at `index`, based on the
   * continuous manager's real scroll offset. `displayed.page` from scrolled
   * mode is unreliable (it is derived from viewport-sized blocks), so use the
   * scroll container's position relative to the section's own element.
   */
  private scrolledFraction(index: number): number {
    try {
      const manager = (
        this.rendition as unknown as {
          manager?: {
            container?: HTMLElement
            views?: {
              all?: () => {
                section?: { index?: number }
                height?: () => number
              }[]
            }
          }
        }
      )?.manager
      const container = manager?.container
      const views = manager?.views?.all?.() ?? []
      if (!container) return 0
      let contentTop = 0
      let height = 0
      let found = false
      for (const view of views) {
        if (view.section?.index === index) {
          height = view.height?.() ?? 0
          found = true
          break
        }
        contentTop += view.height?.() ?? 0
      }
      if (!found || height <= 0) return 0
      const offset = container.scrollTop - contentTop
      return Math.min(1, Math.max(0, offset / height))
    } catch {
      return 0
    }
  }

  private currentCss(): string {
    const theme = READER_THEMES[this.settings.theme]
    const { fontSize, lineHeight } = this.settings
    return `
      html {
        background: ${theme.background} !important;
        overflow-x: hidden !important;
        max-width: 100% !important;
      }
      body {
        background: ${theme.background} !important;
        color: ${theme.text} !important;
        font-size: ${fontSize}px !important;
        line-height: ${lineHeight} !important;
        margin: 0 !important;
        padding: 24px 0 48px !important;
        box-sizing: border-box;
        max-width: 100% !important;
        overflow: visible !important;
        -webkit-font-smoothing: antialiased;
      }
      a, article, cite, div, li, p, pre, span, table, body, blockquote, dd, dt, em, strong, b, i {
        color: ${theme.text} !important;
        line-height: ${lineHeight} !important;
      }
      p, li, blockquote, dd, dt { font-size: ${fontSize}px !important; }
      h1, h2, h3, h4, h5, h6 {
        color: ${theme.text} !important;
        line-height: 1.3 !important;
      }
      a:any-link { color: ${theme.accent} !important; text-decoration: underline !important; }
      img { max-width: 100% !important; height: auto !important; }
      img, svg, video, canvas { max-width: 100% !important; height: auto !important; }
      pre, table { max-width: 100% !important; overflow-x: auto !important; }
      ::selection { background: ${theme.accent}33 !important; }
    `
  }

  private applyStylesToContents() {
    if (!this.rendition) return
    try {
      for (const contents of this.rendition.getContents()) {
        const content = contents as unknown as ContentLike
        content.addStylesheetCss?.(this.currentCss(), 'silkflow-theme')
      }
    } catch {
      // contents may not be ready yet; `rendered` will retry
    }
  }

  /** Applies / removes 仿生阅读 formatting on the currently rendered contents. */
  private syncBionicToContents() {
    if (!this.rendition) return
    try {
      for (const contents of this.rendition.getContents()) {
        const content = contents as unknown as ContentLike
        if (!content.document) continue
        if (this.settings.bionic) applyBionicToDocument(content.document)
        else removeBionicFromDocument(content.document)
      }
    } catch {
      // contents may not be ready yet; `rendered` will retry
    }
  }

  updateSettings(settings: ReaderSettings) {
    const bionicChanged = settings.bionic !== this.settings.bionic
    this.settings = settings
    this.applyStylesToContents()
    if (bionicChanged) this.syncBionicToContents()
    // Typography changes alter column heights; re-measure and re-align the
    // current page so paginated mode cannot stop halfway between two columns.
    if (settings.flow === 'paginated' || bionicChanged) {
      this.lastSize = { width: 0, height: 0 }
      this.scheduleResize()
    }
  }

  private decorateContents(contents: ContentLike) {
    contents.addStylesheetCss?.(this.currentCss(), 'silkflow-theme')
    const doc = contents.document
    if (!doc) return
    if (this.settings.bionic) applyBionicToDocument(doc)

    const reportSelection = () => {
      const selection = doc.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        this.options.onSelection?.(null)
        return
      }
      const text = selection.toString().trim()
      if (!text) {
        this.options.onSelection?.(null)
        return
      }
      try {
        const range = selection.getRangeAt(0)
        const cfi = contents.cfiFromRange?.(range)
        if (!cfi) return
        const rect = range.getBoundingClientRect()
        const frame = doc.defaultView?.frameElement as Element | null
        const frameRect = frame?.getBoundingClientRect()
        this.options.onSelection?.({
          cfi,
          text: text.slice(0, 1000),
          rect: {
            left: (frameRect?.left ?? 0) + rect.left,
            top: (frameRect?.top ?? 0) + rect.top,
            width: rect.width,
            height: rect.height,
          },
        })
      } catch {
        this.options.onSelection?.(null)
      }
    }

    doc.addEventListener('mouseup', () => {
      window.setTimeout(reportSelection, 30)
    })
    doc.addEventListener(
      'touchend',
      () => {
        window.setTimeout(reportSelection, 60)
      },
      { passive: true },
    )

    ;(doc.defaultView ?? doc).addEventListener(
      'click',
      (rawEvent) => {
        const event = rawEvent as MouseEvent
        const target = event.target as HTMLElement | null
        const image = target?.closest('img') as HTMLImageElement | null
        if (image?.src) {
          event.preventDefault()
          this.options.onImage?.(image.src)
          return
        }

        const anchor = target?.closest('a') as HTMLAnchorElement | null
        if (anchor) {
          event.preventDefault()
          event.stopImmediatePropagation()
          const raw = anchor.getAttribute('href') ?? ''
          if (!raw) return
          if (/^mailto:/i.test(raw)) {
            window.open(anchor.href, '_blank', 'noopener,noreferrer')
            return
          }
          if (/^https?:/i.test(raw)) {
            try {
              const url = new URL(raw)
              const external =
                url.hostname !== window.location.hostname &&
                !/(^|\.)qaqan\.cn$/i.test(url.hostname)
              if (external) {
                window.open(anchor.href, '_blank', 'noopener,noreferrer')
                return
              }
            } catch {
              // fall through to internal resolution
            }
          }
          void this.openLink(raw, doc, anchor)
          return
        }

        const selection = doc.getSelection()
        if (selection && selection.toString().length > 0) {
          reportSelection()
          return
        }
        this.options.onSelection?.(null)
        if (target?.closest('button, input, textarea, select, label')) return

        // Continuous scroll is driven by the reader's own scroll container;
        // tapping never jumps chapters, which prevents accidental direction
        // changes while reading.
        if (this.options.flow === 'scrolled') {
          this.options.onCenterTap?.()
          return
        }

        const containerRect = this.options.container.getBoundingClientRect()
        const frame = doc.defaultView?.frameElement as Element | null
        const frameRect = frame?.getBoundingClientRect()
        // Paginated EPUBs keep several page columns inside one wide iframe and
        // translate it by scrollLeft. Convert iframe-local coordinates back to
        // the visible stage before picking a tap zone.
        const x = frameRect
          ? frameRect.left + event.clientX - containerRect.left
          : event.clientX
        const width = containerRect.width || window.innerWidth
        if (x < width * 0.3) this.prev()
        else if (x > width * 0.7) this.next()
        else this.options.onCenterTap?.()
      },
      true,
    )
  }

  async next() {
    if (
      this.currentIndex >= this.spineLength() - 1 &&
      this.currentPage >= this.currentTotal
    ) {
      return
    }
    try {
      await this.rendition?.next()
    } catch {
      // end of book
    }
  }

  async prev() {
    if (this.currentIndex <= this.firstContentIndex && this.currentPage <= 1) {
      return
    }
    try {
      await this.rendition?.prev()
    } catch {
      // start of book
    }
  }

  async goTo(target: string) {
    this.pushHistory()
    try {
      await this.rendition?.display(target)
    } catch {
      // invalid target (removed section)
    }
  }

  async goBack(): Promise<boolean> {
    const previous = this.history.pop()
    if (!previous) return false
    try {
      await this.rendition?.display(previous)
    } catch {
      // stale location
    }
    this.options.onHistoryChange?.(this.history.length)
    return true
  }

  get historyDepth(): number {
    return this.history.length
  }

  private currentHref(): string {
    try {
      const location = this.rendition?.currentLocation() as
        { start?: { href?: string } } | undefined
      return location?.start?.href ?? ''
    } catch {
      return ''
    }
  }

  private resolveLink(raw: string, base: string) {
    let href = raw.trim()
    if (/^https?:/i.test(href)) {
      try {
        const url = new URL(href)
        const sameSite =
          url.hostname === window.location.hostname ||
          /(^|\.)qaqan\.cn$/i.test(url.hostname)
        if (!sameSite) return { external: true, path: '', fragment: '' }
        href = `${url.pathname.replace(/^\//, '')}${url.search}${url.hash}`
      } catch {
        return { external: true, path: '', fragment: '' }
      }
    }

    const hashIndex = href.indexOf('#')
    const fragment =
      hashIndex >= 0 ? decodeURIComponent(href.slice(hashIndex + 1)) : ''
    let target = hashIndex >= 0 ? href.slice(0, hashIndex) : href
    target = target.split('?')[0] ?? ''
    if (!target) target = base
    else {
      try {
        target = decodeURIComponent(
          new URL(target, `https://epub.local/${base}`).pathname.replace(
            /^\//,
            '',
          ),
        )
      } catch {
        // keep the raw relative path
      }
    }
    return { external: false, path: target, fragment }
  }

  private async loadFragment(
    path: string,
    fragment: string,
    currentHref: string,
    currentDoc: Document,
  ): Promise<{ element: Element; document: Document } | null> {
    if (!fragment) return null
    let targetDoc: Document | null = currentDoc

    if (path && !hrefMatches(path, currentHref)) {
      const book = this.book as unknown as {
        spine?: {
          get?: (target: string) => {
            contents?: { document?: Document }
            document?: Document
            load?: (request: unknown) => Promise<unknown>
          } | null
        }
        load?: (target: string) => Promise<unknown>
      }
      const get = book.spine?.get?.bind(book.spine)
      const load = book.load
      if (!get || !load) return null

      let section = null
      for (const candidate of [
        path,
        path.replace(/^OEBPS\//i, ''),
        `OEBPS/${path}`,
        decodeURIComponent(path),
      ]) {
        section = get(candidate)
        if (section) break
      }
      if (!section?.load) return null
      try {
        if (!section.contents) {
          await section.load(load.bind(this.book))
        }
        targetDoc =
          section.document ?? section.contents?.document ?? targetDoc ?? null
      } catch {
        // Some EPUBs cannot be re-parsed as a live section after the rendition
        // has attached. Fall back to reading the XHTML resource directly.
        const raw = await load(path)
        const markup =
          typeof raw === 'string'
            ? raw
            : new TextDecoder().decode(raw as ArrayBuffer)
        const parsed = new DOMParser().parseFromString(
          markup,
          'application/xhtml+xml',
        )
        targetDoc = parsed
      }
    }

    if (!targetDoc) return null
    const escaped = fragment.replace(/"/g, '\\"')
    const element =
      targetDoc.getElementById(fragment) ??
      targetDoc.querySelector(`[name="${escaped}"]`)
    return element ? { element, document: targetDoc } : null
  }

  private isFootnoteAnchor(
    anchor: HTMLAnchorElement,
    fragment: string,
    target: Element,
  ): boolean {
    const marker = [
      anchor.getAttribute('epub:type'),
      anchor.getAttribute('role'),
      anchor.className,
      anchor.id,
      target.getAttribute('epub:type'),
      target.className,
      target.id,
      fragment,
    ].join(' ')
    if (
      /noteref|doc-noteref|footnote|endnote|rearnote|note-ref|fnref|ftn/i.test(
        marker,
      )
    ) {
      return true
    }
    const label = (anchor.textContent ?? '').trim()
    return (
      /^[[(（]?\d{1,3}[\])）]?$/.test(label) || Boolean(anchor.closest('sup'))
    )
  }

  private linkRect(anchor: HTMLElement, doc: Document): FootnoteInfo['rect'] {
    const frame = doc.defaultView?.frameElement as Element | null
    const frameRect = frame?.getBoundingClientRect()
    const rect = anchor.getBoundingClientRect()
    return {
      left: (frameRect?.left ?? 0) + rect.left,
      top: (frameRect?.top ?? 0) + rect.bottom,
      width: rect.width,
      height: rect.height,
    }
  }

  private noteText(element: Element): string {
    const clone = element.cloneNode(true) as HTMLElement
    for (const backlink of clone.querySelectorAll(
      'a[href^="#"], .backlink, .reversefootnote',
    )) {
      backlink.remove()
    }
    return (clone.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 2000)
  }

  private async openLink(
    raw: string,
    doc: Document,
    anchor: HTMLAnchorElement,
  ) {
    const currentHref = this.currentHref()
    const link = this.resolveLink(raw, currentHref)
    if (link.external) {
      window.open(raw, '_blank', 'noopener,noreferrer')
      return
    }

    let found: { element: Element; document: Document } | null = null
    try {
      found = await this.loadFragment(
        link.path,
        link.fragment,
        currentHref,
        doc,
      )
    } catch {
      // A missing/oddly packaged note must not break reading; the fallback
      // below keeps the tap inside the book.
    }
    if (found && this.isFootnoteAnchor(anchor, link.fragment, found.element)) {
      const text = this.noteText(found.element)
      if (text) {
        this.options.onFootnote?.({
          text,
          rect: this.linkRect(anchor, doc),
        })
        return
      }
    }

    // Cross-references still stay inside the reader: never let a relative
    // EPUB href navigate the top-level app and produce a 404.
    this.pushHistory()
    const target = link.fragment ? `${link.path}#${link.fragment}` : link.path
    try {
      await this.rendition?.display(target)
    } catch {
      // missing target section
    }
  }

  private currentCfi(): string | null {
    try {
      const location = this.rendition?.currentLocation() as
        { start?: { cfi?: string } } | undefined
      return location?.start?.cfi ?? null
    } catch {
      return null
    }
  }

  private pushHistory() {
    const cfi = this.currentCfi()
    if (!cfi) return
    if (this.history[this.history.length - 1] === cfi) return
    this.history.push(cfi)
    if (this.history.length > 30) this.history.shift()
    this.options.onHistoryChange?.(this.history.length)
  }

  /* ------------------------------------------------------------ annotations */

  setAnnotations(items: Annotation[]) {
    for (const annotation of items) this.addAnnotation(annotation)
  }

  resetAnnotations(items: Annotation[]) {
    for (const annotation of this.renderedAnnotations) {
      this.removeAnnotation(annotation)
    }
    this.renderedAnnotations = []
    this.setAnnotations(items)
  }

  private renderedAnnotations: Annotation[] = []

  addAnnotation(annotation: Annotation) {
    if (!this.rendition) return
    if (this.renderedAnnotations.some((item) => item.id === annotation.id)) {
      return
    }
    const annotations = (
      this.rendition as unknown as {
        annotations?: {
          highlight: (...args: unknown[]) => unknown
          underline: (...args: unknown[]) => unknown
          remove: (cfi: string, type: string) => unknown
        }
      }
    ).annotations
    if (!annotations) return

    const palette =
      ANNOTATION_COLORS[annotation.color] ?? ANNOTATION_COLORS.yellow!
    const underline = annotation.type === 'underline'
    const styles = underline
      ? { stroke: palette.stroke, 'stroke-width': '2px' }
      : { fill: palette.fill }

    const callback = () => this.options.onAnnotationClick?.(annotation)
    try {
      if (underline) {
        annotations.underline(
          annotation.cfi,
          { id: annotation.id },
          callback,
          'silkflow-annotation',
          styles,
        )
      } else {
        annotations.highlight(
          annotation.cfi,
          { id: annotation.id },
          callback,
          'silkflow-annotation',
          styles,
        )
      }
      this.renderedAnnotations.push(annotation)
    } catch {
      // malformed CFI or section unloaded
    }
  }

  removeAnnotation(annotation: Annotation) {
    const annotations = (
      this.rendition as unknown as {
        annotations?: { remove: (cfi: string, type: string) => unknown }
      }
    ).annotations
    this.renderedAnnotations = this.renderedAnnotations.filter(
      (item) => item.id !== annotation.id,
    )
    if (!annotations) return
    try {
      annotations.remove(
        annotation.cfi,
        annotation.type === 'underline' ? 'underline' : 'highlight',
      )
    } catch {
      // ignore
    }
  }

  clearSelection() {
    try {
      for (const contents of this.rendition?.getContents() ?? []) {
        ;(contents as unknown as { window?: Window }).window
          ?.getSelection()
          ?.removeAllRanges()
      }
    } catch {
      // ignore
    }
    this.options.onSelection?.(null)
  }

  /* ----------------------------------------------------------------- search */

  async search(query: string): Promise<SearchHit[]> {
    const keyword = query.trim()
    if (!keyword || !this.book) return []
    const book = this.book as unknown as {
      spine?: {
        spineItems?: {
          href?: string
          contents?: unknown
          load: (request: unknown) => Promise<unknown>
          find: (query: string) => { cfi?: string; excerpt?: string }[]
        }[]
      }
      load: (path: string) => Promise<unknown>
    }
    const sections = book.spine?.spineItems ?? []
    const hits: SearchHit[] = []

    for (const section of sections) {
      if (this.destroyed || hits.length >= 200) break
      try {
        if (!section.contents) {
          await section.load(book.load.bind(book))
        }
        const matches = section.find(keyword) ?? []
        const label =
          this.tocItems.find((item) =>
            hrefMatches(item.href, section.href ?? ''),
          )?.label ?? ''
        for (const match of matches.slice(0, 30)) {
          if (!match.cfi) continue
          hits.push({
            cfi: match.cfi,
            excerpt: match.excerpt ?? '',
            label,
            href: section.href ?? '',
          })
        }
      } catch {
        // skip unreadable section
      }
    }

    return hits
  }

  currentLocation(): { cfi: string; percentage: number } | null {
    try {
      const location = this.rendition?.currentLocation() as
        { start?: { cfi?: string } } | undefined
      const cfi = location?.start?.cfi
      if (!cfi) return null
      return { cfi, percentage: 0 }
    } catch {
      return null
    }
  }

  destroy() {
    this.destroyed = true
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    window.clearTimeout(this.resizeTimer)
    window.visualViewport?.removeEventListener('resize', this.scheduleResize)
    window.removeEventListener('orientationchange', this.scheduleResize)
    try {
      this.rendition?.destroy()
    } catch {
      // ignore
    }
    try {
      this.book?.destroy()
    } catch {
      // ignore
    }
    this.rendition = null
    this.book = null
  }
}

interface ContentLike {
  document?: Document
  addStylesheetCss?: (css: string, key: string) => boolean
  cfiFromRange?: (range: Range) => string
}

export const ANNOTATION_COLORS: Record<
  string,
  { fill: string; stroke: string }
> = {
  yellow: { fill: 'rgba(214, 178, 72, 0.38)', stroke: '#b08235' },
  green: { fill: 'rgba(88, 150, 110, 0.3)', stroke: '#3d6a4f' },
  blue: { fill: 'rgba(88, 124, 180, 0.3)', stroke: '#3d5a8a' },
  pink: { fill: 'rgba(190, 105, 130, 0.3)', stroke: '#8a3d55' },
}
