import { Component, type ErrorInfo, type ReactNode } from 'react'

interface State {
  error: Error | null
}

/** Last-resort UI so an unexpected render error never leaves a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('render error', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children

    return (
      <div className="app-fallback">
        <div className="app-fallback-card">
          <h1>出错了</h1>
          <pre>{this.state.error.message}</pre>
          <div className="app-fallback-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              刷新
            </button>
            <a className="btn btn-secondary" href="/library">
              书房
            </a>
          </div>
        </div>
      </div>
    )
  }
}
