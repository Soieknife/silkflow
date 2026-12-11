/**
 * Bindings + configuration for the SilkReader Worker.
 * Values come from `wrangler.jsonc` vars (or `.dev.vars` locally).
 */
export interface Env {
  DB: D1Database
  LIBRARY: R2Bucket
  ASSETS: Fetcher
  STORAGE_DRIVER?: string
  OSS_BUCKET?: string
  OSS_ENDPOINT?: string
  OSS_ACCESS_KEY_ID?: string
  OSS_ACCESS_KEY_SECRET?: string
  APP_NAME?: string
  ADMIN_EMAILS?: string
  MAX_UPLOAD_MB?: string
  MAX_COVER_MB?: string
  MAX_STORAGE_MB?: string
  SESSION_DAYS?: string
  ENVIRONMENT?: string
}

const MB = 1024 * 1024

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export interface RuntimeConfig {
  appName: string
  adminEmails: string[]
  maxUploadBytes: number
  maxCoverBytes: number
  maxStorageBytes: number
  sessionDays: number
  isProduction: boolean
}

export function runtimeConfig(env: Env): RuntimeConfig {
  return {
    appName: env.APP_NAME || 'SilkReader',
    adminEmails: (env.ADMIN_EMAILS || '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
    maxUploadBytes: Math.min(num(env.MAX_UPLOAD_MB, 50), 95) * MB,
    maxCoverBytes: Math.min(num(env.MAX_COVER_MB, 2), 10) * MB,
    maxStorageBytes: num(env.MAX_STORAGE_MB, 2048) * MB,
    sessionDays: num(env.SESSION_DAYS, 30),
    isProduction: env.ENVIRONMENT !== 'development',
  }
}
