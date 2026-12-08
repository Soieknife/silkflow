import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'

import { Icon } from '@/components/icons'
import { Button, Field, Input } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { user, signIn, signUp } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const requested = params.get('next') ?? ''
  const next =
    requested.startsWith('/') && !requested.startsWith('//')
      ? requested
      : '/library'

  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  if (user) return <Navigate to={next} replace />

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setFieldError(null)

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('邮箱无效')
      setFieldError('email')
      return
    }
    if (password.length < 8) {
      setError('密码至少 8 位')
      setFieldError('password')
      return
    }
    if (mode === 'signup' && name.trim().length === 0) {
      setError('昵称不能为空')
      setFieldError('name')
      return
    }

    setLoading(true)
    try {
      if (mode === 'signup') {
        await signUp(email.trim(), name.trim(), password)
      } else {
        await signIn(email.trim(), password)
      }
      navigate(next, { replace: true })
    } catch (submitError) {
      if (submitError instanceof ApiError) {
        setError(submitError.message)
        setFieldError(submitError.field ?? null)
      } else {
        setError((submitError as Error).message)
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-minimal">
      <Link to="/" className="auth-brand" aria-label="SilkReader">
        <Icon name="book" size={22} />
        <span>SilkReader</span>
      </Link>

      <form onSubmit={submit} className="auth-form-minimal" noValidate>
        {mode === 'signup' ? (
          <Field label="昵称" error={fieldError === 'name' ? error : null}>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="nickname"
              maxLength={40}
            />
          </Field>
        ) : null}

        <Field label="邮箱" error={fieldError === 'email' ? error : null}>
          <Input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            inputMode="email"
          />
        </Field>

        <Field label="密码" error={fieldError === 'password' ? error : null}>
          <Input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={
              mode === 'signup' ? 'new-password' : 'current-password'
            }
          />
        </Field>

        {error && !fieldError ? (
          <p className="auth-error" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        ) : null}

        <Button type="submit" block size="lg" loading={loading}>
          {mode === 'login' ? '登录' : '注册'}
        </Button>
      </form>

      <Link
        to={`${mode === 'login' ? '/signup' : '/login'}${
          next !== '/library' ? `?next=${encodeURIComponent(next)}` : ''
        }`}
        className="auth-switch-minimal"
      >
        {mode === 'login' ? '注册' : '登录'}
      </Link>
    </div>
  )
}
