import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import AdminPageHeader from '../../components/admin/AdminPageHeader'
import AdminStatCard from '../../components/admin/AdminStatCard'
import TopProductsModal from '../../components/admin/TopProductsModal'
import { ADMIN_CHART, adminTooltipStyle } from '../../lib/adminCharts'
import { formatShopDateTime, shopHourLabel, shiftShopDate, shopToday } from '../../lib/dateTime'
import { posTheme } from '../../styles/posTheme'

const PERIODS = [
  { id: 'today', label: 'Today', days: 1 },
  { id: '7d', label: 'Last 7 days', days: 7 },
  { id: '30d', label: 'Last 30 days', days: 30 },
]
const FORECAST_LOOKBACK_DAYS = 56
const FORECAST_DAYS = 7
const MIN_FORECAST_ACTIVE_DAYS = 14
const MIN_FORECAST_TRANSACTIONS = 20

const money = (value) => `KSH. ${Math.round(Number(value) || 0).toLocaleString()}`
const shortMoney = (value) => {
  const amount = Number(value) || 0
  return Math.abs(amount) >= 1000 ? `${Math.round(amount / 1000)}k` : Math.round(amount).toLocaleString()
}

function getPeriodDates(periodId) {
  const period = PERIODS.find((item) => item.id === periodId) || PERIODS[2]
  const to = shopToday()
  const from = shiftShopDate(to, 1 - period.days)
  const previousTo = shiftShopDate(from, -1)

  return {
    ...period,
    from,
    to,
    previousFrom: shiftShopDate(from, -period.days),
    previousTo,
  }
}

function periodChange(current, previous) {
  if (current == null || previous == null) return 'Previous period comparison unavailable'
  if (previous === 0) return current === 0 ? 'No sales in either period' : 'New sales vs previous period'
  const change = ((current - previous) / Math.abs(previous)) * 100
  return `${change > 0 ? '+' : ''}${change.toFixed(1)}% vs previous period`
}

function dayLabel(day) {
  return `${day.slice(5, 7)}/${day.slice(8, 10)}`
}

function weekdayLabel(day) {
  return new Intl.DateTimeFormat('en-KE', {
    timeZone: 'UTC',
    weekday: 'short',
  }).format(new Date(`${day}T12:00:00Z`))
}

function buildHourlyData(sales) {
  if (!Array.isArray(sales)) return []

  const hourly = new Map()
  sales
    .filter((sale) => sale.status === 'completed')
    .forEach((sale) => {
      const hour = shopHourLabel(sale.created_at)
      hourly.set(hour, (hourly.get(hour) || 0) + (Number(sale.total) || 0))
    })

  if (hourly.size === 0) return []

  const observedHours = [...hourly.keys()].map((hour) => Number(hour.slice(0, 2)))
  const firstHour = Math.min(...observedHours)
  const lastHour = Math.max(...observedHours)

  return Array.from({ length: lastHour - firstHour + 1 }, (_, index) => {
    const hour = `${String(firstHour + index).padStart(2, '0')}:00`
    return { label: hour, revenue: hourly.get(hour) || 0 }
  })
}

function buildForecast(report, historyFrom, nextWeekFrom) {
  if (!Array.isArray(report?.byDay)) return null

  const salesByDay = new Map(report.byDay.map((row) => [
    row.day,
    {
      revenue: Number(row.revenue) || 0,
      transactions: Number(row.transactions) || 0,
    },
  ]))
  const firstSaleDay = report.byDay.reduce(
    (first, row) => (!first || row.day < first ? row.day : first),
    ''
  )
  const history = Array.from({ length: FORECAST_LOOKBACK_DAYS }, (_, index) => {
    const day = shiftShopDate(historyFrom, index)
    const sales = salesByDay.get(day) || { revenue: 0, transactions: 0 }
    return { day, ...sales }
  }).filter((day) => firstSaleDay && day.day >= firstSaleDay)
  const weekdayTotals = Array.from({ length: 7 }, () => ({ revenue: 0, samples: 0 }))

  history.forEach((day) => {
    const weekday = new Date(`${day.day}T12:00:00Z`).getUTCDay()
    weekdayTotals[weekday].revenue += day.revenue
    weekdayTotals[weekday].samples += 1
  })

  const daysWithSales = history.filter((day) => day.transactions > 0 || day.revenue > 0).length
  const transactions = history.reduce((total, day) => total + day.transactions, 0)
  const forecastDays = Array.from({ length: FORECAST_DAYS }, (_, index) => {
    const day = shiftShopDate(nextWeekFrom, index)
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
    const baseline = weekdayTotals[weekday]
    return {
      label: `${weekdayLabel(day)} ${day.slice(8, 10)}`,
      revenue: baseline.samples ? baseline.revenue / baseline.samples : 0,
    }
  })

  return {
    calendarDays: history.length,
    activeDays: daysWithSales,
    transactions,
    forecastDays,
    forecastRevenue: forecastDays.reduce((total, day) => total + day.revenue, 0),
    recentWeekRevenue: history.slice(-FORECAST_DAYS).reduce((total, day) => total + day.revenue, 0),
    ready: daysWithSales >= MIN_FORECAST_ACTIVE_DAYS && transactions >= MIN_FORECAST_TRANSACTIONS,
  }
}

