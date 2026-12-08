
import {
  CATEGORIES,
  LANGUAGES,
  LIMITS,
  type Category,
  type Language,
} from '@shared/constants'
import type { Book } from '@shared/types'
import { useState } from 'react'


import { BookCover } from './BookCover'
import { Button, Field, Input, Modal, Textarea } from './ui'

import { api } from '@/lib/api'

export function PublishDialog({
  book,
  open,
  onClose,
  onSubmitted,
}: {
  book: Book | null
  open: boolean
  onClose: () => void
  onSubmitted: (message: string) => void
}) {
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<Category>('literature')
  const [language, setLanguage] = useState<Language>('zh')
  const [tags, setTags] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const submit = async () => {
    if (!book) return
    setError(null)
    const tagList = tags
      .split(/[,，\s]+/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, LIMITS.tags)
    setLoading(true)
    try {
      await api.submissions.create({
        bookId: book.id,
        description: description.trim(),
        category,
        language,
        tags: tagList,
      })
      onSubmitted('已提交')
      onClose()
      setDescription('')
      setTags('')
    } catch (submitError) {
      setError((submitError as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      open={open}
      title="提交到书库"
      onClose={onClose}
      width={700}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button loading={loading} onClick={submit}>
            提交
          </Button>
        </>
      }
    >
      <div className="publish-layout">
        <aside className="publish-side">
          {book ? (
            <>
              <BookCover
                coverUrl={book.coverUrl}
                title={book.title}
                author={book.author}
              />
              <strong>{book.title}</strong>
              <span>{book.author || '—'}</span>
            </>
          ) : null}
        </aside>

        <div className="publish-form">
          <Field label="简介" optional>
            <Textarea
              rows={5}
              value={description}
              maxLength={LIMITS.description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>

          <Field label="分类">
            <div className="choice-grid">
              {CATEGORIES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={`choice ${category === item.value ? 'is-active' : ''}`}
                  onClick={() => setCategory(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </Field>

          <Field label="语言">
            <div className="segmented">
              {LANGUAGES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={language === item.value ? 'is-active' : ''}
                  onClick={() => setLanguage(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </Field>

          <Field label="标签" optional>
            <Input
              value={tags}
              onChange={(event) => setTags(event.target.value)}
              maxLength={120}
            />
          </Field>

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
