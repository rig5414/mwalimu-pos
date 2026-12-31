import { formatShopDateTime } from '../../lib/dateTime'
import { getBusinessProfile } from '../../lib/businessProfile'

const METHOD_LABELS = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card' }

/**
 * Thermal-style receipt body for preview / print CSS.
 * `sale` can be post-checkout object or DB row from sales:getById.
 */
export default function ReceiptPreview({
  sale,
  className = '',
  monochrome = false,
  businessProfile = getBusinessProfile(),
}) {
  const receiptNo = sale?.receipt_no || sale?.receiptNo || '—'
  const when = formatShopDateTime(sale?.created_at)
  const client = sale?.client_name || sale?.customerName || 'Walk-in'
  const method = sale?.payment_method || sale?.method || 'cash'

  const rawItems = sale?.items || []
  const items = rawItems.map((i) => ({
    title: i.product_name || i.productName || i.name || 'Item',
    color: i.color || '',
    size: i.size || '',
    qty: Number(i.quantity ?? i.qty ?? 1),
    unit: Number(i.unit_price ?? i.price ?? 0),
    line: Number(i.total_price ?? (Number(i.unit_price ?? i.price ?? 0) * Number(i.quantity ?? i.qty ?? 1))),
    listUnit: i.list_unit_price_at_sale ?? i.listPrice ?? null,
  }))
  const linesTotal = items.reduce((s, i) => s + i.line, 0)
  const hasPricingSnapshots = items.some((item) => item.listUnit != null)
  const discountTotal = Number(sale?.discount_total ?? items.reduce(
    (sum, item) => sum + (item.listUnit == null ? 0 : Math.max(0, (Number(item.listUnit) - item.unit) * item.qty)),
    0
  ))
  const tax = Number(sale?.tax ?? 0)
  const subtotal = sale?.subtotal != null ? Number(sale.subtotal) : linesTotal - tax
  const total = Number(sale?.total ?? linesTotal)

  return (
    <div
      className={`receipt-paper bg-white text-black rounded-lg border shadow-sm px-6 py-6 max-w-sm mx-auto font-mono text-xs leading-relaxed ${className}`}
      style={{ borderColor: monochrome ? '#00000022' : undefined }}
    >
      <div className="text-center border-b-2 border-dashed pb-4 mb-4" style={{ borderColor: monochrome ? '#00000033' : undefined }}>
        <h2 className={`font-head font-extrabold text-lg tracking-tight ${monochrome ? 'text-black' : 'text-primary'}`}>
          {businessProfile.businessName}
        </h2>
        {businessProfile.tagline && (
          <p className={`text-[11px] mt-1 ${monochrome ? 'text-black' : 'text-gray-500'}`}>{businessProfile.tagline}</p>
        )}
        {businessProfile.phone && (
          <p className={`text-[10px] ${monochrome ? 'text-black' : 'text-gray-400'}`}>Tel: {businessProfile.phone}</p>
        )}
        {businessProfile.address && (
          <p className={`text-[10px] ${monochrome ? 'text-black' : 'text-gray-400'}`}>{businessProfile.address}</p>
        )}
        <p className={`text-[10px] mt-2 font-bold ${monochrome ? 'text-black' : 'text-gray-500'}`}>TAX INVOICE</p>
        <p className={`text-[10px] mt-1 ${monochrome ? 'text-black' : 'text-gray-400'}`}>{when}</p>
        <p className="text-[11px] font-bold mt-1">{receiptNo}</p>
      </div>

      <table className="w-full text-[11px] mb-3">
        <thead>
          <tr className="border-b uppercase" style={{ borderColor: monochrome ? '#00000022' : undefined, color: monochrome ? '#000' : undefined }}>
            <th className="text-left pb-2 font-semibold">Item</th>
            <th className="text-center pb-2 font-semibold w-8">Qty</th>
            <th className="text-right pb-2 font-semibold">Total</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, idx) => (
            <tr key={idx} className="border-b align-top" style={{ borderColor: monochrome ? '#00000012' : undefined }}>
              <td className="py-2 pr-2">
                <p className="font-bold text-black">{item.title}</p>
                {(item.color || item.size) && (
                  <p className={`text-[10px] ${monochrome ? 'text-black' : 'text-gray-400'}`}>
                    {item.color}
                    {item.color && item.size ? ' · ' : ''}
                    {item.size ? `Size ${item.size}` : ''}
                  </p>
                )}
                {/*<p className={`text-[10px] ${monochrome ? 'text-black' : 'text-gray-400'}`}>
                  {item.listUnit != null ? 'Agreed' : 'Recorded'} @ KSH. {item.unit.toLocaleString()}
                </p>
                {item.listUnit != null && Number(item.listUnit) > item.unit && (
                  <p className={`text-[10px] ${monochrome ? 'text-black' : 'text-gray-400'}`}>
                    List @ KSH. {Number(item.listUnit).toLocaleString()}
                  </p>
                )} */}
              </td>
              <td className="py-2 text-center font-bold">{item.qty}</td>
              <td className="py-2 text-right font-bold">KSH. {item.line.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="border-t-2 border-dashed pt-3 space-y-1 text-[11px]" style={{ borderColor: monochrome ? '#00000033' : undefined }}>
        <div className="flex justify-between">
          <span className={monochrome ? 'text-black' : 'text-gray-500'}>Customer</span>
          <span className="font-medium">{client}</span>
        </div>
        <div className="flex justify-between">
          <span className={monochrome ? 'text-black' : 'text-gray-500'}>Payment</span>
          <span className="font-medium">{METHOD_LABELS[method] || method}</span>
        </div>
        <div className="flex justify-between">
          <span className={monochrome ? 'text-black' : 'text-gray-500'}>Subtotal</span>
          <span>KSH. {Math.max(0, subtotal).toLocaleString()}</span>
        </div>
        {/* {hasPricingSnapshots && discountTotal > 0 && (
          <div className="flex justify-between">
            <span className={monochrome ? 'text-black' : 'text-gray-500'}>Negotiated discount</span>
            <span>− KSH. {discountTotal.toLocaleString()}</span>
          </div>
        )} */}
        <div className="flex justify-between">
          <span className={monochrome ? 'text-black' : 'text-gray-500'}>Tax</span>
          <span>KSH. {tax.toLocaleString()}</span>
        </div>
        <div className="flex justify-between items-baseline pt-2 border-t" style={{ borderColor: monochrome ? '#00000022' : undefined }}>
          <span className="font-bold">TOTAL</span>
          <span className={`font-head font-extrabold text-base ${monochrome ? 'text-black' : 'text-primary'}`}>KSH. {total.toLocaleString()}</span>
        </div>
      </div>

      <div className={`text-center mt-4 pt-3 border-t-2 border-dashed text-[10px] ${monochrome ? 'text-black' : 'text-gray-500'}`} style={{ borderColor: monochrome ? '#00000033' : undefined }}>
        {businessProfile.thankYou && (
          <p className={`font-semibold ${monochrome ? 'text-black' : 'text-gray-600'}`}>{businessProfile.thankYou}</p>
        )}
        {businessProfile.exchangePolicy && <p className="mt-1">{businessProfile.exchangePolicy}</p>}
      </div>
    </div>
  )
}
