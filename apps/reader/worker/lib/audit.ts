import type { AppContext } from '../types'

import { nowIso } from './http'

/** Best-effort audit trail; a logging failure must never break the request. */
export async function audit(
  c: AppContext,
  action: string,
  targetType: string,
  targetId: string,
  meta?: Record<string, unknown>,
): Promise<void> {
  const user = c.get('user')
  try {
    await c.env.DB.prepare(
      `INSERT INTO audit_logs (id, actor_id, actor_name, action, target_type, target_id, meta, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        user?.id ?? null,
        user?.name ?? null,
        action,
        targetType,
        targetId,
        meta ? JSON.stringify(meta).slice(0, 2000) : null,
        nowIso(),
      )
      .run()
  } catch (error) {
    console.error('audit failed', error)
  }
}
