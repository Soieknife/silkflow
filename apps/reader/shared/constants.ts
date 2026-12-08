/**
 * Shared constants used by both the Worker API and the web client.
 * Keep this file dependency-free so it can be imported from either runtime.
 */

export const APP_NAME = 'SilkReader'

/** Hard limits enforced by the API (mirrored in the UI for early feedback). */
export const LIMITS = {
  epubBytes: 50 * 1024 * 1024,
  coverBytes: 2 * 1024 * 1024,
  userStorageBytes: 2048 * 1024 * 1024,
  title: 200,
  author: 100,
  description: 2000,
  review: 2000,
  name: 40,
  passwordMin: 8,
  passwordMax: 128,
  tags: 5,
  tagLength: 20,
  uploadsPerHour: 30,
  reviewsPerHour: 20,
} as const

export const BOOK_STATUSES = ['unread', 'reading', 'finished'] as const
export type BookStatus = (typeof BOOK_STATUSES)[number]

export const PUBLIC_BOOK_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'removed',
] as const
export type PublicBookStatus = (typeof PUBLIC_BOOK_STATUSES)[number]

export const CATEGORIES = [
  { value: 'literature', label: '文学' },
  { value: 'fiction', label: '小说' },
  { value: 'nonfiction', label: '非虚构' },
  { value: 'history', label: '历史' },
  { value: 'philosophy', label: '哲学' },
  { value: 'science', label: '科学' },
  { value: 'tech', label: '技术' },
  { value: 'business', label: '商业' },
  { value: 'essay', label: '随笔' },
  { value: 'poetry', label: '诗歌' },
  { value: 'children', label: '童书' },
  { value: 'other', label: '其他' },
] as const
export type Category = (typeof CATEGORIES)[number]['value']

export const LANGUAGES = [
  { value: 'zh', label: '中文' },
  { value: 'en', label: '英文' },
  { value: 'ja', label: '日文' },
  { value: 'other', label: '其他' },
] as const
export type Language = (typeof LANGUAGES)[number]['value']

export const PUBLIC_SORTS = [
  { value: 'new', label: '最新' },
  { value: 'popular', label: '收藏' },
  { value: 'rating', label: '评分' },
] as const
export type PublicSort = (typeof PUBLIC_SORTS)[number]['value']

export const REPORT_TARGETS = ['review', 'public_book', 'user'] as const
export type ReportTarget = (typeof REPORT_TARGETS)[number]

export const REPORT_REASONS = [
  '侵权内容',
  '色情或暴力',
  '垃圾信息',
  '攻击性言论',
  '其他',
] as const

export const SESSION_COOKIE = 'sf_session'

export const PAGE_SIZE = 20
