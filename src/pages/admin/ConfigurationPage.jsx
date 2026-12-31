import { useEffect, useState } from 'react'
import { useToast } from '../../hooks/useToast'
import ReceiptPreview from '../../components/pos/ReceiptPreview'
import AdminPageHeader from '../../components/admin/AdminPageHeader'
import {
  BUSINESS_PROFILE_DEFAULTS,
  getBusinessProfile,
  saveBusinessProfile,
} from '../../lib/businessProfile'
import { posTheme } from '../../styles/posTheme'

const PROFILE_FIELDS = [
  { field: 'businessName', label: 'Business name', required: true, maxLength: 80 },
  { field: 'tagline', label: 'Receipt tagline', maxLength: 100 },
  { field: 'phone', label: 'Phone number', type: 'tel', maxLength: 32 },
  { field: 'address', label: 'Business address', maxLength: 100 },
  { field: 'thankYou', label: 'Receipt thank-you message', maxLength: 100 },
  { field: 'exchangePolicy', label: 'Exchange / returns note', maxLength: 120 },
]

const PREVIEW_SALE = {
  receipt_no: 'SAMPLE',
  created_at: new Date().toISOString(),
  customerName: 'Walk-in',
  method: 'cash',
  subtotal: 800,
  tax: 0,
  total: 800,
  items: [
    {
      product_name: 'Uniform Shirt',
      color: 'White',
      size: '10',
      quantity: 1,
      unit_price: 800,
      total_price: 800,
    },
  ],
}

function ComingSoonBadge() {
  return (
    <span
      className="text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full"
      style={{ color: posTheme.warnText, background: posTheme.warnBg, border: `1px solid ${posTheme.warnBorder}` }}
    >
      Coming soon
    </span>
  )
}

function getPrinterApiMethod(method) {
  const apiMethod = window.api?.print?.[method]
  if (typeof apiMethod !== 'function') {
    throw new Error(`Printer ${method} bridge method is unavailable. Fully close and reopen Mwalimu POS to reload printer support.`)
  }
  return apiMethod
}

function getPrinterOperationError(error, operation) {
  const message = error?.message || `Could not ${operation}`
  if (/No handler registered/i.test(message)) {
    return `The printer ${operation} handler is not loaded. Fully close and reopen Mwalimu POS to reload printer support.`
  }
  return message
}

