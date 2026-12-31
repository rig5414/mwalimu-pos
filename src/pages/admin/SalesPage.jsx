import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useToast } from '../../hooks/useToast'
import ReceiptPreview from '../../components/pos/ReceiptPreview'
import { formatShopDateTime } from '../../lib/dateTime'
import { getBusinessProfile } from '../../lib/businessProfile'
import { posTheme } from '../../styles/posTheme'

function matchesSaleSearch(sale, rawSearch) {
  const raw = String(rawSearch || '').trim()
  if (!raw) return true

  const q = raw.toLowerCase()
  const receipt = String(sale.receipt_no || '')
  const receiptDigits = receipt.replace(/\D/g, '')
  const client = String(sale.client_name || '').toLowerCase()
  const amount = Number(sale.total || 0)
  const amountPaid = Number(sale.amount_paid ?? sale.total ?? 0)

  if ([sale.payment_method, sale.status].some((value) => String(value || '').toLowerCase().includes(q))) return true
  const rawDigits = raw.replace(/\D/g, '')
  const numeric = Number(raw.replace(/,/g, ''))

  if (client.includes(q)) return true
  if (receipt.toLowerCase().includes(q)) return true
  if (rawDigits && receiptDigits.includes(rawDigits)) return true
  if (rawDigits.length > 0 && rawDigits.length <= 4 && receiptDigits.slice(-4) === rawDigits.padStart(4, '0')) {
    return true
  }
  if (Number.isFinite(numeric) && numeric > 0) {
    if (Math.round(amount * 100) === Math.round(numeric * 100)) return true
    if (Math.round(amountPaid * 100) === Math.round(numeric * 100)) return true
  }
  const amountStr = String(Math.round(amount))
  if (amountStr.includes(raw.replace(/,/g, ''))) return true

  return false
}

function matchesMpesaSearch(transaction, rawSearch) {
  const query = String(rawSearch || '').trim().toLowerCase()
  if (!query) return true
  const searchDigits = query.replace(/\D/g, '')
  const phoneValues = [transaction.provider_phone, transaction.phone_number]
    .map((phone) => String(phone || '').replace(/\D/g, ''))
    .filter(Boolean)
  const phoneSearches = new Set(searchDigits ? [searchDigits] : [])
  if (/^0[17]\d{0,8}$/.test(searchDigits)) phoneSearches.add(`254${searchDigits.slice(1)}`)
  if (/^254[17]\d{0,8}$/.test(searchDigits)) phoneSearches.add(`0${searchDigits.slice(3)}`)
  if (/^[17]\d{1,8}$/.test(searchDigits)) {
    phoneSearches.add(`254${searchDigits}`)
    phoneSearches.add(`0${searchDigits}`)
  }
  if ([...phoneSearches].some((candidate) => candidate && phoneValues.some((phone) => phone.includes(candidate)))) {
    return true
  }
  const searchable = [
    transaction.customer_name,
    transaction.initiated_by_name,
    transaction.provider_phone,
    transaction.phone_number,
    transaction.amount,
    transaction.status,
    transaction.result_code,
    transaction.result_description,
    transaction.mpesa_receipt,
    transaction.receipt_no,
    ...(transaction.events || []).flatMap((event) => [event.event_type, event.status, event.description]),
  ]
  return searchable.some((value) => String(value || '').toLowerCase().includes(query))
}

