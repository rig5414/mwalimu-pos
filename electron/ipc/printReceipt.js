/**
 * ESC/POS thermal printing via node-thermal-printer.
 * Set MWALIMU_THERMAL_INTERFACE e.g. printer:EPSON_TM_T20 or tcp://192.168.1.100:9100
 * If unset or execute fails, callers should use HTML simulation in the renderer.
 */

const { printer: ThermalPrinter, types: PrinterTypes, characterSet: CharacterSet, breakLine: BreakLine } =
  require('node-thermal-printer')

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
async function printThermalReceipt(receiptData) {
  const iface = process.env.MWALIMU_THERMAL_INTERFACE || ''
  if (!iface.trim()) {
    return { printed: false, simulated: true, error: 'MWALIMU_THERMAL_INTERFACE not set' }
  }

  let printer
  try {
    printer = new ThermalPrinter({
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

module.exports = { printThermalReceipt }
