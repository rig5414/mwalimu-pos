import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { ADMIN_CHART, adminTooltipStyle } from '../../lib/adminCharts'
import { posTheme } from '../../styles/posTheme'

const money = (value) => `KSH. ${Math.round(Number(value) || 0).toLocaleString()}`
const number = (value) => (Number(value) || 0).toLocaleString()
const MIX_COLORS = [posTheme.gold, ADMIN_CHART.cyan, '#34d399', '#a78bfa', '#f472b6', '#64748b']

function Product3DBar({ x, y, width, height, payload, selectedProductName, onSelect }) {
  const isSelected = payload?.product_name === selectedProductName
  const front = isSelected ? posTheme.gold : ADMIN_CHART.cyan
  const top = isSelected ? posTheme.goldLight : '#7dd3fc'
  const side = isSelected ? '#9a650f' : '#0e7490'
  const depth = 6
  const barWidth = Math.max(0, width)

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={`Select ${payload?.product_name || 'product'}`}
      onClick={() => onSelect(payload?.product_name)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') onSelect(payload?.product_name)
      }}
      style={{ cursor: 'pointer', outline: 'none' }}
    >
      <polygon
        points={`${x},${y} ${x + depth},${y - depth} ${x + barWidth + depth},${y - depth} ${x + barWidth},${y}`}
        fill={top}
      />
      <polygon
        points={`${x + barWidth},${y} ${x + barWidth + depth},${y - depth} ${x + barWidth + depth},${y + height - depth} ${x + barWidth},${y + height}`}
        fill={side}
      />
      <rect x={x} y={y} width={barWidth} height={height} rx={3} fill={front} />
    </g>
  )
}

