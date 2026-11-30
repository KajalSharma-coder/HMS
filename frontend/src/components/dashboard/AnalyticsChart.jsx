import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

export default function AnalyticsChart({ data, accessibleName = 'Weekly appointment activity', valueLabel = 'Appointments' }) {
  return <>
    <div className="chart-area" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data} margin={{ top: 12, right: 8, left: -22, bottom: 0 }}><defs><linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4788e8" stopOpacity={0.16}/><stop offset="95%" stopColor="#4788e8" stopOpacity={0}/></linearGradient></defs><CartesianGrid vertical={false} stroke="#edf1f5" strokeDasharray="3 5"/><XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: '#98a2b3', fontSize: 11 }} dy={9}/><YAxis axisLine={false} tickLine={false} tick={{ fill: '#98a2b3', fontSize: 11 }} allowDecimals={false}/><Tooltip contentStyle={{ border: '1px solid #edf1f5', borderRadius: 10, fontSize: 12, boxShadow: '0 8px 24px #10264212' }}/><Area type="monotone" dataKey="value" name="Appointments" stroke="#4788e8" strokeWidth={2.5} fill="url(#chartFill)" activeDot={{ r: 5, strokeWidth: 3, stroke: '#fff' }}/></AreaChart></ResponsiveContainer></div>
    <table className="sr-only-fixed"><caption>{accessibleName}</caption><tbody>{data.map((entry, index) => <tr key={entry.day || index}><th scope="row">{entry.day}</th><td>{entry.value} {valueLabel}</td></tr>)}</tbody></table>
  </>
}
