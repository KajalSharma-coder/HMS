const StaffNotification = require('../models/StaffNotification')

async function notifyStaff({
  hospitalId,
  recipientUser = null,
  targetRoles = [],
  requiredPermission = '',
  serviceType,
  referenceId,
  title,
  message,
  patientName = '',
  patientId = '',
  departmentName = '',
  doctorName = '',
  serviceStatus = 'pending',
  paymentStatus = 'pending',
  nextAction = '',
  targetNav = 'Dashboard',
  targetTab = '',
}) {
  try {
    if (!hospitalId || !serviceType || !referenceId || !title || !message) return null
    return await StaffNotification.create({
      hospital: hospitalId,
      recipientUser: recipientUser || null,
      targetRoles,
      requiredPermission,
      serviceType,
      referenceId,
      title,
      message,
      patientName,
      patientId,
      departmentName,
      doctorName,
      serviceStatus,
      paymentStatus,
      nextAction,
      targetNav,
      targetTab,
      readBy: [],
    })
  } catch (err) {
    console.warn('[Careflow] Staff in-app notification skipped:', err?.message || 'unknown error')
    return null
  }
}

module.exports = { notifyStaff }

