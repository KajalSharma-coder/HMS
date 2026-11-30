import './AccessibleChartSummary.css'

export default function AccessibleChartSummary({ title, columns, rows }) {
  return <table className="accessible-chart-table">
    <caption>{title}</caption>
    <thead><tr>{columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{rows.map((row, rowIndex) => <tr key={row.key ?? rowIndex}>{row.values.map((value, columnIndex) => <td key={columnIndex}>{value}</td>)}</tr>)}</tbody>
  </table>
}
