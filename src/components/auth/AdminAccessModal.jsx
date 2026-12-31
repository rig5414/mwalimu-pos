import { useState } from 'react'

export default function AdminAccessModal({
  mode,
  recoveryCode = '',
  error = '',
  busy = false,
  onSubmit,
  onClose,
  onContinue,
}) {
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [code, setCode] = useState('')
  const [formError, setFormError] = useState('')
  const [copyError, setCopyError] = useState('')
  const [saved, setSaved] = useState(false)

  const isRecovery = mode === 'recovery'
  const isCode = mode === 'code'

  const submit = (event) => {
    event.preventDefault()
    const fail = (message) => setFormError(message)
    if (!name.trim() || !username.trim() || !pin) {
      fail('Enter your name, username, and PIN')
      return
    }
    if (!/^[a-z0-9._-]{3,32}$/i.test(username.trim())) {
      fail('Username must be 3 to 32 characters using letters, numbers, dots, underscores, or hyphens')
      return
    }
    if (!/^\d{6,12}$/.test(pin)) {
      fail('PIN must contain 6 to 12 digits')
      return
    }
    if (pin !== confirmPin) {
      fail('PINs do not match')
      return
    }
    if (isRecovery && !code.trim()) {
      fail('Enter this device’s recovery code')
      return
    }
    setFormError('')
    onSubmit({
      name: name.trim(),
      username: username.trim().toLowerCase(),
      pin,
      ...(isRecovery ? { recoveryCode: code.trim() } : {}),
    })
  }

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCode)
      setCopyError('')
      setSaved(true)
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : 'Could not copy the recovery code')
    }
  }

  const title = isCode
    ? 'Save your recovery code'
    : isRecovery
      ? 'Recover administrator access'
      : 'Register this device’s administrator'

  return (
    <div style={styles.backdrop}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-access-title"
        style={styles.dialog}
      >
        <div style={styles.icon}>🔐</div>
        <h2 id="admin-access-title" style={styles.title}>{title}</h2>

        {isCode ? (
          <>
            <p style={styles.description}>
              Save this device-specific code somewhere secure. It is shown only once and can
              create a replacement administrator only when no active administrator exists.
            </p>
            <input
              aria-label="Device recovery code"
              readOnly
              value={recoveryCode}
              onFocus={(event) => event.target.select()}
              style={{ ...styles.input, ...styles.codeInput }}
            />
            <label style={styles.savedLabel}>
              <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
              I have saved this code somewhere secure
            </label>
            {copyError && <p style={styles.error}>{copyError}</p>}
            <div style={styles.actions}>
              <button type="button" onClick={copyCode} style={styles.secondaryButton}>
                Copy code
              </button>
              <button
                type="button"
                onClick={onContinue}
                disabled={!saved}
                style={{ ...styles.primaryButton, opacity: saved ? 1 : 0.55 }}
              >
                I saved it — Continue
              </button>
            </div>
          </>
        ) : (
          <>
            <p style={styles.description}>
              {isRecovery
                ? 'This code works only on this device. Recovery creates a new administrator and rotates the code.'
                : 'Create the first administrator for this device. Existing users, sales, and stock will be kept.'}
            </p>
            {isRecovery && (
              <Field label="Device recovery code">
                <input
                  autoComplete="off"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  style={styles.input}
                />
              </Field>
            )}
            <form onSubmit={submit}>
              <Field label="Administrator name">
                <input
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  style={styles.input}
                />
              </Field>
              <Field label="Username">
                <input
                  autoComplete="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  style={styles.input}
                />
              </Field>
              <Field label="PIN (6–12 digits)">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={12}
                  autoComplete="new-password"
                  value={pin}
                  onChange={(event) => setPin(event.target.value)}
                  style={styles.input}
                />
              </Field>
              <Field label="Confirm PIN">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={12}
                  autoComplete="new-password"
                  value={confirmPin}
                  onChange={(event) => setConfirmPin(event.target.value)}
                  style={styles.input}
                />
              </Field>
              {(formError || error) && <p role="alert" style={styles.error}>{formError || error}</p>}
              <div style={styles.actions}>
                {isRecovery && (
                  <button type="button" onClick={onClose} style={styles.secondaryButton}>
                    Back to sign in
                  </button>
                )}
                <button type="submit" disabled={busy} style={styles.primaryButton}>
                  {busy ? 'Please wait…' : isRecovery ? 'Recover administrator' : 'Create administrator'}
                </button>
              </div>
            </form>
          </>
        )}
      </section>
    </div>
  )
}

function Field({ label, children }) {
  return (
    <label style={styles.field}>
      <span style={styles.label}>{label}</span>
      {children}
    </label>
  )
}

const styles = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 1000,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1rem',
    background: 'rgba(5, 14, 28, 0.78)',
    backdropFilter: 'blur(8px)',
  },
  dialog: {
    width: '100%',
    maxWidth: '440px',
    maxHeight: '92vh',
    overflowY: 'auto',
    padding: '1.75rem',
    borderRadius: '20px',
    border: '1px solid rgba(255,255,255,0.18)',
    background: 'linear-gradient(145deg, #10243d, #0a192f)',
    color: '#fff',
    boxShadow: '0 24px 70px rgba(0,0,0,0.5)',
  },
  icon: {
    width: '48px',
    height: '48px',
    display: 'grid',
    placeItems: 'center',
    margin: '0 auto 0.75rem',
    borderRadius: '15px',
    background: 'rgba(232,160,32,0.16)',
    fontSize: '1.35rem',
  },
  title: {
    margin: 0,
    textAlign: 'center',
    fontFamily: "'Space Grotesk', sans-serif",
    fontSize: '1.2rem',
  },
  description: {
    margin: '0.7rem 0 1.25rem',
    color: 'rgba(255,255,255,0.7)',
    fontSize: '0.84rem',
    lineHeight: 1.55,
    textAlign: 'center',
  },
  field: {
    display: 'block',
    marginBottom: '0.85rem',
  },
  label: {
    display: 'block',
    marginBottom: '0.35rem',
    color: 'rgba(255,255,255,0.65)',
    fontSize: '0.7rem',
    fontWeight: 700,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '0.75rem 0.85rem',
    border: '1px solid rgba(255,255,255,0.2)',
    borderRadius: '10px',
    outline: 'none',
    background: 'rgba(255,255,255,0.09)',
    color: '#fff',
    fontSize: '0.9rem',
  },
  codeInput: {
    marginBottom: '0.5rem',
    fontFamily: 'monospace',
    fontSize: '0.8rem',
    letterSpacing: '0.04em',
  },
  savedLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
    margin: '0.7rem 0',
    color: 'rgba(255,255,255,0.72)',
    fontSize: '0.78rem',
  },
  error: {
    margin: '0.25rem 0 0.8rem',
    color: '#fecaca',
    fontSize: '0.8rem',
    lineHeight: 1.4,
  },
  actions: {
    display: 'flex',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: '0.65rem',
    marginTop: '0.5rem',
  },
  primaryButton: {
    padding: '0.75rem 1rem',
    border: 0,
    borderRadius: '10px',
    background: 'linear-gradient(135deg, #e8a020, #f5b93a)',
    color: '#172033',
    fontWeight: 700,
    cursor: 'pointer',
  },
  secondaryButton: {
    padding: '0.75rem 1rem',
    border: '1px solid rgba(255,255,255,0.2)',
    borderRadius: '10px',
    background: 'rgba(255,255,255,0.08)',
    color: '#fff',
    fontWeight: 600,
    cursor: 'pointer',
  },
}
