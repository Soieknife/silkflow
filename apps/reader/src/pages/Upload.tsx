import { LIMITS } from '@shared/constants'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { Link } from 'react-router-dom'

import { Icon } from '@/components/icons'
import { Badge, Button, Field, Input, ProgressBar } from '@/components/ui'
import { api, ApiError } from '@/lib/api'
import { coverExtension, isEpubFile, readEpubMetadata } from '@/lib/epub'
import { formatBytes } from '@/lib/format'
import { useDocumentTitle } from '@/lib/hooks'
import { useToast } from '@/lib/toast'

type ItemStatus = 'parsing' | 'ready' | 'uploading' | 'done' | 'error'

interface QueueItem {
  id: string
  file: File
  title: string
  author: string
  cover: Blob | null
  coverType: string | null
  coverPreview?: string
  status: ItemStatus
  progress: number
  message?: string
  bookId?: string
}

let counter = 0

export function UploadPage() {
  useDocumentTitle('上传')
  const toast = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<QueueItem[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const itemsRef = useRef<QueueItem[]>([])
  itemsRef.current = items

  // Release object URLs for cover previews when leaving the page.
  useEffect(
    () => () => {
      for (const item of itemsRef.current) {
        if (item.coverPreview) URL.revokeObjectURL(item.coverPreview)
      }
    },
    [],
  )

  const updateItem = (id: string, patch: Partial<QueueItem>) => {
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    )
  }

  const addFiles = async (files: FileList | File[]) => {
    const accepted: File[] = []
    for (const file of Array.from(files)) {
      if (!isEpubFile(file)) {
        toast.error(`${file.name}：格式不支持`)
        continue
      }
      if (file.size > LIMITS.epubBytes) {
        toast.error(`${file.name}：超出上限`)
        continue
      }
      accepted.push(file)
    }

    for (const file of accepted) {
      counter += 1
      const id = `file-${counter}`
      const item: QueueItem = {
        id,
        file,
        title: file.name.replace(/\.epub$/i, ''),
        author: '',
        cover: null,
        coverType: null,
        status: 'parsing',
        progress: 0,
      }
      setItems((current) => [...current, item])
      try {
        const metadata = await readEpubMetadata(file)
        updateItem(id, {
          title: metadata.title,
          author: metadata.author ?? '',
          cover: metadata.cover,
          coverType: metadata.coverType,
          coverPreview: metadata.cover
            ? URL.createObjectURL(metadata.cover)
            : undefined,
          status: 'ready',
        })
      } catch {
        updateItem(id, {
          status: 'error',
          message: '无法解析',
        })
      }
    }
  }

  const uploadOne = async (item: QueueItem) => {
    updateItem(item.id, {
      status: 'uploading',
      progress: 2,
      message: undefined,
    })
    try {
      const epub = await api.uploads.file(item.file, 'epub', (fraction) => {
        updateItem(item.id, { progress: Math.round(fraction * 78) })
      })
      updateItem(item.id, { progress: 80 })

      let coverUploadId: string | undefined
      if (item.cover) {
        const coverFile = new File(
          [item.cover],
          `cover.${coverExtension(item.coverType)}`,
          { type: item.coverType || 'image/jpeg' },
        )
        const uploaded = await api.uploads.file(
          coverFile,
          'cover',
          (fraction) => {
            updateItem(item.id, { progress: 80 + Math.round(fraction * 12) })
          },
        )
        coverUploadId = uploaded.uploadId
      }

      updateItem(item.id, { progress: 94 })
      const created = await api.books.create({
        uploadId: epub.uploadId,
        coverUploadId,
        title: item.title.trim(),
        author: item.author.trim() || undefined,
        fileSize: epub.size,
      })
      updateItem(item.id, {
        status: 'done',
        progress: 100,
        bookId: created.book.id,
      })
      return true
    } catch (error) {
      const message =
        error instanceof ApiError ? error.message : (error as Error).message
      updateItem(item.id, { status: 'error', message, progress: 0 })
      return false
    }
  }

  const start = async () => {
    const pending = items.filter((item) => item.status === 'ready')
    if (pending.length === 0) return
    const invalid = pending.find((item) => item.title.trim().length === 0)
    if (invalid) {
      toast.error('请填写书名后再上传')
      return
    }
    setBusy(true)
    let success = 0
    for (const item of pending) {
      if (await uploadOne(item)) success += 1
    }
    setBusy(false)
    if (success > 0) {
      toast.success('已保存')
    }
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length > 0)
      void addFiles(event.dataTransfer.files)
  }

  const readyCount = items.filter((item) => item.status === 'ready').length

  return (
    <div className="page upload-page container">
      <header className="page-head">
        <h1 className="page-title">上传</h1>
      </header>

      <div
        className={`dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ')
            inputRef.current?.click()
        }}
        aria-label="选择或拖入 EPUB 文件"
      >
        <span className="dropzone-icon">
          <Icon name="upload" size={26} />
        </span>
        <p className="dropzone-title">EPUB</p>
        <input
          ref={inputRef}
          type="file"
          accept=".epub,application/epub+zip"
          multiple
          hidden
          onChange={(event) => {
            if (event.target.files) void addFiles(event.target.files)
            event.target.value = ''
          }}
        />
      </div>

      {items.length > 0 ? (
        <section className="upload-queue">
          <div className="upload-queue-head">
            <h2>队列</h2>
            <div className="upload-queue-actions">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  for (const item of items) {
                    if (item.status === 'done' && item.coverPreview) {
                      URL.revokeObjectURL(item.coverPreview)
                    }
                  }
                  setItems((current) =>
                    current.filter((item) => item.status !== 'done'),
                  )
                }}
              >
                清除
              </Button>
              <Button
                loading={busy}
                disabled={readyCount === 0}
                onClick={start}
                icon="upload"
              >
                上传 {readyCount > 0 ? `${readyCount} 本` : ''}
              </Button>
            </div>
          </div>

          <ul className="upload-list">
            {items.map((item) => (
              <li
                key={item.id}
                className={`upload-item upload-item-${item.status}`}
              >
                <div className="upload-item-main">
                  <div className="upload-item-file">
                    <Icon name="book" size={18} />
                    <span title={item.file.name}>{item.file.name}</span>
                    <Badge tone="neutral">{formatBytes(item.file.size)}</Badge>
                    {item.status === 'done' ? (
                      <Badge tone="success">已保存</Badge>
                    ) : null}
                    {item.status === 'error' ? (
                      <Badge tone="danger">失败</Badge>
                    ) : null}
                  </div>

                  {item.status === 'parsing' ? (
                    <p className="upload-item-note">解析中</p>
                  ) : item.status === 'error' ? (
                    <p className="upload-item-note upload-item-error">
                      {item.message}
                    </p>
                  ) : item.status === 'done' && item.bookId ? (
                    <p className="upload-item-note">
                      <Link to={`/read/${item.bookId}`} className="text-link">
                        阅读
                      </Link>
                      <span className="dot" aria-hidden="true">
                        ·
                      </span>
                      <Link to="/library" className="text-link">
                        书架
                      </Link>
                    </p>
                  ) : (
                    <div className="upload-item-fields">
                      <Field label="书名">
                        <Input
                          value={item.title}
                          maxLength={LIMITS.title}
                          onChange={(event) =>
                            updateItem(item.id, { title: event.target.value })
                          }
                          disabled={item.status === 'uploading'}
                        />
                      </Field>
                      <Field label="作者">
                        <Input
                          value={item.author}
                          maxLength={LIMITS.author}
                          onChange={(event) =>
                            updateItem(item.id, { author: event.target.value })
                          }
                          disabled={item.status === 'uploading'}
                        />
                      </Field>
                    </div>
                  )}

                  {item.status === 'uploading' ? (
                    <div className="upload-progress">
                      <ProgressBar value={item.progress / 100} height={5} />
                      <span>{item.progress}%</span>
                    </div>
                  ) : null}
                </div>

                <div className="upload-item-side">
                  {item.coverPreview ? (
                    <img
                      className="upload-thumb"
                      src={item.coverPreview}
                      alt=""
                    />
                  ) : (
                    <span className="upload-thumb upload-thumb-empty">
                      <Icon name="book" size={20} />
                    </span>
                  )}
                  {item.status !== 'uploading' ? (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="移除"
                      onClick={() => {
                        if (item.coverPreview)
                          URL.revokeObjectURL(item.coverPreview)
                        setItems((current) =>
                          current.filter((entry) => entry.id !== item.id),
                        )
                      }}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
