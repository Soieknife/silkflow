import type { BookStatus } from '@shared/constants'
import type { Book } from '@shared/types'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { BookCover } from './BookCover'
import { PublishDialog } from './PublishDialog'
import { Icon } from './icons'
import { ConfirmDialog, IconButton, ProgressBar } from './ui'

import { api } from '@/lib/api'
import { formatPercent, statusLabel } from '@/lib/format'
import { useToast } from '@/lib/toast'

export function BookCard({
  book,
  onChanged,
  onRemoved,
}: {
  book: Book
  onChanged: () => void
  onRemoved: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [publishOpen, setPublishOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const toast = useToast()

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  const setStatus = async (status: BookStatus) => {
    setMenuOpen(false)
    setBusy(true)
    try {
      await api.books.update(book.id, { status })
      toast.success(`已标记`)
      onChanged()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    try {
      await api.books.remove(book.id)
      toast.success('已删除')
      setConfirmDelete(false)
      onRemoved()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <article
      className={`book-card ${busy ? 'is-busy' : ''} ${menuOpen ? 'is-menu-open' : ''}`}
    >
      <button
        type="button"
        className="book-card-open"
        onClick={() => navigate(`/read/${book.id}`)}
        aria-label={`阅读《${book.title}》`}
      >
        <BookCover
          coverUrl={book.coverUrl}
          title={book.title}
          author={book.author}
        />
        {book.status !== 'unread' ? (
          <span className={`book-badge book-badge-${book.status}`}>
            {statusLabel(book.status)}
          </span>
        ) : null}
      </button>

      <div className="book-card-body">
        <div className="book-card-text">
          <h3 title={book.title}>{book.title}</h3>
          <p>{book.author}</p>
        </div>
        <div className="menu-wrap" ref={menuRef}>
          <IconButton
            name="more"
            label="更多操作"
            size={18}
            onClick={(event) => {
              event.stopPropagation()
              setMenuOpen((open) => !open)
            }}
          />
          {menuOpen ? (
            <div className="menu menu-compact" role="menu">
              <button
                type="button"
                className="menu-item"
                onClick={() => navigate(`/read/${book.id}`)}
              >
                <Icon name="bookOpen" size={16} /> {'阅读'}
              </button>
              {book.status !== 'reading' ? (
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => setStatus('reading')}
                >
                  <Icon name="bookmark" size={16} /> 在读
                </button>
              ) : null}
              {book.status !== 'finished' ? (
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => setStatus('finished')}
                >
                  <Icon name="checkCircle" size={16} /> 读完
                </button>
              ) : null}
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false)
                  setPublishOpen(true)
                }}
              >
                <Icon name="globe" size={16} /> 提交
              </button>
              <a
                className="menu-item"
                href={`/api/books/${book.id}/file?download=1`}
                download={`${book.title}.epub`}
                onClick={() => setMenuOpen(false)}
              >
                <Icon name="download" size={16} /> 下载
              </a>
              <button
                type="button"
                className="menu-item menu-item-danger"
                onClick={() => {
                  setMenuOpen(false)
                  setConfirmDelete(true)
                }}
              >
                <Icon name="trash" size={16} /> 删除
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {book.progress > 0 ? (
        <div className="book-card-progress">
          <ProgressBar
            value={book.progress}
            tone={book.status === 'finished' ? 'muted' : 'accent'}
          />
          <span>{formatPercent(book.progress)}</span>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        title="删除这本书？"
        description={
          book.source === 'public'
            ? '仅从书架移除，公共文件保留。'
            : '文件与阅读进度将被永久删除。'
        }
        confirmText="删除"
        danger
        loading={busy}
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      />
      <PublishDialog
        book={book}
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        onSubmitted={(message) => {
          toast.success(message)
          onChanged()
        }}
      />
    </article>
  )
}
