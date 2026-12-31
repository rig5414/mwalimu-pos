const { createSessionManager } = require('./session')
const assert = require('node:assert/strict')
const { test } = require('node:test')

function createWindow() {
  const listeners = {}
  const webContents = {
    id: 7,
    mainFrame: {},
    on: (name, callback) => { listeners[name] = callback },
  }
  return {
    window: { webContents },
    event: { sender: webContents, senderFrame: webContents.mainFrame },
    listeners,
  }
}

test('authenticated IPC requires the trusted main frame and matching role', () => {
  const { window, event } = createWindow()
  const sessions = createSessionManager(window)

  assert.throws(() => sessions.get(event), /Please sign in/)
  sessions.establish(event, { id: 'user-1', name: 'Admin', username: 'admin', role: 'admin' })
  assert.deepEqual(sessions.get(event, 'admin'), {
    id: 'user-1',
    name: 'Admin',
    username: 'admin',
    role: 'admin',
  })
  assert.throws(() => sessions.get(event, 'shopkeeper'), /not authorized/)
  assert.throws(() => sessions.get({ ...event, senderFrame: {} }), /Untrusted IPC sender/)
})

test('authenticated IPC sessions clear on logout and top-level navigation', () => {
  const { window, event, listeners } = createWindow()
  const sessions = createSessionManager(window)

  sessions.establish(event, { id: 'user-1', name: 'Admin', username: 'admin', role: 'admin' })
  listeners['did-start-navigation']({}, 'file:///index.html#/admin', true, true)
  assert.equal(sessions.get(event).id, 'user-1')

  listeners['did-start-navigation']({}, 'file:///index.html', false, true)
  assert.throws(() => sessions.get(event), /Please sign in/)

  sessions.establish(event, { id: 'user-1', name: 'Admin', username: 'admin', role: 'admin' })
  sessions.clear(event)
  assert.throws(() => sessions.get(event), /Please sign in/)
})