export default function ConfigurationPage() {
  const [profile, setProfile] = useState(() => getBusinessProfile())
  const [printerConfig, setPrinterConfig] = useState({ host: '', port: 9100, paperWidth: 80 })
  const [printerLoading, setPrinterLoading] = useState(true)
  const [printerSaving, setPrinterSaving] = useState(false)
  const [printerChecking, setPrinterChecking] = useState(false)
  const [printerTesting, setPrinterTesting] = useState(false)
  const [printerStatus, setPrinterStatus] = useState(null)
  const [printerStatusMessage, setPrinterStatusMessage] = useState('')
  const toast = useToast()

  useEffect(() => {
    let active = true
    async function loadPrinterConfig() {
      try {
        const response = await getPrinterApiMethod('getConfig')()
        if (!response?.ok) throw new Error(response?.error || 'Could not load printer settings')
        if (active) setPrinterConfig(response.data)
      } catch (error) {
        if (active) toast.error(getPrinterOperationError(error, 'load settings'))
      } finally {
        if (active) setPrinterLoading(false)
      }
    }

    loadPrinterConfig()
    return () => { active = false }
  }, [toast])

  function updateField(field, value) {
    setProfile((current) => ({ ...current, [field]: value }))
  }

  function updatePrinterField(field, value) {
    setPrinterConfig((current) => ({ ...current, [field]: value }))
    setPrinterStatus(null)
    setPrinterStatusMessage('')
  }

  async function handleSavePrinterConfig() {
    setPrinterSaving(true)
    try {
      const response = await getPrinterApiMethod('saveConfig')(printerConfig)
      if (!response?.ok) throw new Error(response?.error || 'Could not save printer settings')
      setPrinterConfig(response.data)
      setPrinterStatus(null)
      setPrinterStatusMessage('')
      toast.success('Thermal printer settings saved on this device')
    } catch (error) {
      toast.error(getPrinterOperationError(error, 'save settings'))
    } finally {
      setPrinterSaving(false)
    }
  }

  async function handleCheckPrinter() {
    setPrinterChecking(true)
    setPrinterStatus('checking')
    try {
      const response = await getPrinterApiMethod('testConnection')(printerConfig)
      if (!response?.ok) throw new Error(response?.error || 'Could not check the printer connection')
      if (!response.data.connected) {
        setPrinterStatus('offline')
        const message = response.data.message || 'Printer is not reachable with these settings.'
        setPrinterStatusMessage(message)
        toast.error(message)
        return
      }
      setPrinterStatus('connected')
      setPrinterStatusMessage(response.data.message || `Printer reachable at ${response.data.host}:${response.data.port}.`)
      toast.success('Printer is reachable on the network')
    } catch (error) {
      setPrinterStatus('error')
      const message = getPrinterOperationError(error, 'test connection')
      setPrinterStatusMessage(message)
      toast.error(message)
    } finally {
      setPrinterChecking(false)
    }
  }

  async function handleTestPrint() {
    setPrinterTesting(true)
    try {
      const response = await getPrinterApiMethod('testPage')({ config: printerConfig, businessProfile: profile })
      if (!response?.ok) throw new Error(response?.error || 'Could not send the test receipt')
      if (!response.data.printed) throw new Error(response.data.error || 'The printer did not accept the test receipt')
      toast.success('Test receipt sent to the thermal printer')
    } catch (error) {
      toast.error(getPrinterOperationError(error, 'print a test receipt'))
    } finally {
      setPrinterTesting(false)
    }
  }

  function handleSave(event) {
    event.preventDefault()
    if (!profile.businessName.trim()) {
      toast.error('Business name is required')
      return
    }

    try {
      const saved = saveBusinessProfile(profile)
      setProfile(saved)
      toast.success('Business and receipt details saved on this device')
    } catch (error) {
      toast.error(error.message || 'Could not save business details')
    }
  }

  function handleReset() {
    if (!window.confirm('Restore the default receipt details on this device?')) return
    try {
      const saved = saveBusinessProfile(BUSINESS_PROFILE_DEFAULTS)
      setProfile(saved)
      toast.success('Default receipt details restored')
    } catch (error) {
      toast.error(error.message || 'Could not restore receipt details')
    }
  }

  return (
    <div className="admin-page pos-dark-scroll space-y-5">
      <AdminPageHeader
        eyebrow="Admin tools"
        title="Configuration"
        subtitle="Manage receipt details, configure this device's thermal printer, and review planned sync settings."
      />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(19rem,24rem)] gap-5">
        <section className="admin-glass-panel rounded-2xl p-5">
          <div className="mb-5">
            <h2 className="font-head font-bold text-base text-white">Business &amp; receipt details</h2>
            <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
              These details appear on checkout receipts and thermal prints. They are saved on this device.
            </p>
          </div>

          <form onSubmit={handleSave} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {PROFILE_FIELDS.map(({ field, label, required, type = 'text', maxLength }) => (
                <label key={field} className="block">
                  <span className="block text-xs font-semibold mb-1.5" style={{ color: posTheme.textSecondary }}>
                    {label}{required ? ' *' : ''}
                  </span>
                  <input
                    type={type}
                    value={profile[field]}
                    maxLength={maxLength}
                    required={required}
                    onChange={(event) => updateField(field, event.target.value)}
                    className="input w-full px-3 py-2.5 rounded-lg text-sm"
                    autoComplete="off"
                  />
                </label>
              ))}
            </div>

            <div className="flex flex-wrap justify-end gap-3 pt-4 border-t" style={{ borderColor: posTheme.panelBorder }}>
              <button type="button" onClick={handleReset} className="pos-btn-ghost px-4 py-2.5 rounded-xl text-sm">
                Restore defaults
              </button>
              <button type="submit" className="pos-btn-gold px-5 py-2.5 rounded-xl text-sm font-bold">
                Save receipt details
              </button>
            </div>
          </form>
        </section>

        <section className="admin-glass-panel rounded-2xl p-5 min-h-0 flex flex-col">
          <div className="mb-4">
            <h2 className="font-head font-bold text-base text-white">Receipt preview</h2>
            <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
              Preview updates as you edit the fields.
            </p>
          </div>
          <div className="min-h-0 max-h-[300px] flex-1 overflow-y-auto pos-dark-scroll rounded-xl">
            <ReceiptPreview
              sale={PREVIEW_SALE}
              businessProfile={profile}
              monochrome
              className="max-w-none"
            />
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <section className="admin-glass-panel rounded-2xl p-5">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="flex items-center gap-3">
              <span className="text-2xl" aria-hidden="true">🖨️</span>
              <div>
                <h2 className="font-head font-bold text-base text-white">Printer setup</h2>
                <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>Network ESC/POS thermal printer</p>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_8rem_9rem] gap-3">
            <label className="block">
              <span className="block text-xs font-semibold mb-1.5" style={{ color: posTheme.textSecondary }}>Printer IP / hostname</span>
              <input
                type="text"
                value={printerConfig.host}
                onChange={(event) => updatePrinterField('host', event.target.value)}
                placeholder="e.g. 192.168.1.50"
                autoComplete="off"
                disabled={printerLoading || printerSaving}
                className="input w-full px-3 py-2.5 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold mb-1.5" style={{ color: posTheme.textSecondary }}>TCP port</span>
              <input
                type="number"
                min="1"
                max="65535"
                step="1"
                value={printerConfig.port}
                onChange={(event) => updatePrinterField('port', event.target.value)}
                disabled={printerLoading || printerSaving}
                className="input w-full px-3 py-2.5 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold mb-1.5" style={{ color: posTheme.textSecondary }}>Paper width</span>
              <select
                value={printerConfig.paperWidth}
                onChange={(event) => updatePrinterField('paperWidth', event.target.value)}
                disabled={printerLoading || printerSaving}
                className="pos-glass-select w-full px-3 py-2.5 rounded-lg text-sm"
              >
                <option value="58">58 mm</option>
                <option value="80">80 mm</option>
              </select>
            </label>
          </div>
          <p className="text-xs leading-relaxed mt-3" style={{ color: posTheme.textMuted }}>
            Connect the printer to the router by Ethernet and this tablet to the same local network over Wi-Fi.
            Use the printer&apos;s IP and its RAW/ESC-POS TCP port (usually 9100). Guest Wi-Fi or client isolation can block access;
            a USB-only printer needs a router or print server that shares it over the network.
          </p>
          {printerStatus && (
            <p
              className="text-xs mt-3"
              role="status"
              style={{
                color: printerStatus === 'connected'
                  ? posTheme.successText
                  : printerStatus === 'offline' || printerStatus === 'error'
                    ? posTheme.dangerText
                    : posTheme.textSecondary,
              }}
            >
              {printerStatus === 'checking' ? 'Checking printer connection…' : printerStatusMessage}
            </p>
          )}
          <div className="flex flex-wrap gap-3 mt-5">
            <button
              type="button"
              onClick={handleSavePrinterConfig}
              disabled={printerLoading || printerSaving}
              className="pos-btn-gold px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50"
            >
              {printerSaving ? 'Saving…' : 'Save printer settings'}
            </button>
            <button
              type="button"
              onClick={handleCheckPrinter}
              disabled={printerLoading || printerSaving || printerChecking || !printerConfig.host.trim()}
              className="pos-btn-ghost px-4 py-2.5 rounded-xl text-sm disabled:opacity-50"
            >
              {printerChecking ? 'Checking…' : 'Test connection'}
            </button>
            <button
              type="button"
              onClick={handleTestPrint}
              disabled={printerLoading || printerSaving || printerTesting || !printerConfig.host.trim()}
              className="pos-btn-ghost px-4 py-2.5 rounded-xl text-sm disabled:opacity-50"
            >
              {printerTesting ? 'Printing…' : 'Print test receipt'}
            </button>
          </div>
        </section>

        <section className="admin-glass-panel rounded-2xl p-5">
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="flex items-center gap-3">
              <span className="text-2xl" aria-hidden="true">☁️</span>
              <div>
                <h2 className="font-head font-bold text-base text-white">Online database &amp; sync</h2>
                <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>Planned Neon connection</p>
              </div>
            </div>
            <ComingSoonBadge />
          </div>
          <p className="text-sm leading-relaxed" style={{ color: posTheme.textSecondary }}>
            This installation continues to use its local database. Cloud credentials, connection status, and
            cross-device syncing are not configured here, and these preview controls do not upload data.
          </p>
          <div className="flex flex-wrap gap-3 mt-5">
            <button type="button" disabled className="pos-btn-gold px-4 py-2.5 rounded-xl text-sm font-bold opacity-50 cursor-not-allowed">
              Connect database
            </button>
            <button type="button" disabled className="pos-btn-ghost px-4 py-2.5 rounded-xl text-sm opacity-50 cursor-not-allowed">
              Sync now
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
