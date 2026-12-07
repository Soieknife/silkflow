import type { User } from '@shared/types'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'


import { ApiError, api } from './api'

interface AuthContextValue {
  user: User | null
  loading: boolean
  /**
   * True when the session endpoint could not be reached (network/timeout).
   * Consumers should offer a retry instead of treating the visitor as logged out.
   */
  unavailable: boolean
  signIn: (email: string, password: string) => Promise<User>
  signUp: (email: string, name: string, password: string) => Promise<User>
  signOut: () => Promise<void>
  refresh: () => Promise<void>
  setUser: (user: User | null) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const session = await api.auth.session()
      setUser(session.user)
      setUnavailable(false)
    } catch (error) {
      const networkIssue =
        error instanceof ApiError &&
        (error.status === 0 || error.status === 408)
      // Only a reachable server may tell us we are logged out.
      if (!networkIssue) setUser(null)
      setUnavailable(networkIssue)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const signIn = useCallback(async (email: string, password: string) => {
    const result = await api.auth.login(email, password)
    setUser(result.user)
    setUnavailable(false)
    return result.user
  }, [])

  const signUp = useCallback(
    async (email: string, name: string, password: string) => {
      const result = await api.auth.signup(email, name, password)
      setUser(result.user)
      setUnavailable(false)
      return result.user
    },
    [],
  )

  const signOut = useCallback(async () => {
    try {
      await api.auth.logout()
    } finally {
      setUser(null)
      setUnavailable(false)
    }
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      unavailable,
      signIn,
      signUp,
      signOut,
      refresh,
      setUser,
    }),
    [user, loading, unavailable, signIn, signUp, signOut, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
