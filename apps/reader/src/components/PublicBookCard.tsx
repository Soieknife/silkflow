
import type { PublicBook } from '@shared/types'
import { Link } from 'react-router-dom'


import { BookCover } from './BookCover'
import { Badge, Button, RatingStars } from './ui'

import { categoryLabel, formatBytes, ratingLabel } from '@/lib/format'

export function PublicBookCard({
  item,
  onAdd,
  adding,
  showStatus = false,
  inLibrary,
}: {
  item: PublicBook
  onAdd?: (id: string) => void
  adding?: boolean
  showStatus?: boolean
  inLibrary?: boolean
}) {
  const owned = inLibrary ?? Boolean(item.myBookId)
  return (
    <article className="public-card">
      <Link to={`/public/${item.id}`} className="public-card-cover">
        <BookCover
          coverUrl={item.coverUrl}
          title={item.title}
          author={item.author}
        />
        {showStatus && item.status !== 'approved' ? (
          <span className={`book-badge book-badge-${item.status}`}>
            {item.status === 'pending'
              ? '审核中'
              : item.status === 'rejected'
                ? '未通过'
                : '已下架'}
          </span>
        ) : null}
      </Link>

      <div className="public-card-body">
        <div className="public-card-tags">
          <Badge tone="neutral">{categoryLabel(item.category)}</Badge>
          {item.tags.slice(0, 2).map((tag) => (
            <Badge key={tag} tone="accent">
              {tag}
            </Badge>
          ))}
        </div>
        <Link to={`/public/${item.id}`} className="public-card-title">
          {item.title}
        </Link>
        <p className="public-card-author">{item.author}</p>

        <div className="public-card-meta">
          <span
            className="public-card-rating"
            title={
              item.rating ? `平均 ${ratingLabel(item.rating)} 分` : '暂无评分'
            }
          >
            <RatingStars value={item.rating} size={13} />
            <span>{item.rating ? ratingLabel(item.rating) : '—'}</span>
          </span>
        </div>
        <div className="public-card-actions">
          <span className="public-card-stats">
            {formatBytes(item.fileSize)}
          </span>
          {onAdd ? (
            owned ? (
              <Button variant="ghost" size="sm" disabled icon="check">
                已加入
              </Button>
            ) : (
              <Button
                size="sm"
                loading={adding}
                onClick={() => onAdd(item.id)}
                icon="plus"
              >
                加入
              </Button>
            )
          ) : null}
        </div>
      </div>
    </article>
  )
}
