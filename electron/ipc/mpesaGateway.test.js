const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Readable } = require('node:stream')
const http = require('node:http')
const https = require('node:https')
const net = require('node:net')
const { test } = require('node:test')
const {
  createMpesaGateway,
  getConfig,
  getMetadataItems,
  getTimestamp,
  normalizePhone,
} = require('./mpesaGateway')

function createFakeDatabase() {
  const transactions = new Map()
  const events = []
  return {
    transactions,
    events,
    prepare(sql) {
      const query = sql.replace(/\s+/g, ' ').trim().toLowerCase()
      return {
        run(...args) {
          if (query.startsWith('insert into mpesa_transactions')) {
            const [id, callback_token_hash, initiated_by, customer_name, phone_number, amount] = args
            transactions.set(id, {
              id,
              callback_token_hash,
              initiated_by,
              customer_name,
              phone_number,
              amount,
              status: 'pending',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            return { changes: 1 }
          }
          if (query.startsWith('insert into mpesa_transaction_events')) {
            events.push({
              id: args[0],
              transaction_id: args[1],
              event_type: args[2],
              status: args[3],
              description: args[4],
              metadata_json: args[5],
            })
            return { changes: 1 }
          }
          if (query.includes("set status = 'failed'")) {
            const [result_description, id] = args
            Object.assign(transactions.get(id), { status: 'failed', result_description })
            return { changes: 1 }
          }
          if (query.includes('set merchant_request_id')) {
            const [merchant_request_id, checkout_request_id, result_description, id] = args
            Object.assign(transactions.get(id), { merchant_request_id, checkout_request_id, result_description })
            return { changes: 1 }
          }
          if (query.includes('set status = ?, result_code')) {
            const [status, result_code, result_description, mpesa_receipt, transaction_date, provider_phone, provider_amount, id] = args
            Object.assign(transactions.get(id), {
              status,
              result_code,
              result_description,
              mpesa_receipt,
              transaction_date,
              provider_phone,
              provider_amount,
            })
            return { changes: 1 }
          }
          if (query.includes("status = 'expired'")) return { changes: 0 }
          throw new Error(`Unexpected fake database write: ${query}`)
        },
        get(...args) {
          if (query.includes('where callback_token_hash = ?')) {
            return [...transactions.values()].find((item) => item.callback_token_hash === args[0])
          }
          if (query.includes('from mpesa_transactions where id = ?')) return transactions.get(args[0])
          throw new Error(`Unexpected fake database lookup: ${query}`)
        },
        all() {
          return []
        },
      }
    },
    transaction(callback) {
      return (...args) => callback(...args)
    },
  }
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close((error) => (error ? reject(error) : resolve(port)))
    })
  })
}

function postCallback(port, pathname, payload) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { hostname: '127.0.0.1', port, path: pathname, method: 'POST', headers: { 'Content-Type': 'application/json' } },
      (response) => {
        response.resume()
        response.on('end', () => resolve(response.statusCode))
      }
    )
    request.on('error', reject)
    request.end(JSON.stringify(payload))
  })
}

test('M-Pesa sandbox config, phone, timestamp, and callback metadata are normalized', () => {
  assert.equal(normalizePhone('0712345678'), '254712345678')
  assert.equal(normalizePhone('+254112345678'), '254112345678')
  assert.equal(normalizePhone('invalid'), '')
  assert.equal(getTimestamp(new Date('2026-12-25T00:00:00.000Z')), '20261225030000')

  const config = getConfig({
    MPESA_CONSUMER_KEY: 'test-key',
    MPESA_CONSUMER_SECRET: 'test-secret',
    MPESA_SHORTCODE: '174379',
    MPESA_PASSKEY: 'test-passkey',
    MPESA_CALLBACK_URL: 'https://sandbox-tunnel.example',
  })
  assert.equal(config.configured, true)
  assert.equal(config.host, 'sandbox.safaricom.co.ke')
  const paddedConfig = getConfig({
    MPESA_CONSUMER_KEY: ' test-key ',
    MPESA_CONSUMER_SECRET: ' test-secret ',
    MPESA_SHORTCODE: '174379',
    MPESA_PASSKEY: ' test-passkey ',
    MPESA_CALLBACK_URL: 'https://sandbox-tunnel.example',
  })
  assert.equal(paddedConfig.configured, true)
  assert.equal(paddedConfig.consumerKey, 'test-key')
  assert.equal(paddedConfig.consumerSecret, 'test-secret')
  assert.equal(paddedConfig.passkey, 'test-passkey')
  assert.equal(getConfig({ MPESA_ENV: 'production' }).configured, false)
  assert.equal(getConfig({ MPESA_CALLBACK_URL: 'http://localhost:4545' }).configured, false)
  assert.deepEqual(
    getMetadataItems({
      Body: {
        stkCallback: {
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 12 },
              { Name: 'MpesaReceiptNumber', Value: 'TEST' },
            ],
          },
        },
      },
    }),
    { Amount: 12, MpesaReceiptNumber: 'TEST' }
  )
})

