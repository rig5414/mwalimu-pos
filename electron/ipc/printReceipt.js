/**
 * ESC/POS thermal printing via node-thermal-printer.
 * Set MWALIMU_THERMAL_INTERFACE e.g. printer:EPSON_TM_T20 or tcp://192.168.1.100:9100
 * If unset or execute fails, callers should use HTML simulation in the renderer.
 */

const { printer: ThermalPrinter, types: PrinterTypes, characterSet: CharacterSet, breakLine: BreakLine } =
  require('node-thermal-printer')
const net = require('net')

const DEFAULT_PRINTER_CONFIG = Object.freeze({ host: '', port: 9100, paperWidth: 80 })

function normalizePrinterConfig(value) {
  const host = String(value?.host || '').trim().replace(/^\[|\]$/g, '')
  const port = Number(value?.port ?? DEFAULT_PRINTER_CONFIG.port)
  const paperWidth = Number(value?.paperWidth ?? DEFAULT_PRINTER_CONFIG.paperWidth)
  const hostname = host.endsWith('.') ? host.slice(0, -1) : host
  const labels = hostname.split('.')
  const validHostname =
    hostname.length <= 253 &&
    labels.every((label) => label.length > 0 && label.length <= 63 && /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label)) &&
    !/^\d+(?:\.\d+){3}$/.test(host)

  if (!host || net.isIP(host) === 6 || (net.isIP(host) !== 4 && !validHostname)) {
    throw new Error('Enter a valid printer IP address or hostname')
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Printer port must be a number from 1 to 65535')
  }
  if (paperWidth !== 58 && paperWidth !== 80) {
    throw new Error('Paper width must be 58mm or 80mm')
  }

  return { host, port, paperWidth }
}

function getPrinterInterface(config) {
  return `tcp://${config.host}:${config.port}`
}

function createThermalPrinter(config) {
  return new ThermalPrinter({
    type: PrinterTypes.EPSON,
    interface: getPrinterInterface(config),
    characterSet: CharacterSet.PC852_LATIN2,
    removeSpecialCharacters: true,
    lineCharacter: '-',
    breakLine: BreakLine.WORD,
    width: config.paperWidth === 58 ? 32 : 42,
    options: { timeout: 4000 },
  })
}

function describePrinterConnectionError(code, config) {
  const endpoint = `${config.host}:${config.port}`
  switch (code) {
    case 'ECONNREFUSED':
      return `Connection to ${endpoint} was refused. Verify the port and enable the printer's RAW/ESC-POS network service.`
    case 'ETIMEDOUT':
      return `No response from ${endpoint} within 4 seconds. Check printer power, IP address, local network, and Wi-Fi client isolation.`
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `Could not resolve printer hostname "${config.host}". Enter its current IP address or check local DNS.`
    case 'EHOSTUNREACH':
    case 'EHOSTDOWN':
      return `The network reports that ${config.host} is unreachable. Check the printer IP, subnet, and router connection.`
    case 'ENETUNREACH':
      return `This device has no network route to ${config.host}. Check its Wi-Fi/Ethernet connection and network configuration.`
    case 'EACCES':
    case 'EPERM':
      return `The operating system blocked the connection to ${endpoint}. Check firewall or network permissions.`
    default:
      return `Could not connect to ${endpoint}${code ? ` (${code})` : ''}. Check the printer and network settings.`
  }
}

function checkThermalPrinter(value) {
  const config = normalizePrinterConfig(value)
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: config.host, port: config.port })
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(result)
    }

    socket.setTimeout(4000)
    socket.once('connect', () => finish({
      connected: true,
      message: `TCP connection to ${config.host}:${config.port} succeeded.`,
    }))
    socket.once('timeout', () => finish({
      connected: false,
      code: 'ETIMEDOUT',
      message: describePrinterConnectionError('ETIMEDOUT', config),
    }))
    socket.once('error', (error) => finish({
      connected: false,
      code: error.code || 'NETWORK_ERROR',
      message: describePrinterConnectionError(error.code, config),
    }))
  })
}

