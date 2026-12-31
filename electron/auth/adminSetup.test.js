const Database = require('better-sqlite3')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const {
  getAdminSetupStatus,
  markExistingAdminRegistrationComplete,
  recoverAdmin,
  registerFirstAdmin,
  rotateRecoveryCode,
} = require('./adminSetup')

function createDb() {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      pin_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)
  return db
}

function admin(id, username) {
  return { id, name: 'Admin', username, pin_hash: `hash-${id}` }
}

test('existing active admins complete registration without replacing existing users', () => {
  const db = createDb()
  db.prepare(
    'INSERT INTO users (id, name, username, pin_hash, role) VALUES (?, ?, ?, ?, ?)'
  ).run('shopkeeper-1', 'Shopkeeper', 'shopkeeper1', 'legacy-hash', 'shopkeeper')
  db.prepare(
    'INSERT INTO users (id, name, username, pin_hash, role) VALUES (?, ?, ?, ?, ?)'
  ).run('admin-1', 'Admin', 'admin1', 'admin-hash', 'admin')

  assert.equal(markExistingAdminRegistrationComplete(db), true)
  assert.deepEqual(getAdminSetupStatus(db), {
    setupRequired: false,
    recoveryAvailable: false,
    recoveryConfigured: false,
  })
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 2)
  assert.throws(() => registerFirstAdmin(db, admin('admin-2', 'admin2')), /already been completed/)
  db.close()
})

test('first registration is one-time and recovery rotates its code without changing existing users', () => {
  const db = createDb()
  db.prepare(
    'INSERT INTO users (id, name, username, pin_hash, role) VALUES (?, ?, ?, ?, ?)'
  ).run('shopkeeper-1', 'Shopkeeper', 'shopkeeper1', 'legacy-hash', 'shopkeeper')

  assert.equal(getAdminSetupStatus(db).setupRequired, true)
  const created = registerFirstAdmin(db, admin('admin-1', 'admin1'))
  assert.match(created.recoveryCode, /^[A-F\d]{48}$/)
  assert.equal(getAdminSetupStatus(db).setupRequired, false)
  assert.equal(getAdminSetupStatus(db).recoveryAvailable, false)
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 2)
  assert.throws(() => registerFirstAdmin(db, admin('admin-2', 'admin2')), /already been completed/)

  db.prepare("UPDATE users SET is_active = 0 WHERE id = 'admin-1'").run()
  assert.equal(getAdminSetupStatus(db).setupRequired, false)
  assert.equal(getAdminSetupStatus(db).recoveryAvailable, true)

  const recovered = recoverAdmin(db, admin('admin-2', 'admin2'), created.recoveryCode)
  assert.match(recovered.recoveryCode, /^[A-F\d]{48}$/)
  assert.equal(getAdminSetupStatus(db).recoveryAvailable, false)
  db.prepare("UPDATE users SET is_active = 0 WHERE id = 'admin-2'").run()
  assert.throws(
    () => recoverAdmin(db, admin('admin-3', 'admin3'), created.recoveryCode),
    /Invalid recovery code/
  )
  const rotated = recoverAdmin(db, admin('admin-3', 'admin3'), recovered.recoveryCode)
  assert.notEqual(rotated.recoveryCode, recovered.recoveryCode)
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 4)
  db.close()
})

test('active admins can rotate recovery codes, and recovery is blocked while one is active', () => {
  const db = createDb()
  db.prepare(
    'INSERT INTO users (id, name, username, pin_hash, role) VALUES (?, ?, ?, ?, ?)'
  ).run('admin-1', 'Admin', 'admin1', 'admin-hash', 'admin')
  markExistingAdminRegistrationComplete(db)
  const code = rotateRecoveryCode(db)
  assert.equal(getAdminSetupStatus(db).recoveryConfigured, true)
  assert.throws(
    () => recoverAdmin(db, admin('admin-2', 'admin2'), code),
    /active administrator already exists/
  )
  db.close()
})
