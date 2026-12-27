import type { Annotation, Bookmark } from '@shared/types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'

import { Icon } from '@/components/icons'
import {
  Button,
  ConfirmDialog,
  Field,
  IconButton,
  Modal,
  ProgressBar,
  Spinner,
  Textarea,
} from '@/components/ui'
import { api } from '@/lib/api'
import { formatBytes, formatPercent } from '@/lib/format'
import { useAsync, useDebouncedValue, useDocumentTitle } from '@/lib/hooks'
import { useSettings } from '@/lib/settings'
import { useToast } from '@/lib/toast'
import {
  ANNOTATION_COLORS,
  EpubEngine,
  READER_THEMES,
  hrefMatches,
  type FootnoteInfo,
  type RelocatedInfo,
  type SearchHit,
  type SelectionInfo,
  type TocEntry,
} from '@/reader/engine'

type Panel = 'none' | 'toc' | 'settings' | 'search'
type PanelTab = 'toc' | 'bookmarks' | 'notes'

const FONT_SIZES = [14, 16, 18, 20, 22, 24, 28]
const LINE_HEIGHTS = [1.4, 1.6, 1.7, 1.9, 2.1]
const MARGINS = [16, 24, 32, 48, 64]

function progressKey(bookId: string) {
  return `silkflow.progress.${bookId}`
}

