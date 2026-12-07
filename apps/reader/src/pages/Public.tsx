import { CATEGORIES, PUBLIC_SORTS } from '@shared/constants'
import type { Book } from '@shared/types'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'


import { PublicBookCard } from '@/components/PublicBookCard'
import { Icon } from '@/components/icons'
import {
  Button,
  EmptyState,
  ErrorState,
  Pagination,
  Select,
  Skeleton,
} from '@/components/ui'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useAsync, useDebouncedValue, useDocumentTitle } from '@/lib/hooks'
import { useToast } from '@/lib/toast'


const PAGE_SIZE = 12

export function PublicPage() {
  useDocumentTitle('公共书库')
  const navigate = useNavigate()
  const toast = useToast()
  const { user } = useAuth()

  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [sort, setSort] = useState('new')
  const [page, setPage] = useState(1)
  const debounced = useDebouncedValue(query, 350)
  const [addingId, setAddingId] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => setPage(1), [debounced, category, sort])

  const catalog = useAsync(
    () =>
      api.public.list({
        q: debounced || undefined,
        category: category === 'all' ? undefined : category,
        sort,
        page,
        pageSize: PAGE_SIZE,
      }),
    [debounced, category, sort, page, refreshKey],
  )

  const library = useAsync(
    () =>
      user
        ? api.books.list({ pageSize: 100 }).then((result) => result.items)
        : Promise.resolve<Book[]>([]),
    [user, refreshKey],
  )

  const ownedIds = useMemo(() => {
    const items = library.data ?? []
    return new Set(
      items
        .map((book) => book.publicBookId)
        .filter((id): id is string => Boolean(id)),
    )
  }, [library.data])

  const add = async (id: string) => {
    if (!user) {
      navigate(`/login?next=${encodeURIComponent('/public')}`)
      return
    }
    setAddingId(id)
    try {
      const result = await api.public.add(id)
      toast.success(result.created ? '已加入' : '已在书房')
      setRefreshKey((key) => key + 1)
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setAddingId(null)
    }
  }

  const total = catalog.data?.total ?? 0

  return (
    <div className="page container">
      <header className="page-head public-head">
        <h1 className="page-title">书库</h1>
      </header>

      <section className="public-filters" aria-label="筛选公共书库">
        <div className="chips">
          <button
            type="button"
            className={`chip ${category === 'all' ? 'is-active' : ''}`}
            onClick={() => setCategory('all')}
          >
            全部
          </button>
          {CATEGORIES.slice(0, 8).map((item) => (
            <button
              key={item.value}
              type="button"
              className={`chip ${category === item.value ? 'is-active' : ''}`}
              onClick={() => setCategory(item.value)}
            >
              {item.label}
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
              aria-label="搜索书库"
            />
          </label>
          <Select
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            aria-label="排序"
            className="select-compact"
          >
            {PUBLIC_SORTS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </Select>
        </div>
      </section>

      {catalog.loading && !catalog.data ? (
        <div className="grid-public">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="public-card public-card-skeleton">
              <Skeleton height={200} radius={10} />
              <Skeleton height={14} width="80%" />
              <Skeleton height={12} width="50%" />
            </div>
          ))}
        </div>
      ) : catalog.error ? (
        <ErrorState message={catalog.error.message} onRetry={catalog.reload} />
      ) : catalog.data && catalog.data.items.length > 0 ? (
        <>
          <div className="grid-public">
            {catalog.data.items.map((item) => (
              <PublicBookCard
                key={item.id}
                item={item}
                onAdd={add}
                adding={addingId === item.id}
                inLibrary={ownedIds.has(item.id)}
              />
            ))}
          </div>
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onChange={setPage}
          />
        </>
      ) : (
        <EmptyState
          icon="globe"
          action={
            debounced ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setQuery('')
                  setCategory('all')
                }}
              >
                清空
              </Button>
            ) : (
              <Button
                size="sm"
                icon="upload"
                onClick={() => navigate('/upload')}
              >
                上传
              </Button>
            )
          }
        />
      )}
    </div>
  )
}
