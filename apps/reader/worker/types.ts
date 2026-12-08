import type { User } from '@shared/types'
import type { Context } from 'hono'

import type { Env } from './env'

export interface AppVariables {
  user: User | null
  sessionId: string | null
  requestId: string
}

export type AppEnv = {
  Bindings: Env
  Variables: AppVariables
}

export type AppContext = Context<AppEnv>

/** DB row shapes as stored in D1. */
export interface UserRow {
  id: string
  email: string
  email_normalized: string
  password_hash: string
  name: string
  role: 'user' | 'admin'
  status: 'active' | 'banned'
  created_at: string
  updated_at: string
  last_login_at: string | null
}

export interface BookRow {
  id: string
  user_id: string
  title: string
  author: string | null
  file_key: string
  file_size: number
  cover_key: string | null
  content_hash: string | null
  status: 'unread' | 'reading' | 'finished'
  progress: number
  cfi: string | null
  added_at: string
  updated_at: string
  last_read_at: string | null
  finished_at: string | null
  source: 'upload' | 'public'
  public_book_id: string | null
  shared: number
  bookmark_count?: number
}

export interface PublicBookRow {
  id: string
  title: string
  author: string | null
  description: string
  category: string
  language: string
  tags: string
  cover_key: string | null
  file_key: string
  file_size: number
  content_hash: string | null
  uploader_id: string | null
  uploader_name: string | null
  status: 'pending' | 'approved' | 'rejected' | 'removed'
  review_note: string | null
  reviewer_id: string | null
  created_at: string
  reviewed_at: string | null
  published_at: string | null
  add_count: number
  view_count: number
  rating_sum: number
  rating_count: number
  my_book_id?: string | null
  reader_count?: number
}

export interface AnnotationRow {
  id: string
  book_id: string
  user_id: string
  cfi: string
  type: 'highlight' | 'underline' | 'note'
  color: string
  text: string
  note: string | null
  created_at: string
  updated_at: string
}

export interface ReviewRow {
  id: string
  public_book_id: string
  user_id: string
  rating: number
  content: string
  status: 'visible' | 'hidden'
  created_at: string
  updated_at: string
  user_name?: string
}

export interface ReportRow {
  id: string
  reporter_id: string | null
  reporter_name: string | null
  target_type: 'review' | 'public_book' | 'user'
  target_id: string
  reason: string
  status: 'open' | 'resolved' | 'dismissed'
  created_at: string
  resolved_at: string | null
  resolver_id: string | null
  resolution_note: string | null
  target_label?: string | null
}

export interface AuditRow {
  id: string
  actor_id: string | null
  actor_name: string | null
  action: string
  target_type: string
  target_id: string
  meta: string | null
  created_at: string
}
