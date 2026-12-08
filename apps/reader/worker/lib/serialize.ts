import type { Book, PublicBook, Review, User } from '@shared/types'

import type {
  AnnotationRow,
  BookRow,
  PublicBookRow,
  ReviewRow,
  UserRow,
} from '../types'

import { parseTags } from './utils'

export function toAnnotation(row: AnnotationRow) {
  return {
    id: row.id,
    bookId: row.book_id,
    cfi: row.cfi,
    type: row.type,
    color: row.color,
    text: row.text,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  }
}

export function toBook(row: BookRow): Book {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    status: row.status,
    progress: Number(row.progress) || 0,
    cfi: row.cfi,
    fileSize: row.file_size,
    coverUrl: row.cover_key ? `/api/books/${row.id}/cover` : null,
    source: row.source,
    publicBookId: row.public_book_id,
    addedAt: row.added_at,
    lastReadAt: row.last_read_at,
    finishedAt: row.finished_at,
    bookmarkCount: Number(row.bookmark_count ?? 0),
  }
}

export function toPublicBook(
  row: PublicBookRow,
  options: { includeModeration?: boolean } = {},
): PublicBook {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    description: row.description,
    category: row.category as PublicBook['category'],
    language: row.language as PublicBook['language'],
    tags: parseTags(row.tags),
    coverUrl: row.cover_key ? `/api/public/${row.id}/cover` : null,
    fileSize: row.file_size,
    status: row.status,
    addCount: row.add_count,
    reviewCount: row.rating_count,
    rating: row.rating_count > 0 ? row.rating_sum / row.rating_count : null,
    createdAt: row.created_at,
    publishedAt: row.published_at,
    uploaderName: row.uploader_name,
    reviewNote: options.includeModeration ? row.review_note : null,
    myBookId: row.my_book_id ?? null,
    ...(row.reader_count !== undefined
      ? { readerCount: Number(row.reader_count) }
      : {}),
  }
}

export function toReview(row: ReviewRow, viewerId: string | null): Review {
  return {
    id: row.id,
    publicBookId: row.public_book_id,
    userId: row.user_id,
    userName: row.user_name ?? '读者',
    rating: row.rating,
    content: row.content,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    mine: viewerId === row.user_id,
  }
}
