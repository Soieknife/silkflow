import { BOOK_STATUSES, type BookStatus } from '@shared/constants'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'


import { BookCard } from '@/components/BookCard'
import { BookCover } from '@/components/BookCover'
import { Icon } from '@/components/icons'
import {
  Button,
  EmptyState,
  ErrorState,
  Pagination,
  ProgressBar,
  Select,
  Skeleton,
} from '@/components/ui'
import { api } from '@/lib/api'
import { formatPercent, statusLabel } from '@/lib/format'
import { useAsync, useDebouncedValue, useDocumentTitle } from '@/lib/hooks'


const PAGE_SIZE = 24

export function LibraryPage() {
  useDocumentTitle('书房')
  const navigate = useNavigate()

  const [status, setStatus] = useState<'all' | BookStatus>('all')
  const [sort, setSort] = useState('recent')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const debounced = useDebouncedValue(query, 350)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    setPage(1)
  }, [status, sort, debounced])

  const books = useAsync(
    () =>
      api.books.list({
        status: status === 'all' ? undefined : status,
        q: debounced || undefined,
        sort,
        page,
        pageSize: PAGE_SIZE,
      }),
    [status, sort, debounced, page, refreshKey],
  )

  const me = useAsync(() => api.me.get(), [refreshKey])
  const recent = useAsync(
    () => api.books.list({ sort: 'recent', pageSize: 6 }),
    [refreshKey],
  )

  const stats = me.data?.stats
  const continueBook = recent.data?.items.find(
    (book) => book.progress > 0 && book.status !== 'finished',
  )

  const refreshAll = () => setRefreshKey((key) => key + 1)

  return (
    <div className="page container">
      <header className="page-head library-head">
        <h1 className="page-title">书房</h1>
        <div className="page-head-actions">
          <Button icon="upload" onClick={() => navigate('/upload')}>
            上传
          </Button>
        </div>
      </header>

      {continueBook ? (
        <section className="continue-card">
          <button
            type="button"
            className="continue-cover"
            onClick={() => navigate(`/read/${continueBook.id}`)}
            aria-label={continueBook.title}
          >
            <BookCover
              coverUrl={continueBook.coverUrl}
              title={continueBook.title}
              author={continueBook.author}
            />
          </button>
          <div className="continue-body">
            <h2>{continueBook.title}</h2>
            <div className="continue-progress">
              <ProgressBar value={continueBook.progress} height={5} />
              <span>{formatPercent(continueBook.progress)}</span>
            </div>
          </div>
          <div className="continue-actions">
            <Button
              onClick={() => navigate(`/read/${continueBook.id}`)}
              iconRight="arrowRight"
            >
              继续读
            </Button>
          </div>
        </section>
      ) : null}

      <section className="toolbar" aria-label="筛选">
        <div className="chips" role="group">
          <button
            type="button"
            className={`chip ${status === 'all' ? 'is-active' : ''}`}
            onClick={() => setStatus('all')}
          >
            全部
          </button>
          {BOOK_STATUSES.map((value) => (
            <button
              key={value}
              type="button"
              className={`chip ${status === value ? 'is-active' : ''}`}
              onClick={() => setStatus(value)}
            >
              {statusLabel(value)}
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          <label className="search-box">
            <Icon name="search" size={17} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索"
              aria-label="搜索"
            />
          </label>
          <Select
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            aria-label="排序"
            className="select-compact"
          >
            <option value="recent">最近</option>
            <option value="added">添加</option>
            <option value="title">书名</option>
          </Select>
        </div>
      </section>

      {books.loading && !books.data ? (
        <div className="grid-books">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="book-card book-card-skeleton">
              <Skeleton height={240} radius={12} />
              <Skeleton height={14} width="70%" />
              <Skeleton height={12} width="40%" />
            </div>
          ))}
        </div>
      ) : books.error ? (
        <ErrorState message={books.error.message} onRetry={books.reload} />
      ) : books.data && books.data.items.length > 0 ? (
        <>
          <div className="grid-books">
            {books.data.items.map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onChanged={refreshAll}
                onRemoved={refreshAll}
              />
            ))}
          </div>
          <Pagination
            page={books.data.page}
            pageSize={books.data.pageSize}
            total={books.data.total}
            onChange={setPage}
          />
        </>
      ) : stats && stats.books === 0 && !debounced && status === 'all' ? (
        <div className="empty-hero">
          <EmptyState
            icon="upload"
            action={
              <Button icon="upload" onClick={() => navigate('/upload')}>
                上传
              </Button>
            }
          />
        </div>
      ) : (
        <EmptyState
          icon="search"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setQuery('')
                setStatus('all')
              }}
            >
              清空
            </Button>
          }
        />
      )}
    </div>
  )
}
