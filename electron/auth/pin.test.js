const crypto = require('crypto')
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { hashPin, isValidPin, verifyPin } = require('./pin')

test('PIN credentials use unique salted scrypt hashes and verify correctly', () => {
  const first = hashPin('593821')
  const second = hashPin('593821')

  assert.notEqual(first, second)
  assert.equal(first.startsWith('scrypt$32768$8$1$'), true)
  assert.deepEqual(verifyPin('593821', first), { valid: true, needsUpgrade: false })
  assert.equal(verifyPin('000000', first).valid, false)
})

test('PIN credential creation requires 6 to 12 numeric digits', () => {
  assert.equal(isValidPin('1234'), false)
  assert.equal(isValidPin('12345a'), false)
  assert.throws(() => hashPin('1234'), /PIN must contain 6 to 12 digits/)
})

test('legacy SHA-256 credentials verify and are marked for rehash', () => {
  const legacy = crypto.createHash('sha256').update('864209').digest('hex')

  assert.deepEqual(verifyPin('864209', legacy), { valid: true, needsUpgrade: true })
  assert.equal(verifyPin('111111', legacy).valid, false)
  assert.equal(verifyPin('8642', crypto.createHash('sha256').update('8642').digest('hex')).needsUpgrade, true)
  assert.equal(hashPin('8642', { allowLegacyLength: true }).startsWith('scrypt$'), true)
})
