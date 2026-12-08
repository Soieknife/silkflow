import { Navigate, useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui'
import { useAuth } from '@/lib/auth'

export function LandingPage() {
  const { user } = useAuth()
  const navigate = useNavigate()

  if (user) return <Navigate to="/library" replace />

  return (
    <div className="landing-minimal">
      <h1 className="landing-wordmark">SilkReader</h1>

      <div className="landing-actions-minimal">
        <Button size="lg" onClick={() => navigate('/signup')}>
          开始
        </Button>
        <Button
          size="lg"
          variant="secondary"
          onClick={() => navigate('/public')}
        >
          书库
        </Button>
      </div>
    </div>
  )
}
