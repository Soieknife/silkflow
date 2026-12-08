import {
  cloneElement,
  forwardRef,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'

import { Icon, type IconName } from './icons'

/* ------------------------------------------------------------------ button */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'sm' | 'md' | 'lg'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  block?: boolean
  icon?: IconName
  iconRight?: IconName
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  block = false,
  icon,
  iconRight,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={[
        'btn',
        `btn-${variant}`,
        size === 'md' ? '' : `btn-${size}`,
        block ? 'btn-block' : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <Spinner size={16} />
      ) : icon ? (
        <Icon name={icon} size={size === 'sm' ? 16 : 18} />
      ) : null}
      {children ? <span>{children}</span> : null}
      {iconRight ? (
        <Icon name={iconRight} size={size === 'sm' ? 16 : 18} />
      ) : null}
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  name: IconName
  label: string
  size?: number
  variant?: 'ghost' | 'soft'
}

export function IconButton({
  name,
  label,
  size = 20,
  variant = 'ghost',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={[
        'icon-btn',
        variant === 'soft' ? 'icon-btn-soft' : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      <Icon name={name} size={size} />
    </button>
  )
}

/* -------------------------------------------------------------------- form */

interface FieldProps {
  label?: string
  hint?: string
  error?: string | null
  htmlFor?: string
  children: ReactNode
  optional?: boolean
}

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
  optional,
}: FieldProps) {
  const generatedId = useId()
  const id = htmlFor ?? generatedId
  const errorId = `${id}-error`
  const hintId = `${id}-hint`

  let control = children
  if (
    isValidElement(children) &&
    (children.type === Input ||
      children.type === Textarea ||
      children.type === Select)
  ) {
    control = cloneElement(children as ReactElement<Record<string, unknown>>, {
      id,
      'aria-invalid': error ? true : undefined,
      'aria-describedby': error ? errorId : hint ? hintId : undefined,
    })
  }

  return (
    <div className="field">
      {label ? (
        <label className="field-label" htmlFor={id}>
          {label}
          {optional ? <span className="field-optional">选填</span> : null}
        </label>
      ) : null}
      {control}
      {error ? (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      className={['input', className ?? ''].join(' ')}
      {...rest}
    />
  )
})

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      className={['textarea', className ?? ''].join(' ')}
      {...rest}
    />
  )
})

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement>
>(function Select({ className, children, ...rest }, ref) {
  return (
    <select
      ref={ref}
      className={['select', className ?? ''].join(' ')}
      {...rest}
    >
      {children}
    </select>
  )
})

/* --------------------------------------------------------------- feedback */

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <span
      className="spinner"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  )
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'accent' | 'warning' | 'danger' | 'success'
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function EmptyState({
  icon = 'bookOpen',
  title,
  description,
  action,
}: {
  icon?: IconName
  title?: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={26} />
      </span>
      {title ? <h3>{title}</h3> : null}
      {description ? <p>{description}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  )
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string
  onRetry?: () => void
}) {
  return (
    <div className="empty empty-error" role="alert">
      <span className="empty-icon">
        <Icon name="alert" size={24} />
      </span>
      <h3>加载失败</h3>
      <p>{message}</p>
      {onRetry ? (
        <div className="empty-action">
          <Button variant="secondary" size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export function Skeleton({
  height = 16,
  width = '100%',
  radius = 8,
}: {
  height?: number
  width?: number | string
  radius?: number
}) {
  return (
    <span
      className="skeleton"
      style={{ height, width, borderRadius: radius }}
      aria-hidden="true"
    />
  )
}

/* ----------------------------------------------------------------- rating */

export function RatingStars({
  value,
  onChange,
  size = 16,
  showValue = false,
}: {
  value: number | null
  onChange?: (value: number) => void
  size?: number
  showValue?: boolean
}) {
  const interactive = Boolean(onChange)
  return (
    <span
      className={`rating ${interactive ? 'rating-interactive' : ''}`}
      aria-label={value ? `评分 ${value}` : '暂无评分'}
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = value !== null && star <= Math.round(value)
        return interactive ? (
          <button
            key={star}
            type="button"
            className={`rating-star ${filled ? 'is-filled' : ''}`}
            onClick={() => onChange?.(star)}
            aria-label={`${star} 星`}
          >
            <Icon name="star" size={size} filled={filled} />
          </button>
        ) : (
          <span
            key={star}
            className={`rating-star ${filled ? 'is-filled' : ''}`}
          >
            <Icon name="star" size={size} filled={filled} />
          </span>
        )
      })}
      {showValue ? (
        <span className="rating-value">{value ? value.toFixed(1) : '—'}</span>
      ) : null}
    </span>
  )
}

/* --------------------------------------------------------------- progress */

export function ProgressBar({
  value,
  tone = 'accent',
  height = 4,
}: {
  value: number
  tone?: 'accent' | 'muted'
  height?: number
}) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <span
      className={`progress progress-${tone}`}
      style={{ height }}
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span style={{ width: `${percent}%` }} />
    </span>
  )
}

