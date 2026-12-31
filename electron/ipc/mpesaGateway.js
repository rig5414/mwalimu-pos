const crypto = require('crypto')
const https = require('https')
const http = require('http')
const net = require('net')
const { URL } = require('url')
const uuidv4 = () => crypto.randomUUID()

const SANDBOX_HOST = 'sandbox.safaricom.co.ke'
const MAX_CALLBACK_BYTES = 64 * 1024
const PHONE_RE = /^254(?:7|1)\d{8}$/
const TRANSACTION_TYPES = new Set(['CustomerPayBillOnline', 'CustomerBuyGoodsOnline'])

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '')
  if (/^0(?:7|1)\d{8}$/.test(digits)) return `254${digits.slice(1)}`
  if (/^(?:7|1)\d{8}$/.test(digits)) return `254${digits}`
  return digits
}

function getTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}${values.month}${values.day}${values.hour}${values.minute}${values.second}`
}

function getConfig(env = process.env) {
  const mode = String(env.MPESA_ENV || 'sandbox').trim()
  const callbackUrl = String(env.MPESA_CALLBACK_URL || '').trim().replace(/\/+$/, '')
  const consumerKey = String(env.MPESA_CONSUMER_KEY || '').trim()
  const consumerSecret = String(env.MPESA_CONSUMER_SECRET || '').trim()
  const shortcode = String(env.MPESA_SHORTCODE || '').trim()
  const passkey = String(env.MPESA_PASSKEY || '').trim()
  const missing = []
  if (!consumerKey) missing.push('MPESA_CONSUMER_KEY')
  if (!consumerSecret) missing.push('MPESA_CONSUMER_SECRET')
  if (!/^\d{5,10}$/.test(shortcode)) {
    missing.push('MPESA_SHORTCODE (must be a 5-10 digit Paybill/Till number)')
  }
  if (!passkey) missing.push('MPESA_PASSKEY')

  let parsedCallbackUrl = null
  if (!callbackUrl) {
    missing.push('MPESA_CALLBACK_URL')
  } else {
    try {
      parsedCallbackUrl = new URL(callbackUrl)
      const host = parsedCallbackUrl.hostname.toLowerCase()
      const hostWithoutBrackets = host.replace(/^\[|\]$/g, '')
      const isInvalidHost =
        net.isIP(hostWithoutBrackets) !== 0 ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
      if (
        parsedCallbackUrl.protocol !== 'https:' ||
        parsedCallbackUrl.pathname !== '/' ||
        parsedCallbackUrl.search ||
        parsedCallbackUrl.hash ||
        parsedCallbackUrl.username ||
        parsedCallbackUrl.password ||
        isInvalidHost
      ) {
        missing.push('MPESA_CALLBACK_URL (must be a public HTTPS base URL without query or fragment)')
      }
    } catch {
      missing.push('MPESA_CALLBACK_URL (must be a valid public HTTPS base URL)')
    }
  }

  const transactionType = String(env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline').trim()
  if (!TRANSACTION_TYPES.has(transactionType)) missing.push('MPESA_TRANSACTION_TYPE (unsupported transaction type)')
  if (mode !== 'sandbox') missing.push('MPESA_ENV (only sandbox payments are enabled)')

  const port = Number(env.MPESA_CALLBACK_PORT || 4545)
  if (!Number.isInteger(port) || port < 1 || port > 65535) missing.push('MPESA_CALLBACK_PORT (must be 1-65535)')

  return {
    mode,
    host: SANDBOX_HOST,
    callbackUrl,
    transactionType,
    port,
    missing,
    configured: missing.length === 0,
    shortcode,
    consumerKey,
    consumerSecret,
    passkey,
  }
}

function requestJson(host, path, { method = 'GET', headers = {}, body, stage = 'Daraja request' } = {}) {
  return new Promise((resolve, reject) => {
    const fail = (error) => {
      if (!error.stage) error.stage = stage
      reject(error)
    }
    const request = https.request(
      { hostname: host, path, method, headers: { Accept: 'application/json', ...headers } },
      (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let data
          try {
            data = text ? JSON.parse(text) : {}
          } catch {
            const error = new Error(`${stage} returned an invalid JSON response`)
            error.code = 'INVALID_JSON'
            error.httpStatus = response.statusCode
            fail(error)
            return
          }
          if (response.statusCode < 200 || response.statusCode >= 300) {
            const providerMessage = data.errorMessage || data.error_description || data.error || ''
            const providerCode =
              data.errorCode ||
              data.error_code ||
              data.code ||
              (typeof data.error === 'string' && data.error.length < 80 ? data.error : null)
            const message = providerMessage || `HTTP ${response.statusCode}`
            const error = new Error(`${stage} failed (HTTP ${response.statusCode}): ${message}`)
            error.code = providerCode || `HTTP_${response.statusCode}`
            error.providerCode = providerCode
            error.httpStatus = response.statusCode
            fail(error)
            return
          }
          resolve(data)
        })
      }
    )
    request.setTimeout(20000, () => {
      const error = new Error(`${stage} timed out after 20 seconds`)
      error.code = 'ETIMEDOUT'
      request.destroy(error)
    })
    request.on('error', fail)
    if (body !== undefined) request.write(JSON.stringify(body))
    request.end()
  })
}

function safeErrorDetails(error) {
  const message = String(error?.message || error || 'Unknown error')
    .replace(/\b(Bearer|Basic)\s+\S+/gi, '$1 [REDACTED]')
    .replace(/(access[_ -]?token|consumer[_ -]?(?:key|secret)|passkey|authorization)\s*[:=]\s*[^,\s]+/gi, '$1=[REDACTED]')
    .replace(/(\/mpesa\/callback\/)[A-Za-z0-9_-]{40,64}/gi, '$1[REDACTED]')
    .replace(/\+?254(?:7|1)\d{8}|0(?:7|1)\d{8}/g, '[PHONE REDACTED]')
    .slice(0, 300)
  return {
    stage: error?.stage || 'M-Pesa operation',
    code: error?.code || null,
    httpStatus: Number.isInteger(error?.httpStatus) ? error.httpStatus : null,
    providerCode: error?.providerCode || null,
    message,
  }
}

function logMessage(logger, level, message, details) {
  if (typeof logger?.[level] === 'function') logger[level](message, details)
}

function jsonResponse(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(payload))
}

function getMetadataItems(callback) {
  const items = callback?.Body?.stkCallback?.CallbackMetadata?.Item
  return Array.isArray(items) ? Object.fromEntries(items.map((item) => [item.Name, item.Value])) : {}
}

function safelyParseJson(value) {
  try {
    return value ? JSON.parse(value) : null
  } catch {
    return null
  }
}

function createMpesaGateway({ db, ipcMain, logger = console, env = process.env, authorize }) {
  if (typeof authorize !== 'function') throw new Error('M-Pesa IPC authorization is required')
  let server = null
  let listenerState = 'stopped'
  let listenerError = null
  let cachedToken = null
  let cachedTokenExpiresAt = 0

  const insertEvent = db.prepare(`
    INSERT INTO mpesa_transaction_events (id, transaction_id, event_type, status, description, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const addEvent = (transactionId, type, status, description, metadata = null) => {
    insertEvent.run(
      uuidv4(),
      transactionId,
      type,
      status,
      description,
      metadata == null ? null : JSON.stringify(metadata)
    )
  }

  async function getAccessToken(config) {
    if (cachedToken && Date.now() < cachedTokenExpiresAt) {
      logMessage(logger, 'info', 'M-Pesa OAuth token cache hit', {
        expiresInSeconds: Math.max(0, Math.floor((cachedTokenExpiresAt - Date.now()) / 1000)),
      })
      return cachedToken
    }
    const auth = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString('base64')
    const requestStartedAt = Date.now()
    logMessage(logger, 'info', 'M-Pesa OAuth token request started', {
      environment: config.mode,
      host: config.host,
    })
    const tokenResponse = await requestJson(config.host, '/oauth/v1/generate?grant_type=client_credentials', {
      headers: { Authorization: `Basic ${auth}` },
      stage: 'OAuth access-token request',
    }).catch((error) => {
      logMessage(logger, 'error', 'M-Pesa OAuth token request failed', {
        ...safeErrorDetails(error),
        durationMs: Date.now() - requestStartedAt,
      })
      throw error
    })
    if (!tokenResponse.access_token) {
      const error = new Error('OAuth response did not include access_token')
      error.stage = 'OAuth access-token response'
      error.code = 'ACCESS_TOKEN_MISSING'
      logMessage(logger, 'error', 'M-Pesa OAuth response invalid', {
        stage: error.stage,
        code: error.code,
        responseFields: Object.keys(tokenResponse),
      })
      throw error
    }
    cachedToken = tokenResponse.access_token
    const expiresInSeconds = Number(tokenResponse.expires_in || 3600)
    if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
      const error = new Error('OAuth response contained an invalid expires_in value')
      error.stage = 'OAuth access-token response'
      error.code = 'INVALID_TOKEN_EXPIRY'
      cachedToken = null
      logMessage(logger, 'error', 'M-Pesa OAuth response invalid', safeErrorDetails(error))
      throw error
    }
    cachedTokenExpiresAt = Date.now() + Math.max(30, expiresInSeconds - 60) * 1000
    logMessage(logger, 'info', 'M-Pesa OAuth token acquired', {
      expiresInSeconds,
      durationMs: Date.now() - requestStartedAt,
    })
    return cachedToken
  }

  function getTransaction(transactionId) {
    db.transaction(() => {
      const expire = db.prepare(`
        UPDATE mpesa_transactions
        SET status = 'expired', result_description = 'No Daraja callback received within five minutes',
            updated_at = datetime('now')
        WHERE id = ? AND status = 'pending' AND created_at <= datetime('now', '-5 minutes')
      `).run(transactionId)
      if (expire.changes) {
        addEvent(transactionId, 'callback_timeout', 'expired', 'No Daraja callback received within five minutes')
        logMessage(logger, 'warn', 'M-Pesa callback timed out', { transactionId })
      }
    })()
    return db.prepare(`
      SELECT id, merchant_request_id, checkout_request_id, sale_id, customer_name,
             phone_number, amount, status, result_code, result_description,
             mpesa_receipt, transaction_date, provider_phone, provider_amount,
             created_at, updated_at
      FROM mpesa_transactions WHERE id = ?
    `).get(transactionId)
  }

  function getPublicConfig() {
    const config = getConfig(env)
    return {
      configured: config.configured,
      missing: config.missing,
      environment: config.mode,
      callback_listener: listenerState,
      callback_error: listenerError,
      callback_port: config.port,
    }
  }

  function startCallbackListener() {
    const config = getConfig(env)
    if (server) {
      logMessage(logger, 'info', 'M-Pesa callback listener start skipped; listener already initialized', {
        listenerState,
        port: config.port,
      })
      return
    }
    if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
      listenerState = 'error'
      listenerError = 'MPESA_CALLBACK_PORT must be a valid TCP port'
      logMessage(logger, 'error', 'M-Pesa callback listener configuration invalid', {
        stage: 'callback-listener-start',
        code: 'INVALID_CALLBACK_PORT',
      })
      return
    }
    logMessage(logger, 'info', 'M-Pesa gateway configuration evaluated', {
      environment: config.mode,
      configured: config.configured,
      missing: config.missing,
      callbackPort: config.port,
      transactionType: config.transactionType,
      credentialPresence: {
        consumerKey: Boolean(config.consumerKey),
        consumerSecret: Boolean(config.consumerSecret),
        shortcode: Boolean(config.shortcode),
        passkey: Boolean(config.passkey),
        callbackUrl: Boolean(config.callbackUrl),
      },
    })
    logMessage(logger, 'info', 'Starting M-Pesa callback listener', {
      host: '127.0.0.1',
      port: config.port,
    })
    server = http.createServer({ maxHeaderSize: 8 * 1024 }, (request, response) => {
      if (request.method !== 'POST') {
        logMessage(logger, 'warn', 'M-Pesa callback request rejected: method not allowed', {
          method: request.method,
          code: 'CALLBACK_METHOD_NOT_ALLOWED',
        })
        jsonResponse(response, 405, { error: 'Method not allowed' })
        return
      }
      let pathname
      try {
        pathname = new URL(request.url, 'http://127.0.0.1').pathname
      } catch {
        logMessage(logger, 'warn', 'M-Pesa callback request rejected: invalid path', {
          code: 'CALLBACK_INVALID_PATH',
        })
        jsonResponse(response, 400, { error: 'Invalid callback path' })
        return
      }
      const match = /^\/mpesa\/callback\/([A-Za-z0-9_-]{40,64})$/.exec(pathname)
      if (!match) {
        logMessage(logger, 'warn', 'M-Pesa callback request rejected: route not found', {
          code: 'CALLBACK_ROUTE_NOT_FOUND',
        })
        jsonResponse(response, 404, { error: 'Not found' })
        return
      }

      const callbackToken = match[1]
      const tokenHash = crypto.createHash('sha256').update(callbackToken).digest('hex')
      const transaction = db.prepare(`
        SELECT id, merchant_request_id, checkout_request_id, phone_number, amount, status
        FROM mpesa_transactions WHERE callback_token_hash = ?
      `).get(tokenHash)
      if (!transaction) {
        logMessage(logger, 'warn', 'M-Pesa callback request rejected: unknown callback token', {
          code: 'CALLBACK_TOKEN_UNKNOWN',
        })
        jsonResponse(response, 404, { error: 'Unknown callback' })
        return
      }
      if (transaction.status !== 'pending') {
        logMessage(logger, 'info', 'Duplicate M-Pesa callback acknowledged', {
          transactionId: transaction.id,
          status: transaction.status,
        })
        jsonResponse(response, 200, { ResultCode: 0, ResultDesc: 'Callback already processed' })
        return
      }

      logMessage(logger, 'info', 'M-Pesa callback received', { transactionId: transaction.id })
      let size = 0
      const chunks = []
      let tooLarge = false
      request.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_CALLBACK_BYTES) {
          tooLarge = true
          logMessage(logger, 'error', 'M-Pesa callback rejected: payload exceeds limit', {
            transactionId: transaction.id,
            maxBytes: MAX_CALLBACK_BYTES,
            code: 'CALLBACK_PAYLOAD_TOO_LARGE',
          })
          request.destroy()
          return
        }
        chunks.push(chunk)
      })
      request.on('end', () => {
        if (tooLarge) return
        let body
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          logMessage(logger, 'error', 'M-Pesa callback rejected: invalid JSON payload', {
            transactionId: transaction.id,
            code: 'CALLBACK_INVALID_JSON',
          })
          jsonResponse(response, 400, { error: 'Invalid callback payload' })
          return
        }

        const callback = body?.Body?.stkCallback
        if (
          !callback ||
          callback.CheckoutRequestID !== transaction.checkout_request_id ||
          (transaction.merchant_request_id &&
            callback.MerchantRequestID !== transaction.merchant_request_id)
        ) {
          logMessage(logger, 'warn', 'M-Pesa callback rejected: request identifiers do not match', {
            transactionId: transaction.id,
            code: 'CALLBACK_REQUEST_MISMATCH',
          })
          addEvent(
            transaction.id,
            'callback_rejected',
            'pending',
            'Ignored a callback that did not match the stored Daraja request identifiers'
          )
          jsonResponse(response, 400, { error: 'Callback does not match the pending payment' })
          return
        }

        const resultCode = String(callback.ResultCode ?? '').slice(0, 16)
        const metadata = getMetadataItems(body)
        const normalizedProviderPhone = metadata.PhoneNumber == null ? null : normalizePhone(metadata.PhoneNumber)
        const providerPhone = normalizedProviderPhone && PHONE_RE.test(normalizedProviderPhone)
          ? normalizedProviderPhone
          : null
        const providerAmount = metadata.Amount == null ? null : Number(metadata.Amount)
        const receipt = metadata.MpesaReceiptNumber == null
          ? null
          : String(metadata.MpesaReceiptNumber).trim().slice(0, 64)
        const transactionDate = metadata.TransactionDate == null
          ? null
          : String(metadata.TransactionDate).slice(0, 32)
        const description = String(callback.ResultDesc || 'No result description').slice(0, 500)

        let status
        let auditDescription = description
        if (resultCode !== '0') {
          status = resultCode === '1032' ? 'cancelled' : resultCode === '1037' ? 'expired' : 'failed'
        } else if (
          !receipt ||
          !Number.isSafeInteger(providerAmount) ||
          providerAmount !== Number(transaction.amount) ||
          providerPhone !== transaction.phone_number
        ) {
          status = 'review'
          auditDescription = 'Daraja reported success, but the receipt, amount, or payer phone did not match the request. Manual review required.'
        } else {
          status = 'succeeded'
        }

        const recordCallback = db.transaction(() => {
          db.prepare(`
            UPDATE mpesa_transactions
            SET status = ?, result_code = ?, result_description = ?, mpesa_receipt = ?,
                transaction_date = ?, provider_phone = ?, provider_amount = ?,
                updated_at = datetime('now')
            WHERE id = ? AND status = 'pending'
          `).run(
            status,
            resultCode,
            auditDescription,
            receipt,
            transactionDate,
            providerPhone,
            Number.isSafeInteger(providerAmount) ? providerAmount : null,
            transaction.id
          )
          addEvent(transaction.id, 'daraja_callback', status, auditDescription, {
            result_code: resultCode,
            provider_phone: providerPhone,
            provider_amount: Number.isSafeInteger(providerAmount) ? providerAmount : null,
            mpesa_receipt: receipt,
            transaction_date: transactionDate,
          })
        })
        try {
          recordCallback()
          logMessage(logger, status === 'succeeded' ? 'info' : 'warn', 'M-Pesa callback processed', {
            transactionId: transaction.id,
            status,
            resultCode,
            hasReceipt: Boolean(receipt),
            hasProviderPhone: Boolean(providerPhone),
            hasProviderAmount: Number.isSafeInteger(providerAmount),
          })
          jsonResponse(response, 200, { ResultCode: 0, ResultDesc: 'Callback processed' })
        } catch (error) {
          logMessage(logger, 'error', 'Failed to record M-Pesa callback', {
            transactionId: transaction.id,
            ...safeErrorDetails(error),
          })
          jsonResponse(response, 500, { error: 'Callback could not be recorded' })
        }
      })
    })
    server.requestTimeout = 15000
    server.headersTimeout = 10000

    server.on('error', (error) => {
      listenerState = 'error'
      listenerError = error.message
      logMessage(logger, 'error', 'M-Pesa callback listener failed', {
        stage: 'callback-listener-start',
        code: error.code || null,
        message: error.message,
        host: '127.0.0.1',
        port: config.port,
        hint: error.code === 'EADDRINUSE'
          ? 'Choose a free MPESA_CALLBACK_PORT and set the ngrok forwarding target to the same port.'
          : null,
      })
    })
    server.listen(config.port, '127.0.0.1', () => {
      listenerState = 'listening'
      listenerError = null
      logMessage(logger, 'info', 'M-Pesa callback listener active', {
        host: '127.0.0.1',
        port: config.port,
      })
    })
  }

  async function initiate(payload = {}, user) {
    const config = getConfig(env)
    if (!config.configured) {
      const error = new Error(`M-Pesa sandbox is not configured: ${config.missing.join(', ')}`)
      error.stage = 'configuration-validation'
      error.code = 'MPESA_CONFIGURATION_INCOMPLETE'
      logMessage(logger, 'error', 'M-Pesa configuration incomplete', {
        stage: error.stage,
        code: error.code,
        missing: config.missing,
        environment: config.mode,
        callbackPort: config.port,
      })
      throw error
    }
    if (listenerState !== 'listening') {
      const error = new Error(listenerError || `M-Pesa callback listener is not running on port ${config.port}`)
      error.stage = 'callback-listener-check'
      error.code = 'CALLBACK_LISTENER_NOT_READY'
      logMessage(logger, 'error', 'Cannot send M-Pesa STK request: callback listener is not ready', {
        ...safeErrorDetails(error),
        listenerState,
        callbackPort: config.port,
      })
      throw error
    }

    const phone = normalizePhone(payload.phone_number)
    if (!PHONE_RE.test(phone)) {
      const error = new Error('Enter a valid Kenyan Safaricom number, e.g. 0712345678')
      error.stage = 'input-validation'
      error.code = 'INVALID_PHONE_NUMBER'
      logMessage(logger, 'warn', 'M-Pesa STK request rejected: invalid phone number', {
        stage: error.stage,
        code: error.code,
      })
      throw error
    }
    const amount = Number(payload.amount)
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      const error = new Error('M-Pesa STK amount must be a positive whole number of KES')
      error.stage = 'input-validation'
      error.code = 'INVALID_AMOUNT'
      logMessage(logger, 'warn', 'M-Pesa STK request rejected: invalid amount', {
        stage: error.stage,
        code: error.code,
      })
      throw error
    }

    const id = uuidv4()
    const callbackToken = crypto.randomBytes(32).toString('base64url')
    const callbackTokenHash = crypto.createHash('sha256').update(callbackToken).digest('hex')
    const insertTransaction = db.transaction(() => {
      db.prepare(`
        INSERT INTO mpesa_transactions (
          id, callback_token_hash, initiated_by, customer_name, phone_number, amount, status
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending')
      `).run(
        id,
        callbackTokenHash,
        user.id,
        String(payload.customer_name || '').trim() || null,
        phone,
        amount
      )
      addEvent(id, 'stk_request_created', 'pending', 'Shopkeeper started an STK push request', {
        phone_number: phone,
        amount,
      })
    })
    insertTransaction()

    const timestamp = getTimestamp()
    const password = Buffer.from(`${config.shortcode}${config.passkey}${timestamp}`).toString('base64')
    const callbackUrl = `${config.callbackUrl}/mpesa/callback/${callbackToken}`
    const requestStartedAt = Date.now()
    logMessage(logger, 'info', 'M-Pesa STK request started', {
      transactionId: id,
      environment: config.mode,
      host: config.host,
      callbackPort: config.port,
      transactionType: config.transactionType,
    })
    try {
      const accessToken = await getAccessToken(config)
      const response = await requestJson(config.host, '/mpesa/stkpush/v1/processrequest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: {
          BusinessShortCode: config.shortcode,
          Password: password,
          Timestamp: timestamp,
          TransactionType: config.transactionType,
          Amount: amount,
          PartyA: phone,
          PartyB: config.shortcode,
          PhoneNumber: phone,
          CallBackURL: callbackUrl,
          AccountReference: 'MWALIMU UNIFORMS',
          TransactionDesc: `POS ${id.slice(0, 8)}`,
        },
        stage: 'STK push request',
      })
      if (String(response.ResponseCode) !== '0' || !response.CheckoutRequestID) {
        const error = new Error(response.ResponseDescription || response.errorMessage || 'Daraja rejected the STK request')
        error.stage = 'STK push response'
        error.code = response.ResponseCode == null ? 'STK_REJECTED' : String(response.ResponseCode)
        error.providerCode = response.ResponseCode == null ? null : String(response.ResponseCode)
        throw error
      }
      const recordAccepted = db.transaction(() => {
        db.prepare(`
          UPDATE mpesa_transactions
          SET merchant_request_id = ?, checkout_request_id = ?, result_description = ?,
              updated_at = datetime('now')
          WHERE id = ?
        `).run(
          response.MerchantRequestID || null,
          response.CheckoutRequestID,
          response.ResponseDescription || 'STK prompt sent',
          id
        )
        addEvent(id, 'stk_prompt_sent', 'pending', response.ResponseDescription || 'STK prompt sent to customer', {
          merchant_request_id: response.MerchantRequestID || null,
          checkout_request_id: response.CheckoutRequestID,
        })
      })
      recordAccepted()
      logMessage(logger, 'info', 'M-Pesa STK request accepted by Daraja', {
        transactionId: id,
        responseCode: String(response.ResponseCode),
        durationMs: Date.now() - requestStartedAt,
      })
      return getTransaction(id)
    } catch (error) {
      logMessage(logger, 'error', 'M-Pesa STK request failed', {
        transactionId: id,
        ...safeErrorDetails(error),
        durationMs: Date.now() - requestStartedAt,
      })
      db.transaction(() => {
        db.prepare(`
          UPDATE mpesa_transactions SET status = 'failed', result_description = ?, updated_at = datetime('now')
          WHERE id = ? AND status = 'pending'
        `).run(error.message, id)
        addEvent(id, 'stk_request_failed', 'failed', error.message)
      })()
      throw error
    }
  }

  function getAudit() {
    const stalePending = db.prepare(`
      SELECT id FROM mpesa_transactions
      WHERE status = 'pending' AND created_at <= datetime('now', '-5 minutes')
    `).all()
    stalePending.forEach(({ id }) => getTransaction(id))
    return db.prepare(`
      SELECT t.id, t.merchant_request_id, t.checkout_request_id, t.sale_id,
             t.initiated_by, t.customer_name, t.phone_number, t.amount, t.status,
             t.result_code, t.result_description, t.mpesa_receipt, t.transaction_date,
             t.provider_phone, t.provider_amount, t.created_at, t.updated_at,
             u.name as initiated_by_name, s.receipt_no
      FROM mpesa_transactions t
      LEFT JOIN users u ON u.id = t.initiated_by
      LEFT JOIN sales s ON s.id = t.sale_id
      ORDER BY t.created_at DESC
      LIMIT 500
    `).all().map((transaction) => ({
      ...transaction,
      events: db.prepare(`
        SELECT event_type, status, description, metadata_json, created_at
        FROM mpesa_transaction_events
        WHERE transaction_id = ?
        ORDER BY created_at, rowid
      `).all(transaction.id).map((event) => ({
        ...event,
        metadata: safelyParseJson(event.metadata_json),
        metadata_json: undefined,
      })),
    }))
  }

  ipcMain.handle('mpesa:config', async (event) => {
    try {
      authorize(event)
      return { ok: true, data: getPublicConfig() }
    } catch (error) {
      return { ok: false, error: error.message }
    }
  })
  ipcMain.handle('mpesa:initiate', async (event, payload) => {
    try {
      const user = authorize(event)
      return { ok: true, data: await initiate(payload, user) }
    } catch (error) {
      if (!error.stage) {
        logMessage(logger, 'error', 'M-Pesa STK IPC handler returning failure', safeErrorDetails(error))
      }
      return { ok: false, error: error.message }
    }
  })
  ipcMain.handle('mpesa:getTransaction', async (event, id) => {
    try {
      authorize(event)
      const transaction = getTransaction(id)
      if (!transaction) throw new Error('M-Pesa transaction not found')
      return { ok: true, data: transaction }
    } catch (error) {
      return { ok: false, error: error.message }
    }
  })
  ipcMain.handle('mpesa:getAudit', async (event) => {
    try {
      authorize(event, 'admin')
      return { ok: true, data: getAudit() }
    } catch (error) {
      return { ok: false, error: error.message }
    }
  })

  startCallbackListener()

  return {
    getTransaction,
    getPublicConfig,
    startCallbackListener,
    stopCallbackListener: () => {
      if (!server?.listening) return Promise.resolve()
      listenerState = 'stopped'
      return new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error)
          else {
            server = null
            resolve()
          }
        })
      })
    },
  }
}

module.exports = { createMpesaGateway, getConfig, getMetadataItems, getTimestamp, normalizePhone }