function summarizeSalePricing(sale) {
  const items = Array.isArray(sale?.items) ? sale.items : []
  const knownListItems = items.filter((item) => item.list_unit_price_at_sale != null)
  const totalUnits = knownListItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
  const listTotal = knownListItems.reduce(
    (sum, item) => sum + Number(item.list_unit_price_at_sale) * Number(item.quantity || 0),
    0
  )
  const discountTotal = knownListItems.reduce(
    (sum, item) => sum + Math.max(0, Number(item.list_unit_price_at_sale) - Number(item.unit_price)) * Number(item.quantity || 0),
    0
  )
  const unitsAtMinimum = knownListItems.reduce((sum, item) => {
    const atMinimum = item.minimum_unit_price_at_sale != null &&
      Number(item.unit_price) <= Number(item.minimum_unit_price_at_sale) + 0.000001
    return sum + (atMinimum ? Number(item.quantity || 0) : 0)
  }, 0)
  const knownCostItems = items.filter((item) => item.cost_unit_price_at_sale != null)
  const knownCostUnits = knownCostItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
  const knownGrossProfit = knownCostItems.reduce(
    (sum, item) => sum + (Number(item.unit_price) - Number(item.cost_unit_price_at_sale)) * Number(item.quantity || 0),
    0
  )

  return {
    hasSnapshots: knownListItems.length > 0,
    totalUnits,
    discountTotal,
    discountPercent: listTotal > 0 ? (discountTotal / listTotal) * 100 : 0,
    unitsAtMinimum,
    knownCostUnits,
    knownGrossProfit,
  }
}

function getMpesaStatusPresentation(status) {
  if (['succeeded', 'confirmed'].includes(status)) {
    return {
      label: status === 'confirmed' ? 'Confirmed' : 'Verified',
      color: posTheme.successText,
      background: posTheme.successBg,
      border: posTheme.successBorder,
    }
  }
  if (status === 'pending') {
    return { label: 'Processing', color: posTheme.warnText, background: posTheme.warnBg, border: posTheme.warnBorder }
  }
  if (status === 'review') {
    return { label: 'Manual review', color: posTheme.warnText, background: posTheme.warnBg, border: posTheme.warnBorder }
  }
  if (['failed', 'cancelled', 'expired'].includes(status)) {
    const labels = { failed: 'Failed', cancelled: 'Cancelled', expired: 'Expired' }
    return { label: labels[status], color: posTheme.dangerText, background: posTheme.dangerBg, border: posTheme.dangerBorder }
  }
  return { label: status || 'Unknown', color: posTheme.textSecondary, background: 'rgba(255,255,255,0.07)', border: posTheme.panelBorder }
}

