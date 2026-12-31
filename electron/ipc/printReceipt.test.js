const assert = require('node:assert/strict')
const { test } = require('node:test')
const { describePrinterConnectionError, normalizePrinterConfig } = require('./printReceipt')

test('normalizes network printer settings and defaults', () => {
  assert.deepEqual(normalizePrinterConfig({ host: ' 192.168.1.50 ', paperWidth: '58' }), {
    host: '192.168.1.50',
    port: 9100,
    paperWidth: 58,
  })
  assert.deepEqual(normalizePrinterConfig({ host: 'printer.local', port: '9200', paperWidth: 80 }), {
    host: 'printer.local',
    port: 9200,
    paperWidth: 80,
  })
})

test('rejects invalid printer hosts, ports, and paper widths', () => {
  assert.throws(() => normalizePrinterConfig({ host: '' }), /valid printer IP address or hostname/)
  assert.throws(() => normalizePrinterConfig({ host: 'printer..local' }), /valid printer IP address or hostname/)
  assert.throws(() => normalizePrinterConfig({ host: '192.168.1.20', port: 65536 }), /port must be a number/)
  assert.throws(() => normalizePrinterConfig({ host: '192.168.1.20', paperWidth: 76 }), /Paper width must be/)
})

test('describes common printer network failures with specific next steps', () => {
  const config = { host: '192.168.1.50', port: 9100 }
  assert.match(describePrinterConnectionError('ECONNREFUSED', config), /RAW\/ESC-POS/)
  assert.match(describePrinterConnectionError('ETIMEDOUT', config), /Wi-Fi client isolation/)
  assert.match(describePrinterConnectionError('ENOTFOUND', { ...config, host: 'printer.local' }), /hostname/)
})
