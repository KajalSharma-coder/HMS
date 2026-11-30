function channel(value) { const normalized = value / 255; return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4 }
export function luminance(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return null
  const rgb = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16))
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
}
export function contrastRatio(first, second) {
  const a = luminance(first), b = luminance(second)
  if (a === null || b === null) return 0
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
export function readableText(color) { return contrastRatio(color, '#ffffff') >= contrastRatio(color, '#111827') ? '#ffffff' : '#111827' }