/* ------------------------------------------------------------------ misc */

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const initial = name.trim().slice(0, 1).toUpperCase() || '?'
  const hue = [...name].reduce((acc, char) => acc + char.charCodeAt(0), 0) % 360
  return (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        background: `hsl(${hue} 32% 88%)`,
        color: `hsl(${hue} 38% 26%)`,
      }}
      aria-hidden="true"
    >
      {initial}
    </span>
  )
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { id: T; label: string; count?: number }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={value === item.id}
          className={`tab ${value === item.id ? 'is-active' : ''}`}
          onClick={() => onChange(item.id)}
        >
          {item.label}
          {item.count !== undefined ? (
            <span className="tab-count">{item.count}</span>
          ) : null}
        </button>
      ))}
    </div>
  )
}

export function Pagination({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number
  pageSize: number
  total: number
  onChange: (page: number) => void
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages <= 1) return null
  return (
    <div className="pagination">
      <Button
        variant="ghost"
        size="sm"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        icon="chevronLeft"
      >
        上一页
      </Button>
      <span className="pagination-status">
        {page} / {pages}
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
        iconRight="chevronRight"
      >
        下一页
      </Button>
    </div>
  )
}

/* ----------------------------------------------------------------- modal */

interface ModalProps {
  open: boolean
  title: string
  description?: string
  onClose: () => void
  children?: ReactNode
  footer?: ReactNode
  width?: number
  icon?: IconName
  tone?: 'default' | 'danger'
}

export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  width = 480,
  icon,
  tone = 'default',
}: ModalProps) {
  const headingId = useId()
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key !== 'Tab' || !panel.current) return
      const focusable = panel.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      )
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.body.classList.add('is-locked')
    // Focus the dialog itself instead of the first input: opening a form on a
    // phone should not pop the keyboard or trigger Safari's input zoom.
    panel.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.classList.remove('is-locked')
      previous?.focus()
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div
      className="modal-overlay"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={panel}
        className={`modal ${tone === 'danger' ? 'modal-danger' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        style={{ maxWidth: width }}
      >
        <div className="modal-head">
          {icon ? (
            <span
              className={`modal-icon ${tone === 'danger' ? 'is-danger' : ''}`}
            >
              <Icon name={icon} size={19} />
            </span>
          ) : null}
          <div className="modal-heading">
            <h2 id={headingId}>{title}</h2>
            {description ? <p>{description}</p> : null}
          </div>
          <IconButton name="close" label="关闭" onClick={onClose} />
        </div>
        {children ? <div className="modal-body">{children}</div> : null}
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  )
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmText = '确认',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  description?: string
  confirmText?: string
  danger?: boolean
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Modal
      open={open}
      title={title}
      description={description}
      icon="alert"
      tone={danger ? 'danger' : 'default'}
      onClose={onCancel}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            取消
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmText}
          </Button>
        </>
      }
    />
  )
}