function forecastChange(forecast, recentWeek) {
  if (recentWeek === 0) return forecast === 0 ? 'No sales in either period' : 'Above zero recent-week sales'
  const change = ((forecast - recentWeek) / Math.abs(recentWeek)) * 100
  return `${change > 0 ? '+' : ''}${change.toFixed(1)}% vs last 7 completed days`
}

export default function DashboardPage() {
  const [view, setView] = useState('executive')
  const [periodId, setPeriodId] = useState('30d')
  const [dashboard, setDashboard] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showProductInsights, setShowProductInsights] = useState(false)
  const period = useMemo(() => getPeriodDates(periodId), [periodId])

  useEffect(() => {
    let cancelled = false

    async function loadDashboard() {
      if (!window.api) {
        setDashboard(null)
        setError('Dashboard data is unavailable because the application API is not connected.')
        setLoading(false)
        return
      }

      setDashboard(null)
      setError('')
      setLoading(true)

      try {
        const historyTo = shiftShopDate(period.to, -1)
        const historyFrom = shiftShopDate(historyTo, -(FORECAST_LOOKBACK_DAYS - 1))
        const today = shopToday()
        const [current, previous, inventory, lowStock, sales, todaySales, forecast] = await Promise.all([
          window.api.reports.manager({ from: period.from, to: period.to }),
          window.api.reports.manager({ from: period.previousFrom, to: period.previousTo }),
          window.api.reports.inventorySummary(),
          window.api.stock.getLowStock(),
          window.api.sales.getAll({ from: period.from, to: period.to }),
          window.api.sales.getAll({ from: today, to: today }),
          window.api.reports.manager({
            from: historyFrom,
            to: historyTo,
            pricingVerifiedOnly: true,
          }),
        ])

        if (cancelled) return

        const responses = [
          ['Current sales analysis', current],
          ['Previous-period sales analysis', previous],
          ['Inventory summary', inventory],
          ['Low-stock items', lowStock],
          ['Recent sales', sales],
          ["Today's hourly sales", todaySales],
          ['Forecast history', forecast],
        ]
        const failures = responses
          .filter(([, response]) => !response?.ok)
          .map(([label, response]) => `${label}: ${response?.error || 'Could not load data'}`)

        setDashboard({
          report: current?.ok ? current.data : null,
          previousReport: previous?.ok ? previous.data : null,
          inventory: inventory?.ok ? inventory.data : null,
          lowStock: lowStock?.ok ? lowStock.data : null,
          sales: sales?.ok ? sales.data : null,
          todaySales: todaySales?.ok ? todaySales.data : null,
          forecastReport: forecast?.ok ? forecast.data : null,
        })
        setError(failures.join(' · '))
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load dashboard data.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadDashboard()
    return () => {
      cancelled = true
    }
  }, [period.from, period.to, period.previousFrom, period.previousTo])

  const report = dashboard?.report
  const totals = report?.totals
  const previousTotals = dashboard?.previousReport?.totals

  const trendData = useMemo(() => {
    if (!report) return []

    if (period.days === 1) {
      const hourly = new Map()
      ;(dashboard?.sales || [])
        .filter((sale) => sale.status === 'completed')
        .forEach((sale) => {
          const hour = shopHourLabel(sale.created_at)
          hourly.set(hour, (hourly.get(hour) || 0) + (Number(sale.total) || 0))
        })
      return [...hourly.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([hour, revenue]) => ({ label: hour, revenue }))
    }

    const salesByDay = new Map((report.byDay || []).map((row) => [row.day, Number(row.revenue) || 0]))
    return Array.from({ length: period.days }, (_, index) => {
      const day = shiftShopDate(period.from, index)
      return { label: dayLabel(day), revenue: salesByDay.get(day) || 0 }
    })
  }, [dashboard, period, report])
  const hourlyData = useMemo(() => buildHourlyData(dashboard?.todaySales), [dashboard?.todaySales])
  const forecast = useMemo(() => {
    const historyTo = shiftShopDate(period.to, -1)
    const historyFrom = shiftShopDate(historyTo, -(FORECAST_LOOKBACK_DAYS - 1))
    return buildForecast(dashboard?.forecastReport, historyFrom, shiftShopDate(period.to, 1))
  }, [dashboard?.forecastReport, period.to])

  const categoryData = (report?.byCategory || []).slice(0, 8).map((row, index) => ({
    name: row.category?.length > 14 ? `${row.category.slice(0, 12)}…` : row.category || 'Other',
    fullName: row.category || 'Other',
    revenue: Number(row.revenue) || 0,
    fill: index % 2 === 0 ? ADMIN_CHART.gold : ADMIN_CHART.cyan,
  }))
  const allProducts = report?.topProducts || []
  const products = allProducts.slice(0, 4)
  const paymentMethods = report?.byMethod || []
  const pricing = report?.pricing
  const periodLabel = period.days === 1
    ? `Today · ${period.to}`
    : `${period.from} – ${period.to}`
  const salesAvailable = Array.isArray(dashboard?.sales)

  return (
    <div className="admin-page pos-dark-scroll">
      <AdminPageHeader
        eyebrow={view === 'executive' ? 'Business Performance' : 'Operations Overview'}
        title={view === 'executive' ? 'Executive Dashboard' : 'Manager Dashboard'}
        subtitle={`${periodLabel} · Compared with the previous ${period.days} day${period.days === 1 ? '' : 's'}`}
        actions={
          <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto sm:flex-nowrap">
            <select
              aria-label="Dashboard date range"
              value={periodId}
              onChange={(event) => setPeriodId(event.target.value)}
              className="pos-glass-select min-h-[44px] text-sm"
              style={{ colorScheme: 'dark', width: '180px', maxWidth: '100%' }}
            >
              {PERIODS.map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
            <div className="admin-view-toggle ml-auto shrink-0" role="group" aria-label="Dashboard view">
              <button
                type="button"
                aria-pressed={view === 'executive'}
                className={view === 'executive' ? 'active' : ''}
                onClick={() => setView('executive')}
              >
                Executive
              </button>
              <button
                type="button"
                aria-pressed={view === 'manager'}
                className={view === 'manager' ? 'active' : ''}
                onClick={() => setView('manager')}
              >
                Manager
              </button>
            </div>
          </div>
        }
      />

      {error && (
        <div
          role="alert"
          className="admin-glass-panel px-4 py-3 mb-5 text-sm"
          style={{ color: posTheme.dangerText, borderColor: posTheme.dangerBorder }}
        >
          {error}
        </div>
      )}
      {loading && (
        <p className="text-sm mb-4" style={{ color: posTheme.textMuted }} aria-live="polite">
          Loading sales and inventory analysis…
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        {view === 'executive' ? (
          <>
            <AdminStatCard
              label="Sales Revenue"
              value={totals ? totals.revenue : '—'}
              format="money"
              sub={periodChange(totals?.revenue, previousTotals?.revenue)}
              icon="💰"
              accent="gold"
              animate={Boolean(totals)}
            />
            <AdminStatCard
              label="Transactions"
              value={totals ? totals.transactions : '—'}
              sub={periodChange(totals?.transactions, previousTotals?.transactions)}
              icon="🧾"
              accent="cyan"
              animate={Boolean(totals)}
            />
            <AdminStatCard
              label="Average Sale"
              value={totals ? totals.avg_sale : '—'}
              format="money"
              sub="Completed transactions"
              icon="📊"
              accent="green"
              animate={Boolean(totals)}
            />
            <AdminStatCard
              label="Inventory at Cost"
              value={dashboard?.inventory ? dashboard.inventory.inventory_value : '—'}
              format="compact"
              sub={dashboard?.inventory
                ? `${Number(dashboard.inventory.units || 0).toLocaleString()} units on hand`
                : 'Current stock value'}
              icon="📦"
              accent="cyan"
              animate={Boolean(dashboard?.inventory)}
            />
          </>
        ) : (
          <>
            <AdminStatCard
              label="Sales Revenue"
              value={totals ? totals.revenue : '—'}
              format="money"
              sub={periodChange(totals?.revenue, previousTotals?.revenue)}
              icon="💰"
              accent="gold"
              animate={Boolean(totals)}
            />
            <AdminStatCard
              label="Items Sold"
              value={totals ? totals.items_sold : '—'}
              sub="Units across completed sales"
              icon="📈"
              accent="green"
              animate={Boolean(totals)}
            />
            <AdminStatCard
              label="Low Stock Variants"
              value={dashboard?.lowStock ? dashboard.lowStock.length : '—'}
              sub="Review and restock"
              icon="⚠️"
              accent="red"
              animate={Array.isArray(dashboard?.lowStock)}
              to="/admin/stock"
            />
            <AdminStatCard
              label="Voided Sales"
              value={totals ? totals.voided : '—'}
              sub="During selected period"
              icon="↩️"
              accent="cyan"
              animate={Boolean(totals)}
              to="/admin/sales"
            />
          </>
        )}
      </div>

      <section className="admin-glass-panel p-5 mb-6">
        <div className="mb-4">
          <h2 className="font-head font-bold text-base text-white">Negotiated Pricing &amp; Gross Profit</h2>
          <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
            Calculated only from pricing and cost snapshots recorded on completed sales.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.05)' }}>
            <p className="text-xs font-bold uppercase tracking-wide" style={{ color: posTheme.textMuted }}>
              Negotiated discounts
            </p>
            <p className="font-head font-extrabold text-xl mt-2" style={{ color: posTheme.gold }}>
              {pricing?.price_known_units ? money(pricing.discount_total) : '—'}
            </p>
            <p className="text-xs mt-2" style={{ color: posTheme.textSecondary }}>
              {pricing
                ? `${Number(pricing.price_known_units).toLocaleString()} of ${Number(pricing.total_units).toLocaleString()} units have a saved asking price.`
                : 'Pricing data is unavailable.'}
            </p>
          </div>
          <div className="rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.05)' }}>
            <p className="text-xs font-bold uppercase tracking-wide" style={{ color: posTheme.textMuted }}>
              Gross profit on known costs
            </p>
            <p className="font-head font-extrabold text-xl mt-2" style={{ color: posTheme.successText }}>
              {pricing?.cost_known_units ? money(pricing.known_gross_profit) : '—'}
            </p>
            <p className="text-xs mt-2" style={{ color: posTheme.textSecondary }}>
              {pricing
                ? `${Number(pricing.cost_known_units).toLocaleString()} of ${Number(pricing.total_units).toLocaleString()} units have a saved cost. Legacy unknown costs are excluded.`
                : 'Cost data is unavailable.'}
            </p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mb-6">
        <section className="lg:col-span-2 admin-glass-panel p-5 min-h-[340px] admin-fade-in admin-fade-in-delay-2">
          <h2 className="font-head font-bold text-base text-white mb-1">
            {period.days === 1 ? 'Hourly Revenue Pulse' : 'Revenue Trend'}
          </h2>
          <p className="text-xs mb-4" style={{ color: posTheme.textMuted }}>
            {period.days === 1 ? 'Completed sales by shop-local hour' : 'Daily completed sales in KSH.'}
          </p>
          {trendData.length === 0 ? (
            <p className="text-sm py-16 text-center" style={{ color: posTheme.textMuted }}>
              {period.days === 1 && !salesAvailable
                ? 'Hourly sales detail is unavailable.'
                : report ? 'No sales recorded in this period yet.' : 'Sales analysis is unavailable.'}
            </p>
          ) : (
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dashboardRevenueFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={ADMIN_CHART.gold} stopOpacity={0.45} />
                      <stop offset="100%" stopColor={ADMIN_CHART.gold} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={ADMIN_CHART.grid} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: ADMIN_CHART.axis }}
                    interval={Math.max(0, Math.ceil(trendData.length / 10) - 1)}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: ADMIN_CHART.axis }}
                    tickFormatter={shortMoney}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip {...adminTooltipStyle} formatter={(value) => [money(value), 'Revenue']} />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke={ADMIN_CHART.gold}
                    strokeWidth={2}
                    fill="url(#dashboardRevenueFill)"
                    isAnimationActive
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {view === 'executive' ? (
          <section className="admin-glass-panel p-5 min-h-[340px] admin-fade-in admin-fade-in-delay-3">
            <h2 className="font-head font-bold text-base text-white mb-1">Sales by Category</h2>
            <p className="text-xs mb-4" style={{ color: posTheme.textMuted }}>Revenue mix for this period</p>
            {categoryData.length === 0 ? (
              <p className="text-sm py-16 text-center" style={{ color: posTheme.textMuted }}>
                {report ? 'No category sales in this period.' : 'Sales analysis is unavailable.'}
              </p>
            ) : (
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={categoryData} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={ADMIN_CHART.grid} vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 10, fill: ADMIN_CHART.axis }} interval={0} angle={-18} textAnchor="end" height={52} />
                    <YAxis tick={{ fontSize: 10, fill: ADMIN_CHART.axis }} tickFormatter={shortMoney} axisLine={false} tickLine={false} />
                    <Tooltip
                      {...adminTooltipStyle}
                      formatter={(value) => [money(value), 'Revenue']}
                      labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || ''}
                    />
                    <Bar dataKey="revenue" name="Revenue" radius={[6, 6, 0, 0]}>
                      {categoryData.map((item, index) => (
                        <Cell key={`${item.fullName}-${index}`} fill={item.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>
        ) : (
          <section className="admin-glass-panel p-5 admin-fade-in admin-fade-in-delay-3">
            <h2 className="font-head font-bold text-base text-white mb-1">Payment Mix</h2>
            <p className="text-xs mb-4" style={{ color: posTheme.textMuted }}>Completed sales by payment method</p>
            <div className="space-y-4">
              {paymentMethods.length === 0 ? (
                <p className="text-sm py-10 text-center" style={{ color: posTheme.textMuted }}>
                  {report ? 'No completed sales in this period.' : 'Sales analysis is unavailable.'}
                </p>
              ) : paymentMethods.map((method) => {
                const share = totals?.revenue
                  ? Math.min(100, Math.max(0, (Number(method.revenue) / totals.revenue) * 100))
                  : 0
                return (
                  <div key={method.payment_method}>
                    <div className="flex justify-between gap-3 text-sm mb-1">
                      <span className="text-white capitalize">{method.payment_method}</span>
                      <span style={{ color: posTheme.textSecondary }}>{money(method.revenue)}</span>
                    </div>
                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${share}%`, background: posTheme.gold }} />
                    </div>
                    <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
                      {Number(method.count || 0).toLocaleString()} transactions · {Math.round(share)}%
                    </p>
                  </div>
                )
              })}
              {totals && totals.voided > 0 && (
                <Link to="/admin/sales" className="block rounded-lg px-3 py-2 text-sm" style={{ background: posTheme.dangerBg, color: posTheme.dangerText }}>
                  {totals.voided} voided sale{totals.voided === 1 ? '' : 's'} in this period · Review sales
                </Link>
              )}
            </div>
          </section>
        )}
      </div>

      {view === 'manager' && period.days > 1 && (
        <section className="admin-glass-panel p-5 mb-6 admin-fade-in">
          <div className="mb-4">
            <h2 className="font-head font-bold text-base text-white">Today’s Hourly Revenue Pulse</h2>
            <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
              Actual completed sales by shop-local hour
            </p>
          </div>
          {Array.isArray(dashboard?.todaySales) && hourlyData.length > 0 ? (
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={hourlyData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dashboardHourlyFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={ADMIN_CHART.cyan} stopOpacity={0.4} />
                      <stop offset="100%" stopColor={ADMIN_CHART.cyan} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={ADMIN_CHART.grid} vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: ADMIN_CHART.axis }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: ADMIN_CHART.axis }} tickFormatter={shortMoney} axisLine={false} tickLine={false} />
                  <Tooltip {...adminTooltipStyle} formatter={(value) => [money(value), 'Revenue']} />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke={ADMIN_CHART.cyan}
                    strokeWidth={2}
                    fill="url(#dashboardHourlyFill)"
                    isAnimationActive
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-sm py-10 text-center" style={{ color: posTheme.textMuted }}>
              {Array.isArray(dashboard?.todaySales)
                ? 'No completed sales recorded today yet.'
                : 'Hourly sales data is unavailable.'}
            </p>
          )}
        </section>
      )}

      {view === 'executive' && (
        <section className="admin-glass-panel p-5 mb-6 admin-fade-in">
          <div className="mb-4">
            <h2 className="font-head font-bold text-base text-white">7-Day Sales Outlook</h2>
            <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
              Estimate for {shiftShopDate(period.to, 1)} – {shiftShopDate(period.to, FORECAST_DAYS)}
            </p>
          </div>
          {!dashboard?.forecastReport ? (
            <p className="text-sm py-6" style={{ color: posTheme.textMuted }}>
              {loading ? 'Loading eight weeks of sales history…' : 'Forecast data is unavailable.'}
            </p>
          ) : !forecast?.ready ? (
            <p className="text-sm py-6" style={{ color: posTheme.textMuted }}>
              Not enough recorded sales for a useful estimate yet. Available history covers {forecast?.calendarDays || 0} calendar days with {forecast?.activeDays || 0} sales-active days
              {' '}and {forecast?.transactions || 0} transactions. At least {MIN_FORECAST_ACTIVE_DAYS} active days and {MIN_FORECAST_TRANSACTIONS} transactions are needed.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <div className="rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.05)' }}>
                  <p className="text-xs font-bold uppercase tracking-wide" style={{ color: posTheme.textMuted }}>
                    Estimated sales revenue
                  </p>
                  <p className="font-head font-extrabold text-2xl mt-2" style={{ color: posTheme.gold }}>
                    {money(forecast.forecastRevenue)}
                  </p>
                  <p className="text-xs font-semibold mt-2" style={{ color: posTheme.textSecondary }}>
                    {forecastChange(forecast.forecastRevenue, forecast.recentWeekRevenue)}
                  </p>
                  <p className="text-xs mt-4" style={{ color: posTheme.textMuted }}>
                    Based on {forecast.activeDays} sales-active days and {forecast.transactions} transactions across {forecast.calendarDays} available days (up to eight weeks).
                  </p>
                </div>
                <div className="lg:col-span-2 h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={forecast.forecastDays} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={ADMIN_CHART.grid} vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: ADMIN_CHART.axis }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: ADMIN_CHART.axis }} tickFormatter={shortMoney} axisLine={false} tickLine={false} />
                      <Tooltip {...adminTooltipStyle} formatter={(value) => [money(value), 'Estimated revenue']} />
                      <Bar dataKey="revenue" name="Estimated revenue" fill={ADMIN_CHART.gold} radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <p className="text-xs mt-4" style={{ color: posTheme.textMuted }}>
                Planning estimate: averages recorded revenue for each weekday across up to eight weeks, including zero-sale days after the first recorded sale.
                It does not account for stockouts, school-term seasonality, or upcoming events.
              </p>
            </>
          )}
        </section>
      )}

      {view === 'executive' ? (
        <section className="admin-glass-panel p-5 mb-6 admin-fade-in">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-head font-bold text-base text-white">Top Products</h2>
              <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>Ranked by sales revenue in this period</p>
            </div>
            <button
              type="button"
              onClick={() => setShowProductInsights(true)}
              className="text-sm font-semibold min-h-[44px] inline-flex items-center whitespace-nowrap"
              style={{ color: posTheme.gold }}
            >
              See more →
            </button>
          </div>
          {products.length === 0 ? (
            <p className="text-sm py-8 text-center" style={{ color: posTheme.textMuted }}>
              {report ? 'No products sold in this period.' : 'Sales analysis is unavailable.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {products.map((product, index) => (
                <div key={`${product.product_name}-${index}`} className="rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.05)' }}>
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-sm font-semibold text-white">{index + 1}. {product.product_name}</span>
                    <span className="text-xs font-bold whitespace-nowrap" style={{ color: posTheme.gold }}>{money(product.revenue)}</span>
                  </div>
                  <p className="text-xs mt-2" style={{ color: posTheme.textMuted }}>{Number(product.qty || 0).toLocaleString()} units sold</p>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="admin-glass-panel overflow-hidden mb-6 admin-fade-in">
          <div className="px-5 py-4 flex items-center justify-between gap-3" style={{ borderBottom: `1px solid ${posTheme.panelBorder}` }}>
            <div>
              <h2 className="font-head font-bold text-base text-white">Fast-moving, Low-stock Variants</h2>
              <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>
                Sold at least 3 units in the selected period and 5 or fewer remain
              </p>
            </div>
            <Link to="/admin/stock" className="text-sm font-semibold whitespace-nowrap" style={{ color: posTheme.gold }}>Manage stock →</Link>
          </div>
          {!report?.restock?.length ? (
            <p className="text-sm p-5" style={{ color: posTheme.textMuted }}>
              {report ? 'No fast-moving low-stock variants were found for this period.' : 'Sales analysis is unavailable.'}
            </p>
          ) : (
            <div className="divide-y divide-white/10">
              {report.restock.map((item, index) => (
                <div key={`${item.product_name}-${item.color}-${item.size}-${index}`} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{item.product_name}</p>
                    <p className="text-xs" style={{ color: posTheme.textMuted }}>{item.color || '—'} · {item.size || '—'}</p>
                  </div>
                  <div className="text-right whitespace-nowrap">
                    <p className="text-sm font-bold text-white">{Number(item.on_hand || 0)} left</p>
                    <p className="text-xs" style={{ color: posTheme.textMuted }}>{Number(item.sold || 0)} sold in period</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="admin-glass-panel overflow-hidden admin-fade-in">
        <div className="px-5 py-4 flex items-center justify-between" style={{ borderBottom: `1px solid ${posTheme.panelBorder}` }}>
          <div>
            <h2 className="font-head font-bold text-base text-white">Recent Sales</h2>
            <p className="text-xs mt-1" style={{ color: posTheme.textMuted }}>{periodLabel}</p>
          </div>
          <Link to="/admin/sales" className="text-sm font-semibold min-h-[44px] inline-flex items-center" style={{ color: posTheme.gold }}>
            View Sales History →
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead style={{ background: 'rgba(255,255,255,0.04)' }}>
              <tr>
                {['Receipt #', 'Customer', 'Amount', 'Method', 'Time', 'Status'].map((heading) => (
                  <th key={heading} className="text-left px-5 py-3 text-xs font-bold uppercase tracking-wide" style={{ color: posTheme.textMuted }}>
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!salesAvailable || dashboard.sales.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-sm" style={{ color: posTheme.textMuted }}>
                    {!salesAvailable ? 'Sales data is unavailable.' : 'No sales recorded in this period.'}
                  </td>
                </tr>
              ) : dashboard.sales.slice(0, 4).map((sale) => (
                <tr key={sale.id} className="transition-colors hover:bg-white/5" style={{ borderTop: `1px solid ${posTheme.panelBorder}` }}>
                  <td className="px-5 py-3.5 font-mono font-bold text-xs text-white">{sale.receipt_no}</td>
                  <td className="px-5 py-3.5" style={{ color: posTheme.textSecondary }}>{sale.client_name || 'Walk-in'}</td>
                  <td className="px-5 py-3.5 font-bold font-head" style={{ color: posTheme.gold }}>{money(sale.total)}</td>
                  <td className="px-5 py-3.5 capitalize" style={{ color: posTheme.textSecondary }}>{sale.payment_method}</td>
                  <td className="px-5 py-3.5 text-xs" style={{ color: posTheme.textMuted }}>
                    {formatShopDateTime(sale.created_at, { timeOnly: true })}
                  </td>
                  <td className="px-5 py-3.5">
                    <span className={`admin-badge ${sale.status === 'voided' ? 'admin-badge-danger' : 'admin-badge-success'}`}>
                      {sale.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {showProductInsights && (
        <TopProductsModal
          products={allProducts}
          periodLabel={periodLabel}
          onClose={() => setShowProductInsights(false)}
        />
      )}
    </div>
  )
}
