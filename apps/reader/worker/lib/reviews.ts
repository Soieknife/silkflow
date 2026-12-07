import type { ReviewSummary } from '@shared/types'

/** Recomputes the denormalized rating aggregate after review changes. */
export async function recomputeRating(
  db: D1Database,
  publicBookId: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE public_books SET
         rating_sum = COALESCE((SELECT SUM(rating) FROM reviews WHERE public_book_id = ?1 AND status = 'visible'), 0),
         rating_count = COALESCE((SELECT COUNT(*) FROM reviews WHERE public_book_id = ?1 AND status = 'visible'), 0)
       WHERE id = ?1`,
    )
    .bind(publicBookId)
    .run()
}

export function emptySummary(): ReviewSummary {
  return {
    rating: null,
    count: 0,
    distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
  }
}
