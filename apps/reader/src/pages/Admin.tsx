import type {
  AdminOverview,
  AdminUser,
  AuditEntry,
  PublicBook,
  Report,
} from '@shared/types'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { BookCover } from '@/components/BookCover'
import { Icon } from '@/components/icons'
import {
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Modal,
  Pagination,
  Skeleton,
  Tabs,
  Textarea,
} from '@/components/ui'
import { api } from '@/lib/api'
import { formatBytes, formatDate } from '@/lib/format'
import { useAsync, useDebouncedValue, useDocumentTitle } from '@/lib/hooks'
import { useToast } from '@/lib/toast'

type AdminTab =
  'overview' | 'moderation' | 'catalog' | 'users' | 'reports' | 'audit'

const STATUS_META: Record<
  PublicBook['status'],
  {
    label: string
    tone: 'neutral' | 'accent' | 'warning' | 'danger' | 'success'
  }
> = {
  pending: { label: '审核中', tone: 'warning' },
  approved: { label: '已上架', tone: 'success' },
  rejected: { label: '未通过', tone: 'danger' },
  removed: { label: '已下架', tone: 'neutral' },
}

export function AdminPage() {
  useDocumentTitle('管理后台')
  const [tab, setTab] = useState<AdminTab>('overview')
  const [refreshKey, setRefreshKey] = useState(0)
  const overview = useAsync(() => api.admin.overview(), [refreshKey])
  const refresh = () => setRefreshKey((key) => key + 1)

  return (
    <div className="page admin-page container">
      <header className="page-head">
        <h1 className="page-title">管理</h1>
      </header>

      <Tabs
        items={[
          { id: 'overview', label: '概览' },
          {
            id: 'moderation',
            label: '审核',
            count: overview.data?.pendingSubmissions,
          },
          { id: 'catalog', label: '书目' },
          { id: 'users', label: '用户' },
          { id: 'reports', label: '举报', count: overview.data?.openReports },
          { id: 'audit', label: '日志' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'overview' ? (
        <OverviewTab
          overview={overview.data}
          loading={overview.loading}
          error={overview.error}
          onRetry={overview.reload}
        />
      ) : null}
      {tab === 'moderation' ? (
        <ModerationTab refreshKey={refreshKey} onChanged={refresh} />
      ) : null}
      {tab === 'catalog' ? (
        <CatalogTab refreshKey={refreshKey} onChanged={refresh} />
      ) : null}
      {tab === 'users' ? (
        <UsersTab refreshKey={refreshKey} onChanged={refresh} />
      ) : null}
      {tab === 'reports' ? (
        <ReportsTab refreshKey={refreshKey} onChanged={refresh} />
      ) : null}
      {tab === 'audit' ? <AuditTab refreshKey={refreshKey} /> : null}
    </div>
  )
}

/* ------------------------------------------------------------------ overview */

function OverviewTab({
  overview,
  loading,
  error,
  onRetry,
}: {
  overview: AdminOverview | null
  loading: boolean
  error: Error | null
  onRetry: () => void
}) {
  if (loading && !overview) {
    return (
      <div className="stat-grid">
        {Array.from({ length: 8 }).map((_, index) => (
          <Skeleton key={index} height={92} radius={12} />
        ))}
      </div>
    )
  }
  if (error || !overview)
    return (
      <ErrorState message={error?.message ?? '加载失败'} onRetry={onRetry} />
    )

  const stats = [
    { label: '用户', value: overview.users },
    { label: '书籍', value: overview.books },
    { label: '公共', value: overview.publicBooks },
    { label: '书评', value: overview.reviews },
    { label: '活跃', value: overview.activeReaders7d },
    { label: '举报', value: overview.openReports },
    { label: '存储', value: formatBytes(overview.storageBytes) },
    { label: '封禁', value: overview.bannedUsers },
  ]

  const maxSignups = Math.max(
    1,
    ...overview.signupsByDay.map((item) => item.count),
  )

  return (
    <div className="admin-section">
      <div className="stat-grid">
        {stats.map((stat) => (
          <div key={stat.label} className="stat-card">
            <span className="stat-label">{stat.label}</span>
            <strong className="stat-value">{stat.value}</strong>
          </div>
        ))}
      </div>

      <div className="admin-grid-2">
        <section className="admin-card">
          <div className="admin-card-head">
            <h2>注册</h2>
          </div>
          <div
            className="bar-chart"
            role="img"
            aria-label="近 7 日注册用户柱状图"
          >
            {overview.signupsByDay.map((item) => (
              <div key={item.day} className="bar-chart-col">
                <span className="bar-chart-value">{item.count}</span>
                <span
                  className="bar-chart-bar"
                  style={{
                    height: `${Math.max(4, (item.count / maxSignups) * 100)}%`,
                  }}
                />
                <span className="bar-chart-label">{item.day.slice(5)}</span>
              </div>
            ))}
            {overview.signupsByDay.length === 0 ? (
              <p className="muted">—</p>
            ) : null}
          </div>
        </section>

        <section className="admin-card">
          <div className="admin-card-head">
            <h2>收藏</h2>
          </div>
          <ol className="top-list">
            {overview.topBooks.map((book, index) => (
              <li key={book.id}>
                <span className="top-index">{index + 1}</span>
                <Link to={`/public/${book.id}`} className="top-title">
                  {book.title}
                </Link>
                <span className="top-meta">
                  {book.addCount} · {book.rating ? book.rating.toFixed(1) : '—'}
                </span>
              </li>
            ))}
            {overview.topBooks.length === 0 ? <p className="muted">—</p> : null}
          </ol>
        </section>
      </div>

      <section className="admin-card">
        <div className="admin-card-head">
          <h2>提交</h2>
        </div>
        {overview.recentSubmissions.length === 0 ? (
          <p className="muted">—</p>
        ) : (
          <ul className="admin-mini-list">
            {overview.recentSubmissions.map((item) => (
              <li key={item.id}>
                <BookCover
                  coverUrl={item.coverUrl}
                  title={item.title}
                  author={item.author}
                  className="admin-mini-cover"
                />
                <div>
                  <Link to={`/public/${item.id}`}>{item.title}</Link>
                  <p>
                    {item.uploaderName || '匿名'} · {formatDate(item.createdAt)}{' '}
                    · {STATUS_META[item.status].label}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/* ---------------------------------------------------------------- moderation */

function ModerationTab({
  refreshKey,
  onChanged,
}: {
  refreshKey: number
  onChanged: () => void
}) {
  const toast = useToast()
  const [page, setPage] = useState(1)
  const [action, setAction] = useState<{
    type: 'approve' | 'reject'
    item: PublicBook
  } | null>(null)
  const [note, setNote] = useState('')
  const [working, setWorking] = useState(false)

  const list = useAsync(
    () => api.admin.submissions({ status: 'pending', page, pageSize: 10 }),
    [page, refreshKey],
  )

  useEffect(() => setPage(1), [refreshKey])

  const submit = async () => {
    if (!action) return
    if (action.type === 'reject' && !note.trim()) {
      toast.error('请填写拒绝原因')
      return
    }
    setWorking(true)
    try {
      if (action.type === 'approve') {
        await api.admin.approve(action.item.id, note.trim() || undefined)
        toast.success('已上架')
      } else {
        await api.admin.reject(action.item.id, note.trim())
        toast.success('已退回')
      }
      setAction(null)
      setNote('')
      list.reload()
      onChanged()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-card-head">
        <h2>待审 {list.data?.total ?? 0}</h2>
      </div>

      {list.loading && !list.data ? (
        <div className="admin-stack">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} height={140} radius={12} />
          ))}
        </div>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : list.data && list.data.items.length > 0 ? (
        <div className="admin-stack">
          {list.data.items.map((item) => (
            <article key={item.id} className="mod-card">
              <BookCover
                coverUrl={item.coverUrl}
                title={item.title}
                author={item.author}
                className="mod-cover"
              />
              <div className="mod-body">
                <div className="mod-head">
                  <h3>{item.title}</h3>
                  <Badge tone="warning">待审</Badge>
                </div>
                <p className="mod-meta">
                  {item.author || '—'} · {formatBytes(item.fileSize)} ·{' '}
                  {item.uploaderName || '—'} · {formatDate(item.createdAt)}
                </p>
                <p className="mod-desc">{item.description}</p>
                <div className="mod-actions">
                  <a
                    className="btn btn-ghost btn-sm"
                    href={api.admin.submissionFileUrl(item.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Icon name="download" size={16} /> 下载
                  </a>
                  <Link
                    className="btn btn-ghost btn-sm"
                    to={`/public/${item.id}`}
                    target="_blank"
                  >
                    <Icon name="eye" size={16} /> 详情
                  </Link>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setAction({ type: 'reject', item })
                      setNote('')
                    }}
                  >
                    退回
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setAction({ type: 'approve', item })
                      setNote('')
                    }}
                    icon="check"
                  >
                    上架
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState icon="checkCircle" />
      )}

      {list.data ? (
        <Pagination
          page={page}
          pageSize={list.data.pageSize}
          total={list.data.total}
          onChange={setPage}
        />
      ) : null}

      <Modal
        open={action !== null}
        title={action?.type === 'approve' ? '上架？' : '退回？'}
        onClose={() => setAction(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAction(null)}>
              取消
            </Button>
            <Button
              variant={action?.type === 'reject' ? 'danger' : 'primary'}
              loading={working}
              onClick={submit}
            >
              {action?.type === 'approve' ? '确认上架' : '确认退回'}
            </Button>
          </>
        }
      >
        <Field label={action?.type === 'approve' ? '备注' : '原因'}>
          <Textarea
            rows={3}
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
      </Modal>
    </div>
  )
}

/* ------------------------------------------------------------------- catalog */

function CatalogTab({
  refreshKey,
  onChanged,
}: {
  refreshKey: number
  onChanged: () => void
}) {
  const toast = useToast()
  const [status, setStatus] = useState('approved')
  const [query, setQuery] = useState('')
  const debounced = useDebouncedValue(query, 350)
  const [page, setPage] = useState(1)
  const [removeTarget, setRemoveTarget] = useState<PublicBook | null>(null)
  const [purgeTarget, setPurgeTarget] = useState<PublicBook | null>(null)
  const [note, setNote] = useState('')
  const [working, setWorking] = useState(false)

  useEffect(() => setPage(1), [status, debounced, refreshKey])

  const list = useAsync(
    () => api.admin.submissions({ status, q: debounced || undefined, page }),
    [status, debounced, page, refreshKey],
  )

  const remove = async () => {
    if (!removeTarget) return
    setWorking(true)
    try {
      await api.admin.removeBook(removeTarget.id, note.trim() || '因违规下架')
      toast.success('已下架')
      setRemoveTarget(null)
      setNote('')
      list.reload()
      onChanged()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setWorking(false)
    }
  }

  const purge = async () => {
    if (!purgeTarget) return
    setWorking(true)
    try {
      const result = await api.admin.purgeSubmission(purgeTarget.id)
      toast.success(
        result.removedBooks > 0
          ? `已删除（移除 ${result.removedBooks} 个书架）`
          : '已删除',
      )
      setPurgeTarget(null)
      list.reload()
      onChanged()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-toolbar">
        <div className="chips">
          {[
            { value: 'approved', label: '已上架' },
            { value: 'pending', label: '审核中' },
            { value: 'rejected', label: '未通过' },
            { value: 'removed', label: '已下架' },
            { value: 'all', label: '全部' },
          ].map((item) => (
            <button
              key={item.value}
              type="button"
              className={`chip ${status === item.value ? 'is-active' : ''}`}
              onClick={() => setStatus(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="search-box">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索"
          />
        </label>
      </div>

      {list.loading && !list.data ? (
        <Skeleton height={240} radius={12} />
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : list.data && list.data.items.length > 0 ? (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>书</th>
                <th>状态</th>
                <th>收藏</th>
                <th>评分</th>
                <th>提交</th>
                <th>时间</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="table-book">
                      <BookCover
                        coverUrl={item.coverUrl}
                        title={item.title}
                        author={item.author}
                        className="table-cover"
                      />
                      <div>
                        <Link to={`/public/${item.id}`} target="_blank">
                          {item.title}
                        </Link>
                        <span>{item.author}</span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <Badge tone={STATUS_META[item.status].tone}>
                      {STATUS_META[item.status].label}
                    </Badge>
                  </td>
                  <td>{item.addCount}</td>
                  <td>{item.rating ? item.rating.toFixed(1) : '—'}</td>
                  <td>{item.uploaderName || '匿名'}</td>
                  <td className="muted">
                    {formatDate(item.publishedAt ?? item.createdAt)}
                  </td>
                  <td>
                    <div className="table-actions">
                      {item.status === 'approved' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setRemoveTarget(item)
                            setNote('')
                          }}
                        >
                          下架
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setPurgeTarget(item)}
                      >
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon="book" />
      )}

      {list.data ? (
        <Pagination
          page={page}
          pageSize={list.data.pageSize}
          total={list.data.total}
          onChange={setPage}
        />
      ) : null}

      <Modal
        open={removeTarget !== null}
        title="下架？"
        onClose={() => setRemoveTarget(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoveTarget(null)}>
              取消
            </Button>
            <Button variant="danger" loading={working} onClick={remove}>
              确认下架
            </Button>
          </>
        }
      >
        <Field label="原因">
          <Textarea
            rows={3}
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
      </Modal>

      <ConfirmDialog
        open={purgeTarget !== null}
        title="删除文件？"
        description={
          purgeTarget
            ? `将从对象存储删除《${purgeTarget.title}》及封面；${purgeTarget.readerCount ?? 0} 个书架会一并移除。此操作不可恢复。`
            : undefined
        }
        confirmText={working ? '删除中…' : '删除'}
        danger
        loading={working}
        onCancel={() => setPurgeTarget(null)}
        onConfirm={() => void purge()}
      />
    </div>
  )
}

/* --------------------------------------------------------------------- users */

function UsersTab({
  refreshKey,
  onChanged,
}: {
  refreshKey: number
  onChanged: () => void
}) {
  const toast = useToast()
  const [query, setQuery] = useState('')
  const debounced = useDebouncedValue(query, 350)
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(1)
  const [pending, setPending] = useState<{
    user: AdminUser
    patch: { role?: string; status?: string }
  } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null)
  const [working, setWorking] = useState(false)

  useEffect(() => setPage(1), [debounced, status, refreshKey])

  const list = useAsync(
    () =>
      api.admin.users({
        q: debounced || undefined,
        status: status === 'all' ? undefined : status,
        page,
      }),
    [debounced, status, page, refreshKey],
  )

  const apply = async () => {
    if (!pending) return
    setWorking(true)
    try {
      await api.admin.updateUser(pending.user.id, pending.patch)
      toast.success('已更新')
      setPending(null)
      list.reload()
      onChanged()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setWorking(false)
    }
  }

  const deleteUser = async () => {
    if (!deleteTarget) return
    setWorking(true)
    try {
      const result = await api.admin.deleteUser(deleteTarget.id)
      toast.success(
        result.removedBooks > 0
          ? `已删除（移除 ${result.removedBooks} 个书架）`
          : '已删除',
      )
      setDeleteTarget(null)
      list.reload()
      onChanged()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-toolbar">
        <div className="chips">
          {[
            { value: 'all', label: '全部' },
            { value: 'active', label: '正常' },
            { value: 'banned', label: '已封禁' },
          ].map((item) => (
            <button
              key={item.value}
              type="button"
              className={`chip ${status === item.value ? 'is-active' : ''}`}
              onClick={() => setStatus(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="search-box">
          <Icon name="search" size={17} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索"
          />
        </label>
      </div>

      {list.loading && !list.data ? (
        <Skeleton height={240} radius={12} />
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : list.data ? (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>用户</th>
                <th>角色</th>
                <th>状态</th>
                <th>书</th>
                <th>投稿</th>
                <th>登录</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((user) => (
                <tr key={user.id}>
                  <td>
                    <div className="table-user">
                      <Avatar name={user.name} size={28} />
                      <div>
                        <strong>{user.name}</strong>
                        <span>{user.email}</span>
                      </div>
                    </div>
                  </td>
                  <td>
                    {user.role === 'admin' ? (
                      <Badge tone="accent">管理员</Badge>
                    ) : (
                      '读者'
                    )}
                  </td>
                  <td>
                    {user.status === 'banned' ? (
                      <Badge tone="danger">已封禁</Badge>
                    ) : (
                      <Badge tone="success">正常</Badge>
                    )}
                  </td>
                  <td>{user.bookCount}</td>
                  <td>{user.publicBookCount}</td>
                  <td className="muted">{formatDate(user.lastLoginAt)}</td>
                  <td>
                    <div className="table-actions">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setPending({
                            user,
                            patch: {
                              role: user.role === 'admin' ? 'user' : 'admin',
                            },
                          })
                        }
                      >
                        {user.role === 'admin' ? '取消管理员' : '设为管理员'}
                      </Button>
                      <Button
                        size="sm"
                        variant={
                          user.status === 'banned' ? 'secondary' : 'danger'
                        }
                        onClick={() =>
                          setPending({
                            user,
                            patch: {
                              status:
                                user.status === 'banned' ? 'active' : 'banned',
                            },
                          })
                        }
                      >
                        {user.status === 'banned' ? '解封' : '封禁'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setDeleteTarget(user)}
                      >
                        删除
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {list.data ? (
        <Pagination
          page={page}
          pageSize={list.data.pageSize}
          total={list.data.total}
          onChange={setPage}
        />
      ) : null}

      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.patch.role
            ? pending.patch.role === 'admin'
              ? '设为管理员？'
              : '取消管理员权限？'
            : pending?.patch.status === 'banned'
              ? '封禁这个用户？'
              : '解除封禁？'
        }
        confirmText="确认"
        danger={pending?.patch.status === 'banned'}
        loading={working}
        onCancel={() => setPending(null)}
        onConfirm={apply}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除用户？"
        description={
          deleteTarget
            ? `将永久删除 ${deleteTarget.name} 的书籍、文件与书评，账号无法恢复。`
            : undefined
        }
        confirmText={working ? '删除中…' : '删除'}
        danger
        loading={working}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void deleteUser()}
      />
    </div>
  )
}

/* ------------------------------------------------------------------- reports */

function ReportsTab({
  refreshKey,
  onChanged,
}: {
  refreshKey: number
  onChanged: () => void
}) {
  const toast = useToast()
  const [status, setStatus] = useState('open')
  const [page, setPage] = useState(1)
  const [target, setTarget] = useState<{
    report: Report
    action: string
  } | null>(null)
  const [note, setNote] = useState('')
  const [working, setWorking] = useState(false)

  useEffect(() => setPage(1), [status, refreshKey])

  const list = useAsync(
    () => api.admin.reports({ status, page }),
    [status, page, refreshKey],
  )

  const apply = async () => {
    if (!target) return
    setWorking(true)
    try {
      await api.admin.resolveReport(
        target.report.id,
        target.action,
        note.trim() || undefined,
      )
      toast.success('已处理')
      setTarget(null)
      setNote('')
      list.reload()
      onChanged()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setWorking(false)
    }
  }

  const actions: { action: string; label: string }[] = [
    { action: 'dismiss', label: '驳回' },
    { action: 'resolve', label: '处理' },
    { action: 'hide_review', label: '隐藏' },
    { action: 'remove_book', label: '下架' },
    { action: 'ban_user', label: '封禁' },
  ]

  return (
    <div className="admin-section">
      <div className="admin-toolbar">
        <div className="chips">
          {[
            { value: 'open', label: '待处理' },
            { value: 'resolved', label: '已处理' },
            { value: 'dismissed', label: '已驳回' },
            { value: 'all', label: '全部' },
          ].map((item) => (
            <button
              key={item.value}
              type="button"
              className={`chip ${status === item.value ? 'is-active' : ''}`}
              onClick={() => setStatus(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {list.loading && !list.data ? (
        <Skeleton height={200} radius={12} />
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : list.data && list.data.items.length > 0 ? (
        <div className="report-list">
          {list.data.items.map((report) => (
            <article key={report.id} className="report-card">
              <div className="report-head">
                <Badge tone={report.status === 'open' ? 'warning' : 'neutral'}>
                  {report.status === 'open'
                    ? '待处理'
                    : report.status === 'resolved'
                      ? '已处理'
                      : '已驳回'}
                </Badge>
                <span className="report-time">
                  {formatDate(report.createdAt)}
                </span>
              </div>
              <p className="report-target">{report.targetLabel}</p>
              <p className="report-reason">
                <strong>{report.reason}</strong>
              </p>
              <p className="report-reporter">{report.reporterName}</p>
              {report.resolutionNote ? (
                <p className="report-note">{report.resolutionNote}</p>
              ) : null}
              {report.status === 'open' ? (
                <div className="report-actions">
                  {actions.map((item) => (
                    <Button
                      key={item.action}
                      size="sm"
                      variant={
                        item.action === 'dismiss'
                          ? 'ghost'
                          : item.action === 'ban_user' ||
                              item.action === 'remove_book'
                            ? 'danger'
                            : 'secondary'
                      }
                      onClick={() => {
                        setTarget({ report, action: item.action })
                        setNote('')
                      }}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <EmptyState icon="shield" />
      )}

      {list.data ? (
        <Pagination
          page={page}
          pageSize={list.data.pageSize}
          total={list.data.total}
          onChange={setPage}
        />
      ) : null}

      <Modal
        open={target !== null}
        title="处理"
        onClose={() => setTarget(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTarget(null)}>
              取消
            </Button>
            <Button loading={working} onClick={apply}>
              确认处理
            </Button>
          </>
        }
      >
        <Field label="说明">
          <Textarea
            rows={3}
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
      </Modal>
    </div>
  )
}

/* --------------------------------------------------------------------- audit */

function AuditTab({ refreshKey }: { refreshKey: number }) {
  const [page, setPage] = useState(1)
  const list = useAsync(() => api.admin.audit(page), [page, refreshKey])

  return (
    <div className="admin-section">
      <div className="admin-card">
        <div className="admin-card-head">
          <h2>日志</h2>
        </div>
        {list.loading && !list.data ? (
          <Skeleton height={240} radius={12} />
        ) : list.error ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : list.data && list.data.items.length > 0 ? (
          <div className="audit-list">
            {list.data.items.map((entry: AuditEntry) => (
              <div key={entry.id} className="audit-row">
                <span className="audit-action">{entry.action}</span>
                <span className="audit-target">
                  {entry.targetType} · {entry.targetId.slice(0, 8)}
                </span>
                <span className="audit-actor">{entry.actorName || '系统'}</span>
                <span className="audit-time">
                  {formatDate(entry.createdAt)}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">—</p>
        )}
        {list.data ? (
          <Pagination
            page={page}
            pageSize={list.data.pageSize}
            total={list.data.total}
            onChange={setPage}
          />
        ) : null}
      </div>
    </div>
  )
}
