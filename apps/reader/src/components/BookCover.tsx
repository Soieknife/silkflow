import { useState } from 'react'

const gradients = [
  ['#2f5d50', '#8fb3a5'],
  ['#7a4f2a', '#d8b07c'],
  ['#3d4a6b', '#9aa8c7'],
  ['#6b3d4a', '#c7a3aa'],
  ['#4b4b3d', '#a8a894'],
]

export function BookCover({
  coverUrl,
  title,
  author,
  className = '',
  showSpine = true,
}: {
  coverUrl: string | null
  title: string
  author?: string | null
  className?: string
  showSpine?: boolean
}) {
  const [failed, setFailed] = useState(false)
  const seed = [...title].reduce((acc, char) => acc + char.charCodeAt(0), 0)
  const [from, to] = gradients[seed % gradients.length]!

  return (
    <div className={`cover ${className}`} data-spine={showSpine || undefined}>
      {coverUrl && !failed ? (
        <img
          src={coverUrl}
          alt={`${title} 封面`}
          loading="lazy"
          onError={() => setFailed(true)}
          draggable={false}
        />
      ) : (
        <div
          className="cover-fallback"
          style={{ background: `linear-gradient(150deg, ${from}, ${to})` }}
        >
          <span className="cover-fallback-rule" aria-hidden="true" />
          <span className="cover-fallback-mark" aria-hidden="true">
            {[...title.trim()][0] ?? '书'}
          </span>
          <span className="cover-fallback-title">{title}</span>
          {author ? (
            <span className="cover-fallback-author">{author}</span>
          ) : null}
        </div>
      )}
    </div>
  )
}