function readLocalProgress(
  bookId: string,
): { cfi: string; percentage: number } | null {
  try {
    const raw = localStorage.getItem(progressKey(bookId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { cfi?: string; percentage?: number }
    return parsed.cfi
      ? { cfi: parsed.cfi, percentage: Number(parsed.percentage ?? 0) }
      : null
  } catch {
    return null
  }
}

function step(values: number[], current: number, direction: 1 | -1): number {
  const index = values.findIndex((value) => value >= current)
  const safeIndex = index === -1 ? values.length - 1 : index
  return values[
    Math.min(values.length - 1, Math.max(0, safeIndex + direction))
  ]!
}

export function ReaderPage() {
  const { id: bookId } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const toast = useToast()
  const { reader, updateReader } = useSettings()
  const settingsRef = useRef(reader)
  settingsRef.current = reader

  const bookState = useAsync(() => api.books.get(bookId!), [bookId])
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [location, setLocation] = useState<RelocatedInfo | null>(null)
  const [toc, setToc] = useState<TocEntry[]>([])
  const [panel, setPanel] = useState<Panel>('none')
  const [panelTab, setPanelTab] = useState<PanelTab>('toc')
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [selection, setSelection] = useState<SelectionInfo | null>(null)
  const [imageSrc, setImageSrc] = useState<string | null>(null)
  const [historyDepth, setHistoryDepth] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SearchHit[]>([])
  const [searching, setSearching] = useState(false)
  const [noteTarget, setNoteTarget] = useState<SelectionInfo | null>(null)
  const [noteText, setNoteText] = useState('')
  const [confirmAnnotationId, setConfirmAnnotationId] = useState<string | null>(
    null,
  )
  const [footnote, setFootnote] = useState<FootnoteInfo | null>(null)
  const [download, setDownload] = useState<{
    loaded: number
    total: number
  } | null>(null)
  const [chrome, setChrome] = useState(true)
  const [sync, setSync] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  )
  const [confirmBookmarkId, setConfirmBookmarkId] = useState<string | null>(
    null,
  )
  const [finishedNotified, setFinishedNotified] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  const containerRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<EpubEngine | null>(null)
  const footnoteRef = useRef<HTMLDivElement>(null)
  const locationRef = useRef<{ cfi: string; percentage: number } | null>(null)
  const saveTimer = useRef<number | undefined>(undefined)

  const book = bookState.data?.book ?? null
  useDocumentTitle(book?.title ?? '阅读')

  const persist = useCallback(
    async (payload: { cfi: string; percentage: number }) => {
      if (!bookId) return
      setSync('saving')
      try {
        await api.books.updateProgress(bookId, payload)
        setSync('saved')
      } catch {
        setSync('error')
      }
    },
    [bookId],
  )

  const scheduleSave = useCallback(() => {
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      if (locationRef.current) void persist(locationRef.current)
    }, 1400)
  }, [persist])

  const handleRelocated = useCallback(
    (info: RelocatedInfo) => {
      setLocation(info)
      locationRef.current = { cfi: info.cfi, percentage: info.percentage }
      if (bookId) {
        try {
          localStorage.setItem(
            progressKey(bookId),
            JSON.stringify({ ...locationRef.current, at: Date.now() }),
          )
        } catch {
          // storage unavailable — cloud save still runs
        }
      }
      scheduleSave()
      if (info.percentage >= 0.99 && !finishedNotified) {
        setFinishedNotified(true)
        toast.success('已读完')
      }
    },
    [bookId, finishedNotified, scheduleSave, toast],
  )

  const handleRelocatedRef = useRef(handleRelocated)
  handleRelocatedRef.current = handleRelocated

  // Load the EPUB into the engine; re-runs when the book, flow or retry changes.
  useEffect(() => {
    if (!bookId || !bookState.data) return
    const container = containerRef.current
    if (!container) return

    let cancelled = false
    const controller = new AbortController()
    const fileSize = bookState.data.book.fileSize || 0
    setPhase('loading')
    setFootnote(null)
    setDownload({
      loaded: 0,
      total: fileSize,
    })

    const initialCfi =
      locationRef.current?.cfi ??
      bookState.data.book.cfi ??
      readLocalProgress(bookId)?.cfi ??
      null

    void (async () => {
      try {
        const response = await fetch(api.books.fileUrl(bookId), {
          credentials: 'same-origin',
          signal: controller.signal,
        })
        if (response.status === 401) {
          navigate(`/login?next=${encodeURIComponent(`/read/${bookId}`)}`, {
            replace: true,
          })
          return
        }
        if (!response.ok) {
          throw new Error(
            response.status === 404 ? '书籍文件不存在' : '无法获取书籍文件',
          )
        }

        const headerLength = Number(response.headers.get('content-length') ?? 0)
        const total = headerLength || fileSize
        let buffer: ArrayBuffer

        if (response.body) {
          const reader = response.body.getReader()
          const chunks: Uint8Array[] = []
          let loaded = 0
          let lastPaint = 0
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value) continue
            chunks.push(value)
            loaded += value.byteLength
            const now = performance.now()
            if (now - lastPaint > 120 || (total > 0 && loaded >= total)) {
              lastPaint = now
              if (!cancelled) setDownload({ loaded, total })
            }
          }
          buffer = await new Blob(chunks as unknown as BlobPart[]).arrayBuffer()
          if (!cancelled) {
            setDownload({ loaded: total || loaded, total: total || loaded })
          }
        } else {
          buffer = await response.arrayBuffer()
          if (!cancelled) {
            setDownload({
              loaded: total || buffer.byteLength,
              total: total || buffer.byteLength,
            })
          }
        }
        if (cancelled) return

        engineRef.current?.destroy()
        const engine = new EpubEngine(
          {
            container,
            flow: settingsRef.current.flow,
            initialCfi,
            onRelocated: (info) => {
              setFootnote(null)
              handleRelocatedRef.current(info)
            },
            onCenterTap: () => {
              setFootnote(null)
              setChrome((visible) => !visible)
            },
            onSelection: (info) => setSelection(info),
            onImage: (src) => setImageSrc(src),
            onFootnote: (info) => setFootnote(info),
            onAnnotationClick: () => {
              setPanelTab('notes')
              setPanel('toc')
            },
            onHistoryChange: (depth) => setHistoryDepth(depth),
            onError: (error) => console.error('reader error', error),
          },
          settingsRef.current,
        )
        engineRef.current = engine
        await engine.open(buffer)
        if (cancelled) {
          engine.destroy()
          return
        }
        setToc(engine.toc)
        setPhase('ready')
      } catch (error) {
        if (cancelled) return
        setPhase('error')
        setDownload(null)
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
      engineRef.current?.destroy()
      engineRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, bookState.data?.book.id, reader.flow, reloadToken])

  useEffect(() => () => window.clearTimeout(saveTimer.current), [])

  // Flush the last known position when leaving or backgrounding the page.
  useEffect(() => {
    const flush = () => {
      window.clearTimeout(saveTimer.current)
      if (locationRef.current && bookId) {
        try {
          localStorage.setItem(
            progressKey(bookId),
            JSON.stringify({ ...locationRef.current, at: Date.now() }),
          )
        } catch {
          // ignore
        }
        void persist(locationRef.current)
      }
    }
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHidden)
      flush()
    }
  }, [bookId, persist])

  // Apply typography/theme changes without reloading the book.
  useEffect(() => {
    engineRef.current?.updateSettings(reader)
  }, [reader])

  useEffect(() => {
    if (!bookId) return
    api.books
      .bookmarks(bookId)
      .then((result) => setBookmarks(result.items))
      .catch(() => undefined)
    api.books
      .annotations(bookId)
      .then((result) => setAnnotations(result.items))
      .catch(() => undefined)
  }, [bookId])

  useEffect(() => {
    if (phase === 'ready') engineRef.current?.resetAnnotations(annotations)
  }, [annotations, phase])

  useEffect(() => {
    if (!footnote) return
    const onPointerDown = (event: PointerEvent) => {
      if (!footnoteRef.current?.contains(event.target as Node)) {
        setFootnote(null)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [footnote])

  const debouncedSearch = useDebouncedValue(searchQuery, 350)

  useEffect(() => {
    if (panel !== 'search' || phase !== 'ready' || !debouncedSearch.trim()) {
      setSearchResults([])
      setSearching(false)
      return
    }
    let cancelled = false
    setSearching(true)
    void engineRef.current
      ?.search(debouncedSearch)
      .then((hits) => {
        if (!cancelled) setSearchResults(hits)
      })
      .finally(() => {
        if (!cancelled) setSearching(false)
      })
    return () => {
      cancelled = true
    }
  }, [debouncedSearch, panel, phase])

  useEffect(() => {
    document.body.classList.add('is-reader')
    return () => document.body.classList.remove('is-reader')
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        setPanel('search')
        return
      }
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowDown':
        case ' ':
          event.preventDefault()
          void engineRef.current?.next()
          break
        case 'ArrowLeft':
        case 'ArrowUp':
          event.preventDefault()
          void engineRef.current?.prev()
          break
        case 'Escape':
          setPanel('none')
          setSelection(null)
          setNoteTarget(null)
          setFootnote(null)
          break
        case 't':
          setPanel((current) => (current === 'toc' ? 'none' : 'toc'))
          break
        default:
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const addBookmark = async () => {
    if (!bookId || !location) return
    try {
      const label =
        location.chapterLabel ||
        `第 ${Math.round(location.percentage * 100)}% 处`
      const result = await api.books.addBookmark(bookId, {
        cfi: location.cfi,
        label,
        percentage: location.percentage,
      })
      setBookmarks((current) => [...current, result.bookmark])
      toast.success('已添加书签')
      setPanelTab('bookmarks')
      setPanel('toc')
    } catch (error) {
      toast.error((error as Error).message)
    }
  }

  const removeBookmark = async (bookmarkId: string) => {
    if (!bookId) return
    try {
      await api.books.removeBookmark(bookId, bookmarkId)
      setBookmarks((current) =>
        current.filter((item) => item.id !== bookmarkId),
      )
      setConfirmBookmarkId(null)
    } catch (error) {
      toast.error((error as Error).message)
    }
  }

  const createAnnotation = async (
    type: Annotation['type'],
    color: string,
    note?: string,
  ) => {
    const target = noteTarget ?? selection
    if (!bookId || !target) return
    try {
      const result = await api.books.addAnnotation(bookId, {
        cfi: target.cfi,
        type,
        color,
        text: target.text,
        note,
      })
      setAnnotations((current) => {
        const exists = current.some((item) => item.id === result.annotation.id)
        return exists
          ? current.map((item) =>
              item.id === result.annotation.id ? result.annotation : item,
            )
          : [...current, result.annotation]
      })
      engineRef.current?.clearSelection()
      setSelection(null)
      setNoteTarget(null)
      setNoteText('')
      toast.success('已保存')
    } catch (error) {
      toast.error((error as Error).message)
    }
  }

  const removeAnnotation = async (annotation: Annotation) => {
    if (!bookId) return
    try {
      await api.books.removeAnnotation(bookId, annotation.id)
      engineRef.current?.removeAnnotation(annotation)
      setAnnotations((current) =>
        current.filter((item) => item.id !== annotation.id),
      )
      setConfirmAnnotationId(null)
    } catch (error) {
      toast.error((error as Error).message)
    }
  }

  const copySelection = async () => {
    if (!selection) return
    try {
      await navigator.clipboard.writeText(selection.text)
      toast.success('已复制')
      engineRef.current?.clearSelection()
      setSelection(null)
    } catch {
      toast.error('复制失败')
    }
  }

  const jumpTo = (cfi: string) => {
    void engineRef.current?.goTo(cfi)
    setPanel('none')
  }

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      toast.error('当前浏览器不支持全屏')
    }
  }

  const theme = READER_THEMES[reader.theme]
  const footnoteWidth = Math.min(340, window.innerWidth - 20)
  const footnoteLeft = footnote
    ? Math.min(
        Math.max(10, footnote.rect.left),
        Math.max(10, window.innerWidth - footnoteWidth - 10),
      )
    : 0
  const footnoteTop = footnote
    ? footnote.rect.top + 230 > window.innerHeight
      ? Math.max(12, footnote.rect.top - 210)
      : footnote.rect.top + 8
    : 0

  return (
    <div
      className={`reader reader-${reader.theme}`}
      data-chrome={chrome ? 'visible' : 'hidden'}
      data-flow={reader.flow}
      style={
        {
          '--reader-bg': theme.background,
          '--reader-text': theme.text,
          '--reader-muted': theme.muted,
          '--reader-accent': theme.accent,
          '--reader-margin': `${reader.margin}px`,
        } as React.CSSProperties
      }
    >
      <header className="reader-top">
        <div className="reader-top-left">
          <IconButton
            name="arrowLeft"
            label="返回"
            onClick={() => navigate('/library')}
          />
          {historyDepth > 0 ? (
            <IconButton
              name="undo"
              label="上次位置"
              onClick={() => void engineRef.current?.goBack()}
            />
          ) : null}
          <div className="reader-title">
            <strong>{book?.title ?? '正在打开…'}</strong>
            <span>{location?.chapterLabel ?? book?.author ?? ''}</span>
          </div>
        </div>
        <div className="reader-top-right">
          <IconButton
            name="list"
            label="目录与书签"
            onClick={() => {
              setPanelTab('toc')
              setPanel((current) => (current === 'toc' ? 'none' : 'toc'))
            }}
          />
          <IconButton
            name="search"
            label="搜索"
            onClick={() =>
              setPanel((current) => (current === 'search' ? 'none' : 'search'))
            }
          />
          <IconButton
            name="bookmark"
            label="添加书签"
            onClick={addBookmark}
            disabled={!location}
          />
          <IconButton
            name="settings"
            label="阅读设置"
            onClick={() =>
              setPanel((current) =>
                current === 'settings' ? 'none' : 'settings',
              )
            }
          />
          <IconButton
            name="fullscreen"
            label="全屏"
            onClick={toggleFullscreen}
          />
        </div>
      </header>

      <div className="reader-stage">
        <div ref={containerRef} className="reader-canvas" />

        {phase === 'loading' ? (
          download && download.total > 0 ? (
            <div
              className="reader-loading reader-downloading"
              role="status"
              aria-live="polite"
            >
              <div className="reader-download-box">
                <div className="reader-download-top">
                  <span>
                    {Math.round(
                      Math.min(1, download.loaded / download.total) * 100,
                    )}
                    %
                  </span>
                  <span>
                    {formatBytes(download.loaded)} /{' '}
                    {formatBytes(download.total)}
                  </span>
                </div>
                <ProgressBar
                  value={Math.min(1, download.loaded / download.total)}
                  height={3}
                />
              </div>
            </div>
          ) : (
            <div className="reader-loading" role="status">
              <Spinner size={26} />
              <span>…</span>
            </div>
          )
        ) : null}

        {phase === 'error' ? (
          <div className="reader-error" role="alert">
            <Icon name="alert" size={28} />
            <h2>打不开</h2>
            <div className="reader-error-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setReloadToken((token) => token + 1)
                  bookState.reload()
                }}
              >
                重试
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => navigate('/library')}
              >
                返回
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <footer className="reader-bottom">
        <button
          type="button"
          className="reader-page-btn"
          onClick={() => void engineRef.current?.prev()}
          aria-label="上一页"
        >
          <Icon name="chevronLeft" size={20} />
        </button>
        <div className="reader-progress">
          <ProgressBar value={location?.percentage ?? 0} height={3} />
          <div className="reader-progress-meta">
            <span>{formatPercent(location?.percentage ?? 0)}</span>
            <span className={`reader-sync reader-sync-${sync}`}>
              {sync === 'saving'
                ? '同步中'
                : sync === 'error'
                  ? '本地'
                  : '已同步'}
            </span>
          </div>
        </div>
        <button
          type="button"
          className="reader-page-btn"
          onClick={() => void engineRef.current?.next()}
          aria-label="下一页"
        >
          <Icon name="chevronRight" size={20} />
        </button>
      </footer>

      {panel === 'toc' ? (
        <aside
          className="reader-panel reader-panel-left"
          aria-label="目录与书签"
        >
          <div className="reader-panel-head">
            <div className="reader-panel-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={panelTab === 'toc'}
                className={panelTab === 'toc' ? 'is-active' : ''}
                onClick={() => setPanelTab('toc')}
              >
                目录
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={panelTab === 'bookmarks'}
                className={panelTab === 'bookmarks' ? 'is-active' : ''}
                onClick={() => setPanelTab('bookmarks')}
              >
                书签 {bookmarks.length > 0 ? `· ${bookmarks.length}` : ''}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={panelTab === 'notes'}
                className={panelTab === 'notes' ? 'is-active' : ''}
                onClick={() => setPanelTab('notes')}
              >
                笔记 {annotations.length > 0 ? `· ${annotations.length}` : ''}
              </button>
            </div>
            <IconButton
              name="close"
              label="关闭面板"
              onClick={() => setPanel('none')}
            />
          </div>

          {panelTab === 'toc' ? (
            <div className="reader-panel-body">
              {toc.length === 0 ? (
                <p className="reader-panel-empty">—</p>
              ) : (
                <ul className="toc-list">
                  {toc.map((item) => (
                    <li key={item.id} style={{ paddingLeft: item.level * 14 }}>
                      <button
                        type="button"
                        className={`toc-item ${
                          location && hrefMatches(item.href, location.href)
                            ? 'is-active'
                            : ''
                        }`}
                        onClick={() => {
                          void engineRef.current?.goTo(item.href)
                          setPanel('none')
                        }}
                      >
                        {item.label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div className="reader-panel-body">
              {panelTab === 'bookmarks' ? (
                bookmarks.length === 0 ? (
                  <p className="reader-panel-empty">—</p>
                ) : (
                  <ul className="bookmark-list">
                    {bookmarks.map((bookmark) => (
                      <li key={bookmark.id}>
                        <button
                          type="button"
                          className="bookmark-item"
                          onClick={() => jumpTo(bookmark.cfi)}
                        >
                          <span className="bookmark-label">
                            {bookmark.label || '未命名位置'}
                          </span>
                          <span className="bookmark-meta">
                            {formatPercent(bookmark.percentage)}
                          </span>
                        </button>
                        <IconButton
                          name="trash"
                          label="删除书签"
                          size={16}
                          onClick={() => setConfirmBookmarkId(bookmark.id)}
                        />
                      </li>
                    ))}
                  </ul>
                )
              ) : annotations.length === 0 ? (
                <p className="reader-panel-empty">—</p>
              ) : (
                <ul className="annotation-list">
                  {annotations.map((annotation) => (
                    <li key={annotation.id}>
                      <button
                        type="button"
                        className="annotation-item"
                        onClick={() => jumpTo(annotation.cfi)}
                      >
                        <span
                          className="annotation-type"
                          style={{
                            color:
                              ANNOTATION_COLORS[annotation.color]?.stroke ??
                              ANNOTATION_COLORS.yellow!.stroke,
                          }}
                        >
                          {annotation.type === 'underline'
                            ? '下划线'
                            : annotation.type === 'note'
                              ? '笔记'
                              : '高亮'}
                        </span>
                        <span className="annotation-text">
                          {annotation.text}
                        </span>
                        {annotation.note ? (
                          <span className="annotation-note">
                            {annotation.note}
                          </span>
                        ) : null}
                      </button>
                      <IconButton
                        name="trash"
                        label="删除标记"
                        size={16}
                        onClick={() => setConfirmAnnotationId(annotation.id)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </aside>
      ) : null}

      {panel === 'search' ? (
        <aside className="reader-panel reader-panel-left" aria-label="搜索">
          <div className="reader-panel-head">
            <h2>搜索</h2>
            <IconButton
              name="close"
              label="关闭搜索"
              onClick={() => setPanel('none')}
            />
          </div>
          <div className="reader-search">
            <input
              autoFocus
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="搜索"
              aria-label="书内搜索"
            />
          </div>
          <div className="reader-panel-body">
            {searching ? (
              <p className="reader-panel-empty">…</p>
            ) : searchResults.length === 0 ? (
              <p className="reader-panel-empty">{debouncedSearch ? '—' : ''}</p>
            ) : (
              <ul className="search-results">
                {searchResults.map((hit, index) => (
                  <li key={`${hit.cfi}-${index}`}>
                    <button
                      type="button"
                      className="search-result"
                      onClick={() => jumpTo(hit.cfi)}
                    >
                      {hit.label ? (
                        <span className="search-result-label">{hit.label}</span>
                      ) : null}
                      <span className="search-result-excerpt">
                        {hit.excerpt}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      ) : null}

      {panel === 'settings' ? (
        <aside
          className="reader-panel reader-panel-right reader-settings"
          aria-label="阅读设置"
        >
          <div className="reader-panel-head">
            <h2>设置</h2>
            <IconButton
              name="close"
              label="关闭设置"
              onClick={() => setPanel('none')}
            />
          </div>
          <div className="reader-panel-body">
            <div className="setting-block">
              <span className="setting-label">主题</span>
              <div className="theme-options">
                {(['light', 'sepia', 'dark'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`theme-swatch theme-${value} ${reader.theme === value ? 'is-active' : ''}`}
                    onClick={() => updateReader({ theme: value })}
                    aria-label={
                      value === 'light'
                        ? '浅色'
                        : value === 'sepia'
                          ? '护眼'
                          : '深色'
                    }
                  >
                    <span />
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-block">
              <span className="setting-label">字号</span>
              <div className="stepper">
                <button
                  type="button"
                  aria-label="减小字号"
                  onClick={() =>
                    updateReader({
                      fontSize: step(FONT_SIZES, reader.fontSize, -1),
                    })
                  }
                >
                  A-
                </button>
                <span>{reader.fontSize}px</span>
                <button
                  type="button"
                  aria-label="增大字号"
                  onClick={() =>
                    updateReader({
                      fontSize: step(FONT_SIZES, reader.fontSize, 1),
                    })
                  }
                >
                  A+
                </button>
              </div>
            </div>

            <div className="setting-block">
              <span className="setting-label">行距</span>
              <div className="stepper">
                <button
                  type="button"
                  aria-label="减小行距"
                  onClick={() =>
                    updateReader({
                      lineHeight: step(LINE_HEIGHTS, reader.lineHeight, -1),
                    })
                  }
                >
                  <Icon name="minus" size={16} />
                </button>
                <span>{reader.lineHeight.toFixed(1)}</span>
                <button
                  type="button"
                  aria-label="增大行距"
                  onClick={() =>
                    updateReader({
                      lineHeight: step(LINE_HEIGHTS, reader.lineHeight, 1),
                    })
                  }
                >
                  <Icon name="plus" size={16} />
                </button>
              </div>
            </div>

            <div className="setting-block">
              <span className="setting-label">页边距</span>
              <div className="stepper">
                <button
                  type="button"
                  aria-label="减小页边距"
                  onClick={() =>
                    updateReader({ margin: step(MARGINS, reader.margin, -1) })
                  }
                >
                  <Icon name="minus" size={16} />
                </button>
                <span>{reader.margin}px</span>
                <button
                  type="button"
                  aria-label="增大页边距"
                  onClick={() =>
                    updateReader({ margin: step(MARGINS, reader.margin, 1) })
                  }
                >
                  <Icon name="plus" size={16} />
                </button>
              </div>
            </div>

            <div className="setting-block">
              <span className="setting-label">翻页方式</span>
              <div className="segmented">
                <button
                  type="button"
                  className={reader.flow === 'paginated' ? 'is-active' : ''}
                  onClick={() => updateReader({ flow: 'paginated' })}
                >
                  翻页
                </button>
                <button
                  type="button"
                  className={reader.flow === 'scrolled' ? 'is-active' : ''}
                  onClick={() => updateReader({ flow: 'scrolled' })}
                >
                  滚动
                </button>
              </div>
            </div>

            <div className="setting-block">
              <span className="setting-label">仿生阅读</span>
              <div className="segmented">
                <button
                  type="button"
                  className={reader.bionic ? 'is-active' : ''}
                  onClick={() => updateReader({ bionic: true })}
                >
                  开
                </button>
                <button
                  type="button"
                  className={!reader.bionic ? 'is-active' : ''}
                  onClick={() => updateReader({ bionic: false })}
                >
                  关
                </button>
              </div>
            </div>
          </div>
        </aside>
      ) : null}

      {footnote ? (
        <div
          ref={footnoteRef}
          className="footnote-popover"
          style={{ left: footnoteLeft, top: footnoteTop, width: footnoteWidth }}
          role="dialog"
          aria-label="脚注"
        >
          <IconButton
            name="close"
            label="关闭脚注"
            size={15}
            className="footnote-close"
            onClick={() => setFootnote(null)}
          />
          <p>{footnote.text}</p>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmBookmarkId !== null}
        title="删除书签？"
        description="不影响阅读进度。"
        confirmText="删除"
        danger
        onCancel={() => setConfirmBookmarkId(null)}
        onConfirm={() =>
          confirmBookmarkId ? void removeBookmark(confirmBookmarkId) : undefined
        }
      />

      <ConfirmDialog
        open={confirmAnnotationId !== null}
        title="删除标记？"
        description="高亮与笔记将一并移除。"
        confirmText="删除"
        danger
        onCancel={() => setConfirmAnnotationId(null)}
        onConfirm={() => {
          const annotation = annotations.find(
            (item) => item.id === confirmAnnotationId,
          )
          if (annotation) void removeAnnotation(annotation)
        }}
      />

      {selection ? (
        <div
          className="selection-menu"
          style={{
            left: Math.min(
              Math.max(8, selection.rect.left),
              window.innerWidth - 250,
            ),
            top: Math.max(8, selection.rect.top - 46),
          }}
        >
          <button
            type="button"
            onClick={() => void createAnnotation('highlight', 'yellow')}
          >
            高亮
          </button>
          <button
            type="button"
            onClick={() => void createAnnotation('underline', 'green')}
          >
            下划线
          </button>
          <button
            type="button"
            onClick={() => {
              setNoteTarget(selection)
              setNoteText('')
              setSelection(null)
            }}
          >
            笔记
          </button>
          <button type="button" onClick={() => void copySelection()}>
            复制
          </button>
        </div>
      ) : null}

      <Modal
        open={imageSrc !== null}
        title="图片"
        width={900}
        onClose={() => setImageSrc(null)}
      >
        {imageSrc ? (
          <img className="reader-image" src={imageSrc} alt="" />
        ) : null}
      </Modal>

      <Modal
        open={noteTarget !== null}
        title="笔记"
        onClose={() => setNoteTarget(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNoteTarget(null)}>
              取消
            </Button>
            <Button
              disabled={!noteText.trim()}
              onClick={() =>
                void createAnnotation('note', 'yellow', noteText.trim())
              }
            >
              保存
            </Button>
          </>
        }
      >
        <Field label="内容">
          <Textarea
            rows={4}
            value={noteText}
            onChange={(event) => setNoteText(event.target.value)}
          />
        </Field>
      </Modal>
    </div>
  )
}
