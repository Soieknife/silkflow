import { REPORT_REASONS, LIMITS } from '@shared/constants'
import type { Review } from '@shared/types'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'

import { BookCover } from '@/components/BookCover'
import { Icon } from '@/components/icons'
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Modal,
  Pagination,
  ProgressBar,
  RatingStars,
  Select,
  Textarea,
} from '@/components/ui'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import {
  categoryLabel,
  formatBytes,
  formatDate,
  languageLabel,
  ratingLabel,
} from '@/lib/format'
import { useAsync, useDocumentTitle } from '@/lib/hooks'
import { useToast } from '@/lib/toast'

export function PublicDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const here = useLocation()
  const toast = useToast()
  const { user } = useAuth()

  const [refreshKey, setRefreshKey] = useState(0)
  const [reviewPage, setReviewPage] = useState(1)
  const [adding, setAdding] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportTarget, setReportTarget] = useState<'book' | 'review' | null>(
    null,
  )
  const [reportReviewId, setReportReviewId] = useState<string | null>(null)
  const [reportReason, setReportReason] = useState<string>(REPORT_REASONS[0])
  const [reporting, setReporting] = useState(false)

  const detail = useAsync(() => api.public.get(id!), [id, refreshKey])
  useDocumentTitle(detail.data?.title ?? '书籍详情')

  const reviews = useAsync(
    () => api.public.reviews(id!, reviewPage, 8),
    [id, reviewPage, refreshKey],
  )

  useEffect(() => {
    setReviewPage(1)
  }, [id])

  const addToLibrary = async () => {
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(here.pathname)}`)
      return
    }
    setAdding(true)
    try {
      const result = await api.public.add(id!)
      toast.success(result.created ? '已加入' : '已在书房')
      setRefreshKey((key) => key + 1)
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setAdding(false)
    }
  }

  const submitReview = async (rating: number, content: string) => {
    try {
      if (detail.data?.myReview) {
        await api.reviews.update(detail.data.myReview.id, { rating, content })
        toast.success('已保存')
      } else {
        await api.public.createReview(id!, { rating, content })
        toast.success('已发表')
      }
      setRefreshKey((key) => key + 1)
    } catch (error) {
      toast.error((error as Error).message)
      throw error
    }
  }

  const deleteReview = async (review: Review) => {
    try {
      await api.reviews.remove(review.id)
      toast.success('已删除')
      setRefreshKey((key) => key + 1)
    } catch (error) {
      toast.error((error as Error).message)
    }
  }

  const submitReport = async () => {
    if (!reportTarget) return
    setReporting(true)
    try {
      await api.reports.create({
        targetType: reportTarget === 'book' ? 'public_book' : 'review',
        targetId: reportTarget === 'book' ? id! : reportReviewId!,
        reason: reportReason,
      })
      toast.success('已举报')
      setReportOpen(false)
      setReportTarget(null)
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setReporting(false)
    }
  }

  if (detail.loading && !detail.data) {
    return (
      <div className="page container">
        <div className="detail-skeleton">
          <div className="skeleton skeleton-cover" />
          <div className="detail-skeleton-body">
            <div className="skeleton" style={{ height: 28, width: '60%' }} />
            <div className="skeleton" style={{ height: 16, width: '30%' }} />
            <div className="skeleton" style={{ height: 80, width: '100%' }} />
          </div>
        </div>
      </div>
    )
  }

  if (detail.error || !detail.data) {
    return (
      <div className="page container">
        <ErrorState
          message={detail.error?.message ?? '书籍不存在'}
          onRetry={detail.reload}
        />
      </div>
    )
  }

  const item = detail.data
  const summary = item.summary
  const distributionTotal = summary.count || 1
  const pendingNotice = item.status !== 'approved'

  return (
    <div className="page detail-page container">
      <button type="button" className="back-link" onClick={() => navigate(-1)}>
        <Icon name="arrowLeft" size={16} /> 返回
      </button>

      {pendingNotice ? (
        <div className={`notice notice-${item.status}`}>
          <Icon name="alert" size={17} />
          <div>
            <strong>
              {item.status === 'pending'
                ? '审核中'
                : item.status === 'rejected'
                  ? '未通过'
                  : '已下架'}
            </strong>
            {item.reviewNote ? <p>{item.reviewNote}</p> : null}
          </div>
        </div>
      ) : null}

      <section className="detail-hero">
        <div className="detail-cover">
          <BookCover
            coverUrl={item.coverUrl}
            title={item.title}
            author={item.author}
          />
        </div>
        <div className="detail-info">
          <div className="detail-badges">
            <Badge tone="neutral">{categoryLabel(item.category)}</Badge>
            <Badge tone="neutral">{languageLabel(item.language)}</Badge>
            {item.tags.map((tag) => (
              <Badge key={tag} tone="accent">
                {tag}
              </Badge>
            ))}
          </div>
          <h1>{item.title}</h1>
          <p className="detail-author">{item.author}</p>

          <div className="detail-rating">
            <RatingStars value={item.rating} size={17} />
            <strong>{ratingLabel(item.rating)}</strong>
          </div>

          {item.description ? (
            <p className="detail-description">{item.description}</p>
          ) : null}

          <div className="detail-actions">
            {item.myBookId ? (
              <>
                <Button
                  iconRight="arrowRight"
                  onClick={() => navigate(`/read/${item.myBookId}`)}
                >
                  阅读
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => navigate('/library')}
                >
                  书房
                </Button>
              </>
            ) : (
              <Button loading={adding} onClick={addToLibrary} icon="plus">
                加入
              </Button>
            )}
            {item.status === 'approved' && user ? (
              <a
                className="btn btn-ghost"
                href={`/api/public/${item.id}/file?download=1`}
                download
              >
                <Icon name="download" size={18} />
                <span>下载</span>
              </a>
            ) : null}
          </div>

          <dl className="detail-meta">
            <div>
              <dt>大小</dt>
              <dd>{formatBytes(item.fileSize)}</dd>
            </div>
            <div>
              <dt>分享</dt>
              <dd>{item.uploaderName || '—'}</dd>
            </div>
            <div>
              <dt>上架</dt>
              <dd>{formatDate(item.publishedAt ?? item.createdAt)}</dd>
            </div>
          </dl>

          <button
            type="button"
            className="text-link text-link-muted"
            onClick={() => {
              if (!user) {
                navigate(`/login?next=${encodeURIComponent(here.pathname)}`)
                return
              }
              setReportTarget('book')
              setReportOpen(true)
            }}
          >
            <Icon name="alert" size={14} /> 举报
          </button>
        </div>
      </section>

      <section className="reviews" id="reviews">
        <div className="reviews-head">
          <h2>书评</h2>
          <span className="muted">{summary.count}</span>
        </div>

        <div className="reviews-summary">
          <div className="reviews-score">
            <strong>{ratingLabel(item.rating)}</strong>
            <RatingStars value={item.rating} size={16} />
          </div>
          <div className="reviews-distribution">
            {[5, 4, 3, 2, 1].map((star) => {
              const count =
                summary.distribution[
                  String(star) as '1' | '2' | '3' | '4' | '5'
                ]
              return (
                <div key={star} className="distribution-row">
                  <span>{star} 星</span>
                  <ProgressBar
                    value={count / distributionTotal}
                    tone="accent"
                    height={6}
                  />
                  <span className="distribution-count">{count}</span>
                </div>
              )
            })}
          </div>
        </div>

        {user && item.status === 'approved' ? (
          <ReviewComposer
            initial={item.myReview}
            onSubmit={submitReview}
            onDelete={deleteReview}
          />
        ) : null}

        {reviews.loading && !reviews.data ? (
          <div className="review-list">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="review">
                <div className="skeleton" style={{ height: 16, width: 120 }} />
                <div
                  className="skeleton"
                  style={{ height: 48, width: '100%' }}
                />
              </div>
            ))}
          </div>
        ) : reviews.data && reviews.data.items.length > 0 ? (
          <>
            <ul className="review-list">
              {reviews.data.items.map((review) => (
                <li
                  key={review.id}
                  className={`review ${review.status === 'hidden' ? 'is-hidden' : ''}`}
                >
                  <div className="review-head">
                    <Avatar name={review.userName} size={32} />
                    <div className="review-author">
                      <strong>{review.userName}</strong>
                      <span>{formatDate(review.updatedAt)}</span>
                    </div>
                    <RatingStars value={review.rating} size={13} />
                    {review.mine ? <Badge tone="accent">我的</Badge> : null}
                    {review.status === 'hidden' ? (
                      <Badge tone="warning">隐藏</Badge>
                    ) : null}
                  </div>
                  <p className="review-content">{review.content}</p>
                  {!review.mine ? (
                    <div className="review-actions">
                      <button
                        type="button"
                        className="text-link text-link-muted"
                        onClick={() => {
                          setReportTarget('review')
                          setReportReviewId(review.id)
                          setReportOpen(true)
                        }}
                      >
                        举报
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            <Pagination
              page={reviews.data.page}
              pageSize={reviews.data.pageSize}
              total={reviews.data.total}
              onChange={setReviewPage}
            />
          </>
        ) : (
          <EmptyState icon="star" />
        )}
      </section>

      <Modal
        open={reportOpen}
        title="举报"
        onClose={() => setReportOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setReportOpen(false)}>
              取消
            </Button>
            <Button variant="danger" loading={reporting} onClick={submitReport}>
              提交
            </Button>
          </>
        }
      >
        <Field label="原因">
          <Select
            value={reportReason}
            onChange={(event) => setReportReason(event.target.value)}
          >
            {REPORT_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {reason}
              </option>
            ))}
          </Select>
        </Field>
      </Modal>
    </div>
  )
}

function ReviewComposer({
  initial,
  onSubmit,
  onDelete,
}: {
  initial: Review | null
  onSubmit: (rating: number, content: string) => Promise<void>
  onDelete: (review: Review) => Promise<void>
}) {
  const [rating, setRating] = useState(initial?.rating ?? 5)
  const [content, setContent] = useState(initial?.content ?? '')
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(!initial)

  useEffect(() => {
    setRating(initial?.rating ?? 5)
    setContent(initial?.content ?? '')
    setEditing(!initial)
  }, [initial])

  const submit = async () => {
    if (content.trim().length < 5) return
    setSaving(true)
    try {
      await onSubmit(rating, content.trim())
      setEditing(false)
    } catch {
      // toast already shown
    } finally {
      setSaving(false)
    }
  }

  if (!editing && initial) {
    return (
      <div className="review-composer review-composer-collapsed">
        <div className="review-composer-actions">
          <Button
            variant="secondary"
            size="sm"
            icon="edit"
            onClick={() => setEditing(true)}
          >
            编辑
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon="trash"
            onClick={() => void onDelete(initial)}
          >
            删除
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="review-composer">
      <div className="review-composer-stars">
        <RatingStars value={rating} onChange={setRating} size={22} />
      </div>
      <Textarea
        rows={3}
        aria-label="书评内容"
        value={content}
        maxLength={LIMITS.review}
        onChange={(event) => setContent(event.target.value)}
      />
      <div className="review-composer-foot">
        <div className="review-composer-actions">
          {initial ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false)
                setContent(initial.content)
                setRating(initial.rating)
              }}
            >
              取消
            </Button>
          ) : null}
          <Button
            size="sm"
            loading={saving}
            disabled={content.trim().length < 5}
            onClick={submit}
          >
            {initial ? '保存' : '发表'}
          </Button>
        </div>
      </div>
    </div>
  )
}