export default function TopProductsModal({ products = [], periodLabel, onClose }) {
  const [metric, setMetric] = useState('revenue')
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState('revenue')
  const [selectedProductName, setSelectedProductName] = useState('')

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const allProducts = useMemo(
    () => products.map((product) => ({
      ...product,
      product_name: String(product.product_name || 'Unnamed product'),
      qty: Number(product.qty) || 0,
      revenue: Number(product.revenue) || 0,
    })),
    [products]
  )
  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase()
    return allProducts
      .filter((product) => !query || product.product_name.toLowerCase().includes(query))
      .sort((a, b) => sortBy === 'name'
        ? a.product_name.localeCompare(b.product_name)
        : b[sortBy] - a[sortBy])
  }, [allProducts, search, sortBy])
  const chartProducts = useMemo(
    () => [...filteredProducts].sort((a, b) => b[metric] - a[metric]),
    [filteredProducts, metric]
  )
  const mixData = useMemo(() => {
    const leadingProducts = chartProducts.slice(0, 5).map((product, index) => ({
      name: product.product_name,
      value: product[metric],
      color: MIX_COLORS[index],
    }))
    const otherValue = chartProducts.slice(5).reduce((total, product) => total + product[metric], 0)
    if (otherValue > 0) leadingProducts.push({ name: 'Other products', value: otherValue, color: MIX_COLORS[5] })
    return leadingProducts
  }, [chartProducts, metric])
  const mixTotal = mixData.reduce((total, item) => total + item.value, 0)
  const selectedProduct =
    filteredProducts.find((product) => product.product_name === selectedProductName) || filteredProducts[0] || null
  const totalRevenue = allProducts.reduce((total, product) => total + product.revenue, 0)
  const totalUnits = allProducts.reduce((total, product) => total + product.qty, 0)
  const chartHeight = Math.max(220, chartProducts.length * 30)

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 pos-overlay"
      role="presentation"
      onClick={onClose}
    >
      <section
        className="pos-glass-modal rounded-2xl w-full max-w-5xl max-h-[84vh] overflow-hidden flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-labelledby="top-products-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header
          className="px-5 py-4 flex items-start justify-between gap-4 flex-shrink-0"
          style={{ borderBottom: `1px solid ${posTheme.panelBorder}` }}
        >
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: posTheme.gold }}>
              Product performance
            </p>
            <h2 id="top-products-modal-title" className="font-head font-bold text-xl text-white mt-1">
              Products sold comparison
            </h2>
            <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
              {periodLabel} · Compare every product sold in this period
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product comparison"
            className="pos-btn-ghost w-10 h-10 rounded-lg text-lg flex-shrink-0"
          >
            ×
          </button>
        </header>

        <div className="p-4 overflow-y-auto pos-dark-scroll min-h-0">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
            {[
              { label: 'Products sold', value: number(allProducts.length), color: posTheme.gold },
              { label: 'Units sold', value: number(totalUnits), color: ADMIN_CHART.cyan },
              { label: 'Sales revenue', value: money(totalRevenue), color: posTheme.successText },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl p-3"
                style={{ background: 'rgba(255,255,255,0.05)', border: `1px solid ${posTheme.panelBorder}` }}
              >
                <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: posTheme.textMuted }}>
                  {item.label}
                </p>
                <p className="font-head font-bold text-lg mt-1 truncate" style={{ color: item.color }}>{item.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,0.9fr)] gap-4">
            <section
              className="rounded-xl p-4 min-w-0"
              style={{ background: 'rgba(255,255,255,0.04)', border: `1px solid ${posTheme.panelBorder}` }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="font-head font-bold text-sm text-white">Sales comparison</h3>
                  <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>Select a bar or product to inspect it</p>
                </div>
                <div className="flex rounded-lg p-1 gap-1" style={{ background: 'rgba(0,0,0,0.18)' }} role="group" aria-label="Chart metric">
                  {[
                    { id: 'revenue', label: 'Revenue' },
                    { id: 'qty', label: 'Units' },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={metric === item.id}
                      onClick={() => setMetric(item.id)}
                      className="px-3 py-1.5 rounded-md text-xs font-semibold"
                      style={{
                        color: metric === item.id ? posTheme.goldDark : posTheme.textSecondary,
                        background: metric === item.id ? posTheme.gold : 'transparent',
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {chartProducts.length === 0 ? (
                <p className="text-sm text-center py-16" style={{ color: posTheme.textMuted }}>
                  {allProducts.length ? 'No products match your search.' : 'No products were sold in this period.'}
                </p>
              ) : (
                <div className="max-h-[360px] overflow-y-auto pos-dark-scroll pr-2">
                  <div style={{ height: chartHeight }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={chartProducts}
                        layout="vertical"
                        margin={{ top: 10, right: 16, bottom: 4, left: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke={ADMIN_CHART.grid} horizontal={false} />
                        <XAxis
                          type="number"
                          tick={{ fontSize: 10, fill: ADMIN_CHART.axis }}
                          tickFormatter={metric === 'revenue' ? (value) => `${shortMetric(value)}` : number}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          type="category"
                          dataKey="product_name"
                          width={132}
                          interval={0}
                          tick={{ fontSize: 10, fill: ADMIN_CHART.axis }}
                          tickFormatter={(value) => value.length > 19 ? `${value.slice(0, 18)}…` : value}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          {...adminTooltipStyle}
                          formatter={(value) => [
                            metric === 'revenue' ? money(value) : `${number(value)} units`,
                            metric === 'revenue' ? 'Sales revenue' : 'Units sold',
                          ]}
                        />
                        <Bar
                          dataKey={metric}
                          isAnimationActive
                          shape={
                            <Product3DBar
                              selectedProductName={selectedProduct?.product_name}
                              onSelect={setSelectedProductName}
                            />
                          }
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {chartProducts.length > 0 && (
                <section
                  className="mt-4 rounded-xl p-3"
                  style={{ background: 'rgba(255,255,255,0.035)', border: `1px solid ${posTheme.panelBorder}` }}
                >
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <div>
                      <h3 className="font-head font-bold text-sm text-white">Product contribution mix</h3>
                      <p className="text-[10px] mt-0.5" style={{ color: posTheme.textMuted }}>
                        {metric === 'revenue' ? 'Share of sales revenue' : 'Share of units sold'}
                      </p>
                    </div>
                    {chartProducts.length > 5 && (
                      <span className="text-[10px] whitespace-nowrap" style={{ color: posTheme.textMuted }}>
                        Top 5 + other
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-[minmax(7rem,0.75fr)_minmax(0,1fr)] items-center gap-3">
                    <div className="h-[150px] min-w-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={mixData}
                            dataKey="value"
                            nameKey="name"
                            innerRadius="56%"
                            outerRadius="82%"
                            paddingAngle={3}
                            stroke="rgba(15,40,69,0.8)"
                            strokeWidth={2}
                          >
                            {mixData.map((item) => <Cell key={item.name} fill={item.color} />)}
                          </Pie>
                          <Tooltip
                            {...adminTooltipStyle}
                            formatter={(value) => [
                              metric === 'revenue' ? money(value) : `${number(value)} units`,
                              metric === 'revenue' ? 'Sales revenue' : 'Units sold',
                            ]}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="space-y-2 min-w-0">
                      {mixData.map((item) => (
                        <div key={item.name} className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="w-2 h-2 rounded-sm flex-shrink-0" style={{ background: item.color }} />
                            <span className="truncate text-white" title={item.name}>{item.name}</span>
                          </span>
                          <span className="whitespace-nowrap" style={{ color: posTheme.textSecondary }}>
                            {mixTotal ? `${((item.value / mixTotal) * 100).toFixed(1)}%` : '0%'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              )}
            </section>

            <section
              className="rounded-xl p-4 min-w-0"
              style={{ background: 'rgba(255,255,255,0.04)', border: `1px solid ${posTheme.panelBorder}` }}
            >
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <h3 className="font-head font-bold text-sm text-white">Product list</h3>
                  <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
                    {filteredProducts.length} of {allProducts.length} products
                  </p>
                </div>
                <select
                  value={sortBy}
                  onChange={(event) => setSortBy(event.target.value)}
                  aria-label="Sort products"
                  className="pos-glass-select rounded-lg px-2 py-1.5 text-xs"
                  style={{ colorScheme: 'dark', width: '150px' }}
                >
                  <option value="revenue">Revenue: high to low</option>
                  <option value="qty">Units: high to low</option>
                  <option value="name">Name: A to Z</option>
                </select>
              </div>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search products..."
                aria-label="Search sold products"
                className="pos-glass-input min-h-[38px] px-3 py-2 text-sm rounded-lg w-full mb-3"
              />
              {selectedProduct && (
                <div
                  className="rounded-lg p-3 mb-3"
                  style={{ background: posTheme.goldBg, border: `1px solid ${posTheme.goldBorder}` }}
                >
                  <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: posTheme.textMuted }}>
                    Selected product
                  </p>
                  <p className="text-sm font-bold text-white mt-1 truncate">{selectedProduct.product_name}</p>
                  <div className="flex items-center justify-between gap-3 mt-2 text-xs">
                    <span style={{ color: posTheme.textSecondary }}>{number(selectedProduct.qty)} units sold</span>
                    <span className="font-bold" style={{ color: posTheme.gold }}>
                      {totalRevenue > 0 ? `${((selectedProduct.revenue / totalRevenue) * 100).toFixed(1)}% of revenue` : '—'}
                    </span>
                  </div>
                </div>
              )}
              <div className="max-h-[260px] overflow-y-auto pos-dark-scroll pr-1 space-y-1">
                {filteredProducts.map((product, index) => {
                  const selected = product.product_name === selectedProduct?.product_name
                  return (
                    <button
                      key={`${product.product_name}-${index}`}
                      type="button"
                      onClick={() => setSelectedProductName(product.product_name)}
                      aria-pressed={selected}
                      className="w-full text-left rounded-lg px-3 py-2.5 transition-colors"
                      style={{
                        background: selected ? posTheme.goldBg : 'rgba(255,255,255,0.035)',
                        border: `1px solid ${selected ? posTheme.goldBorder : 'transparent'}`,
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-white min-w-0 truncate">
                          <span className="mr-2 tabular-nums" style={{ color: posTheme.textMuted }}>{index + 1}.</span>
                          {product.product_name}
                        </span>
                        <span className="text-xs font-bold whitespace-nowrap" style={{ color: posTheme.gold }}>
                          {money(product.revenue)}
                        </span>
                      </div>
                      <p className="text-[10px] mt-1 pl-5" style={{ color: posTheme.textMuted }}>
                        {number(product.qty)} units sold
                      </p>
                    </button>
                  )
                })}
              </div>
            </section>
          </div>
        </div>
      </section>
    </div>
  )
}

function shortMetric(value) {
  const amount = Number(value) || 0
  return Math.abs(amount) >= 1000 ? `${Math.round(amount / 1000)}k` : number(amount)
}
