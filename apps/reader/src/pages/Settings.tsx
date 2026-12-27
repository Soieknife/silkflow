import { LIMITS } from '@shared/constants'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import {
  Badge,
  Button,
  Field,
  Input,
  Modal,
  ProgressBar,
  Select,
} from '@/components/ui'
import { ApiError, api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatBytes } from '@/lib/format'
import { useAsync, useDocumentTitle } from '@/lib/hooks'
import {
  APP_THEME_OPTIONS,
  FONT_SIZES,
  LINE_HEIGHTS,
  MARGINS,
  READER_THEME_OPTIONS,
} from '@/lib/reader-options'
import { useSettings } from '@/lib/settings'
import { useToast } from '@/lib/toast'

export function SettingsPage() {
  useDocumentTitle('账号与设置')
  const { user, refresh, signOut, setUser } = useAuth()
  const { reader, updateReader } = useSettings()
  const toast = useToast()
  const navigate = useNavigate()

  const me = useAsync(() => api.me.get(), [])
  const [name, setName] = useState(user?.name ?? '')
  const [savingName, setSavingName] = useState(false)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [savingPassword, setSavingPassword] = useState(false)

  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const stats = me.data?.stats

  const saveName = async () => {
    if (!name.trim()) {
      toast.error('昵称不能为空')
      return
    }
    setSavingName(true)
    try {
      const result = await api.me.update(name.trim())
      setUser(result.user)
      await refresh()
      toast.success('已保存')
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setSavingName(false)
    }
  }

  const changePassword = async () => {
    setPasswordError(null)
    if (newPassword.length < LIMITS.passwordMin) {
      setPasswordError(`新密码至少 ${LIMITS.passwordMin} 位`)
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('两次输入的新密码不一致')
      return
    }
    setSavingPassword(true)
    try {
      await api.me.changePassword(currentPassword, newPassword)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      toast.success('已更新')
    } catch (error) {
      setPasswordError(
        error instanceof ApiError ? error.message : (error as Error).message,
      )
    } finally {
      setSavingPassword(false)
    }
  }

  const deleteAccount = async () => {
    setDeleteError(null)
    setDeleting(true)
    try {
      await api.me.deleteAccount(deletePassword)
      toast.success('已删除')
      setUser(null)
      navigate('/')
    } catch (error) {
      setDeleteError(
        error instanceof ApiError ? error.message : (error as Error).message,
      )
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="page settings-page container">
      <header className="page-head">
        <h1 className="page-title">设置</h1>
      </header>

      <div className="settings-grid">
        <section className="settings-card">
          <div className="settings-card-head">
            <h2>资料</h2>
            {user?.role === 'admin' ? (
              <Badge tone="accent">管理员</Badge>
            ) : null}
          </div>
          <div className="settings-identity">
            <div>
              <span className="settings-label">邮箱</span>
              <p>{user?.email}</p>
            </div>
            <div>
              <span className="settings-label">加入时间</span>
              <p>
                {user
                  ? new Date(user.createdAt).toLocaleDateString('zh-CN')
                  : '—'}
              </p>
            </div>
          </div>
          <Field label="昵称">
            <div className="inline-field">
              <Input
                aria-label="昵称"
                value={name}
                maxLength={LIMITS.name}
                onChange={(event) => setName(event.target.value)}
              />
              <Button
                loading={savingName}
                disabled={!name.trim() || name.trim() === user?.name}
                onClick={saveName}
              >
                保存
              </Button>
            </div>
          </Field>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <h2>阅读</h2>
          </div>

          <div className="setting-block">
            <span className="setting-label">应用主题</span>
            <div className="segmented">
              {APP_THEME_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={
                    reader.appTheme === option.value ? 'is-active' : ''
                  }
                  onClick={() => updateReader({ appTheme: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="setting-block">
            <span className="setting-label">阅读主题</span>
            <div className="segmented">
              {READER_THEME_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={reader.theme === option.value ? 'is-active' : ''}
                  onClick={() => updateReader({ theme: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-block">
              <span className="setting-label">字号</span>
              <Select
                value={reader.fontSize}
                onChange={(event) =>
                  updateReader({ fontSize: Number(event.target.value) })
                }
              >
                {FONT_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size} px
                  </option>
                ))}
              </Select>
            </div>
            <div className="setting-block">
              <span className="setting-label">行距</span>
              <Select
                value={reader.lineHeight}
                onChange={(event) =>
                  updateReader({ lineHeight: Number(event.target.value) })
                }
              >
                {LINE_HEIGHTS.map((height) => (
                  <option key={height} value={height}>
                    {height.toFixed(1)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="setting-block">
              <span className="setting-label">页边距</span>
              <Select
                value={reader.margin}
                onChange={(event) =>
                  updateReader({ margin: Number(event.target.value) })
                }
              >
                {MARGINS.map((margin) => (
                  <option key={margin} value={margin}>
                    {margin} px
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="setting-block">
            <span className="setting-label">翻页方式</span>
            <div className="segmented">
              <button
                type="button"
                className={reader.flow === 'paginated' ? 'is-active' : ''}
                onClick={() => updateReader({ flow: 'paginated' })}
              >
                翻页
              </button>
              <button
                type="button"
                className={reader.flow === 'scrolled' ? 'is-active' : ''}
                onClick={() => updateReader({ flow: 'scrolled' })}
              >
                滚动
              </button>
            </div>
          </div>

          <div className="setting-block">
            <span className="setting-label">仿生阅读</span>
            <div className="segmented">
              <button
                type="button"
                className={reader.bionic ? 'is-active' : ''}
                onClick={() => updateReader({ bionic: true })}
              >
                开
              </button>
              <button
                type="button"
                className={!reader.bionic ? 'is-active' : ''}
                onClick={() => updateReader({ bionic: false })}
              >
                关
              </button>
            </div>
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <h2>存储</h2>
          </div>
          {stats ? (
            <>
              <div className="storage-row">
                <ProgressBar
                  value={
                    stats.storageBytes / Math.max(1, stats.storageLimitBytes)
                  }
                  height={6}
                />
                <span>
                  {formatBytes(stats.storageBytes)} /{' '}
                  {formatBytes(stats.storageLimitBytes)}
                </span>
              </div>
            </>
          ) : (
            <p className="muted">…</p>
          )}
        </section>

        <section className="settings-card">
          <div className="settings-card-head">
            <h2>密码</h2>
          </div>
          <Field label="当前密码" error={passwordError}>
            <Input
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
            />
          </Field>
          <div className="grid-2">
            <Field label="新密码">
              <Input
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                autoComplete="new-password"
              />
            </Field>
            <Field label="确认新密码">
              <Input
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
              />
            </Field>
          </div>
          <div className="settings-card-foot">
            <Button
              loading={savingPassword}
              disabled={!currentPassword}
              onClick={changePassword}
            >
              更新密码
            </Button>
          </div>
        </section>

        <section className="settings-card settings-danger">
          <div className="settings-card-head">
            <h2>账号</h2>
          </div>
          <div className="danger-row">
            <strong>退出登录</strong>
            <Button
              variant="secondary"
              onClick={async () => {
                await signOut()
                navigate('/login')
              }}
              icon="logout"
            >
              退出
            </Button>
          </div>
          <div className="danger-row">
            <strong>删除账号</strong>
            <Button
              variant="danger"
              onClick={() => setDeleteOpen(true)}
              icon="trash"
            >
              删除
            </Button>
          </div>
        </section>
      </div>

      <Modal
        open={deleteOpen}
        title="删除账号？"
        description="书架、阅读进度与书评将被永久删除。"
        onClose={() => setDeleteOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>
              取消
            </Button>
            <Button variant="danger" loading={deleting} onClick={deleteAccount}>
              确认删除
            </Button>
          </>
        }
      >
        <Field label="密码" error={deleteError}>
          <Input
            type="password"
            value={deletePassword}
            onChange={(event) => setDeletePassword(event.target.value)}
            autoComplete="current-password"
          />
        </Field>
      </Modal>
    </div>
  )
}