function TablePagination({ label, pageSize, onPageSizeChange, page, pageCount, total, onPageChange }) {
  const firstRow = total === 0 ? 0 : (page - 1) * pageSize + 1
  const lastRow = Math.min(page * pageSize, total)
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs" style={{ color: posTheme.textMuted }}>
        <label className="flex items-center gap-2">
          Show
          <select
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            aria-label={`Rows per page for ${label}`}
            className="pos-glass-select rounded-lg px-2 py-1.5 text-xs"
            style={{ width: '72px' }}
          >
            {[10, 25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
          per page
        </label>
        <span>Showing {firstRow}–{lastRow} of {total}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
          className="px-3 py-2 rounded-lg pos-btn-ghost text-xs disabled:opacity-40"
        >
          Previous
        </button>
        <span className="text-xs tabular-nums whitespace-nowrap" style={{ color: posTheme.textSecondary }}>
          {page} / {pageCount}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= pageCount}
          className="px-3 py-2 rounded-lg pos-btn-ghost text-xs disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  )
}

export default function SalesPage() {
  const [allSales, setAllSales] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [search, setSearch] = useState('')
  const [mpesaTableSearch, setMpesaTableSearch] = useState('')
  const [salesPageSize, setSalesPageSize] = useState(10)
  const [mpesaPageSize, setMpesaPageSize] = useState(10)
  const [salesPage, setSalesPage] = useState(1)
  const [mpesaPage, setMpesaPage] = useState(1)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [voiding, setVoiding] = useState(false)
  const [isReceiptOpen, setIsReceiptOpen] = useState(false)
  const [activeView, setActiveView] = useState('sales')
  const [mpesaAudit, setMpesaAudit] = useState([])
  const [auditLoading, setAuditLoading] = useState(false)
  const [selectedMpesaAudit, setSelectedMpesaAudit] = useState(null)
  const auditRequestInFlight = useRef(false)
  const toast = useToast()

  const sales = useMemo(
    () => allSales.filter((row) => matchesSaleSearch(row, search)),
    [allSales, search]
  )
  const filteredSalesTable = sales
  const filteredMpesaTable = useMemo(
    () => mpesaAudit.filter((transaction) => matchesMpesaSearch(transaction, mpesaTableSearch)),
    [mpesaAudit, mpesaTableSearch]
  )
  const salesPageCount = Math.max(1, Math.ceil(filteredSalesTable.length / salesPageSize))
  const mpesaPageCount = Math.max(1, Math.ceil(filteredMpesaTable.length / mpesaPageSize))
  const currentSalesPage = Math.min(salesPage, salesPageCount)
  const currentMpesaPage = Math.min(mpesaPage, mpesaPageCount)
  const visibleSales = filteredSalesTable.slice((currentSalesPage - 1) * salesPageSize, currentSalesPage * salesPageSize)
  const visibleMpesaAudit = filteredMpesaTable.slice((currentMpesaPage - 1) * mpesaPageSize, currentMpesaPage * mpesaPageSize)

  const loadList = useCallback(async () => {
    if (!window.api) return
    const filters = {}
    if (from) filters.from = from
    if (to) filters.to = to
    const res = await window.api.sales.getAll(filters)
    if (res.ok) setAllSales(res.data || [])
    else toast.error(res.error || 'Failed to load sales')
  }, [from, to, toast])

  const loadMpesaAudit = useCallback(async () => {
    if (!window.api?.mpesa?.getAudit) return
    if (auditRequestInFlight.current) return
    auditRequestInFlight.current = true
    const requestStartedAt = Date.now()
    setAuditLoading(true)
    try {
      const res = await window.api.mpesa.getAudit()
      if (!res.ok) throw new Error(res.error || 'Failed to load M-Pesa audit')
      setMpesaAudit(res.data || [])
    } catch (error) {
      toast.error(error.message || 'Failed to load M-Pesa audit')
    } finally {
      const minimumSpinnerMs = 1500
      const remainingSpinnerMs = minimumSpinnerMs - (Date.now() - requestStartedAt)
      if (remainingSpinnerMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, remainingSpinnerMs))
      }
      auditRequestInFlight.current = false
      setAuditLoading(false)
    }
  }, [toast])

  useEffect(() => {
    loadMpesaAudit()
  }, [loadMpesaAudit])

  useEffect(() => {
    if (selectedId && sales.length > 0 && !sales.some((s) => s.id === selectedId)) {
      setSelectedId(null)
      setDetail(null)
      setIsReceiptOpen(false)
    }
  }, [sales, selectedId])

  useEffect(() => {
    loadList()
  }, [loadList])

  useEffect(() => {
    let cancelled = false
    async function loadDetail() {
      if (!selectedId || !window.api) {
        setDetail(null)
        return
      }
      const res = await window.api.sales.getById(selectedId)
      if (!cancelled && res.ok) setDetail(res.data)
    }
    loadDetail()
    return () => {
      cancelled = true
    }
  }, [selectedId])

  const totalListed = sales.reduce((s, r) => s + (r.total || 0), 0)
  const priceReview = useMemo(() => summarizeSalePricing(detail), [detail])
  const mpesaAuditSummary = useMemo(() => ({
    total: mpesaAudit.length,
    verified: mpesaAudit.filter((transaction) => ['succeeded', 'confirmed'].includes(transaction.status)).length,
    pending: mpesaAudit.filter((transaction) => transaction.status === 'pending').length,
    attention: mpesaAudit.filter((transaction) => ['review', 'failed', 'cancelled', 'expired'].includes(transaction.status)).length,
  }), [mpesaAudit])

  useEffect(() => {
    setSalesPage(1)
  }, [search, from, to, salesPageSize])

  useEffect(() => {
    setMpesaPage(1)
  }, [mpesaTableSearch, mpesaPageSize])

  const handleReprint = async () => {
    if (!detail) return
    const payload = {
      receipt_no: detail.receipt_no,
      items: detail.items,
      customerName: detail.client_name,
      method: detail.payment_method,
      change: detail.change_given,
      total: detail.total,
      subtotal: detail.subtotal,
      tax: detail.tax,
      created_at: detail.created_at,
      client_name: detail.client_name,
      payment_method: detail.payment_method,
      businessProfile: getBusinessProfile(),
    }
    if (window.api?.print?.receipt) {
      const res = await window.api.print.receipt(payload)
      if (res?.ok && res.data?.printed) toast.success('Sent to thermal printer')
      else if (res?.ok && res.data?.simulated) toast.info('Simulation mode — no printer or interface not configured')
    }
  }

  const handleVoid = async () => {
    if (!detail || detail.status === 'voided') return
    if (!window.confirm(`Void receipt ${detail.receipt_no}? This cannot be undone.`)) return
    setVoiding(true)
    try {
      const res = await window.api.sales.void(detail.id)
      if (!res.ok) throw new Error(res.error)
      toast.success('Sale voided')
      setDetail({ ...detail, status: 'voided' })
      await loadList()
    } catch (e) {
      toast.error(e.message || 'Void failed')
    } finally {
      setVoiding(false)
    }
  }

  const openReceipt = (id) => {
    setSelectedId(id)
    setIsReceiptOpen(true)
  }

  return (
    <div className="h-full flex flex-col overflow-hidden admin-page !p-0">
      <div
        className="flex-shrink-0 px-4 py-2.5"
        style={{ borderBottom: `1px solid ${posTheme.panelBorder}`, background: 'rgba(255,255,255,0.04)' }}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="font-head font-bold text-lg text-white whitespace-nowrap flex-shrink-0">Transactions</h1>
            <span className="text-[11px] truncate min-w-0 max-w-[120px]" style={{ color: posTheme.textMuted }}>
              {activeView === 'sales'
                ? `${sales.length} receipts · Ksh. ${totalListed.toLocaleString()}`
                : `${mpesaAudit.length} M-Pesa attempts`}
            </span>
            <div className="flex items-center gap-1.5 flex-nowrap flex-shrink-0">
              <button
                type="button"
                onClick={() => setActiveView('sales')}
                className="px-2 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap min-w-[88px]"
                style={{
                  color: activeView === 'sales' ? posTheme.goldDark : posTheme.textSecondary,
                  background: activeView === 'sales' ? posTheme.gold : 'rgba(255,255,255,0.07)',
                }}
              >
                Sales history
              </button>
              <button
                type="button"
                onClick={() => setActiveView('mpesa')}
                className="px-2 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap min-w-[122px]"
                style={{
                  color: activeView === 'mpesa' ? posTheme.goldDark : posTheme.textSecondary,
                  background: activeView === 'mpesa' ? posTheme.gold : 'rgba(255,255,255,0.07)',
                }}
              >
                M-Pesa audit <span className="ml-1 inline-block min-w-[2ch] text-right tabular-nums">{mpesaAudit.length}</span>
              </button>
            </div>
          </div>

          {activeView === 'mpesa' && (
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <input
                type="search"
                value={mpesaTableSearch}
                onChange={(event) => setMpesaTableSearch(event.target.value)}
                placeholder="Search M-pesa..."
                aria-label="Search M-Pesa audit"
                className="pos-glass-input h-9 px-3 py-1.5 text-xs rounded-lg"
                style={{ width: '180px' }}
              />
              <button
                type="button"
                onClick={loadMpesaAudit}
                disabled={auditLoading}
                aria-label={auditLoading ? 'Refreshing M-Pesa audit' : 'Refresh M-Pesa audit'}
                title={auditLoading ? 'Refreshing M-Pesa audit' : 'Refresh M-Pesa audit'}
                className="h-9 w-[64px] flex-shrink-0 px-2 rounded-lg pos-btn-ghost text-[11px] disabled:opacity-50 inline-flex items-center justify-center"
              >
                {auditLoading ? (
                  <span
                    className="w-3.5 h-3.5 rounded-full border-2 animate-spin"
                    style={{ borderColor: `${posTheme.gold}55`, borderTopColor: posTheme.gold }}
                    aria-hidden="true"
                  />
                ) : 'Refresh'}
              </button>
            </div>
          )}

          {activeView === 'sales' && (
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <input
                type="text"
                placeholder="Search sales..."
                aria-label="Search sales"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pos-glass-input h-10 px-3 py-1.5 text-sm rounded-lg"
                style={{ width: '150px' }}
              />
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                aria-label="Sales from date"
                className="pos-glass-input h-10 px-3 py-1.5 text-sm rounded-lg"
                style={{ width: '160px', flexShrink: 0, colorScheme: 'dark', accentColor: posTheme.gold }}
              />
              <span className="text-xs font-semibold px-0.5" style={{ color: posTheme.textMuted }}>to</span>
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                aria-label="Sales to date"
                className="pos-glass-input h-10 px-3 py-1.5 text-sm rounded-lg"
                style={{ width: '160px', flexShrink: 0, colorScheme: 'dark', accentColor: posTheme.gold }}
              />
              <button
                type="button"
                onClick={() => loadList()}
                className="h-10 px-3 rounded-lg pos-btn-gold text-sm whitespace-nowrap"
              >
                Apply
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 pos-dark-scroll">
        {activeView === 'mpesa' ? (
          auditLoading && mpesaAudit.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-sm" style={{ color: posTheme.textMuted }}>
              <span className="w-8 h-8 rounded-full border-2 animate-spin mb-3" style={{ borderColor: `${posTheme.gold}55`, borderTopColor: posTheme.gold }} />
              <p>Loading M-Pesa audit…</p>
            </div>
          ) : mpesaAudit.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-sm" style={{ color: posTheme.textMuted }}>
              <span className="text-3xl mb-3">📱</span>
              <p>No M-Pesa STK transactions have been recorded on this device.</p>
            </div>
          ) : (
            <div className="max-w-7xl mx-auto">
              <div
                className="flex flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2 mb-3 rounded-lg text-xs"
                style={{ background: 'rgba(255,255,255,0.045)', border: `1px solid ${posTheme.panelBorder}` }}
              >
                <span style={{ color: posTheme.textSecondary }}>
                  Attempts <strong className="ml-1 text-white">{mpesaAuditSummary.total}</strong>
                </span>
                <span style={{ color: posTheme.textSecondary }}>
                  Verified <strong className="ml-1" style={{ color: posTheme.successText }}>{mpesaAuditSummary.verified}</strong>
                </span>
                <span style={{ color: posTheme.textSecondary }}>
                  Pending <strong className="ml-1" style={{ color: posTheme.warnText }}>{mpesaAuditSummary.pending}</strong>
                </span>
                <span style={{ color: posTheme.textSecondary }}>
                  Needs attention <strong className="ml-1" style={{ color: posTheme.dangerText }}>{mpesaAuditSummary.attention}</strong>
                </span>
              </div>

              <div className="overflow-x-auto rounded-xl" style={{ border: `1px solid ${posTheme.panelBorder}` }}>
                <table className="w-full min-w-[980px] text-sm">
                  <thead className="sticky top-0 z-10" style={{ background: '#14283f' }}>
                    <tr className="text-left" style={{ color: posTheme.textMuted }}>
                      {['Started', 'Customer', 'Payer phone', 'Amount', 'Status', 'M-Pesa receipt', 'Sale receipt', 'Events'].map((heading) => (
                        <th key={heading} className="px-3 py-2.5 text-[10px] uppercase tracking-wide font-semibold whitespace-nowrap">{heading}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleMpesaAudit.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-sm" style={{ color: posTheme.textMuted }}>
                          No M-Pesa transactions match your search.
                        </td>
                      </tr>
                    ) : visibleMpesaAudit.map((transaction) => {
                      const status = getMpesaStatusPresentation(transaction.status)
                      const events = transaction.events || []
                      return (
                        <tr key={transaction.id} className="border-t align-top hover:bg-white/[0.035]" style={{ borderColor: posTheme.panelBorder }}>
                          <td className="px-3 py-3 whitespace-nowrap text-xs" style={{ color: posTheme.textSecondary }}>
                            {formatShopDateTime(transaction.created_at)}
                          </td>
                          <td className="px-3 py-3 max-w-[150px]">
                            <span className="block truncate text-white" title={transaction.customer_name || 'Walk-in'}>
                              {transaction.customer_name || 'Walk-in'}
                            </span>
                          </td>
                          <td className="px-3 py-3 font-mono text-xs whitespace-nowrap text-white">
                            {transaction.provider_phone || transaction.phone_number}
                          </td>
                          <td className="px-3 py-3 tabular-nums font-semibold whitespace-nowrap text-white">
                            Ksh. {Number(transaction.amount).toLocaleString()}
                          </td>
                          <td className="px-3 py-3">
                            <span
                              className="inline-flex px-2 py-1 rounded-full text-[10px] font-bold uppercase whitespace-nowrap"
                              style={{ color: status.color, background: status.background }}
                            >
                              {status.label}
                            </span>
                          </td>
                          <td className="px-3 py-3 font-mono font-bold text-xs whitespace-nowrap text-white">
                            {transaction.mpesa_receipt || '—'}
                          </td>
                          <td className="px-3 py-3 font-mono text-xs whitespace-nowrap" style={{ color: transaction.receipt_no ? posTheme.gold : posTheme.textMuted }}>
                            {transaction.receipt_no || '—'}
                          </td>
                          <td className="px-3 py-3">
                            <button
                              type="button"
                              onClick={() => setSelectedMpesaAudit(transaction)}
                              className="text-xs font-semibold whitespace-nowrap hover:underline"
                              style={{ color: posTheme.gold }}
                              aria-label={`View ${events.length} events for ${transaction.customer_name || 'walk-in customer'}`}
                            >
                              View ({events.length})
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <TablePagination
                label="M-Pesa transactions"
                pageSize={mpesaPageSize}
                onPageSizeChange={setMpesaPageSize}
                page={currentMpesaPage}
                pageCount={mpesaPageCount}
                total={filteredMpesaTable.length}
                onPageChange={setMpesaPage}
              />
            </div>
          )
        ) : sales.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm" style={{ color: posTheme.textMuted }}>
            No sales match your filters.
          </div>
        ) : (
          <div>
            <div className="overflow-x-auto rounded-xl" style={{ border: `1px solid ${posTheme.panelBorder}` }}>
              <table className="w-full min-w-[780px] text-sm">
                <thead className="sticky top-0 z-10" style={{ background: '#14283f' }}>
                  <tr className="text-left" style={{ color: posTheme.textMuted }}>
                    {['Date / time', 'Receipt', 'Customer', 'Payment', 'Total', 'Discount', 'Status'].map((heading) => (
                      <th key={heading} className="px-3 py-2.5 text-[10px] uppercase tracking-wide font-semibold whitespace-nowrap">{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleSales.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-sm" style={{ color: posTheme.textMuted }}>
                        No sales are available on this page.
                      </td>
                    </tr>
                  ) : visibleSales.map((sale) => (
                    <tr
                      key={sale.id}
                      className="border-t hover:bg-white/[0.035] transition-colors"
                      style={{ borderColor: posTheme.panelBorder }}
                    >
                      <td className="px-3 py-2.5 text-xs whitespace-nowrap" style={{ color: posTheme.textSecondary }}>
                        {formatShopDateTime(sale.created_at)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openReceipt(sale.id)}
                          className="font-mono font-bold text-xs hover:underline"
                          style={{ color: posTheme.gold }}
                        >
                          {sale.receipt_no}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-white">{sale.client_name || 'Walk-in'}</td>
                      <td className="px-3 py-2.5 text-xs uppercase whitespace-nowrap" style={{ color: posTheme.textSecondary }}>
                        {sale.payment_method || '—'}
                      </td>
                      <td className="px-3 py-2.5 font-semibold tabular-nums whitespace-nowrap text-white">
                        Ksh. {Number(sale.total || 0).toLocaleString()}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums whitespace-nowrap" style={{ color: Number(sale.discount_total) > 0 ? posTheme.warnText : posTheme.textMuted }}>
                        {Number(sale.discount_total) > 0 ? `Ksh. ${Number(sale.discount_total).toLocaleString()}` : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`admin-badge ${sale.status === 'voided' ? 'admin-badge-danger' : 'admin-badge-success'}`}>
                          {sale.status === 'voided' ? 'VOIDED' : 'COMPLETED'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              label="sales"
              pageSize={salesPageSize}
              onPageSizeChange={setSalesPageSize}
              page={currentSalesPage}
              pageCount={salesPageCount}
              total={filteredSalesTable.length}
              onPageChange={setSalesPage}
            />
          </div>
        )}
      </div>

      {selectedMpesaAudit && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center pos-overlay p-4"
          onClick={(event) => event.target === event.currentTarget && setSelectedMpesaAudit(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="mpesa-event-dialog-title"
            className="pos-glass-modal rounded-2xl w-full max-w-2xl max-h-[86vh] overflow-hidden flex flex-col"
          >
            <header
              className="flex items-start justify-between gap-4 px-5 py-4 flex-shrink-0"
              style={{ borderBottom: `1px solid ${posTheme.panelBorder}`, background: 'rgba(255,255,255,0.035)' }}
            >
              <div className="min-w-0">
                <h2 id="mpesa-event-dialog-title" className="font-head font-bold text-lg text-white">
                  M-Pesa transaction events
                </h2>
                <p className="text-xs mt-1 truncate" style={{ color: posTheme.textMuted }}>
                  {selectedMpesaAudit.customer_name || 'Walk-in'} · {formatShopDateTime(selectedMpesaAudit.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMpesaAudit(null)}
                className="w-9 h-9 rounded-lg pos-btn-ghost text-white/70 flex-shrink-0"
                aria-label="Close M-Pesa event details"
              >
                ×
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 pos-dark-scroll">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[
                  { label: 'Status', value: getMpesaStatusPresentation(selectedMpesaAudit.status).label },
                  { label: 'Shopkeeper', value: selectedMpesaAudit.initiated_by_name || 'Not recorded' },
                  { label: 'Payer phone', value: selectedMpesaAudit.provider_phone || selectedMpesaAudit.phone_number },
                  { label: 'Amount', value: `Ksh. ${Number(selectedMpesaAudit.amount).toLocaleString()}` },
                  { label: 'M-Pesa receipt', value: selectedMpesaAudit.mpesa_receipt || 'Not provided' },
                  { label: 'Sale receipt', value: selectedMpesaAudit.receipt_no || 'Not completed' },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl p-3 min-w-0"
                    style={{ background: 'rgba(255,255,255,0.055)', border: `1px solid ${posTheme.panelBorder}` }}
                  >
                    <p className="text-[10px] uppercase tracking-wide" style={{ color: posTheme.textMuted }}>{item.label}</p>
                    <p className="text-xs font-semibold text-white mt-1.5 break-words">{item.value}</p>
                  </div>
                ))}
              </div>

              {selectedMpesaAudit.result_description && (
                <div
                  className="rounded-xl p-3"
                  style={{
                    color: getMpesaStatusPresentation(selectedMpesaAudit.status).color,
                    background: getMpesaStatusPresentation(selectedMpesaAudit.status).background,
                    border: `1px solid ${getMpesaStatusPresentation(selectedMpesaAudit.status).border}`,
                  }}
                >
                  <p className="text-[10px] font-bold uppercase tracking-wide mb-1">Provider result</p>
                  <p className="text-xs leading-relaxed">{selectedMpesaAudit.result_description}</p>
                </div>
              )}

              <section>
                <h3 className="text-xs font-bold uppercase tracking-wide text-white mb-3">Event history</h3>
                {selectedMpesaAudit.events?.length ? (
                  <ol className="space-y-3">
                    {selectedMpesaAudit.events.map((event, index) => (
                      <li
                        key={`${event.event_type}-${event.created_at}-${index}`}
                        className="rounded-xl px-4 py-3 border-l-2"
                        style={{ background: 'rgba(255,255,255,0.045)', borderColor: posTheme.gold }}
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px]" style={{ color: posTheme.textMuted }}>
                          <span>{formatShopDateTime(event.created_at)}</span>
                          <span>·</span>
                          <span className="font-semibold">{event.event_type}</span>
                          <span>·</span>
                          <span>{event.status}</span>
                        </div>
                        <p className="text-xs mt-1.5 text-white leading-relaxed">{event.description}</p>
                        {event.metadata && (
                          <pre
                            className="text-[10px] mt-2 p-2 rounded-lg whitespace-pre-wrap break-all"
                            style={{ color: posTheme.textSecondary, background: 'rgba(0,0,0,0.16)' }}
                          >
                            {JSON.stringify(event.metadata, null, 2)}
                          </pre>
                        )}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs" style={{ color: posTheme.textMuted }}>No event details are available.</p>
                )}
              </section>
            </div>
          </section>
        </div>
      )}

      {isReceiptOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center pos-overlay p-4"
          onClick={(e) => e.target === e.currentTarget && setIsReceiptOpen(false)}
        >
          <div className="pos-glass-modal rounded-2xl w-full max-w-xl max-h-[90vh] overflow-hidden flex flex-col">
            {!detail ? (
              <div className="p-10 text-center text-sm" style={{ color: posTheme.textMuted }}>
                Loading receipt...
              </div>
            ) : (
              <>
                <div
                  className="px-6 py-4 flex items-center justify-between"
                  style={{ borderBottom: `1px solid ${posTheme.panelBorder}` }}
                >
                  <div>
                    <h2 className="font-head font-bold text-lg text-white">Receipt {detail.receipt_no}</h2>
                    <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
                      {formatShopDateTime(detail.created_at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsReceiptOpen(false)}
                    className="w-9 h-9 rounded-lg pos-btn-ghost text-white/70"
                  >
                    ×
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 pos-dark-scroll">
                  <section
                    className="rounded-xl p-4 mb-4"
                    style={{ background: 'rgba(255,255,255,0.05)', border: `1px solid ${posTheme.panelBorder}` }}
                  >
                    <h3 className="text-xs font-bold uppercase tracking-wide text-white mb-2">Internal pricing review</h3>
                    {!priceReview.hasSnapshots ? (
                      <p className="text-xs" style={{ color: posTheme.textMuted }}>
                        Legacy sale: negotiated prices and item costs were not captured.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <p style={{ color: posTheme.textMuted }}>Discount from list</p>
                          <p className="font-bold mt-1" style={{ color: posTheme.gold }}>
                            Ksh. {priceReview.discountTotal.toLocaleString()} ({priceReview.discountPercent.toFixed(1)}%)
                          </p>
                        </div>
                        <div>
                          <p style={{ color: posTheme.textMuted }}>Units sold at configured minimum</p>
                          <p className="font-bold mt-1 text-white">
                            {priceReview.unitsAtMinimum} / {priceReview.totalUnits}
                          </p>
                        </div>
                        <div className="col-span-2">
                          <p style={{ color: posTheme.textMuted }}>Gross profit on known costs</p>
                          <p className="font-bold mt-1" style={{ color: posTheme.successText }}>
                            {priceReview.knownCostUnits
                              ? `Ksh. ${priceReview.knownGrossProfit.toLocaleString()} (${priceReview.knownCostUnits} units with saved cost)`
                              : 'Unavailable — no cost snapshot'}
                          </p>
                        </div>
                      </div>
                    )}
                  </section>
                  <ReceiptPreview sale={detail} monochrome />
                </div>

                <div
                  className="px-6 py-4 flex flex-wrap items-center justify-end gap-2"
                  style={{ borderTop: `1px solid ${posTheme.panelBorder}` }}
                >
                  <button
                    type="button"
                    onClick={handleReprint}
                    disabled={detail.status === 'voided'}
                    className="min-h-[44px] px-4 rounded-xl pos-btn-ghost text-sm disabled:opacity-40"
                  >
                    Reprint
                  </button>
                  {detail.status !== 'voided' && (
                    <button
                      type="button"
                      onClick={handleVoid}
                      disabled={voiding}
                      className="min-h-[44px] px-4 rounded-xl text-sm font-semibold disabled:opacity-50"
                      style={{
                        background: posTheme.dangerBg,
                        color: posTheme.dangerText,
                        border: `1px solid ${posTheme.dangerBorder}`,
                      }}
                    >
                      {voiding ? 'Voiding…' : 'Void Sale'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsReceiptOpen(false)}
                    className="min-h-[44px] px-4 rounded-xl pos-btn-gold text-sm"
                  >
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
