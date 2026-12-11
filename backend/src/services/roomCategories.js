const BUILT_INS = [
  { key: 'general_ward', label: 'General Ward', dailyCharge: 0, isActive: true, requiresClinicalApproval: false },
  { key: 'private_room', label: 'Private Room', dailyCharge: 0, isActive: true, requiresClinicalApproval: false },
  { key: 'vip_room', label: 'VIP Room', dailyCharge: 0, isActive: true, requiresClinicalApproval: false },
  { key: 'icu', label: 'ICU', dailyCharge: 0, isActive: true, requiresClinicalApproval: true },
]
const keyPattern = /^[a-z][a-z0-9_]{1,39}$/
function roomCategories(hospital) {
  const configured = hospital?.settings?.roomCategories || []
  const byKey = new Map(BUILT_INS.map(item => [item.key, { ...item }]))
  for (const item of configured) {
    const category = item?.toObject ? item.toObject() : item
    if (!keyPattern.test(category?.key || '')) continue
    const old = byKey.get(category.key)
    byKey.set(category.key, {
      ...old,
      key: category.key,
      label: category.label || old?.label || category.key,
      labelHi: category.labelHi || '',
      description: String(category.description ?? old?.description ?? '').trim(),
      dailyCharge: Number(category.dailyCharge ?? old?.dailyCharge ?? 0),
      isActive: category.isActive !== false,
      requiresClinicalApproval: category.key === 'icu' || Boolean(category.requiresClinicalApproval),
    })
  }
  return [...byKey.values()]
}
function roomCategory(hospital, key, { active = false } = {}) {
  return roomCategories(hospital).find(item => item.key === key && (!active || item.isActive)) || null
}
module.exports = { BUILT_INS, keyPattern, roomCategories, roomCategory }
