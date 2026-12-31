import { useEffect, useState } from 'react'
import { useCartStore } from '../../store/cartStore'
import { useToast } from '../../hooks/useToast'
import { posTheme } from '../../styles/posTheme'

const METHODS = [
  { id: 'cash', label: 'Cash', icon: '💵' },
  { id: 'mpesa', label: 'M-Pesa', icon: '📱' },
  { id: 'card', label: 'Card', icon: '💳' },
]

export default function PaymentModal({ onClose, onComplete }) {
  const { items, customerName, clear } = useCartStore()
  const toast = useToast()
  const [method, setMethod] = useState('cash')
  const [cashReceived, setCash] = useState('')
  const [mpesaPhone, setMpesaPhone] = useState('')
  const [cardRef, setCardRef] = useState('')
  const [loading, setLoading] = useState(false)
  const [mpesaConfig, setMpesaConfig] = useState(null)
  const [mpesaTransaction, setMpesaTransaction] = useState(null)
  const [mpesaSending, setMpesaSending] = useState(false)
  const [mpesaError, setMpesaError] = useState('')

  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0)
  const listSubtotal = items.reduce((s, i) => s + i.listPrice * i.qty, 0)
  const discountTotal = Math.max(0, listSubtotal - subtotal)
  const total = subtotal
  const received = parseFloat(cashReceived) || 0
  const change = Math.max(0, received - total)
  const lockMpesaFlow = ['pending', 'succeeded'].includes(mpesaTransaction?.status)
  const mpesaStatus = mpesaTransaction?.status || 'idle'
  const mpesaStatusIsSuccess = mpesaStatus === 'succeeded'
  const mpesaStatusIsReview = mpesaStatus === 'review'
  const mpesaStatusIsFailure = ['failed', 'cancelled', 'expired'].includes(mpesaStatus)
  const mpesaStatusColors = mpesaStatusIsSuccess
    ? { text: posTheme.successText, background: posTheme.successBg, border: posTheme.successBorder }
    : mpesaStatusIsFailure
      ? { text: posTheme.dangerText, background: posTheme.dangerBg, border: posTheme.dangerBorder }
      : { text: posTheme.warnText, background: posTheme.warnBg, border: posTheme.warnBorder }
  const mpesaStatusLabel = mpesaStatusIsSuccess
    ? 'Payment received'
    : mpesaStatus === 'pending'
      ? 'Processing'
      : mpesaStatusIsReview
        ? 'Manual review'
        : mpesaStatus === 'failed'
          ? 'Payment failed'
          : mpesaStatus === 'cancelled'
            ? 'Cancelled'
            : mpesaStatus === 'expired'
              ? 'Timed out'
              : 'Awaiting prompt'

  useEffect(() => {
    if (method !== 'mpesa' || !window.api?.mpesa?.getConfig) return
    let active = true
    window.api.mpesa.getConfig()
      .then((res) => {
        if (active && res?.ok) setMpesaConfig(res.data)
        else if (active) setMpesaError(res?.error || 'Could not load M-Pesa configuration')
      })
      .catch((error) => {
        if (active) setMpesaError(error.message || 'Could not load M-Pesa configuration')
      })
    return () => {
      active = false
    }
  }, [method])

  useEffect(() => {
    if (method !== 'mpesa' || mpesaTransaction?.status !== 'pending') return
    let active = true
    let timer
    const poll = async () => {
      try {
        const res = await window.api.mpesa.getTransaction(mpesaTransaction.id)
        if (!res.ok) throw new Error(res.error || 'Could not check M-Pesa status')
        if (!active) return
        setMpesaTransaction(res.data)
        if (res.data.status === 'pending') timer = setTimeout(poll, 1800)
      } catch (error) {
        if (active) {
          setMpesaError(error.message)
          timer = setTimeout(poll, 3000)
        }
      }
    }
    timer = setTimeout(poll, 1200)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [method, mpesaTransaction?.id, mpesaTransaction?.status])

  const canConfirm = () => {
    if (method === 'cash') return received >= total
    if (method === 'mpesa') return mpesaTransaction?.status === 'succeeded'
    if (method === 'card') return cardRef.length >= 3
    return false
  }

  const handleSendStk = async () => {
    setMpesaError('')
    setMpesaSending(true)
    try {
      if (!window.api?.mpesa?.initiate) throw new Error('M-Pesa API is unavailable')
      const res = await window.api.mpesa.initiate({
        phone_number: mpesaPhone,
        amount: total,
        customer_name: customerName,
      })
      if (!res.ok) throw new Error(res.error || 'Could not send STK prompt')
      setMpesaTransaction(res.data)
      setMpesaPhone(res.data.phone_number)
      toast.info('STK prompt sent. Ask the customer to approve it on their phone.')
    } catch (error) {
      setMpesaError(error.message || 'Could not send STK prompt')
      toast.error(error.message || 'Could not send STK prompt')
    } finally {
      setMpesaSending(false)
    }
  }

  const handleConfirm = async () => {
    if (method === 'mpesa' && mpesaTransaction?.status !== 'succeeded') {
      toast.error('Wait for a verified M-Pesa payment before completing the sale')
      return
    }
    setLoading(true)
    try {
      const salePayload = {
        client_name: customerName || 'Walk-in',
        items: items.map((i) => ({
          variant_id: i.variantId,
          quantity: i.qty,
          unit_price: i.price,
        })),
        payment_method: method,
        amount_paid: method === 'cash' ? received : total,
        mpesa_ref: method === 'mpesa' ? mpesaTransaction.mpesa_receipt : undefined,
        mpesa_transaction_id: method === 'mpesa' ? mpesaTransaction.id : undefined,
        card_ref: method === 'card' ? cardRef : undefined,
      }

      let saleResult
      if (window.api) {
        const res = await window.api.sales.create(salePayload)
        if (!res.ok) throw new Error(res.error)
        saleResult = res.data
      } else {
        saleResult = {
          receipt_no: 'MU-' + String(Math.floor(Math.random() * 999999)).padStart(6, '0'),
          total,
          subtotal,
          discount_total: discountTotal,
          change_given: change,
          payment_method: method,
          items: items.map((item) => ({
            product_name: item.productName,
            color: item.color,
            size: item.size,
            quantity: item.qty,
            unit_price: item.price,
            total_price: item.price * item.qty,
            list_unit_price_at_sale: item.listPrice,
          })),
        }
      }

      clear()
      onComplete({
        ...saleResult,
        items: saleResult.items,
        customerName,
        method,
        change: saleResult.change_given ?? change,
        total: saleResult.total ?? total,
        subtotal: saleResult.subtotal ?? subtotal,
        discount_total: saleResult.discount_total ?? discountTotal,
      })
    } catch (err) {
      toast.error('Payment failed: ' + err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto pos-overlay"
      onClick={(e) => e.target === e.currentTarget && !lockMpesaFlow && onClose()}
    >
      <div
        className={`w-full ${
          method === 'mpesa'
            ? 'max-w-5xl flex flex-col lg:flex-row items-stretch gap-4'
            : 'max-w-md'
        }`}
      >
      <div className="pos-glass-modal rounded-2xl w-full max-w-md mx-auto overflow-hidden max-h-[92vh] overflow-y-auto pos-dark-scroll">
        {/* Header */}
        <div
          className="px-7 py-6"
          style={{
            borderBottom: `1px solid ${posTheme.panelBorder}`,
            background: 'rgba(255,255,255,0.05)',
          }}
        >
          <h2 className="font-head font-bold text-xl text-white">💳 Payment</h2>
          <p className="text-sm mt-1" style={{ color: posTheme.textMuted }}>
            Select method and confirm
          </p>
          <p className="font-head font-extrabold text-4xl mt-3" style={{ color: posTheme.gold }}>
            KES {total.toLocaleString()}
          </p>
          {discountTotal > 0 && (
            <p className="text-sm font-semibold mt-2" style={{ color: posTheme.successText }}>
              Negotiated discount: KES {discountTotal.toLocaleString()}
            </p>
          )}
        </div>

        <div className="p-7 space-y-5">
          {/* Method selector */}
          <div className="grid grid-cols-3 gap-3">
            {METHODS.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMethod(m.id)}
                disabled={lockMpesaFlow && m.id !== 'mpesa'}
                className={`py-3.5 px-2 rounded-xl text-center pos-method-btn ${
                  method === m.id ? 'pos-method-btn-active' : ''
                }`}
              >
                <span className="text-2xl block mb-1">{m.icon}</span>
                <span className="text-xs font-bold">{m.label}</span>
              </button>
            ))}
          </div>

          {/* Cash */}
          {method === 'cash' && (
            <div className="space-y-3">
              <div>
                <label className="pos-glass-label">Amount Received (KES)</label>
                <input
                  type="number"
                  value={cashReceived}
                  onChange={(e) => setCash(e.target.value)}
                  placeholder="0"
                  autoFocus
                  className="pos-glass-input font-head font-bold text-2xl text-center"
                />
              </div>
              <div
                className="flex justify-between items-center p-4 rounded-xl"
                style={{
                  background: received >= total ? posTheme.successBg : 'rgba(255,255,255,0.06)',
                  border: `1.5px solid ${received >= total ? posTheme.successBorder : posTheme.panelBorder}`,
                }}
              >
                <span
                  className="font-semibold text-sm"
                  style={{ color: received >= total ? posTheme.successText : posTheme.textMuted }}
                >
                  Change Due
                </span>
                <span
                  className="font-head font-extrabold text-2xl"
                  style={{ color: received >= total ? posTheme.successText : posTheme.textDim }}
                >
                  KES {change.toLocaleString()}
                </span>
              </div>
            </div>
          )}

          {/* M-Pesa */}
          {method === 'mpesa' && (
            <div className="space-y-3">
              <div>
                <label className="pos-glass-label">Customer M-Pesa Number</label>
                <input
                  type="tel"
                  value={mpesaPhone}
                  onChange={(e) => {
                    setMpesaPhone(e.target.value)
                    setMpesaError('')
                  }}
                  placeholder="07XXXXXXXX"
                  autoFocus
                  disabled={mpesaSending || mpesaTransaction?.status === 'pending' || mpesaTransaction?.status === 'succeeded'}
                  className="pos-glass-input text-lg"
                />
              </div>
              <div
                className="p-4 rounded-xl"
                style={{ background: posTheme.warnBg, border: `1.5px solid ${posTheme.warnBorder}` }}
              >
                <p className="font-bold text-sm mb-1" style={{ color: posTheme.gold }}>
                  📲 Request secure STK payment
                </p>
                <p className="text-xs" style={{ color: posTheme.warnText }}>
                  An M-Pesa prompt for <strong>KES {total.toLocaleString()}</strong> will be sent to this number.
                  The sale cannot complete until Daraja confirms the exact amount and phone.
                </p>
              </div>
              {mpesaConfig && !mpesaConfig.configured && (
                <div
                  className="rounded-xl p-3 text-xs"
                  style={{ background: posTheme.dangerBg, border: `1px solid ${posTheme.dangerBorder}`, color: posTheme.dangerText }}
                >
                  M-Pesa sandbox setup is incomplete: {mpesaConfig.missing.join(', ')}.
                  {' '}See docs/mpesa-sandbox.md, configure the local .env, start the HTTPS tunnel, then restart the app.
                </div>
              )}
              {mpesaConfig?.callback_listener !== 'listening' && mpesaConfig?.configured && (
                <div
                  className="rounded-xl p-3 text-xs"
                  style={{ background: posTheme.dangerBg, border: `1px solid ${posTheme.dangerBorder}`, color: posTheme.dangerText }}
                >
                  Callback listener is not available on port {mpesaConfig.callback_port}.
                  {mpesaConfig.callback_error ? ` ${mpesaConfig.callback_error}` : ''}
                </div>
              )}
              {mpesaError && (
                <div
                  className="rounded-xl p-3 text-xs"
                  style={{ background: posTheme.dangerBg, border: `1px solid ${posTheme.dangerBorder}`, color: posTheme.dangerText }}
                >
                  {mpesaError}
                </div>
              )}
              <button
                type="button"
                onClick={handleSendStk}
                disabled={
                  mpesaSending ||
                  !mpesaConfig?.configured ||
                  mpesaConfig.callback_listener !== 'listening' ||
                  !/^(?:0?(?:7|1)\d{8}|254(?:7|1)\d{8})$/.test(mpesaPhone.replace(/\D/g, '')) ||
                  ['pending', 'succeeded'].includes(mpesaTransaction?.status)
                }
                className="w-full py-3 rounded-xl pos-btn-gold font-bold disabled:opacity-50"
              >
                {mpesaSending ? 'Sending prompt…' : mpesaTransaction?.status === 'pending' ? 'Prompt sent' : 'Send STK prompt'}
              </button>
            </div>
          )}

          {/* Card */}
          {method === 'card' && (
            <div className="space-y-3">
              <div>
                <label className="pos-glass-label">Authorization Code</label>
                <input
                  type="text"
                  value={cardRef}
                  onChange={(e) => setCardRef(e.target.value)}
                  placeholder="Enter 6-digit auth code"
                  autoFocus
                  className="pos-glass-input text-lg tracking-widest"
                />
              </div>
              <div
                className="p-4 rounded-xl"
                style={{
                  background: 'rgba(96,165,250,0.12)',
                  border: '1px solid rgba(96,165,250,0.3)',
                }}
              >
                <p className="font-bold text-sm mb-1" style={{ color: '#93c5fd' }}>
                  💳 Card Terminal
                </p>
                <p className="text-xs" style={{ color: 'rgba(147,197,253,0.85)' }}>
                  Swipe or tap card on terminal. Enter the authorization code once the terminal approves.
                </p>
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={lockMpesaFlow}
              title={lockMpesaFlow ? 'Wait for the M-Pesa request to finish before leaving checkout' : undefined}
              className="flex-1 py-3.5 rounded-xl pos-btn-ghost disabled:opacity-40"
            >
              {lockMpesaFlow ? 'Waiting…' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!canConfirm() || loading}
              className="flex-[2] py-3.5 rounded-xl pos-btn-gold text-base"
            >
              {loading ? 'Processing…' : method === 'mpesa' ? '✓ Confirm verified payment' : '✓ Confirm Payment'}
            </button>
          </div>
        </div>
      </div>
      {method === 'mpesa' && (
        <aside
          className="pos-glass-modal rounded-2xl w-full max-w-md mx-auto p-6 max-h-[92vh] overflow-y-auto pos-dark-scroll"
          aria-live="polite"
          aria-label="M-Pesa payment verification"
        >
          <div className="flex items-start justify-between gap-3 mb-5">
            <div>
              <h3 className="font-head font-bold text-lg text-white">M-Pesa verification</h3>
              <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
                Confirm provider details before recording the sale
              </p>
            </div>
            <span
              className="text-[10px] uppercase tracking-wide font-bold px-2.5 py-1 rounded-full"
              style={{
                color: mpesaStatusColors.text,
                background: mpesaStatusColors.background,
              }}
            >
              {mpesaStatusLabel}
            </span>
          </div>

          {!mpesaTransaction && (
            <div
              className="rounded-xl p-5 text-center border"
              style={{ background: mpesaStatusColors.background, borderColor: mpesaStatusColors.border }}
            >
              <p className="text-sm text-white">Waiting for the shopkeeper to send an STK prompt.</p>
              <p className="text-xs mt-2" style={{ color: posTheme.textMuted }}>
                Amount due: KES {total.toLocaleString()}
              </p>
            </div>
          )}

          {mpesaTransaction?.status === 'pending' && (
            <div
              className="rounded-xl p-5 text-center border"
              style={{ background: mpesaStatusColors.background, borderColor: mpesaStatusColors.border }}
            >
              <div
                className="w-9 h-9 rounded-full border-2 animate-spin mx-auto mb-3"
                style={{ borderColor: `${posTheme.gold}55`, borderTopColor: posTheme.gold }}
              />
              <p className="font-semibold" style={{ color: mpesaStatusColors.text }}>Processing payment</p>
              <p className="text-xs mt-2" style={{ color: posTheme.textMuted }}>
                Ask the customer to approve the prompt on their phone. This panel updates when Daraja sends its callback.
              </p>
              <p className="text-xs mt-4" style={{ color: posTheme.textSecondary }}>
                {mpesaTransaction.phone_number} · KES {Number(mpesaTransaction.amount).toLocaleString()}
              </p>
            </div>
          )}

          {mpesaTransaction && mpesaTransaction.status !== 'pending' && (
            <div className="space-y-3">
              <div
                className="rounded-xl p-4 text-sm"
                style={{
                  background: mpesaStatusColors.background,
                  border: `1px solid ${mpesaStatusColors.border}`,
                }}
              >
                <p className="font-bold" style={{ color: mpesaStatusColors.text }}>
                  {mpesaStatusIsSuccess
                    ? 'Daraja verified the payment'
                    : mpesaTransaction.result_description || 'Payment was not verified'}
                </p>
                {mpesaStatusIsSuccess && (
                  <p className="text-xs mt-1" style={{ color: posTheme.successText }}>
                    Review these details, then confirm to complete the sale.
                  </p>
                )}
              </div>

              <div
                className="rounded-xl p-4 space-y-3 border"
                style={{ background: mpesaStatusColors.background, borderColor: mpesaStatusColors.border }}
              >
                <div className="flex justify-between gap-4 text-sm">
                  <span style={{ color: posTheme.textMuted }}>Customer</span>
                  <span className="text-white text-right">{mpesaTransaction.customer_name || 'Walk-in'}</span>
                </div>
                <div className="flex justify-between gap-4 text-sm">
                  <span style={{ color: posTheme.textMuted }}>Payer phone</span>
                  <span className="text-white text-right">{mpesaTransaction.provider_phone || mpesaTransaction.phone_number}</span>
                </div>
                <div className="flex justify-between gap-4 text-sm">
                  <span style={{ color: posTheme.textMuted }}>Amount</span>
                  <span className="text-white font-bold text-right">
                    KES {Number(mpesaTransaction.provider_amount ?? mpesaTransaction.amount).toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between gap-4 text-sm">
                  <span style={{ color: posTheme.textMuted }}>M-Pesa receipt</span>
                  <span className="text-white font-mono font-bold text-right">
                    {mpesaTransaction.mpesa_receipt || 'Not provided'}
                  </span>
                </div>
                {mpesaTransaction.transaction_date && (
                  <div className="flex justify-between gap-4 text-sm">
                    <span style={{ color: posTheme.textMuted }}>Transaction time</span>
                    <span className="text-white text-right">{mpesaTransaction.transaction_date}</span>
                  </div>
                )}
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: posTheme.textMuted }}>
                Daraja does not return the M-Pesa account holder’s name in the STK callback. The customer name above
                is the name entered for this sale; the payer phone, amount, and receipt are provider callback details.
              </p>
            </div>
          )}
        </aside>
      )}
      </div>
    </div>
  )
}
