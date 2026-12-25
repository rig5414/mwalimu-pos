/** Shop clock is East Africa Time. SQLite datetime('now') is UTC with no zone. */

const SHOP_TZ = 'Africa/Nairobi'

export function parseDbDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (value == null || value === '') return null
  const raw = String(value).trim()
  if (!raw) return null

  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const zoned = new Date(raw)
    return Number.isNaN(zoned.getTime()) ? null : zoned
  }

  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(raw)) {
    const utc = new Date(`${raw.replace(' ', 'T')}Z`)
    return Number.isNaN(utc.getTime()) ? null : utc
  }

  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function formatShopDateTime(value, { timeOnly = false } = {}) {
  const date = parseDbDate(value) || new Date()
  return new Intl.DateTimeFormat('en-KE', {
    timeZone: SHOP_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...(timeOnly
      ? {}
      : {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }),
  }).format(date)
}

export function shopToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SHOP_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export function shiftShopDate(isoDate, days) {
  const date = new Date(`${isoDate}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

export function shopHourLabel(value) {
  const date = parseDbDate(value)
  if (!date) return '00:00'
  const hour = new Intl.DateTimeFormat('en-GB', {
    timeZone: SHOP_TZ,
    hour: '2-digit',
    hour12: false,
  }).format(date)
  return `${hour}:00`
}
