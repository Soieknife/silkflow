import type { ReaderSettings, UserSettings } from '@shared/types'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import { api } from './api'
import { useAuth } from './auth'

const STORAGE_KEY = 'silkflow.settings'

export function defaultSettings(): UserSettings {
  return {
    reader: {
      theme: 'light',
      appTheme: 'system',
      fontSize: 18,
      lineHeight: 1.7,
      margin: 32,
      flow: 'paginated',
      bionic: false,
    },
  }
}

function readLocal(): UserSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaultSettings()
    const parsed = JSON.parse(raw) as Partial<UserSettings>
    return {
      reader: { ...defaultSettings().reader, ...parsed.reader },
    }
  } catch {
    return defaultSettings()
  }
}

function resolveTheme(appTheme: ReaderSettings['appTheme']): 'light' | 'dark' {
  if (appTheme === 'light' || appTheme === 'dark') return appTheme
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
}

interface SettingsContextValue {
  settings: UserSettings
  reader: ReaderSettings
  updateReader: (patch: Partial<ReaderSettings>) => void
  saving: boolean
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const [settings, setSettings] = useState<UserSettings>(readLocal)
  const [saving, setSaving] = useState(false)
  const dirty = useRef(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!user) return
    let cancelled = false
    api.me.settings
      .get()
      .then((remote) => {
        if (cancelled) return
        setSettings((current) => ({
          reader: { ...current.reader, ...remote.reader },
        }))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [user])

  useEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      root.dataset.theme = resolveTheme(settings.reader.appTheme)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings.reader.appTheme])

  const persist = useCallback(
    (next: UserSettings) => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // storage can be unavailable in private mode; cloud sync still works
      }
      if (!user) return
      dirty.current = true
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        setSaving(true)
        api.me.settings
          .save(next)
          .catch(() => undefined)
          .finally(() => {
            setSaving(false)
            dirty.current = false
          })
      }, 700)
    },
    [user],
  )

  const updateReader = useCallback(
    (patch: Partial<ReaderSettings>) => {
      setSettings((current) => {
        const next: UserSettings = {
          reader: { ...current.reader, ...patch },
        }
        persist(next)
        return next
      })
    },
    [persist],
  )

  useEffect(() => {
    const flush = () => {
      if (dirty.current) {
        api.me.settings.save(settings).catch(() => undefined)
        dirty.current = false
      }
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [settings])

  const value = useMemo<SettingsContextValue>(
    () => ({ settings, reader: settings.reader, updateReader, saving }),
    [settings, updateReader, saving],
  )

  return (
    <SettingsContext.Provider value={value}>
      {children}
    </SettingsContext.Provider>
  )
}

export function useSettings(): SettingsContextValue {
  const context = useContext(SettingsContext)
  if (!context)
    throw new Error('useSettings must be used inside SettingsProvider')
  return context
}
