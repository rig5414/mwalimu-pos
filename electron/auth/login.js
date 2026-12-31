const { verifyPin } = require('./pin')

function authenticateCredentials(db, { username, pin, role } = {}) {
  const normalizedUsername = String(username || '').trim().toLowerCase()
  if (!normalizedUsername) throw new Error('Enter your username')

  const user = db.prepare(
    'SELECT * FROM users WHERE username = ? AND is_active = 1'
  ).get(normalizedUsername)

  if (!user) {
    const inactiveUser = db.prepare(
      'SELECT id FROM users WHERE username = ? AND is_active = 0'
    ).get(normalizedUsername)
    if (inactiveUser) throw new Error('This account is inactive. Ask an administrator to reactivate it.')

    if (normalizedUsername === 'admin' && role === 'admin' &&
        db.prepare("SELECT id FROM users WHERE role = 'admin' AND username LIKE 'disabled-default-admin-%' AND pin_hash LIKE 'retired$%' LIMIT 1").get()) {
      throw new Error('The built-in administrator login was retired for security. Use the administrator username and PIN created during setup.')
    }
    if (normalizedUsername === 'shopkeeper' && role === 'shopkeeper' &&
        db.prepare("SELECT id FROM users WHERE role = 'shopkeeper' AND username LIKE 'disabled-default-shopkeeper-%' AND pin_hash LIKE 'retired$%' LIMIT 1").get()) {
      throw new Error('The built-in shopkeeper login was retired for security. Ask an administrator to create or activate a shopkeeper account.')
    }
    throw new Error('Username not found')
  }

  const result = verifyPin(String(pin ?? ''), user.pin_hash)
  if (!result.valid) throw new Error('Incorrect PIN')
  if (!['admin', 'shopkeeper'].includes(role)) {
    throw new Error('Select a valid account type')
  }
  if (user.role !== role) {
    const accountType = user.role === 'admin' ? 'an administrator' : 'a shopkeeper'
    const roleLabel = user.role === 'admin' ? 'Admin' : 'Shopkeeper'
    throw new Error(`This account is registered as ${accountType}. Select ${roleLabel} to continue.`)
  }

  return { user, needsUpgrade: result.needsUpgrade }
}

module.exports = { authenticateCredentials }
