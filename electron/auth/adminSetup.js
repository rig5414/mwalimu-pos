const crypto = require('crypto')

const SETUP_COMPLETE_KEY = 'admin_registration_completed'
const RECOVERY_CODE_HASH_KEY = 'admin_recovery_code_hash'

function getSetting(db, key) {
  return db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key)?.value || null
}

function setSetting(db, key, value) {
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value)
}

function hasActiveAdmin(db) {
  return Boolean(db.prepare(
    "SELECT id FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1"
  ).get())
}

function generateRecoveryCode() {
  return crypto.randomBytes(24).toString('hex').toUpperCase()
}

function hashRecoveryCode(code) {
  return crypto.createHash('sha256').update(String(code).trim().toUpperCase()).digest('hex')
}

function recoveryCodeMatches(code, storedHash) {
  if (typeof code !== 'string' || !/^[a-f\d]{48}$/i.test(code.trim())) return false
  if (typeof storedHash !== 'string' || !/^[a-f\d]{64}$/i.test(storedHash)) return false
  const actual = Buffer.from(hashRecoveryCode(code), 'hex')
  const expected = Buffer.from(storedHash, 'hex')
  return crypto.timingSafeEqual(actual, expected)
}

function markExistingAdminRegistrationComplete(db) {
  if (!hasActiveAdmin(db)) return false
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, '1', datetime('now'))
    ON CONFLICT(key) DO NOTHING
  `).run(SETUP_COMPLETE_KEY)
  return true
}

function getAdminSetupStatus(db) {
  const setupComplete = getSetting(db, SETUP_COMPLETE_KEY) === '1'
  const activeAdminExists = hasActiveAdmin(db)
  return {
    setupRequired: !setupComplete && !activeAdminExists,
    recoveryAvailable: setupComplete && !activeAdminExists && Boolean(getSetting(db, RECOVERY_CODE_HASH_KEY)),
    recoveryConfigured: Boolean(getSetting(db, RECOVERY_CODE_HASH_KEY)),
  }
}

function registerFirstAdmin(db, user) {
  const recoveryCode = generateRecoveryCode()
  db.transaction(() => {
    if (getSetting(db, SETUP_COMPLETE_KEY) === '1' || hasActiveAdmin(db)) {
      throw new Error('Administrator setup has already been completed')
    }
    if (db.prepare('SELECT id FROM users WHERE username = ? LIMIT 1').get(user.username)) {
      throw new Error('That username already exists')
    }
    db.prepare(
      'INSERT INTO users (id, name, username, pin_hash, role) VALUES (?,?,?,?,?)'
    ).run(user.id, user.name, user.username, user.pin_hash, 'admin')
    setSetting(db, SETUP_COMPLETE_KEY, '1')
    setSetting(db, RECOVERY_CODE_HASH_KEY, hashRecoveryCode(recoveryCode))
  })()
  return { user: { id: user.id, name: user.name, username: user.username, role: 'admin' }, recoveryCode }
}

function recoverAdmin(db, user, recoveryCode) {
  const nextRecoveryCode = generateRecoveryCode()
  db.transaction(() => {
    if (getSetting(db, SETUP_COMPLETE_KEY) !== '1') {
      throw new Error('Administrator registration has not been completed')
    }
    if (hasActiveAdmin(db)) {
      throw new Error('An active administrator already exists. Ask them to reset your access.')
    }
    const storedHash = getSetting(db, RECOVERY_CODE_HASH_KEY)
    if (!recoveryCodeMatches(recoveryCode, storedHash)) {
      throw new Error('Invalid recovery code')
    }
    if (db.prepare('SELECT id FROM users WHERE username = ? LIMIT 1').get(user.username)) {
      throw new Error('That username already exists')
    }
    db.prepare(
      'INSERT INTO users (id, name, username, pin_hash, role) VALUES (?,?,?,?,?)'
    ).run(user.id, user.name, user.username, user.pin_hash, 'admin')
    setSetting(db, RECOVERY_CODE_HASH_KEY, hashRecoveryCode(nextRecoveryCode))
  })()
  return { user: { id: user.id, name: user.name, username: user.username, role: 'admin' }, recoveryCode: nextRecoveryCode }
}

function rotateRecoveryCode(db) {
  const recoveryCode = generateRecoveryCode()
  db.transaction(() => {
    if (!hasActiveAdmin(db)) {
      throw new Error('Sign in with an active administrator account to manage the recovery code')
    }
    setSetting(db, SETUP_COMPLETE_KEY, '1')
    setSetting(db, RECOVERY_CODE_HASH_KEY, hashRecoveryCode(recoveryCode))
  })()
  return recoveryCode
}

module.exports = {
  getAdminSetupStatus,
  markExistingAdminRegistrationComplete,
  recoverAdmin,
  registerFirstAdmin,
  rotateRecoveryCode,
}
