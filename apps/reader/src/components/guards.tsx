import { Navigate, useLocation, useNavigate } from 'react-router-dom'

import { Button, EmptyState, ErrorState, Spinner } from './ui'

import { useAuth } from '@/lib/auth'


export function PageLoading({ label = '加载中' }: { label?: string }) {
  return (
    <div className="page-loading" role="status">
      <Spinner size={22} />
      <span>{label}</span>
    </div>
  )
}

/** Session check failed because the network is unreachable — do not log out. */
function SessionUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="page container">
      <div className="empty-hero">
        <ErrorState message="网络错误" onRetry={onRetry} />
        <div className="empty-actions">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => window.location.reload()}
          >
            刷新
          </Button>
        </div>
      </div>
    </div>
  )
}

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading, unavailable, refresh } = useAuth()
  const location = useLocation()

  if (loading) return <PageLoading />
  if (!user && unavailable)
    return <SessionUnavailable onRetry={() => void refresh()} />
  if (!user) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`)
    return <Navigate to={`/login?next=${next}`} replace />
  }
  return <>{children}</>
}

export function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { user, loading, unavailable, refresh } = useAuth()
  const navigate = useNavigate()

  if (loading) return <PageLoading />
  if (!user && unavailable)
    return <SessionUnavailable onRetry={() => void refresh()} />
  if (!user) return <Navigate to="/login" replace />
  if (user.role !== 'admin') {
    return (
      <div className="page container">
        <EmptyState
          icon="shield"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/library')}
            >
              书房
            </Button>
          }
        />
      </div>
    )
  }
  return <>{children}</>
}