test('STK callback confirms matching payment details and routes amount mismatches to review', async (t) => {
  const originalRequest = https.request
  const db = createFakeDatabase()
  const ipcHandlers = {}
  const port = await reservePort()
  let pushCount = 0
  let lastStkBody

  https.request = (options, callback) => {
    let requestBody = ''
    const request = new EventEmitter()
    request.setTimeout = () => request
    request.write = (chunk) => { requestBody += chunk }
    request.destroy = (error) => { if (error) request.emit('error', error) }
    request.end = () => setImmediate(() => {
      let payload
      if (options.path.startsWith('/oauth/')) {
        payload = { access_token: 'mock-access-token', expires_in: 3600 }
      } else {
        lastStkBody = JSON.parse(requestBody)
        pushCount += 1
        payload = {
          ResponseCode: '0',
          ResponseDescription: 'Accepted',
          MerchantRequestID: `merchant-${pushCount}`,
          CheckoutRequestID: `checkout-${pushCount}`,
        }
      }
      const response = Readable.from([Buffer.from(JSON.stringify(payload))])
      response.statusCode = 200
      callback(response)
    })
    return request
  }

  const gateway = createMpesaGateway({
    db,
    ipcMain: { handle: (name, handler) => { ipcHandlers[name] = handler } },
    authorize: () => ({ id: null }),
    logger: { info() {}, error() {} },
    env: {
      MPESA_ENV: 'sandbox',
      MPESA_CONSUMER_KEY: 'test-key',
      MPESA_CONSUMER_SECRET: 'test-secret',
      MPESA_SHORTCODE: '174379',
      MPESA_PASSKEY: 'test-passkey',
      MPESA_CALLBACK_URL: 'https://sandbox-tunnel.example',
      MPESA_CALLBACK_PORT: String(port),
    },
  })
  t.after(async () => {
    await gateway.stopCallbackListener()
    https.request = originalRequest
  })

  for (let attempt = 0; attempt < 50 && gateway.getPublicConfig().callback_listener !== 'listening'; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.equal(gateway.getPublicConfig().callback_listener, 'listening')

  const first = await ipcHandlers['mpesa:initiate'](null, {
    phone_number: '0712345678',
    amount: 1250,
    customer_name: 'Sample Buyer',
  })
  assert.equal(first.ok, true)
  assert.equal(lastStkBody.PartyA, '254712345678')
  assert.equal(lastStkBody.Amount, 1250)
  const successPath = new URL(lastStkBody.CallBackURL).pathname
  const successCallback = {
    Body: {
      stkCallback: {
        MerchantRequestID: 'merchant-1',
        CheckoutRequestID: 'checkout-1',
        ResultCode: 0,
        ResultDesc: 'Success',
        CallbackMetadata: {
          Item: [
            { Name: 'Amount', Value: 1250 },
            { Name: 'MpesaReceiptNumber', Value: 'TEST123' },
            { Name: 'PhoneNumber', Value: 254712345678 },
            { Name: 'TransactionDate', Value: 20261225120000 },
          ],
        },
      },
    },
  }
  assert.equal(await postCallback(port, successPath, successCallback), 200)
  const succeeded = await ipcHandlers['mpesa:getTransaction'](null, first.data.id)
  assert.equal(succeeded.data.status, 'succeeded')
  assert.equal(succeeded.data.mpesa_receipt, 'TEST123')
  assert.equal(succeeded.data.provider_amount, 1250)
  assert.equal(await postCallback(port, successPath, successCallback), 200)

  const second = await ipcHandlers['mpesa:initiate'](null, { phone_number: '0712345678', amount: 1250 })
  const reviewPath = new URL(lastStkBody.CallBackURL).pathname
  const mismatchedCallback = {
    Body: {
      stkCallback: {
        MerchantRequestID: 'merchant-2',
        CheckoutRequestID: 'checkout-2',
        ResultCode: 0,
        ResultDesc: 'Success',
        CallbackMetadata: {
          Item: [
            { Name: 'Amount', Value: 100 },
            { Name: 'MpesaReceiptNumber', Value: 'TEST456' },
            { Name: 'PhoneNumber', Value: 254712345678 },
          ],
        },
      },
    },
  }
  assert.equal(await postCallback(port, reviewPath, mismatchedCallback), 200)
  const review = await ipcHandlers['mpesa:getTransaction'](null, second.data.id)
  assert.equal(review.data.status, 'review')
  assert.ok(db.events.some((event) => event.event_type === 'daraja_callback' && event.status === 'succeeded'))
  assert.ok(db.events.some((event) => event.event_type === 'daraja_callback' && event.status === 'review'))
})

test('STK authorization failures log HTTP stage details without logging secrets or customer data', async (t) => {
  const originalRequest = https.request
  const db = createFakeDatabase()
  const ipcHandlers = {}
  const logs = []
  const port = await reservePort()
  const testToken = 'mock-sensitive-access-token'
  const testPhone = '0712345678'
  const logger = Object.fromEntries(['info', 'warn', 'error'].map((level) => [
    level,
    (message, details) => logs.push({ level, message, details }),
  ]))

  https.request = (options, callback) => {
    const request = new EventEmitter()
    request.setTimeout = () => request
    request.write = () => {}
    request.destroy = (error) => { if (error) request.emit('error', error) }
    request.end = () => setImmediate(() => {
      const isOAuth = options.path.startsWith('/oauth/')
      const response = Readable.from([Buffer.from(JSON.stringify(
        isOAuth
          ? { access_token: testToken, expires_in: 3600 }
          : { errorMessage: 'Invalid Access Token' }
      ))])
      response.statusCode = isOAuth ? 200 : 401
      callback(response)
    })
    return request
  }

  const gateway = createMpesaGateway({
    db,
    ipcMain: { handle: (name, handler) => { ipcHandlers[name] = handler } },
    authorize: () => ({ id: null }),
    logger,
    env: {
      MPESA_ENV: 'sandbox',
      MPESA_CONSUMER_KEY: 'test-key',
      MPESA_CONSUMER_SECRET: 'test-secret',
      MPESA_SHORTCODE: '174379',
      MPESA_PASSKEY: 'test-passkey',
      MPESA_CALLBACK_URL: 'https://sandbox-tunnel.example',
      MPESA_CALLBACK_PORT: String(port),
    },
  })
  t.after(async () => {
    await gateway.stopCallbackListener()
    https.request = originalRequest
  })

  for (let attempt = 0; attempt < 50 && gateway.getPublicConfig().callback_listener !== 'listening'; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.equal(gateway.getPublicConfig().callback_listener, 'listening')

  const result = await ipcHandlers['mpesa:initiate'](null, {
    phone_number: testPhone,
    amount: 1250,
  })
  assert.equal(result.ok, false)
  assert.match(result.error, /STK push request failed \(HTTP 401\): Invalid Access Token/)

  const logText = JSON.stringify(logs)
  assert.match(logText, /M-Pesa OAuth token acquired/)
  assert.match(logText, /M-Pesa STK request failed/)
  assert.match(logText, /"httpStatus":401/)
  assert.match(logText, /"stage":"STK push request"/)
  assert.doesNotMatch(logText, new RegExp(testToken))
  assert.doesNotMatch(logText, new RegExp(testPhone))
  assert.doesNotMatch(logText, /test-secret|test-key|test-passkey|CallBackURL/)
})
