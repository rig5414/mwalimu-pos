const assert = require('node:assert/strict')
const { test } = require('node:test')
const { getRequiredRole } = require('./ipcPolicy')

test('privileged IPC channels require admin while shopkeeper workflows remain available', () => {
  for (const channel of ['users:create', 'sales:void', 'stock:remove', 'reports:manager']) {
    assert.equal(getRequiredRole(channel), 'admin')
  }
  for (const channel of ['products:create', 'stock:add', 'sales:create', 'mpesa:initiate', 'print:receipt']) {
    assert.equal(getRequiredRole(channel), null)
  }
})
