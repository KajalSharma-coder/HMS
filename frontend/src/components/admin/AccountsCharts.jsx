import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, PieChart, Pie, Cell } from 'recharts'
import './AccountsPage.css'
import { useCustomization } from '../../customization/useCustomization'
import { formatCurrency, formatDateTime, translate } from '../../i18n/messages'
import AccessibleChartSummary from '../ui/AccessibleChartSummary'

export default function AccountsCharts({ summary, timeZone = 'Asia/Kolkata', currency = 'INR' }) {
  const { config } = useCustomization()
  const language = config.language
  const tr = (key) => translate(language, key)
  const money = (value) => formatCurrency(Number(value || 0), language, currency)
  const dateLabel = (value) => Number.isNaN(new Date(value).getTime()) ? value : formatDateTime(value, language, timeZone, { dateStyle: 'short' })
  const monthLabel = (value) => Number.isNaN(new Date(`${value}-01`).getTime()) ? value : formatDateTime(`${value}-01`, language, timeZone, { month: 'short', year: 'numeric' })
  const colors = ['#218178', '#7086c5', '#e3a94e', '#64a98b', '#c57b6d']
  const dateRows = (values, key, formatter) => values.map((item) => ({ key: item[key], values: [formatter(item[key]), money(item.amount)] }))
  const categoryRows = (values, key) => values.map((item) => ({ key: item[key], values: [item[key], money(item.amount)] }))

  return <section className="accounts-charts">
    <article className="panel"><h3 id="daily-revenue-heading">{tr('Daily revenue')}</h3><div className="accounts-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><BarChart data={summary.dailyRevenue}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="date" tickFormatter={dateLabel}/><YAxis tickFormatter={money}/><Tooltip formatter={(value) => money(value)}/><Bar dataKey="amount" fill={colors[0]} radius={[4, 4, 0, 0]}/></BarChart></ResponsiveContainer></div><AccessibleChartSummary title={tr('Daily revenue data')} columns={[tr('Date'), tr('Revenue')]} rows={dateRows(summary.dailyRevenue, 'date', dateLabel)}/></article>
    <article className="panel"><h3 id="monthly-revenue-heading">{tr('Monthly revenue')}</h3><div className="accounts-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><BarChart data={summary.monthlyRevenue}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="month" tickFormatter={monthLabel}/><YAxis tickFormatter={money}/><Tooltip formatter={(value) => money(value)}/><Bar dataKey="amount" fill={colors[1]} radius={[4, 4, 0, 0]}/></BarChart></ResponsiveContainer></div><AccessibleChartSummary title={tr('Monthly revenue data')} columns={[tr('Month'), tr('Revenue')]} rows={dateRows(summary.monthlyRevenue, 'month', monthLabel)}/></article>
    <article className="panel"><h3 id="service-revenue-heading">{tr('Service-wise revenue')}</h3><div className="accounts-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={summary.serviceRevenue} dataKey="amount" nameKey="service" outerRadius={85} label>{summary.serviceRevenue.map((item, index) => <Cell key={item.service} fill={colors[index % colors.length]}/>)}</Pie><Tooltip formatter={(value) => money(value)}/></PieChart></ResponsiveContainer></div><AccessibleChartSummary title={tr('Service-wise revenue data')} columns={[tr('Service'), tr('Revenue')]} rows={categoryRows(summary.serviceRevenue, 'service')}/></article>
    <article className="panel"><h3 id="payment-method-heading">{tr('Payment method distribution')}</h3><div className="accounts-chart" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={summary.paymentMethods} dataKey="amount" nameKey="method" outerRadius={85} label>{summary.paymentMethods.map((item, index) => <Cell key={item.method} fill={colors[index % colors.length]}/>)}</Pie><Tooltip formatter={(value) => money(value)}/></PieChart></ResponsiveContainer></div><AccessibleChartSummary title={tr('Payment method distribution data')} columns={[tr('Payment method'), tr('Amount')]} rows={categoryRows(summary.paymentMethods, 'method')}/></article>
  </section>
}
