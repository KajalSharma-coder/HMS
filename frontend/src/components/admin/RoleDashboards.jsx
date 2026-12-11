import {
  ArrowRightLeft,
  BedDouble,
  Building2,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Clock3,
  CreditCard,
  DollarSign,
  FileCheck2,
  FlaskConical,
  Package,
  Pill,
  ReceiptText,
  RotateCcw,
  Stethoscope,
  Truck,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react'
import { formatCurrency, formatDate, formatNumber, formatPercent } from '../../i18n/messages'

const titleFromKey = (value) => String(value || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

function KpiGrid({ cards, loading, error, language, t }) {
  if (!cards.length) return null
  return (
    <section className="hd-kpi-grid" aria-label={t('Key hospital metrics')}>
      {cards.slice(0, 4).map(({ key, label, value, icon: Icon, money, percent }) => (
        <article className="hd-kpi-card" key={key}>
          <div className="hd-kpi-top">
            <span>{label}</span>
            <span className="hd-kpi-icon"><Icon size={16} /></span>
          </div>
          <div className="hd-kpi-value">
            {loading
              ? <span className="skeleton" />
              : (error || value == null)
                ? '-'
                : money
                  ? formatCurrency(value, language, 'INR', { maximumFractionDigits: 0 })
                  : percent
                    ? formatPercent(value, language)
                    : formatNumber(value, language)}
          </div>
        </article>
      ))}
    </section>
  )
}

function QuickActionsBar({ actions, onNavigate, t }) {
  if (!actions.length) return null
  return (
    <section className="hd-section">
      <div className="hd-section-head">
        <h2>{t('Quick actions')}</h2>
      </div>
      <div className="hd-quick-grid">
        {actions.map(({ label, nav, tab, intent, icon: Icon }) => (
          <button type="button" className="hd-quick-btn" key={label} onClick={() => onNavigate(nav, tab, intent)}>
            <Icon size={17} />
            <span>{label}</span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
    </section>
  )
}

function QueueRowsPanel({ title, rows, loading, error, emptyLabel, onNavigate, actionLink, language }) {
  return (
    <section className="hd-section">
      <div className="hd-section-head">
        <h2>{title}</h2>
        {actionLink && (
          <button type="button" className="text-link" onClick={() => onNavigate(actionLink.nav, actionLink.tab, actionLink.intent)}>
            {actionLink.label} <ChevronRight size={14} />
          </button>
        )}
      </div>
      {rows.length > 0 ? (
        <div className="hd-list">
          {rows.map(({ key, label, value, nav, tab, intent, icon: Icon }) => (
            <button type="button" className="hd-row-btn" key={key} onClick={() => onNavigate(nav, tab, intent)}>
              <span className="hd-row-left">
                <Icon size={16} />
                <span>{label}</span>
              </span>
              <span className="hd-row-right">
                <span className="hd-count-pill">
                  {loading ? '...' : (error || value == null) ? '-' : formatNumber(value, language)}
                </span>
                <ChevronRight size={15} />
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="hd-empty">{emptyLabel}</p>
      )}
    </section>
  )
}

export function RoleDashboardContent({ role, stats, loading, error, onNavigate, allowed, moduleEnabled, language, t }) {
  const rs = stats?.roleStats || {}
  const pa = stats?.pendingActions || {}
  const todayList = Array.isArray(stats?.todayAppointmentsList) ? stats.todayAppointmentsList : []

  if (role === 'doctor') {
    const kpis = [
      { key: 'todayAppt', label: t("Today's appointments"), value: stats?.todayAppointments, icon: CalendarDays, perm: 'appointments:view', mod: 'appointments' },
      { key: 'waiting', label: t('Waiting patients'), value: stats?.checkedInAppointments, icon: Clock3, perm: 'appointments:view', mod: 'appointments' },
      { key: 'completed', label: t('Completed consultations'), value: rs.completedConsultationsToday, icon: UserCheck, perm: 'appointments:view', mod: 'appointments' },
      { key: 'followUps', label: t('Follow-ups due'), value: rs.upcomingFollowUps, icon: CalendarDays, perm: 'appointments:view', mod: 'appointments' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const nextConsultation = todayList.find((a) => a.queueStatus === 'in_consultation')
      || todayList.find((a) => a.queueStatus === 'called')
      || todayList.find((a) => a.checkedIn)
      || todayList[0]

    const actions = [
      { label: t('Start consultation'), nav: 'Appointments', tab: 'Appointments', intent: nextConsultation ? { appointmentId: nextConsultation.appointmentId } : {}, perm: 'appointments:view', mod: 'appointments', icon: Stethoscope },
      { label: t('Patient history'), nav: 'Patients', tab: '', perm: 'patients:view', mod: 'patients', icon: Users },
      { label: t('Pending test reports'), nav: 'Laboratory', tab: '', perm: 'tests:view', mod: 'tests', icon: FlaskConical },
      { label: t('Admit patient'), nav: 'Admission & Discharge', tab: 'Admissions', intent: { openCreate: true }, perm: 'admissions:create', mod: 'admissions', icon: BedDouble },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const clinicalQueues = [
      { key: 'tests', label: t('Pending test reports'), value: stats?.pendingTestReports, nav: 'Laboratory', tab: '', perm: 'tests:view', mod: 'tests', icon: FlaskConical },
      { key: 'admissions', label: t('Admissions awaiting approval'), value: pa.admissions, nav: 'Admission & Discharge', tab: 'Admissions', perm: 'admissions:view', mod: 'admissions', icon: BedDouble },
      { key: 'discharges', label: t('Pending discharges'), value: pa.discharges, nav: 'Admission & Discharge', tab: 'Discharges', perm: 'discharges:view', mod: 'discharges', icon: FileCheck2 },
    ].filter((q) => allowed(q.perm) && moduleEnabled(q.mod))

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t("Today's appointments")}</h2>
              {allowed('appointments:view') && moduleEnabled('appointments') && (
                <button type="button" className="text-link" onClick={() => onNavigate('Appointments', 'Appointments')}>
                  {t('View all')} <ChevronRight size={14} />
                </button>
              )}
            </div>
            {todayList.length ? (
              <div className="hd-list">
                {todayList.map((a) => (
                  <button type="button" className="hd-row-btn" key={a.appointmentId} onClick={() => onNavigate('Appointments', 'Appointments', { appointmentId: a.appointmentId })}>
                    <div className="hd-appt-main">
                      <b>{a.patientName || a.patientId}</b>
                      <small>{a.patientId} · {a.tokenNumber ? `#${a.tokenNumber} · ` : ''}{a.slotStart || '—'}</small>
                    </div>
                    <span className={`hd-status ${a.queueStatus === 'in_consultation' || a.checkedIn || a.bookingStatus === 'confirmed' ? 'confirmed' : 'pending'}`}>
                      {a.queueStatus === 'in_consultation' ? t('In consultation') : a.queueStatus === 'called' ? t('Called') : a.checkedIn ? t('Waiting') : a.bookingStatus === 'confirmed' ? t('Confirmed') : t('Pending')}
                    </span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No appointments scheduled for today.')}</p>}
          </section>

          <QueueRowsPanel
            title={t('Clinical follow-ups & reports')}
            rows={clinicalQueues}
            loading={loading}
            error={error}
            emptyLabel={t('No pending clinical tasks.')}
            onNavigate={onNavigate}
            language={language}
            t={t}
          />
        </div>
        {Array.isArray(rs.inpatientRounds) && rs.inpatientRounds.length > 0 && (
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Inpatient rounds')}</h2>
              {allowed('nursing:view') && (
                <button type="button" className="text-link" onClick={() => onNavigate('Nursing', '', { tab: 'notes' })}>
                  {t('Open rounds')} <ChevronRight size={14} />
                </button>
              )}
            </div>
            <div className="hd-list">
              {rs.inpatientRounds.slice(0, 6).map((adm) => (
                <button key={adm._id} type="button" className="hd-appt-row hd-appt-btn" onClick={() => onNavigate('Nursing', '', { admissionId: adm.admissionId, tab: 'notes' })}>
                  <div className="hd-appt-main">
                    <b>{adm.patient?.fullName || adm.admissionId}</b>
                    <small>{adm.admissionId} · {adm.room?.roomNumber || '-'} / {adm.bed?.bedNumber || '-'} · {adm.diagnosis || t('Admitted')}</small>
                  </div>
                  <span className="hd-status confirmed">{t('Admitted')}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </>
    )
  }

  if (role === 'receptionist') {
    const kpis = [
      { key: 'todayAppt', label: t("Today's appointments"), value: stats?.todayAppointments, icon: CalendarDays, perm: 'appointments:view', mod: 'appointments' },
      { key: 'checkedIn', label: t('Checked-in patients'), value: stats?.checkedInAppointments, icon: UserCheck, perm: 'appointments:view', mod: 'appointments' },
      { key: 'cancelled', label: t('Cancelled today'), value: rs.cancelledToday, icon: Clock3, perm: 'appointments:view', mod: 'appointments' },
      { key: 'admissions', label: t('Pending admissions'), value: pa.admissions, icon: BedDouble, perm: 'admissions:view', mod: 'admissions' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const actions = [
      { label: t('Register patient'), nav: 'Patients', tab: '', intent: { openCreate: true }, perm: 'patients:create', mod: 'patients', icon: UserPlus },
      { label: t('Book appointment'), nav: 'Appointments', tab: 'Appointments', intent: { openCreate: true }, perm: 'appointments:create', mod: 'appointments', icon: CalendarDays },
      { label: t('Book medical test'), nav: 'Laboratory', tab: '', perm: 'tests:create', mod: 'tests', icon: FlaskConical },
      { label: t('Admit patient'), nav: 'Admission & Discharge', tab: 'Admissions', intent: { openCreate: true }, perm: 'admissions:create', mod: 'admissions', icon: BedDouble },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const deskQueues = [
      { key: 'pendingAppts', label: t('Pending check-ins & confirmations'), value: pa.appointments, nav: 'Appointments', tab: 'Appointments', intent: { status: 'pending' }, perm: 'appointments:view', mod: 'appointments', icon: CalendarDays },
      { key: 'revisits', label: t('Revisits today'), value: rs.revisitsToday, nav: 'Appointments', tab: 'Revisits', perm: 'revisits:view', mod: 'revisits', icon: RotateCcw },
      { key: 'admissions', label: t('Pending admission requests'), value: pa.admissions, nav: 'Admission & Discharge', tab: 'Admissions', intent: { status: 'requested' }, perm: 'admissions:view', mod: 'admissions', icon: BedDouble },
    ].filter((q) => allowed(q.perm) && moduleEnabled(q.mod))

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Token & check-in queue')}</h2>
              {allowed('appointments:view') && moduleEnabled('appointments') && (
                <button type="button" className="text-link" onClick={() => onNavigate('Appointments', 'Appointments')}>
                  {t('View all')} <ChevronRight size={14} />
                </button>
              )}
            </div>
            {todayList.length ? (
              <div className="hd-list">
                {todayList.map((a) => (
                  <button type="button" className="hd-row-btn" key={a.appointmentId} onClick={() => onNavigate('Appointments', 'Appointments', { appointmentId: a.appointmentId })}>
                    <div className="hd-appt-main">
                      <b>{a.patientName || a.patientId}{a.tokenNumber ? ` · #${a.tokenNumber}` : ''}</b>
                      <small>{a.doctorName || '—'} · {a.slotStart || '—'}</small>
                    </div>
                    <span className={`hd-status ${a.checkedIn ? 'confirmed' : 'pending'}`}>
                      {a.queueStatus === 'in_consultation' ? t('In consultation') : a.queueStatus === 'called' ? t('Called') : a.checkedIn ? t('Waiting') : t('Scheduled')}
                    </span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No appointments scheduled for today.')}</p>}
          </section>

          <QueueRowsPanel
            title={t('Front desk queues')}
            rows={deskQueues}
            loading={loading}
            error={error}
            emptyLabel={t('No front desk tasks pending.')}
            onNavigate={onNavigate}
            language={language}
            t={t}
          />
        </div>
      </>
    )
  }

  if (role === 'lab_staff') {
    const kpis = [
      { key: 'awaiting', label: t('Pending samples'), value: rs.awaitingCollection, icon: FlaskConical, perm: 'tests:view', mod: 'tests' },
      { key: 'collected', label: t('Collected samples'), value: rs.collectedSamples, icon: ClipboardList, perm: 'tests:view', mod: 'tests' },
      { key: 'progress', label: t('Tests in progress'), value: rs.inProgressTests, icon: Clock3, perm: 'tests:view', mod: 'tests' },
      { key: 'verify', label: t('Awaiting verification'), value: stats?.pendingTestReports, icon: FileCheck2, perm: 'tests:view', mod: 'tests' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const actions = [
      { label: t('Open Laboratory'), nav: 'Laboratory', tab: '', perm: 'tests:view', mod: 'tests', icon: FlaskConical },
      { label: t('Published reports'), nav: 'Laboratory', tab: '', intent: { status: 'completed' }, perm: 'tests:view', mod: 'tests', icon: FileCheck2 },
      { label: t('Patient directory'), nav: 'Patients', tab: '', perm: 'patients:view', mod: 'patients', icon: Users },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const labQueue = Array.isArray(rs.labQueueList) ? rs.labQueueList : []
    const labStages = [
      { key: 'awaiting', label: t('Pending samples'), value: rs.awaitingCollection, nav: 'Laboratory', tab: '', intent: { status: 'pending' }, perm: 'tests:view', mod: 'tests', icon: FlaskConical },
      { key: 'collected', label: t('Collected samples'), value: rs.collectedSamples, nav: 'Laboratory', tab: '', intent: { status: 'sample_collected' }, perm: 'tests:view', mod: 'tests', icon: ClipboardList },
      { key: 'progress', label: t('Tests in progress'), value: rs.inProgressTests, nav: 'Laboratory', tab: '', intent: { status: 'processing' }, perm: 'tests:view', mod: 'tests', icon: Clock3 },
      { key: 'verify', label: t('Awaiting verification'), value: stats?.pendingTestReports, nav: 'Laboratory', tab: '', intent: { status: 'processing' }, perm: 'tests:view', mod: 'tests', icon: FileCheck2 },
      { key: 'published', label: t('Published reports'), value: rs.publishedReports, nav: 'Laboratory', tab: '', intent: { status: 'completed' }, perm: 'tests:view', mod: 'tests', icon: UserCheck },
    ].filter((q) => allowed(q.perm) && moduleEnabled(q.mod))

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Recent laboratory bookings')}</h2>
              <button type="button" className="text-link" onClick={() => onNavigate('Laboratory', '')}>{t('View all')} <ChevronRight size={14} /></button>
            </div>
            {labQueue.length ? (
              <div className="hd-list">
                {labQueue.map((b) => (
                  <button type="button" className="hd-row-btn" key={b.bookingId} onClick={() => onNavigate('Laboratory', '', { bookingId: b.bookingId })}>
                    <div className="hd-appt-main">
                      <b>{b.bookingId} · {b.patientName || b.patientId}</b>
                      <small>{formatNumber(b.testCount, language)} {t('tests')} · {b.slotStart || '—'}</small>
                    </div>
                    <span className={`hd-status ${b.bookingStatus === 'completed' ? 'confirmed' : 'pending'}`}>{titleFromKey(b.bookingStatus)}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No laboratory test bookings yet.')}</p>}
          </section>

          <QueueRowsPanel
            title={t('Laboratory workflow stages')}
            rows={labStages}
            loading={loading}
            error={error}
            emptyLabel={t('Laboratory module is disabled.')}
            onNavigate={onNavigate}
            language={language}
            t={t}
          />
        </div>
      </>
    )
  }

  if (role === 'pharmacist') {
    const kpis = [
      { key: 'rx', label: t('Prescriptions awaiting dispensing'), value: stats?.pendingPrescriptions, icon: Pill, perm: 'pharmacy:view', mod: 'pharmacy' },
      { key: 'partial', label: t('Partially dispensed'), value: rs.partiallyDispensed, icon: ClipboardList, perm: 'pharmacy:view', mod: 'pharmacy' },
      { key: 'low', label: t('Low stock'), value: stats?.lowStockCount, icon: Package, perm: 'inventory:view', mod: 'inventory' },
      { key: 'exp', label: t('Expiring batches'), value: stats?.expiringStockCount, icon: Clock3, perm: 'inventory:view', mod: 'inventory' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const actions = [
      { label: t('Dispense prescriptions'), nav: 'Pharmacy & Inventory', tab: 'Dispensing', perm: 'pharmacy:view', mod: 'pharmacy', icon: Pill },
      { label: t('Medicine directory'), nav: 'Pharmacy & Inventory', tab: 'Medicine Directory', perm: 'pharmacy:view', mod: 'pharmacy', icon: ClipboardList },
      { label: t('Inventory stock'), nav: 'Pharmacy & Inventory', tab: 'Inventory', perm: 'inventory:view', mod: 'inventory', icon: Package },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const recentDisp = Array.isArray(rs.recentDispensingsList) ? rs.recentDispensingsList : []
    const pharmQueues = [
      { key: 'disp', label: t('Prescriptions awaiting dispensing'), value: stats?.pendingPrescriptions, nav: 'Pharmacy & Inventory', tab: 'Dispensing', perm: 'pharmacy:view', mod: 'pharmacy', icon: Pill },
      { key: 'meds', label: t('Active medicines'), value: rs.availableMedicines, nav: 'Pharmacy & Inventory', tab: 'Medicine Directory', perm: 'pharmacy:view', mod: 'pharmacy', icon: ClipboardList },
      { key: 'todayDisp', label: t("Today's dispensings"), value: rs.todayDispensingsCount, nav: 'Pharmacy & Inventory', tab: 'Dispensing', perm: 'pharmacy:view', mod: 'pharmacy', icon: ReceiptText },
      { key: 'low', label: t('Low stock alerts'), value: stats?.lowStockCount, nav: 'Pharmacy & Inventory', tab: 'Inventory', perm: 'inventory:view', mod: 'inventory', icon: Package },
    ].filter((q) => allowed(q.perm) && moduleEnabled(q.mod))

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t("Today's dispensing activity")}</h2>
              <button type="button" className="text-link" onClick={() => onNavigate('Pharmacy & Inventory', 'Dispensing')}>{t('View all')} <ChevronRight size={14} /></button>
            </div>
            {recentDisp.length ? (
              <div className="hd-list">
                {recentDisp.map((d) => (
                  <button type="button" className="hd-row-btn" key={d.receiptNumber} onClick={() => onNavigate('Pharmacy & Inventory', 'Dispensing')}>
                    <div className="hd-appt-main">
                      <b>{d.receiptNumber} · {d.patientName || d.patientId}</b>
                      <small>{formatNumber(d.itemCount, language)} {t('items')}</small>
                    </div>
                    <span className="hd-slot">{formatCurrency(d.totalAmount || 0, language, 'INR')}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No dispensing activity recorded yet.')}</p>}
          </section>

          <QueueRowsPanel
            title={t('Pharmacy & stock summary')}
            rows={pharmQueues}
            loading={loading}
            error={error}
            emptyLabel={t('No pharmacy queues available.')}
            onNavigate={onNavigate}
            language={language}
            t={t}
          />
        </div>
      </>
    )
  }

  if (role === 'ward_manager') {
    const kpis = [
      { key: 'occ', label: t('Bed occupancy'), value: stats?.bedOccupancy, icon: BedDouble, perm: 'admissions:view', mod: 'admissions', percent: true },
      { key: 'avail', label: t('Available beds'), value: stats?.availableBeds, icon: BedDouble, perm: 'admissions:view', mod: 'admissions' },
      { key: 'used', label: t('Occupied beds'), value: stats?.occupiedBeds, icon: UserCheck, perm: 'admissions:view', mod: 'admissions' },
      { key: 'pendAdm', label: t('Pending admissions'), value: pa.admissions, icon: Clock3, perm: 'admissions:view', mod: 'admissions' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const actions = [
      { label: t('Admit patient'), nav: 'Admission & Discharge', tab: 'Admissions', intent: { openCreate: true }, perm: 'admissions:create', mod: 'admissions', icon: BedDouble },
      { label: t('Manage admissions'), nav: 'Admission & Discharge', tab: 'Admissions', perm: 'admissions:view', mod: 'admissions', icon: ClipboardList },
      { label: t('Pending discharges'), nav: 'Admission & Discharge', tab: 'Discharges', perm: 'discharges:view', mod: 'discharges', icon: FileCheck2 },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const admReqs = Array.isArray(rs.admissionRequestsList) ? rs.admissionRequestsList : []
    const disReqs = Array.isArray(rs.dischargeRequestsList) ? rs.dischargeRequestsList : []

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Admission requests')}</h2>
              <button type="button" className="text-link" onClick={() => onNavigate('Admission & Discharge', 'Admissions')}>{t('View all')} <ChevronRight size={14} /></button>
            </div>
            {admReqs.length ? (
              <div className="hd-list">
                {admReqs.map((a) => (
                  <button type="button" className="hd-row-btn" key={a.admissionId} onClick={() => onNavigate('Admission & Discharge', 'Admissions')}>
                    <div className="hd-appt-main">
                      <b>{a.admissionId} · {a.patientName || a.patientId}</b>
                      <small>{titleFromKey(a.preferredCategory)}</small>
                    </div>
                    <span className={`hd-status ${a.status === 'approved' ? 'confirmed' : 'pending'}`}>{titleFromKey(a.status)}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No pending admission requests.')}</p>}
          </section>

          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Pending discharges')}</h2>
              {allowed('discharges:view') && moduleEnabled('discharges') && (
                <button type="button" className="text-link" onClick={() => onNavigate('Admission & Discharge', 'Discharges')}>{t('View all')} <ChevronRight size={14} /></button>
              )}
            </div>
            {disReqs.length ? (
              <div className="hd-list">
                {disReqs.map((d) => (
                  <button type="button" className="hd-row-btn" key={d.dischargeId} onClick={() => onNavigate('Admission & Discharge', 'Discharges')}>
                    <div className="hd-appt-main">
                      <b>{d.dischargeId} · {d.patientName || d.patientId}</b>
                      <small>{titleFromKey(d.doctorApproval)}</small>
                    </div>
                    <span className={`hd-status ${d.status === 'approved' ? 'confirmed' : 'pending'}`}>{titleFromKey(d.status)}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No pending discharges.')}</p>}
          </section>
        </div>
      </>
    )
  }

  if (role === 'accountant') {
    const kpis = [
      { key: 'rev', label: t("Today's verified collections"), value: stats?.todayRevenue, icon: DollarSign, perm: 'accounts:view', mod: 'accounts', money: true },
      { key: 'pend', label: t('Outstanding balances'), value: stats?.pendingPayments, icon: Clock3, perm: 'accounts:view', mod: 'accounts', money: true },
      { key: 'offline', label: t('Offline payments today'), value: rs.offlinePaymentsToday, icon: CreditCard, perm: 'accounts:view', mod: 'accounts', money: true },
      { key: 'refunds', label: t('Pending refunds'), value: rs.pendingRefundsCount, icon: RotateCcw, perm: 'accounts:view', mod: 'accounts' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const actions = [
      { label: t('Accounts dashboard'), nav: 'Accounts', tab: 'Accounts Dashboard', perm: 'accounts:view', mod: 'accounts', icon: DollarSign },
      { label: t('Invoices'), nav: 'Accounts', tab: 'Invoices', perm: 'accounts:view', mod: 'accounts', icon: ReceiptText },
      { label: t('Refund management'), nav: 'Accounts', tab: 'Refund Management', perm: 'accounts:view', mod: 'accounts', icon: RotateCcw },
      { label: t('Reconciliation'), nav: 'Accounts', tab: 'Accounting Ledger', perm: 'accounts:view', mod: 'accounts', icon: FileCheck2 },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const txns = Array.isArray(stats?.recentTransactions) ? stats.recentTransactions : []
    const acctQueues = [
      { key: 'inv', label: t('Total invoices'), value: rs.invoicesCount, nav: 'Accounts', tab: 'Invoices', perm: 'accounts:view', mod: 'accounts', icon: ReceiptText },
      { key: 'ref', label: t('Pending refunds'), value: rs.pendingRefundsCount, nav: 'Accounts', tab: 'Refund Management', perm: 'accounts:view', mod: 'accounts', icon: RotateCcw },
      { key: 'dis', label: t('Pending discharges'), value: pa.discharges, nav: 'Admission & Discharge', tab: 'Discharges', perm: 'discharges:view', mod: 'discharges', icon: FileCheck2 },
    ].filter((q) => allowed(q.perm) && moduleEnabled(q.mod))

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Recent transactions')}</h2>
              <button type="button" className="text-link" onClick={() => onNavigate('Accounts', 'Transactions')}>{t('View all')} <ChevronRight size={14} /></button>
            </div>
            {txns.length ? (
              <div className="hd-list">
                {txns.map((row) => (
                  <div className="hd-appt-row" key={row.paymentId}>
                    <div className="hd-appt-main">
                      <b>{row.patientName || row.patientId || row.paymentId}</b>
                      <small>{titleFromKey(row.serviceType)} · {titleFromKey(row.paymentMethod)}</small>
                    </div>
                    <div className="hd-appt-meta">
                      <span className="hd-slot">{formatCurrency(row.amount || 0, language, row.currency || 'INR')}</span>
                      <span className={`hd-status ${row.status === 'captured' ? 'confirmed' : 'pending'}`}>{titleFromKey(row.status)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No payment transactions yet.')}</p>}
          </section>

          <QueueRowsPanel
            title={t('Billing & reconciliation')}
            rows={acctQueues}
            loading={loading}
            error={error}
            emptyLabel={t('No billing queues available.')}
            onNavigate={onNavigate}
            language={language}
            t={t}
          />
        </div>
      </>
    )
  }

  if (role === 'inventory_manager') {
    const kpis = [
      { key: 'low', label: t('Low stock'), value: stats?.lowStockCount, icon: Package, perm: 'inventory:view', mod: 'inventory' },
      { key: 'exp', label: t('Expiring inventory'), value: stats?.expiringStockCount, icon: Clock3, perm: 'inventory:view', mod: 'inventory' },
      { key: 'po', label: t('Open purchase orders'), value: rs.openPurchaseOrders, icon: Truck, perm: 'purchase:view', mod: 'inventory' },
      { key: 'tr', label: t('Pending transfers'), value: rs.pendingTransfers, icon: ArrowRightLeft, perm: 'inventory:view', mod: 'inventory' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const actions = [
      { label: t('Purchase orders'), nav: 'Pharmacy & Inventory', tab: 'Purchase Orders', perm: 'purchase:view', mod: 'inventory', icon: Truck },
      { label: t('Stock transfers'), nav: 'Pharmacy & Inventory', tab: 'Stock Transfers', perm: 'inventory:view', mod: 'inventory', icon: ArrowRightLeft },
      { label: t('Medicine inventory'), nav: 'Pharmacy & Inventory', tab: 'Inventory', perm: 'inventory:view', mod: 'inventory', icon: Package },
      { label: t('General inventory'), nav: 'Pharmacy & Inventory', tab: 'General Inventory', perm: 'inventory:view', mod: 'inventory', icon: ClipboardList },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const pos = Array.isArray(rs.recentPurchaseOrders) ? rs.recentPurchaseOrders : []
    const invQueues = [
      { key: 'incoming', label: t('Incoming stock orders'), value: rs.incomingStockOrders, nav: 'Pharmacy & Inventory', tab: 'Purchase Orders', perm: 'purchase:view', mod: 'inventory', icon: Truck },
      { key: 'transfers', label: t('Pending stock transfers'), value: rs.pendingTransfers, nav: 'Pharmacy & Inventory', tab: 'Stock Transfers', perm: 'inventory:view', mod: 'inventory', icon: ArrowRightLeft },
      { key: 'low', label: t('Low stock alerts'), value: stats?.lowStockCount, nav: 'Pharmacy & Inventory', tab: 'Inventory', perm: 'inventory:view', mod: 'inventory', icon: Package },
      { key: 'exp', label: t('Expiring batches'), value: stats?.expiringStockCount, nav: 'Pharmacy & Inventory', tab: 'Inventory', perm: 'inventory:view', mod: 'inventory', icon: Clock3 },
    ].filter((q) => allowed(q.perm) && moduleEnabled(q.mod))

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Recent purchase orders')}</h2>
              {allowed('purchase:view') && moduleEnabled('inventory') && (
                <button type="button" className="text-link" onClick={() => onNavigate('Pharmacy & Inventory', 'Purchase Orders')}>{t('View all')} <ChevronRight size={14} /></button>
              )}
            </div>
            {pos.length ? (
              <div className="hd-list">
                {pos.map((po) => (
                  <div className="hd-appt-row" key={po.orderNumber}>
                    <div className="hd-appt-main">
                      <b>{po.orderNumber}</b>
                      <small>{po.supplierName || '—'}</small>
                    </div>
                    <span className={`hd-status ${po.status === 'received' ? 'confirmed' : 'pending'}`}>{titleFromKey(po.status)}</span>
                  </div>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No purchase orders recorded yet.')}</p>}
          </section>

          <QueueRowsPanel
            title={t('Inventory & procurement queues')}
            rows={invQueues}
            loading={loading}
            error={error}
            emptyLabel={t('No inventory queues available.')}
            onNavigate={onNavigate}
            language={language}
            t={t}
          />
        </div>
      </>
    )
  }

  if (role === 'hr_manager') {
    const kpis = [
      { key: 'emp', label: t('Active employees'), value: rs.activeEmployees, icon: Users, perm: 'users:view', mod: 'staff' },
      { key: 'present', label: t('Employees present today'), value: rs.presentTodayCount, icon: UserCheck, perm: 'attendance:view', mod: '' },
      { key: 'leaves', label: t('Pending leave requests'), value: rs.pendingLeavesCount, icon: CalendarDays, perm: 'leaves:view', mod: '' },
      { key: 'duties', label: t('Upcoming duty assignments'), value: rs.upcomingDutiesCount, icon: Clock3, perm: 'shifts:view', mod: '' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const actions = [
      { label: t('Duty Roster & Shifts'), nav: 'HR & Duty Roster', tab: '', intent: { tab: 'roster' }, perm: 'shifts:view', mod: '', icon: CalendarDays },
      { label: t('Leave Approvals'), nav: 'HR & Duty Roster', tab: '', intent: { tab: 'leaves' }, perm: 'leaves:view', mod: '', icon: UserCheck },
      { label: t('Attendance'), nav: 'HR & Duty Roster', tab: '', intent: { tab: 'attendance' }, perm: 'attendance:view', mod: '', icon: Clock3 },
      { label: t('Onboard employee'), nav: 'Doctors & Staff', tab: 'Staff', intent: { openCreate: true }, perm: 'users:create', mod: 'staff', icon: UserPlus },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const depts = Array.isArray(rs.departmentStaffing) ? rs.departmentStaffing : []
    const emps = Array.isArray(rs.recentEmployeesList) ? rs.recentEmployeesList : []

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Department staffing')}</h2>
              {allowed('departments:view') && moduleEnabled('departments') && (
                <button type="button" className="text-link" onClick={() => onNavigate('Doctors & Staff', 'Departments')}>{t('View all')} <ChevronRight size={14} /></button>
              )}
            </div>
            {depts.length ? (
              <div className="hd-list">
                {depts.map((d) => (
                  <button type="button" className="hd-row-btn" key={d._id || d.name} onClick={() => onNavigate('Doctors & Staff', 'Departments')}>
                    <span className="hd-row-left"><Building2 size={16} /><span>{d.name}</span></span>
                    <span className="hd-count-pill">{formatNumber(d.doctorCount || 0, language)} {t('doctors')}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No departments configured yet.')}</p>}
          </section>

          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Recent employees')}</h2>
              {allowed('users:view') && moduleEnabled('staff') && (
                <button type="button" className="text-link" onClick={() => onNavigate('Doctors & Staff', 'Staff')}>{t('View all')} <ChevronRight size={14} /></button>
              )}
            </div>
            {emps.length ? (
              <div className="hd-list">
                {emps.map((e) => (
                  <div className="hd-appt-row" key={e._id || e.employeeId}>
                    <div className="hd-appt-main">
                      <b>{e.name}</b>
                      <small>{e.employeeId || '—'} · {titleFromKey(e.role)} · {formatDate(e.createdAt, language)}</small>
                    </div>
                    <span className={`hd-status ${e.isActive ? 'confirmed' : 'pending'}`}>{e.isActive ? t('Active') : t('Inactive')}</span>
                  </div>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No employees found.')}</p>}
          </section>
        </div>
      </>
    )
  }

  if (role === 'nursing_staff') {
    const ns = rs.nursingSummary || {}
    const kpis = [
      { key: 'assigned', label: t('Assigned admitted patients'), value: ns.assignedPatients, icon: BedDouble, perm: 'nursing:view', mod: 'admissions' },
      { key: 'vitals', label: t('Vitals due'), value: ns.vitalsDue, icon: Stethoscope, perm: 'nursing:vitals', mod: 'admissions' },
      { key: 'mar', label: t('Medications due'), value: ns.medicationsDue, icon: Pill, perm: 'nursing:mar', mod: 'admissions' },
      { key: 'tasks', label: t('Pending care tasks'), value: ns.pendingTasks, icon: ClipboardList, perm: 'nursing:tasks', mod: 'admissions' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const actions = [
      { label: t('Record vitals'), nav: 'Nursing', tab: '', intent: { tab: 'vitals' }, perm: 'nursing:vitals', mod: 'admissions', icon: Stethoscope },
      { label: t('Medication administration'), nav: 'Nursing', tab: '', intent: { tab: 'mar' }, perm: 'nursing:mar', mod: 'admissions', icon: Pill },
      { label: t('Care tasks & handover'), nav: 'Nursing', tab: '', intent: { tab: 'tasks' }, perm: 'nursing:tasks', mod: 'admissions', icon: ClipboardList },
      { label: t('Observations'), nav: 'Nursing', tab: '', intent: { tab: 'notes' }, perm: 'nursing:observations', mod: 'admissions', icon: FileCheck2 },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const assignedAdmissions = Array.isArray(ns.assignedAdmissions) ? ns.assignedAdmissions : []
    const upcomingMeds = Array.isArray(ns.upcomingMedications) ? ns.upcomingMedications : []
    const safetyAlerts = Array.isArray(ns.safetyAlerts) ? ns.safetyAlerts : []
    const handovers = Array.isArray(ns.recentHandovers) ? ns.recentHandovers : []

    return (
      <>
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <QuickActionsBar actions={actions} onNavigate={onNavigate} t={t} />
        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Assigned beds & patients')}</h2>
              <button type="button" className="text-link" onClick={() => onNavigate('Nursing', '', { tab: 'vitals' })}>
                {t('Open workspace')} <ChevronRight size={14} />
              </button>
            </div>
            {assignedAdmissions.length ? (
              <div className="hd-list">
                {assignedAdmissions.slice(0, 6).map((adm) => (
                  <button key={adm._id} type="button" className="hd-appt-row hd-appt-btn" onClick={() => onNavigate('Nursing', '', { admissionId: adm.admissionId, tab: 'vitals' })}>
                    <div className="hd-appt-main">
                      <b>{adm.patient?.fullName || adm.admissionId}</b>
                      <small>{adm.room?.roomNumber || '-'} / {adm.bed?.bedNumber || '-'} · {adm.assignedDoctor?.fullName || '—'}</small>
                    </div>
                    <span className="hd-status confirmed">{(adm.room?.category || adm.preferredCategory || '').replace(/_/g, ' ')}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No admitted patients assigned yet.')}</p>}
          </section>

          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Upcoming medication administration')}</h2>
              <button type="button" className="text-link" onClick={() => onNavigate('Nursing', '', { tab: 'mar' })}>
                {t('Open MAR')} <ChevronRight size={14} />
              </button>
            </div>
            {upcomingMeds.length ? (
              <div className="hd-list">
                {upcomingMeds.slice(0, 6).map((m) => (
                  <button key={m._id} type="button" className="hd-appt-row hd-appt-btn" onClick={() => onNavigate('Nursing', '', { tab: 'mar' })}>
                    <div className="hd-appt-main">
                      <b>{m.medicationName} {m.dose} · {m.scheduledSlot}</b>
                      <small>{m.patient?.fullName || ''} ({m.patient?.patientId || ''}) · {m.route || 'Oral'}</small>
                    </div>
                    <span className="hd-status pending">{t('Due')}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No scheduled doses due.')}</p>}
          </section>
        </div>

        <div className="hd-two-col">
          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Patient safety alerts')}</h2>
            </div>
            {safetyAlerts.length ? (
              <div className="hd-list">
                {safetyAlerts.slice(0, 5).map((al, idx) => (
                  <button key={`${al.admissionId}-${idx}`} type="button" className="hd-appt-row hd-appt-btn" onClick={() => onNavigate('Nursing', '', { admissionId: al.admissionId, tab: 'vitals' })}>
                    <div className="hd-appt-main">
                      <b>{al.patientName || al.admissionId}</b>
                      <small>{(al.reasons || []).join(', ')}</small>
                    </div>
                    <span className="hd-status pending">{t('Alert')}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No active safety alerts.')}</p>}
          </section>

          <section className="hd-section">
            <div className="hd-section-head">
              <h2>{t('Recent shift handovers')}</h2>
              <button type="button" className="text-link" onClick={() => onNavigate('Nursing', '', { tab: 'tasks' })}>
                {t('Handover')} <ChevronRight size={14} />
              </button>
            </div>
            {handovers.length ? (
              <div className="hd-list">
                {handovers.slice(0, 4).map((h) => (
                  <button key={h._id} type="button" className="hd-appt-row hd-appt-btn" onClick={() => onNavigate('Nursing', '', { tab: 'tasks' })}>
                    <div className="hd-appt-main">
                      <b>{h.shiftLabel} · {h.outgoingNurse?.name || 'Nurse'}</b>
                      <small>{h.handoverNotes}</small>
                    </div>
                    <span className={`hd-status ${h.status === 'acknowledged' ? 'confirmed' : 'pending'}`}>{h.status}</span>
                  </button>
                ))}
              </div>
            ) : <p className="hd-empty">{t('No shift handovers recorded.')}</p>}
          </section>
        </div>
      </>
    )
  }

  return null
}

