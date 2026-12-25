import { useState } from 'react'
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

export default function ConfigurationPage() {
  const [profile, setProfile] = useState(() => getBusinessProfile())
  const toast = useToast()

  function updateField(field, value) {
    setProfile((current) => ({ ...current, [field]: value }))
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
        subtitle="Manage business details used on receipts and review planned device and sync settings."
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
                <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>Thermal and receipt printer controls</p>
              </div>
            </div>
            <ComingSoonBadge />
          </div>
          <p className="text-sm leading-relaxed" style={{ color: posTheme.textSecondary }}>
            Printer selection, connection details, paper width, and test-print controls will be configurable here.
            Existing environment-based thermal printing remains unchanged for now.
          </p>
          <div className="flex flex-wrap gap-3 mt-5">
            <button type="button" disabled className="pos-btn-gold px-4 py-2.5 rounded-xl text-sm font-bold opacity-50 cursor-not-allowed">
              Configure printer
            </button>
            <button type="button" disabled className="pos-btn-ghost px-4 py-2.5 rounded-xl text-sm opacity-50 cursor-not-allowed">
              Test print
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
