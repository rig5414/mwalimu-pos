import { useEffect } from 'react'
import { posTheme } from '../styles/posTheme'

export default function LogoutConfirmationModal({ onCancel, onConfirm, error = '', loading = false }) {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !loading) onCancel()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onCancel, loading])

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 pos-overlay"
      role="presentation"
      onClick={loading ? undefined : onCancel}
    >
      <section
        className="pos-glass-modal rounded-2xl w-full max-w-sm p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="logout-confirmation-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="w-11 h-11 rounded-xl flex items-center justify-center text-xl mb-3 mx-auto"
          style={{ color: posTheme.warnText, background: posTheme.warnBg, border: `1px solid ${posTheme.warnBorder}` }}
          aria-hidden="true"
        >
          ⚠
        </div>
        <h2 id="logout-confirmation-title" className="font-head font-bold text-lg text-white text-center">
          Log out?
        </h2>
        <p className="text-sm mt-2 leading-relaxed text-center" style={{ color: posTheme.textSecondary }}>
          You will be signed out and returned to the login screen.
        </p>
        {error && (
          <p role="alert" className="text-sm mt-3 text-center" style={{ color: posTheme.dangerText }}>
            {error}
          </p>
        )}
        <div className="flex justify-center gap-3 mt-6">
          <button
            type="button"
            onClick={onCancel}
            autoFocus
            disabled={loading}
            className="pos-btn-ghost px-4 py-2.5 rounded-xl text-sm font-semibold"
          >
            Stay logged in
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className="px-4 py-2.5 rounded-xl text-sm font-semibold"
            style={{
              color: posTheme.dangerText,
              background: posTheme.dangerBg,
              border: `1px solid ${posTheme.dangerBorder}`,
            }}
          >
            {loading ? 'Signing out…' : 'Log out'}
          </button>
        </div>
      </section>
    </div>
  )
}
