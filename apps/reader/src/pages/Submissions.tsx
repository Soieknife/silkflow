import type { PublicBook } from '@shared/types'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { BookCover } from '@/components/BookCover'
import { Icon } from '@/components/icons'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Skeleton,
} from '@/components/ui'
import { api } from '@/lib/api'
import { categoryLabel, formatBytes, formatDate } from '@/lib/format'
import { useAsync, useDocumentTitle } from '@/lib/hooks'
import { useToast } from '@/lib/toast'

const STATUS_META = {
  pending: { label: '审核中', tone: 'warning' as const },
  approved: { label: '已上架', tone: 'success' as const },
  rejected: { label: '未通过', tone: 'danger' as const },
  removed: { label: '已下架', tone: 'neutral' as const },
}

export function SubmissionsPage() {
  useDocumentTitle('我的投稿')
  const navigate = useNavigate()
  const toast = useToast()
  const [refreshKey, setRefreshKey] = useState(0)
  const [withdraw, setWithdraw] = useState<PublicBook | null>(null)
  const [working, setWorking] = useState(false)

  const submissions = useAsync(() => api.submissions.mine(), [refreshKey])

  const confirmWithdraw = async () => {
    if (!withdraw) return
    setWorking(true)
    try {
      await api.submissions.withdraw(withdraw.id)
      toast.success('已撤回')
      setWithdraw(null)
      setRefreshKey((key) => key + 1)
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="page container">
      <header className="page-head">
        <h1 className="page-title">投稿</h1>
      </header>

      {submissions.loading && !submissions.data ? (
        <div className="submission-list">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="submission">
              <Skeleton height={96} width={68} radius={8} />
              <div className="submission-body">
                <Skeleton height={16} width="45%" />
                <Skeleton height={12} width="70%" />
              </div>
            </div>
          ))}
        </div>
      ) : submissions.error ? (
        <ErrorState
          message={submissions.error.message}
          onRetry={submissions.reload}
        />
      ) : submissions.data && submissions.data.items.length > 0 ? (
        <div className="submission-list">
          {submissions.data.items.map((item) => {
            const meta = STATUS_META[item.status]
            return (
              <article key={item.id} className="submission">
                <Link to={`/public/${item.id}`} className="submission-cover">
                  <BookCover
                    coverUrl={item.coverUrl}
                    title={item.title}
                    author={item.author}
                  />
                </Link>
                <div className="submission-body">
                  <div className="submission-head">
                    <Link
                      to={`/public/${item.id}`}
                      className="submission-title"
                    >
                      {item.title}
                    </Link>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </div>
                  <p className="submission-meta">
                    {item.author || '—'} · {categoryLabel(item.category)} ·{' '}
                    {formatBytes(item.fileSize)} · {formatDate(item.createdAt)}
                  </p>
                  {item.reviewNote ? (
                    <p
                      className={`submission-note ${item.status === 'rejected' ? 'is-warning' : ''}`}
                    >
                      <Icon name="alert" size={14} /> {item.reviewNote}
                    </p>
                  ) : null}
                  <p className="submission-stats">
                    {item.addCount} · {item.reviewCount}
                    {item.rating ? ` · ${item.rating.toFixed(1)}` : ''}
                  </p>
                  <div className="submission-actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => navigate(`/public/${item.id}`)}
                      iconRight="arrowRight"
                    >
                      查看
                    </Button>
                    {item.status === 'pending' ? (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setWithdraw(item)}
                      >
                        撤回
                      </Button>
                    ) : null}
                    {item.status === 'rejected' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => navigate('/library')}
                      >
                        重新提交
                      </Button>
                    ) : null}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      ) : (
        <EmptyState
          icon="list"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/library')}
            >
              书房
            </Button>
          }
        />
      )}

      <ConfirmDialog
        open={withdraw !== null}
        title="撤回？"
        description="提交的文件将被删除。"
        confirmText="确认撤回"
        danger
        loading={working}
        onCancel={() => setWithdraw(null)}
        onConfirm={confirmWithdraw}
      />
    </div>
  )
}
