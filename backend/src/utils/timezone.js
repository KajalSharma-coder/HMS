function localDateKey(date = new Date(), timezone = 'Asia/Kolkata') {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function timezoneOffsetMs(instant, timezone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone || 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(instant)
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]))
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour === '24' ? '00' : map.hour),
    Number(map.minute),
    Number(map.second)
  )
  return asUtc - instant.getTime()
}

function localInstant(dateStr, timeStr = '00:00', timezone = 'Asia/Kolkata') {
  const [year, month, day] = String(dateStr).split('-').map(Number)
  const [hour, minute] = String(timeStr || '00:00').split(':').map(Number)
  const approxUtc = new Date(Date.UTC(year, month - 1, day, hour || 0, minute || 0, 0))
  const offset = timezoneOffsetMs(approxUtc, timezone)
  return new Date(approxUtc.getTime() - offset)
}

module.exports = { localDateKey, localInstant, timezoneOffsetMs }

