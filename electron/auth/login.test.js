const Database = require('better-sqlite3')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { hashPin } = require('./pin')
const { authenticateCredentials } = require('./login')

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
  db.prepare(
    'INSERT INTO users (id, name, username, pin_hash, role) VALUES (?, ?, ?, ?, ?)'
  ).run('admin-1', 'Admin', 'manager', hashPin('593821'), 'admin')
  return db
}

test('login reports username, PIN, and account-type errors separately', () => {
  const db = createDb()
  assert.throws(
    () => authenticateCredentials(db, { username: 'unknown', pin: '593821', role: 'admin' }),
    /Username not found/
  )
  assert.throws(
    () => authenticateCredentials(db, { username: 'manager', pin: '123456', role: 'admin' }),
    /Incorrect PIN/
  )
  assert.throws(
    () => authenticateCredentials(db, { username: 'manager', pin: '593821', role: 'shopkeeper' }),
    /registered as an administrator/
  )
  assert.throws(
    () => authenticateCredentials(db, { username: 'manager', pin: 'wrong', role: 'shopkeeper' }),
    /Incorrect PIN/
  )
  const result = authenticateCredentials(db, { username: 'manager', pin: '593821', role: 'admin' })
  assert.equal(result.user.id, 'admin-1')
  assert.equal(result.needsUpgrade, false)
  db.close()
})

test('inactive account and invalid account type have explicit messages', () => {
  const db = createDb()
  assert.throws(
    () => authenticateCredentials(db, { username: 'manager', pin: '593821', role: 'other' }),
    /valid account type/
  )
  db.prepare("UPDATE users SET is_active = 0 WHERE username = 'manager'").run()
  assert.throws(
    () => authenticateCredentials(db, { username: 'manager', pin: '593821', role: 'admin' }),
    /account is inactive/
  )
  db.close()
})
