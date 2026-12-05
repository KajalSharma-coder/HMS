const StaffNotification = require('../models/StaffNotification')
const User = require('../models/User')
const { notifyEvent } = require('./notifications')

const serviceEventMap = {
  appointment: 'staff_appointment',
  revisit: 'staff_revisit',
  test_booking: 'staff_test_booking',
  admission: 'staff_admission',
  discharge: 'staff_discharge',
  payment: 'staff_payment',
  pharmacy: 'staff_pharmacy',
  activation: 'staff_activation',
}

async function resolveVerifiedStaffRecipients({ hospitalId, recipientUser, targetRoles = [] }) {
  if (recipientUser) {
    const user = await User.findOne({ _id: recipientUser, hospital: hospitalId, isActive: true })
      .select('_id name employeeId mobile email role')
      .lean()
    return user && (user.mobile || user.email) ? [user] : []
  }
  if (!Array.isArray(targetRoles) || !targetRoles.length) return []
  return User.find({
    hospital: hospitalId,
    isActive: true,
    role: { $in: targetRoles },
    $or: [{ mobile: { $exists: true, $ne: '' } }, { email: { $exists: true, $ne: '' } }],
  })
    .select('_id name employeeId mobile email role')
    .limit(10)
    .lean()
}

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
    const inApp = await StaffNotification.create({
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

    const externalEvent = serviceEventMap[serviceType]
    if (externalEvent) {
      void resolveVerifiedStaffRecipients({ hospitalId, recipientUser, targetRoles })
        .then((recipients) => Promise.all(recipients.map((emp) => notifyEvent({
          hospitalId,
          staffUserId: emp._id,
          recipientPhone: emp.mobile || '',
          recipientEmail: emp.email || '',
          eventType: externalEvent,
          referenceId,
          idempotencyKey: `staff:${externalEvent}:${referenceId}:${emp._id}:${serviceStatus}`,
          variables: {
            staffName: emp.name || 'Staff',
            employeeId: emp.employeeId || '',
            serviceName: referenceId,
            status: serviceStatus,
            patientName: patientName || 'Patient',
            patientId: patientId || '',
            doctorName: doctorName || '',
          },
        }))))
        .catch(() => {})
    }

    return inApp
  } catch (err) {
    console.warn('[Careflow] Staff in-app notification skipped:', err?.message || 'unknown error')
    return null
  }
}

module.exports = { notifyStaff }
