const crypto = require('crypto')

const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const KEY_LENGTH = 64
const PIN_PATTERN = /^\d{6,12}$/

function isValidPin(pin) {
  return typeof pin === 'string' && PIN_PATTERN.test(pin)
}

function hashPin(pin, { allowLegacyLength = false } = {}) {
  const valid = allowLegacyLength
    ? typeof pin === 'string' && /^\d{4,12}$/.test(pin)
    : isValidPin(pin)
  if (!valid) {
    throw new Error(allowLegacyLength ? 'Legacy PIN must contain 4 to 12 digits' : 'PIN must contain 6 to 12 digits')
  }

  const salt = crypto.randomBytes(16)
  const derivedKey = crypto.scryptSync(pin, salt, KEY_LENGTH, SCRYPT_OPTIONS)
  return `scrypt$32768$8$1$${salt.toString('hex')}$${derivedKey.toString('hex')}`
}

function verifyPin(pin, storedHash) {
  if (typeof pin !== 'string' || pin.length > 12 || typeof storedHash !== 'string') {
    return { valid: false, needsUpgrade: false }
  }

  if (/^[a-f\d]{64}$/i.test(storedHash)) {
    const expected = Buffer.from(storedHash, 'hex')
    const actual = crypto.createHash('sha256').update(pin).digest()
    return {
      valid: expected.length === actual.length && crypto.timingSafeEqual(expected, actual),
      needsUpgrade: true,
    }
  }

  const parts = storedHash.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return { valid: false, needsUpgrade: false }
  }

  const [, n, r, p, saltHex, hashHex] = parts
  if (
    n !== '32768' ||
    r !== '8' ||
    p !== '1' ||
    !/^[a-f\d]{32}$/i.test(saltHex) ||
    !/^[a-f\d]{128}$/i.test(hashHex)
  ) {
    return { valid: false, needsUpgrade: false }
  }

  const expected = Buffer.from(hashHex, 'hex')
  const actual = crypto.scryptSync(pin, Buffer.from(saltHex, 'hex'), expected.length, SCRYPT_OPTIONS)
  return { valid: crypto.timingSafeEqual(expected, actual), needsUpgrade: false }
}

module.exports = { hashPin, isValidPin, verifyPin }