function formatNairobi(value) {
  let date
  if (value) {
    const raw = String(value).trim()
    if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) date = new Date(raw)
    else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(raw)) date = new Date(`${raw.replace(' ', 'T')}Z`)
    else date = new Date(raw)
  }
  if (!date || Number.isNaN(date.getTime())) date = new Date()
  return new Intl.DateTimeFormat('en-KE', {
    timeZone: 'Africa/Nairobi',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

function normalizeItems(items) {
  if (!Array.isArray(items)) return []
  return items.map((i) => {
    const qty = Number(i.qty ?? i.quantity ?? 1)
    const unit = Number(i.price ?? i.unit_price ?? 0)
    return {
      name: i.productName || i.product_name || i.name || 'Item',
      qty,
      unit,
      line: Number(i.total_price ?? unit * qty),
      listUnit: i.list_unit_price_at_sale ?? i.listPrice ?? null,
      color: i.color || '',
      size: i.size || '',
    }
  })
}

/**
 * @param {object} receiptData — same shape as renderer receipt (receipt_no, items, total, customerName, method, …)
 * @returns {Promise<{ printed: boolean, simulated: boolean, error?: string }>}
 */
async function printThermalReceipt(receiptData, config) {
  const iface = config?.host
    ? getPrinterInterface(normalizePrinterConfig(config))
    : process.env.MWALIMU_THERMAL_INTERFACE || ''
  if (!iface.trim()) {
    return { printed: false, simulated: true, error: 'MWALIMU_THERMAL_INTERFACE not set' }
  }

  let printer
  try {
    printer = config?.host
      ? createThermalPrinter(normalizePrinterConfig(config))
      : new ThermalPrinter({
          type: PrinterTypes.EPSON,
          interface: iface,
          characterSet: CharacterSet.PC852_LATIN2,
          removeSpecialCharacters: true,
          lineCharacter: '-',
          breakLine: BreakLine.WORD,
          width: 42,
        })
  } catch (e) {
    return { printed: false, simulated: true, error: e.message }
  }

  const receiptNo = receiptData.receipt_no || receiptData.receiptNo || '—'
  const total = Number(receiptData.total ?? 0)
  const customer = receiptData.customerName || receiptData.client_name || 'Walk-in'
  const method = receiptData.method || receiptData.payment_method || 'cash'
  const items = normalizeItems(receiptData.items)
  const profile = receiptData.businessProfile || {}
  const profileValue = (field, fallback) =>
    profile[field] == null ? fallback : String(profile[field]).trim()
  const businessName = profileValue('businessName', 'MWALIMU UNIFORMS') || 'MWALIMU UNIFORMS'
  const tagline = profileValue('tagline', 'Quality School Uniforms & Accessories')
  const phone = profileValue('phone', '+254 729 899 174')
  const address = profileValue('address', 'Londiani Town, Kericho')
  const thankYou = profileValue('thankYou', 'Thank you for shopping with us!')
  const exchangePolicy = profileValue('exchangePolicy', 'Exchange within 7 days with receipt')
  const discountTotal = items.reduce(
    (sum, item) => sum + (item.listUnit == null ? 0 : Math.max(0, (Number(item.listUnit) - item.unit) * item.qty)),
    0
  )

  printer.alignCenter()
  printer.bold(true)
  printer.println(businessName)
  printer.bold(false)
  if (tagline) printer.println(tagline)
  if (phone) printer.println(`Tel: ${phone}`)
  if (address) printer.println(address)
  printer.drawLine()
  printer.alignLeft()
  printer.println(`Receipt: ${receiptNo}`)
  printer.println(`Time: ${formatNairobi(receiptData.created_at)}`)
  printer.println(`Customer: ${customer}`)
  printer.println(`Payment: ${method}`)
  printer.drawLine()

  for (const line of items) {
    const title = String(line.name).slice(0, 28)
    printer.println(`${title}`)
    const detail = [line.color && `Clr:${line.color}`, line.size && `Sz:${line.size}`].filter(Boolean).join(' ')
    if (detail) printer.println(detail)
    if (line.listUnit != null && Number(line.listUnit) > line.unit) {
      printer.leftRight(`List: ${line.listUnit}`, `Agreed: ${line.unit}`)
    }
    printer.leftRight(`${line.qty} x ${String(line.unit)}`, String(line.line))
  }

  printer.drawLine()
  if (discountTotal > 0) printer.leftRight('Discount KSH.', `-${discountTotal}`)
  printer.bold(true)
  printer.leftRight('TOTAL KSH.', `${total}`)
  printer.bold(false)
  printer.newLine()
  printer.alignCenter()
  if (thankYou) printer.println(thankYou)
  if (exchangePolicy) printer.println(exchangePolicy)
  printer.partialCut()

  try {
    await printer.execute()
    return { printed: true, simulated: false }
  } catch (err) {
    console.error('Thermal print failed:', err.message)
    return { printed: false, simulated: true, error: err.message }
  }
}

module.exports = {
  DEFAULT_PRINTER_CONFIG,
  checkThermalPrinter,
  describePrinterConnectionError,
  normalizePrinterConfig,
  printThermalReceipt,
}
