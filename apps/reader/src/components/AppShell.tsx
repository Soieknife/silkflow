import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'

import { Icon, type IconName } from './icons'
import { Avatar, Button, IconButton } from './ui'

import { useAuth } from '@/lib/auth'
import { useSettings } from '@/lib/settings'

const links: {
  to: string
  label: string
  icon: IconName
  auth?: boolean
  admin?: boolean
}[] = [
  { to: '/library', label: '书房', icon: 'library', auth: true },
  { to: '/public', label: '书库', icon: 'globe' },
  { to: '/upload', label: '上传', icon: 'upload', auth: true },
  { to: '/submissions', label: '投稿', icon: 'list', auth: true },
  { to: '/admin', label: '管理', icon: 'shield', admin: true },
]

export function AppShell({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth()
  const { reader, updateReader } = useSettings()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const toggleTheme = () => {
    updateReader({
      appTheme: reader.appTheme === 'dark' ? 'light' : 'dark',
    })
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link
            to={user ? '/library' : '/'}
            className="brand"
            aria-label="SilkReader"
          >
            <span className="brand-mark" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                width="22"
                height="22"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
                <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H19v3H6.5A2.5 2.5 0 0 1 4 20.5z" />
              </svg>
            </span>
            <span className="brand-name">SilkReader</span>
          </Link>

          <nav className="nav" aria-label="主导航">
            {links
              .filter(
                (link) =>
                  (!link.auth || user) &&
                  (!link.admin || user?.role === 'admin'),
              )
              .map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  className={({ isActive }) =>
                    `nav-link ${isActive ? 'is-active' : ''}`
                  }
                >
                  <Icon name={link.icon} size={17} />
                  <span>{link.label}</span>
                </NavLink>
              ))}
          </nav>

          <div className="topbar-actions">
            <IconButton
              name={reader.appTheme === 'dark' ? 'sun' : 'moon'}
              label={reader.appTheme === 'dark' ? '浅色' : '深色'}
              onClick={toggleTheme}
            />
            {user ? (
              <div className="menu-wrap" ref={menuRef}>
                <button
                  type="button"
                  className="user-trigger"
                  onClick={() => setMenuOpen((open) => !open)}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label="账号"
                >
                  <Avatar name={user.name} size={30} />
                </button>
                {menuOpen ? (
                  <div className="menu menu-compact" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => navigate('/settings')}
                      className="menu-item"
                    >
                      <Icon name="settings" size={17} /> 设置
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="menu-item menu-item-danger"
                      onClick={async () => {
                        await signOut()
                        navigate('/login')
                      }}
                    >
                      <Icon name="logout" size={17} /> 退出
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="topbar-auth">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => navigate('/login')}
                >
                  登录
                </Button>
                <Button size="sm" onClick={() => navigate('/signup')}>
                  注册
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="app-main">{children}</main>
    </div>
  )
}
