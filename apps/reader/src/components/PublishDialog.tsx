
import {
  CATEGORIES,
  LANGUAGES,
  LIMITS,
  type Category,
  type Language,
} from '@shared/constants'
import type { Book } from '@shared/types'
import { useState } from 'react'


import { Button, Field, Input, Modal, Select, Textarea } from './ui'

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
    if (description.trim().length < 20) {
      setError('简介至少 20 字')
      return
    }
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
      title="提交"
      onClose={onClose}
      width={560}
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
      <div className="stack">
        <Field label="简介" error={error}>
          <Textarea
            rows={5}
            value={description}
            maxLength={LIMITS.description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <div className="grid-2">
          <Field label="分类">
            <Select
              value={category}
              onChange={(event) => setCategory(event.target.value as Category)}
            >
              {CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="语言">
            <Select
              value={language}
              onChange={(event) => setLanguage(event.target.value as Language)}
            >
              {LANGUAGES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="标签">
          <Input
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            maxLength={120}
          />
        </Field>
      </div>
    </Modal>
  )
}
