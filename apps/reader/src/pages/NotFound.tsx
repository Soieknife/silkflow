import { Link } from 'react-router-dom'

import { Icon } from '@/components/icons'
import { useDocumentTitle } from '@/lib/hooks'


export function NotFoundPage() {
  useDocumentTitle('404')
  return (
    <div className="page not-found container">
      <h1>404</h1>
      <div className="not-found-actions">
        <Link to="/library" className="btn btn-primary">
          <Icon name="library" size={18} />
          <span>书房</span>
        </Link>
        <Link to="/public" className="btn btn-secondary">
          <Icon name="globe" size={18} />
          <span>书库</span>
        </Link>
      </div>
    </div>
  )
}
