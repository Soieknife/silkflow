import type {
  BookStatus,
  Category,
  Language,
  PublicBookStatus,
  PublicSort,
} from './constants'

export type Role = 'user' | 'admin'
export type AccountStatus = 'active' | 'banned'
export type BookSource = 'upload' | 'public'
export type ReviewStatus = 'visible' | 'hidden'

export interface User {
  id: string
  email: string
  name: string
  role: Role
  status: AccountStatus
  createdAt: string
  lastLoginAt: string | null
}

export interface MeStats {
  books: number
  reading: number
  finished: number
  storageBytes: number
  storageLimitBytes: number
}

export interface MeResponse {
  user: User
  stats: MeStats
}

export interface SessionResponse {
  user: User | null
}

export interface Book {
  id: string
  title: string
  author: string | null
  status: BookStatus
  /** 0..1 */
  progress: number
  cfi: string | null
  fileSize: number
  /** API path, or null when the book has no cover */
  coverUrl: string | null
  source: BookSource
  publicBookId: string | null
  addedAt: string
  lastReadAt: string | null
  finishedAt: string | null
  bookmarkCount: number
}

export interface Bookmark {
  id: string
  bookId: string
  cfi: string
  label: string
  percentage: number
  createdAt: string
}

export type AnnotationType = 'highlight' | 'underline' | 'note'

export interface Annotation {
  id: string
  bookId: string
  cfi: string
  type: AnnotationType
  color: string
  text: string
  note: string | null
  createdAt: string
  updatedAt: string
}

export interface PublicBook {
  id: string
  title: string
  author: string | null
  description: string
  category: Category
  language: Language
  tags: string[]
  coverUrl: string | null
  fileSize: number
  status: PublicBookStatus
  addCount: number
  reviewCount: number
  /** 1..5 average, null when no reviews */
  rating: number | null
  createdAt: string
  publishedAt: string | null
  uploaderName: string | null
  /** Present for the uploader and admins. */
  reviewNote: string | null
  /** Set when the requesting user already has this book in their library. */
  myBookId: string | null
  /** Admin view: how many shelves reference this public file. */
  readerCount?: number
}

export interface Review {
  id: string
  publicBookId: string
  userId: string
  userName: string
  rating: number
  content: string
  status: ReviewStatus
  createdAt: string
  updatedAt: string
  mine: boolean
}

export interface ReviewSummary {
  rating: number | null
  count: number
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>
}

export interface PublicBookDetail extends PublicBook {
  myReview: Review | null
  summary: ReviewSummary
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export interface ListQuery {
  q?: string
  status?: string
  category?: string
  language?: string
  sort?: PublicSort | 'recent' | 'title'
  page?: number
  pageSize?: number
}

export interface ReaderSettings {
  theme: 'light' | 'sepia' | 'dark'
  appTheme: 'light' | 'dark' | 'system'
  fontSize: number
  lineHeight: number
  margin: number
  flow: 'paginated' | 'scrolled'
}

export interface UserSettings {
  reader: ReaderSettings
}

export interface AdminOverview {
  users: number
  bannedUsers: number
  books: number
  publicBooks: number
  pendingSubmissions: number
  reviews: number
  openReports: number
  storageBytes: number
  newUsers7d: number
  activeReaders7d: number
  recentSubmissions: PublicBook[]
  topBooks: {
    id: string
    title: string
    addCount: number
    rating: number | null
  }[]
  signupsByDay: { day: string; count: number }[]
}

export interface AdminUser {
  id: string
  email: string
  name: string
  role: Role
  status: AccountStatus
  createdAt: string
  lastLoginAt: string | null
  bookCount: number
  publicBookCount: number
}

export interface Report {
  id: string
  reporterId: string
  reporterName: string
  targetType: 'review' | 'public_book' | 'user'
  targetId: string
  targetLabel: string
  reason: string
  status: 'open' | 'resolved' | 'dismissed'
  createdAt: string
  resolvedAt: string | null
  resolutionNote: string | null
}

export interface AuditEntry {
  id: string
  actorName: string | null
  action: string
  targetType: string
  targetId: string
  meta: string | null
  createdAt: string
}

export interface ImportBookInput {
  uploadId: string
  coverUploadId?: string
  title: string
  author?: string
  status?: BookStatus
  /** Declared size from the direct-upload handshake. */
  fileSize?: number
}

export interface SubmitPublicInput {
  bookId: string
  description: string
  category: Category
  language: Language
  tags: string[]
}

export interface ApiErrorBody {
  error: string
  message?: string
  field?: string
}

export interface BookUpdate {
  title?: string
  author?: string | null
  status?: BookStatus
}

export interface ProgressUpdate {
  cfi: string
  percentage: number
}
