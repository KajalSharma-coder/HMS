import {
  ArrowRightLeft,
  BedDouble,
  CalendarCheck2,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Clock3,
  CreditCard,
  FileCheck2,
  FlaskConical,
  Package,
  Pill,
  ReceiptText,
  Stethoscope,
  Truck,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react'
import { formatCurrency, formatNumber } from '../../i18n/messages'

const titleFromKey = (value) => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (l) => l.toUpperCase())

function RoleHeader({ title, subtitle, t }) {
  return (
    <div className="hd-role-head">
      <div>
        <h2>{t(title)}</h2>
        {subtitle && <p>{t(subtitle)}</p>}
      </div>
    </div>
  )
}

function KpiGrid({ cards, loading, error, language, t }) {
  if (!cards.length) return null
  return (
    <section className="hd-kpi-grid" aria-label={t('Key indicators')}>
      {cards.slice(0, 4).map(({ key, label, value, icon: Icon, money, currency }) => (
        <article className="hd-kpi-card" key={key}>
          <div className="hd-kpi-top">
            <span>{label}</span>
            <span className="hd-kpi-icon"><Icon size={16} /></span>
          </div>
          <div className="hd-kpi-value">
            {loading ? <span className="hd-skel" /> : error || value == null ? '—' : money ? formatCurrency(value, language, currency || 'INR') : formatNumber(value, language)}
          </div>
        </article>
      ))}
    </section>
  )
}

function ActionBar({ primary, secondary = [], onNavigate }) {
  if (!primary && !secondary.length) return null
  return (
    <section className="hd-actions-row">
      {primary && (
        <button type="button" className="hd-primary-cta" onClick={() => onNavigate(primary.nav, primary.tab || '', primary.intent || null)}>
          {primary.icon && <primary.icon size={16} />}
          <span>{primary.label}</span>
        </button>
      )}
      {secondary.slice(0, 3).map(({ label, nav, tab, intent, icon: Icon }) => (
        <button type="button" className="hd-sec-btn" key={label} onClick={() => onNavigate(nav, tab || '', intent || null)}>
          {Icon && <Icon size={15} />}
          <span>{label}</span>
        </button>
      ))}
    </section>
  )
}

function WorkQueueTable({ title, viewAllLabel, onViewAll, columns, rows, emptyLabel, loading, error, t }) {
  return (
    <section className="hd-section">
      <div className="hd-section-head">
        <h2>{title}</h2>
        {onViewAll && (
          <button type="button" className="text-link" onClick={onViewAll}>
            {viewAllLabel || t('View all')} <ChevronRight size={14} />
          </button>
        )}
      </div>
      {loading ? (
        <p className="hd-empty">{t('Loading...')}</p>
      ) : error ? (
        <p className="hd-empty">{t('Could not load dashboard metrics.')}</p>
      ) : rows.length ? (
        <div className="hd-table-wrap">
          <table className="hd-table">
            <thead>
              <tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr>
            </thead>
            <tbody>{rows}</tbody>
          </table>
        </div>
      ) : (
        <p className="hd-empty">{emptyLabel}</p>
      )}
    </section>
  )
}

function labNextAction(booking, allowed, t) {
  const st = booking.bookingStatus
  if (st === 'pending' || st === 'confirmed') return t('Collect Sample')
  if (st === 'sample_collected') return t('Enter Results')
  if (st === 'processing' && allowed('tests:approve')) return t('Verify and Publish')
  if (st === 'processing') return t('Enter Results')
  return t('Open')
}

export function RoleDashboardContent({ user, stats, loading, error, onNavigate, language, t }) {
  const role = user?.role
  const rs = stats?.roleStats || {}
  const allowed = (p) => role === 'super_admin' || user?.permissions?.includes('*') || user?.permissions?.includes(p)
  const moduleEnabled = (m) => !m || user?.hospital?.modules?.[m] !== false

  // PART C — Doctor
  if (role === 'doctor') {
    const appts = Array.isArray(stats?.todayAppointmentsList) ? stats.todayAppointmentsList : []
    const waitingCount = appts.filter((a) => a.queueStatus === 'waiting' || a.checkedIn).length
    const rounds = Array.isArray(rs.inpatientRounds) ? rs.inpatientRounds : []
    const followUps = Array.isArray(rs.followUpList) ? rs.followUpList : []
    const nextConsult = appts.find((a) => a.clinicalStatus !== 'finalized') || appts[0]

    const kpis = [
      { key: 'today', label: t("Today's appointments"), value: stats?.todayAppointments, icon: CalendarDays, perm: 'appointments:view', mod: 'appointments' },
      { key: 'waiting', label: t('Waiting patients'), value: waitingCount, icon: Clock3, perm: 'appointments:view', mod: 'appointments' },
      { key: 'done', label: t('Completed consultations'), value: rs.completedConsultationsToday, icon: CalendarCheck2, perm: 'appointments:view', mod: 'appointments' },
      { key: 'rounds', label: t('Inpatient rounds'), value: rounds.length, icon: BedDouble, perm: 'admissions:view', mod: 'admissions' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = allowed('appointments:view') && moduleEnabled('appointments')
      ? {
          label: t('Start next consultation'),
          nav: 'Appointments',
          tab: 'Appointments',
          intent: nextConsult ? { appointmentId: nextConsult.appointmentId } : undefined,
          icon: Stethoscope,
        }
      : null

    const secondary = [
      { label: t('Patient history'), nav: 'Patients', tab: '', perm: 'patients:view', mod: 'patients', icon: Users },
      { label: t('Verified lab reports'), nav: 'Laboratory', tab: '', perm: 'tests:view', mod: 'tests', icon: FlaskConical },
      { label: t('Inpatient admissions'), nav: 'Admission & Discharge', tab: 'Admissions', perm: 'admissions:view', mod: 'admissions', icon: BedDouble },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    return (
      <>
        <RoleHeader title="Doctor Workspace" subtitle="Consultations, waiting queue, and inpatient rounds" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t("Today's patient queue")}
          onViewAll={() => onNavigate('Appointments', 'Appointments')}
          loading={loading}
          error={error}
          emptyLabel={t('No appointments scheduled for today.')}
          columns={[t('Patient'), t('Token'), t('Time'), t('Status'), t('Action')]}
          rows={appts.slice(0, 8).map((a) => {
            const isDraft = a.clinicalStatus === 'draft'
            const isDone = a.clinicalStatus === 'finalized'
            return (
              <tr key={a.appointmentId}>
                <td data-label={t('Patient')}><b>{a.patientName || a.patientId}</b><br /><small>{a.patientId}</small></td>
                <td data-label={t('Token')}>{a.tokenNumber ? `#${a.tokenNumber}` : a.appointmentId}</td>
                <td data-label={t('Time')}>{a.slotStart || '—'}</td>
                <td data-label={t('Status')}><span className={`hd-status ${isDone ? 'confirmed' : 'pending'}`}>{titleFromKey(a.queueStatus || a.bookingStatus)}</span></td>
                <td data-label={t('Action')}>
                  <button type="button" className="hd-row-cta" onClick={() => onNavigate('Appointments', 'Appointments', { appointmentId: a.appointmentId })}>
                    {isDone ? t('Open') : isDraft ? t('Resume') : t('Consult')}
                  </button>
                </td>
              </tr>
            )
          })}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Inpatient rounds & follow-ups')}</h2>
            <button type="button" className="text-link" onClick={() => onNavigate('Admission & Discharge', 'Admissions')}>{t('View all')} <ChevronRight size={14} /></button>
          </div>
          {rounds.length || followUps.length ? (
            <div className="hd-list">
              {rounds.slice(0, 4).map((adm) => (
                <button key={adm._id} type="button" className="hd-row-btn" onClick={() => onNavigate('Admission & Discharge', 'Admissions', { search: adm.admissionId })}>
                  <div className="hd-appt-main">
                    <b>{adm.patient?.fullName || adm.admissionId}</b>
                    <small>{adm.room?.roomNumber || '—'} / {adm.bed?.bedNumber || '—'}</small>
                  </div>
                  <span className="hd-status confirmed">{t('Admitted')}</span>
                </button>
              ))}
              {followUps.slice(0, 3).map((fu) => (
                <button key={fu.appointmentId} type="button" className="hd-row-btn" onClick={() => onNavigate('Appointments', 'Appointments', { appointmentId: fu.appointmentId })}>
                  <div className="hd-appt-main">
                    <b>{fu.patientName || fu.patientId}</b>
                    <small>{t('Follow-up')}: {fu.appointmentId}</small>
                  </div>
                  <span className="hd-status pending">{t('Follow-up')}</span>
                </button>
              ))}
            </div>
          ) : <p className="hd-empty">{t('No admitted patients or follow-ups pending.')}</p>}
        </section>
      </>
    )
  }

  // PART D — Receptionist
  if (role === 'receptionist') {
    const appts = Array.isArray(stats?.todayAppointmentsList) ? stats.todayAppointmentsList : []
    const waitingCount = appts.filter((a) => a.queueStatus === 'waiting' || a.checkedIn).length

    const kpis = [
      { key: 'today', label: t("Today's bookings"), value: stats?.todayAppointments, icon: CalendarDays, perm: 'appointments:view', mod: 'appointments' },
      { key: 'checkedin', label: t('Checked-in patients'), value: stats?.checkedInAppointments, icon: UserCheck, perm: 'appointments:view', mod: 'appointments' },
      { key: 'waiting', label: t('Waiting patients'), value: waitingCount, icon: Clock3, perm: 'appointments:view', mod: 'appointments' },
      { key: 'pending', label: t('Pending bookings'), value: stats?.pendingActions?.appointments, icon: ClipboardList, perm: 'appointments:view', mod: 'appointments' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = allowed('patients:create') && moduleEnabled('patients')
      ? { label: t('Register patient'), nav: 'Patients', tab: '', intent: { openCreate: true }, icon: UserPlus }
      : null

    const secondary = [
      { label: t('Book appointment'), nav: 'Appointments', tab: 'Appointments', intent: { openCreate: true }, perm: 'appointments:create', mod: 'appointments', icon: CalendarDays },
      { label: t('Check in patient'), nav: 'Appointments', tab: 'Appointments', intent: { queueStatus: 'waiting' }, perm: 'appointments:edit', mod: 'appointments', icon: UserCheck },
      { label: t('Find patient'), nav: 'Patients', tab: '', perm: 'patients:view', mod: 'patients', icon: Users },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const admReqs = Array.isArray(rs.admissionRequestsList) ? rs.admissionRequestsList : []

    return (
      <>
        <RoleHeader title="Reception Desk" subtitle="Patient registration, check-ins, and appointment queue" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t("Today's appointment queue")}
          onViewAll={() => onNavigate('Appointments', 'Appointments')}
          loading={loading}
          error={error}
          emptyLabel={t('No appointments scheduled for today.')}
          columns={[t('Patient'), t('Doctor'), t('Time'), t('Token'), t('Status'), t('Action')]}
          rows={appts.slice(0, 8).map((a) => (
            <tr key={a.appointmentId}>
              <td data-label={t('Patient')}><b>{a.patientName || a.patientId}</b><br /><small>{a.patientId}</small></td>
              <td data-label={t('Doctor')}>{a.doctorName || '—'}</td>
              <td data-label={t('Time')}>{a.slotStart || '—'}</td>
              <td data-label={t('Token')}>{a.tokenNumber ? `#${a.tokenNumber}` : '—'}</td>
              <td data-label={t('Status')}><span className={`hd-status ${a.checkedIn ? 'confirmed' : 'pending'}`}>{titleFromKey(a.queueStatus || a.bookingStatus)}</span></td>
              <td data-label={t('Action')}>
                <button type="button" className="hd-row-cta" onClick={() => onNavigate('Appointments', 'Appointments', { appointmentId: a.appointmentId })}>
                  {a.checkedIn ? t('Open') : t('Check In')}
                </button>
              </td>
            </tr>
          ))}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Pending admission requests')}</h2>
            {allowed('admissions:view') && moduleEnabled('admissions') && (
              <button type="button" className="text-link" onClick={() => onNavigate('Admission & Discharge', 'Admissions')}>{t('View all')} <ChevronRight size={14} /></button>
            )}
          </div>
          {admReqs.length ? (
            <div className="hd-list">
              {admReqs.slice(0, 4).map((a) => (
                <button key={a.admissionId} type="button" className="hd-row-btn" onClick={() => onNavigate('Admission & Discharge', 'Admissions', { admissionId: a.admissionId })}>
                  <div className="hd-appt-main">
                    <b>{a.patientName || a.patientId}</b>
                    <small>{a.admissionId} · {titleFromKey(a.preferredCategory)}</small>
                  </div>
                  <span className="hd-status pending">{titleFromKey(a.status)}</span>
                </button>
              ))}
            </div>
          ) : <p className="hd-empty">{t('No pending admission requests.')}</p>}
        </section>
      </>
    )
  }

  // PART E — Laboratory
  if (role === 'lab_staff') {
    const queue = Array.isArray(rs.labQueueList) ? rs.labQueueList : []
    const nextPending = queue.find((b) => b.bookingStatus !== 'completed') || queue[0]

    const kpis = [
      { key: 'pending', label: t('Samples pending'), value: rs.awaitingCollection, icon: FlaskConical, perm: 'tests:view', mod: 'tests' },
      { key: 'processing', label: t('Tests processing'), value: (rs.collectedSamples || 0) + (rs.inProgressTests || 0), icon: Clock3, perm: 'tests:view', mod: 'tests' },
      { key: 'approval', label: t('Reports awaiting approval'), value: stats?.pendingTestReports, icon: ClipboardList, perm: 'tests:view', mod: 'tests' },
      { key: 'done', label: t('Completed reports'), value: rs.publishedReports, icon: FileCheck2, perm: 'tests:view', mod: 'tests' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = allowed('tests:view') && moduleEnabled('tests')
      ? { label: t('Open next pending test'), nav: 'Laboratory', tab: '', intent: nextPending ? { bookingId: nextPending.bookingId } : { status: 'pending' }, icon: FlaskConical }
      : null

    const secondary = [
      { label: t('Collect samples'), nav: 'Laboratory', tab: '', intent: { status: 'pending' }, perm: 'tests:edit', mod: 'tests', icon: FlaskConical },
      { label: t('Enter results'), nav: 'Laboratory', tab: '', intent: { status: 'sample_collected' }, perm: 'tests:edit', mod: 'tests', icon: ClipboardList },
      { label: t('Verify reports'), nav: 'Laboratory', tab: '', intent: { status: 'processing' }, perm: 'tests:approve', mod: 'tests', icon: FileCheck2 },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    return (
      <>
        <RoleHeader title="Laboratory Workspace" subtitle="Sample collection, result entry, and report verification" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t('Laboratory work queue')}
          onViewAll={() => onNavigate('Laboratory', '')}
          loading={loading}
          error={error}
          emptyLabel={t('No active test bookings right now.')}
          columns={[t('Patient'), t('Test'), t('Sample ID'), t('Stage'), t('Action')]}
          rows={queue.map((b) => (
            <tr key={b.bookingId}>
              <td data-label={t('Patient')}><b>{b.patientName || b.patientId}</b><br /><small>{b.bookingId}</small></td>
              <td data-label={t('Test')}>{(b.testNames || []).slice(0, 2).join(', ') || `${b.testCount} ${t('tests')}`}</td>
              <td data-label={t('Sample ID')}>{b.sampleId || '—'}</td>
              <td data-label={t('Stage')}><span className={`hd-status ${b.bookingStatus === 'completed' ? 'confirmed' : 'pending'}`}>{titleFromKey(b.bookingStatus)}</span></td>
              <td data-label={t('Action')}>
                <button type="button" className="hd-row-cta" onClick={() => onNavigate('Laboratory', '', { bookingId: b.bookingId })}>
                  {labNextAction(b, allowed, t)}
                </button>
              </td>
            </tr>
          ))}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Completed reports')}</h2>
            <button type="button" className="text-link" onClick={() => onNavigate('Laboratory', '', { status: 'completed' })}>{t('View all')} <ChevronRight size={14} /></button>
          </div>
          <p className="hd-empty">{formatNumber(rs.publishedReports || 0, language)} {t('verified reports published and available to doctors and patients.')}</p>
        </section>
      </>
    )
  }

  // PART F — Pharmacist
  if (role === 'pharmacist') {
    const rxList = Array.isArray(rs.pendingPrescriptionsList) ? rs.pendingPrescriptionsList : []
    const recentDisp = Array.isArray(rs.recentDispensingsList) ? rs.recentDispensingsList : []

    const kpis = [
      { key: 'rx', label: t('Pending prescriptions'), value: stats?.pendingPrescriptions, icon: Pill, perm: 'pharmacy:view', mod: 'pharmacy' },
      { key: 'partial', label: t('Partially dispensed'), value: rs.partiallyDispensed, icon: ClipboardList, perm: 'pharmacy:view', mod: 'pharmacy' },
      { key: 'low', label: t('Low-stock medicines'), value: stats?.lowStockCount, icon: Package, perm: 'pharmacy:view', mod: 'inventory' },
      { key: 'exp', label: t('Expiring batches'), value: stats?.expiringStockCount, icon: Clock3, perm: 'pharmacy:view', mod: 'inventory' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = allowed('pharmacy:dispense') && moduleEnabled('pharmacy')
      ? { label: t('Dispense prescription'), nav: 'Pharmacy', tab: 'Dispensing', icon: Pill }
      : null

    const secondary = [
      { label: t('Medicine search'), nav: 'Pharmacy', tab: 'Medicine Availability', perm: 'pharmacy:view', mod: 'pharmacy', icon: Package },
      { label: t('Pharmacy bills'), nav: 'Pharmacy', tab: 'Pharmacy Bills', perm: 'pharmacy:view', mod: 'pharmacy', icon: ReceiptText },
      { label: t('Request stock'), nav: 'Pharmacy', tab: 'Pharmacy Stock Requests', perm: 'pharmacy:view', mod: 'pharmacy', icon: Truck },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    return (
      <>
        <RoleHeader title="Pharmacy Workspace" subtitle="Active prescriptions awaiting dispensing and medicine stock" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t('Pending prescriptions')}
          onViewAll={() => onNavigate('Pharmacy', 'Prescriptions')}
          loading={loading}
          error={error}
          emptyLabel={t('No active prescriptions awaiting dispensing.')}
          columns={[t('Patient'), t('Prescription'), t('Doctor'), t('Status'), t('Action')]}
          rows={rxList.map((rx) => (
            <tr key={rx._id}>
              <td data-label={t('Patient')}><b>{rx.patientName || rx.patientId}</b><br /><small>{rx.patientId}</small></td>
              <td data-label={t('Prescription')}>{rx.prescriptionNumber}</td>
              <td data-label={t('Doctor')}>{rx.doctorName || '—'}</td>
              <td data-label={t('Status')}><span className="hd-status pending">{titleFromKey(rx.dispensingStatus)}</span></td>
              <td data-label={t('Action')}>
                <button type="button" className="hd-row-cta" onClick={() => onNavigate('Pharmacy', 'Dispensing', { prescriptionId: rx._id })}>
                  {t('Open prescription')}
                </button>
              </td>
            </tr>
          ))}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t("Today's dispensing activity")}</h2>
            <button type="button" className="text-link" onClick={() => onNavigate('Pharmacy', 'Dispensing')}>{t('View all')} <ChevronRight size={14} /></button>
          </div>
          {recentDisp.length ? (
            <div className="hd-list">
              {recentDisp.slice(0, 4).map((d) => (
                <button type="button" className="hd-row-btn" key={d.receiptNumber} onClick={() => onNavigate('Pharmacy', 'Dispensing', { receiptNumber: d.receiptNumber })}>
                  <div className="hd-appt-main">
                    <b>{d.receiptNumber} · {d.patientName || d.patientId}</b>
                    <small>{formatNumber(d.itemCount, language)} {t('items')}</small>
                  </div>
                  <span className="hd-slot">{formatCurrency(d.totalAmount || 0, language, 'INR')}</span>
                </button>
              ))}
            </div>
          ) : <p className="hd-empty">{t('No dispensing recorded today.')}</p>}
        </section>
      </>
    )
  }

  // PART G — Nursing
  if (role === 'nursing_staff') {
    const ns = rs.nursingSummary || {}
    const assignedAdmissions = Array.isArray(ns.assignedAdmissions) ? ns.assignedAdmissions : []
    const upcomingMeds = Array.isArray(ns.upcomingMedications) ? ns.upcomingMedications : []
    const safetyAlerts = Array.isArray(ns.safetyAlerts) ? ns.safetyAlerts : []
    const handovers = Array.isArray(ns.recentHandovers) ? ns.recentHandovers : []
    const firstAdm = assignedAdmissions[0]

    const kpis = [
      { key: 'assigned', label: t('Assigned patients'), value: ns.assignedPatients, icon: BedDouble, perm: 'nursing:view', mod: 'admissions' },
      { key: 'vitals', label: t('Vitals due'), value: ns.vitalsDue, icon: Stethoscope, perm: 'nursing:vitals', mod: 'admissions' },
      { key: 'mar', label: t('Medication tasks due'), value: ns.medicationsDue, icon: Pill, perm: 'nursing:mar', mod: 'admissions' },
      { key: 'tasks', label: t('Pending care tasks'), value: ns.pendingTasks, icon: ClipboardList, perm: 'nursing:tasks', mod: 'admissions' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = allowed('nursing:view') && moduleEnabled('admissions')
      ? { label: t('Open assigned patient'), nav: 'Nursing', tab: '', intent: firstAdm ? { admissionId: firstAdm.admissionId, tab: 'vitals' } : { tab: 'vitals' }, icon: BedDouble }
      : null

    const secondary = [
      { label: t('Record vitals'), nav: 'Nursing', tab: '', intent: { tab: 'vitals' }, perm: 'nursing:vitals', mod: 'admissions', icon: Stethoscope },
      { label: t('Medication tasks'), nav: 'Nursing', tab: '', intent: { tab: 'mar' }, perm: 'nursing:mar', mod: 'admissions', icon: Pill },
      { label: t('Shift handover'), nav: 'Nursing', tab: '', intent: { tab: 'tasks' }, perm: 'nursing:tasks', mod: 'admissions', icon: ClipboardList },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const admMap = new Map(assignedAdmissions.map((a) => [String(a._id), a]))
    const medRows = upcomingMeds.map((m) => {
      const adm = admMap.get(String(m.admission?._id || m.admission))
      return {
        key: `mar-${m._id}`,
        patient: m.patient?.fullName || m.patient?.patientId || '—',
        wardBed: adm ? `${adm.room?.roomNumber || '—'} / ${adm.bed?.bedNumber || '—'}` : '—',
        task: `${m.medicationName} ${m.dose} (${titleFromKey(m.status)})`,
        time: m.scheduledSlot || '—',
        actionLabel: m.status === 'delayed' ? t('Resolve Dose') : t('Record MAR'),
        intent: { admissionId: m.admission?.admissionId || adm?.admissionId || '', tab: 'mar', marId: m._id },
      }
    })
    const admFallbackRows = !medRows.length ? assignedAdmissions.slice(0, 6).map((adm) => ({
      key: `adm-${adm._id}`,
      patient: adm.patient?.fullName || adm.admissionId,
      wardBed: `${adm.room?.roomNumber || '—'} / ${adm.bed?.bedNumber || '—'}`,
      task: t('Patient vitals & care review'),
      time: t('Current shift'),
      actionLabel: t('Open patient'),
      intent: { admissionId: adm.admissionId, tab: 'vitals' },
    })) : []

    return (
      <>
        <RoleHeader title="Nursing & Bedside Care" subtitle="Assigned ward patients, due medications, vitals, and shift handovers" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t('Assigned care & medication queue')}
          onViewAll={() => onNavigate('Nursing', '', { tab: 'mar' })}
          loading={loading}
          error={error}
          emptyLabel={t('No assigned patients or scheduled doses right now.')}
          columns={[t('Patient'), t('Ward & bed'), t('Due care task'), t('Time'), t('Action')]}
          rows={[...medRows, ...admFallbackRows].slice(0, 8).map((r) => (
            <tr key={r.key}>
              <td data-label={t('Patient')}><b>{r.patient}</b></td>
              <td data-label={t('Ward & bed')}>{r.wardBed}</td>
              <td data-label={t('Due care task')}>{r.task}</td>
              <td data-label={t('Time')}>{r.time}</td>
              <td data-label={t('Action')}>
                <button type="button" className="hd-row-cta" onClick={() => onNavigate('Nursing', '', r.intent)}>
                  {r.actionLabel}
                </button>
              </td>
            </tr>
          ))}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Safety alerts & shift handovers')}</h2>
            <button type="button" className="text-link" onClick={() => onNavigate('Nursing', '', { tab: 'tasks' })}>{t('Handover')} <ChevronRight size={14} /></button>
          </div>
          {safetyAlerts.length || handovers.length ? (
            <div className="hd-list">
              {safetyAlerts.slice(0, 3).map((al, idx) => (
                <button key={`${al.admissionId}-${idx}`} type="button" className="hd-row-btn" onClick={() => onNavigate('Nursing', '', { admissionId: al.admissionId, tab: 'vitals' })}>
                  <div className="hd-appt-main">
                    <b>{al.patientName || al.admissionId}</b>
                    <small>{(al.reasons || []).join(', ')}</small>
                  </div>
                  <span className="hd-status pending">{t('Alert')}</span>
                </button>
              ))}
              {handovers.slice(0, 3).map((h) => (
                <button key={h._id} type="button" className="hd-row-btn" onClick={() => onNavigate('Nursing', '', { tab: 'tasks', handoverId: h._id })}>
                  <div className="hd-appt-main">
                    <b>{h.shiftLabel} · {h.outgoingNurse?.name || 'Nurse'}</b>
                    <small>{h.handoverNotes}</small>
                  </div>
                  <span className={`hd-status ${h.status === 'acknowledged' ? 'confirmed' : 'pending'}`}>{titleFromKey(h.status)}</span>
                </button>
              ))}
            </div>
          ) : <p className="hd-empty">{t('No safety alerts or handovers recorded.')}</p>}
        </section>
      </>
    )
  }

  // PART H — Ward Manager
  if (role === 'ward_manager') {
    const admReqs = Array.isArray(rs.admissionRequestsList) ? rs.admissionRequestsList : []
    const disReqs = Array.isArray(rs.dischargeRequestsList) ? rs.dischargeRequestsList : []

    const kpis = [
      { key: 'avail', label: t('Available beds'), value: stats?.availableBeds, icon: BedDouble, perm: 'admissions:view', mod: 'admissions' },
      { key: 'occ', label: t('Occupied beds'), value: stats?.occupiedBeds, icon: BedDouble, perm: 'admissions:view', mod: 'admissions' },
      { key: 'adm', label: t('Pending admissions'), value: stats?.pendingActions?.admissions, icon: ClipboardList, perm: 'admissions:view', mod: 'admissions' },
      { key: 'dis', label: t('Pending discharges'), value: stats?.pendingActions?.discharges, icon: FileCheck2, perm: 'discharges:view', mod: 'discharges' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = moduleEnabled('admissions') && allowed('admissions:create')
      ? { label: t('Admit patient'), nav: 'Admission & Discharge', tab: 'Admissions', intent: { openCreate: true }, icon: BedDouble }
      : moduleEnabled('admissions') && allowed('admissions:view')
        ? { label: t('Manage admissions'), nav: 'Admission & Discharge', tab: 'Admissions', intent: {}, icon: BedDouble }
        : null

    const secondary = [
      { label: t('Assign bed'), nav: 'Admission & Discharge', tab: 'Admissions', intent: { tab: 'rooms' }, perm: 'admissions:view', mod: 'admissions', icon: BedDouble },
      { label: t('Transfer patient'), nav: 'Admission & Discharge', tab: 'Admissions', intent: { status: 'admitted' }, perm: 'admissions:manage', mod: 'admissions', icon: ArrowRightLeft },
      { label: t('Manage discharge'), nav: 'Admission & Discharge', tab: 'Discharges', perm: 'discharges:view', mod: 'discharges', icon: FileCheck2 },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const wardRows = [
      ...admReqs.map((a) => ({
        key: a.admissionId,
        patient: a.patientName || a.patientId,
        sub: a.admissionId,
        status: titleFromKey(a.status),
        roomPref: titleFromKey(a.preferredCategory),
        reqText: a.isEmergency ? t('Emergency admission') : t('Bed allocation / review'),
        onClick: () => onNavigate('Admission & Discharge', 'Admissions', { admissionId: a.admissionId }),
      })),
      ...disReqs.map((d) => ({
        key: d.dischargeId,
        patient: d.patientName || d.patientId,
        sub: d.dischargeId,
        status: titleFromKey(d.status),
        roomPref: t('Discharge queue'),
        reqText: d.documentsComplete ? t('Ready for discharge') : t('Clearance / summary'),
        onClick: () => onNavigate('Admission & Discharge', 'Discharges', { dischargeId: d.dischargeId }),
      })),
    ]

    return (
      <>
        <RoleHeader title="Ward & Bed Management" subtitle="Bed availability, admission approvals, transfers, and discharges" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t('Admissions & discharges queue')}
          onViewAll={() => onNavigate('Admission & Discharge', 'Admissions')}
          loading={loading}
          error={error}
          emptyLabel={t('No pending admissions or discharges.')}
          columns={[t('Patient'), t('Status'), t('Ward / Queue'), t('Requirement'), t('Action')]}
          rows={wardRows.slice(0, 8).map((r) => (
            <tr key={r.key}>
              <td data-label={t('Patient')}><b>{r.patient}</b><br /><small>{r.sub}</small></td>
              <td data-label={t('Status')}><span className="hd-status pending">{r.status}</span></td>
              <td data-label={t('Ward / Queue')}>{r.roomPref}</td>
              <td data-label={t('Requirement')}>{r.reqText}</td>
              <td data-label={t('Action')}>
                <button type="button" className="hd-row-cta" onClick={r.onClick}>{t('Open record')}</button>
              </td>
            </tr>
          ))}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Room & bed overview')}</h2>
            <button type="button" className="text-link" onClick={() => onNavigate('Admission & Discharge', 'Rooms & Beds')}>{t('Open rooms & beds')} <ChevronRight size={14} /></button>
          </div>
          <p className="hd-empty">{formatNumber(stats?.availableBeds || 0, language)} {t('available')} · {formatNumber(stats?.occupiedBeds || 0, language)} {t('occupied')}</p>
        </section>
      </>
    )
  }

  // PART I — Accountant
  if (role === 'accountant') {
    const exceptions = Array.isArray(rs.reconciliationQueueList) ? rs.reconciliationQueueList : []
    const txns = Array.isArray(stats?.recentTransactions) ? stats.recentTransactions : []

    const kpis = [
      { key: 'today', label: t("Today's verified collections"), value: stats?.todayRevenue, icon: CreditCard, money: true, perm: 'accounts:view', mod: 'accounts' },
      { key: 'out', label: t('Outstanding balances'), value: rs.outstandingBalances, icon: Clock3, money: true, perm: 'accounts:view', mod: 'accounts' },
      { key: 'exp', label: t('Expenses'), value: rs.expensesToday, icon: ReceiptText, money: true, perm: 'accounts:view', mod: 'accounts' },
      { key: 'exc', label: t('Pending financial exceptions'), value: rs.pendingExceptionsCount, icon: FileCheck2, perm: 'accounts:view', mod: 'accounts' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = allowed('accounts:create') && moduleEnabled('accounts')
      ? { label: t('Collect payment'), nav: 'Accounts', tab: 'Transactions', icon: CreditCard }
      : { label: t('View transactions'), nav: 'Accounts', tab: 'Transactions', icon: CreditCard }

    const secondary = [
      { label: t('Invoices'), nav: 'Accounts', tab: 'Invoices', perm: 'accounts:view', mod: 'accounts', icon: ReceiptText },
      { label: t('Refunds'), nav: 'Accounts', tab: 'Refund Management', perm: 'accounts:view', mod: 'accounts', icon: ArrowRightLeft },
      { label: t('Reconciliation'), nav: 'Accounts', tab: 'Reconciliation', perm: 'accounts:view', mod: 'accounts', icon: FileCheck2 },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    const acctRows = [
      ...exceptions.map((ex) => ({
        key: `exc-${ex.paymentId}`,
        ref: ex.patientName || ex.paymentId,
        sub: `${ex.paymentId} · ${titleFromKey(ex.serviceType)}`,
        amount: formatCurrency(ex.amount || 0, language, ex.currency || 'INR'),
        status: t('Exception'),
        actionLabel: t('Resolve'),
        onClick: () => onNavigate('Accounts', 'Reconciliation', { paymentId: ex.paymentId }),
      })),
      ...txns.slice(0, 6).map((row) => ({
        key: `txn-${row.paymentId}`,
        ref: row.patientName || row.patientId || row.paymentId,
        sub: `${row.paymentId} · ${titleFromKey(row.serviceType)}`,
        amount: formatCurrency(row.amount || 0, language, row.currency || 'INR'),
        status: titleFromKey(row.status),
        actionLabel: t('Open'),
        onClick: () => onNavigate('Accounts', 'Transactions', { paymentId: row.paymentId }),
      })),
    ]

    return (
      <>
        <RoleHeader title="Accounts & Billing" subtitle="Verified collections, pending balances, invoices, and reconciliation" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t('Collections & reconciliation queue')}
          onViewAll={() => onNavigate('Accounts', 'Transactions')}
          loading={loading}
          error={error}
          emptyLabel={t('No pending collections or reconciliation items.')}
          columns={[t('Patient / Reference'), t('Service'), t('Amount'), t('Status'), t('Action')]}
          rows={acctRows.slice(0, 8).map((r) => (
            <tr key={r.key}>
              <td data-label={t('Patient / Reference')}><b>{r.ref}</b></td>
              <td data-label={t('Service')}>{r.sub}</td>
              <td data-label={t('Amount')}>{r.amount}</td>
              <td data-label={t('Status')}><span className={`hd-status ${r.status === 'Captured' ? 'confirmed' : 'pending'}`}>{r.status}</span></td>
              <td data-label={t('Action')}><button type="button" className="hd-row-cta" onClick={r.onClick}>{r.actionLabel}</button></td>
            </tr>
          ))}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Account Reports & Refunds')}</h2>
            <button type="button" className="text-link" onClick={() => onNavigate('Accounts', 'Account Reports')}>{t('Open Account Reports')} <ChevronRight size={14} /></button>
          </div>
          <p className="hd-empty">{formatNumber(rs.pendingRefundsCount || 0, language)} {t('pending refunds')} · {formatNumber(rs.invoicesCount || 0, language)} {t('total invoices')}</p>
        </section>
      </>
    )
  }

  // PART J — Inventory Manager
  if (role === 'inventory_manager') {
    const reqs = Array.isArray(rs.stockRequestsList) ? rs.stockRequestsList : []
    const pos = Array.isArray(rs.recentPurchaseOrders) ? rs.recentPurchaseOrders : []

    const kpis = [
      { key: 'low', label: t('Low-stock items'), value: stats?.lowStockCount, icon: Package, perm: 'inventory:view', mod: 'inventory' },
      { key: 'exp', label: t('Expiring batches'), value: stats?.expiringStockCount, icon: Clock3, perm: 'inventory:view', mod: 'inventory' },
      { key: 'req', label: t('Pending stock requests'), value: rs.pendingStockRequestsCount, icon: ClipboardList, perm: 'inventory:view', mod: 'inventory' },
      { key: 'po', label: t('Open purchase orders'), value: rs.openPurchaseOrders, icon: Truck, perm: 'purchase:view', mod: 'inventory' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = allowed('purchase:view') && moduleEnabled('inventory')
      ? { label: t('Review stock requests'), nav: 'Inventory', tab: 'Inventory Stock Requests', icon: ClipboardList }
      : null

    const secondary = [
      { label: t('Create purchase order'), nav: 'Inventory', tab: 'Purchase Orders', perm: 'purchase:manage', mod: 'inventory', icon: Truck },
      { label: t('Receive stock'), nav: 'Inventory', tab: 'Goods Receipt', perm: 'purchase:view', mod: 'inventory', icon: Package },
      { label: t('Check inventory'), nav: 'Inventory', tab: 'Inventory', perm: 'inventory:view', mod: 'inventory', icon: Package },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    return (
      <>
        <RoleHeader title="Inventory & Procurement" subtitle="Incoming pharmacy stock requests, purchase orders, and batch levels" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t('Incoming stock requests')}
          onViewAll={() => onNavigate('Inventory', 'Inventory Stock Requests')}
          loading={loading}
          error={error}
          emptyLabel={t('No pending stock requests right now.')}
          columns={[t('Medicine / Item'), t('Requested qty'), t('Available qty'), t('Status'), t('Action')]}
          rows={reqs.map((r) => (
            <tr key={r._id}>
              <td data-label={t('Medicine / Item')}><b>{r.medicineName || r.requestNumber}</b><br /><small>{r.requestNumber}</small></td>
              <td data-label={t('Requested qty')}>{formatNumber(r.requestedQuantity, language)}</td>
              <td data-label={t('Available qty')}>{formatNumber(r.availableQuantity, language)}</td>
              <td data-label={t('Status')}><span className="hd-status pending">{titleFromKey(r.status)}</span></td>
              <td data-label={t('Action')}>
                <button type="button" className="hd-row-cta" onClick={() => onNavigate('Inventory', 'Inventory Stock Requests', { requestNumber: r.requestNumber })}>
                  {t('Review request')}
                </button>
              </td>
            </tr>
          ))}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Recent purchase orders')}</h2>
            <button type="button" className="text-link" onClick={() => onNavigate('Inventory', 'Purchase Orders')}>{t('View all')} <ChevronRight size={14} /></button>
          </div>
          {pos.length ? (
            <div className="hd-list">
              {pos.slice(0, 4).map((po) => (
                <button type="button" className="hd-row-btn" key={po.orderNumber} onClick={() => onNavigate('Inventory', 'Purchase Orders', { orderNumber: po.orderNumber })}>
                  <div className="hd-appt-main">
                    <b>{po.orderNumber}</b>
                    <small>{po.supplierName || '—'}</small>
                  </div>
                  <span className={`hd-status ${po.status === 'received' ? 'confirmed' : 'pending'}`}>{titleFromKey(po.status)}</span>
                </button>
              ))}
            </div>
          ) : <p className="hd-empty">{t('No purchase orders recorded yet.')}</p>}
        </section>
      </>
    )
  }

  // PART K — HR Manager
  if (role === 'hr_manager') {
    const leaves = Array.isArray(rs.pendingLeaveList) ? rs.pendingLeaveList : []
    const deptStaff = Array.isArray(rs.departmentStaffing) ? rs.departmentStaffing : []

    const kpis = [
      { key: 'emp', label: t('Active employees'), value: rs.activeEmployees, icon: Users, perm: 'users:view', mod: '' },
      { key: 'pres', label: t('Employees present today'), value: rs.presentTodayCount, icon: UserCheck, perm: 'users:view', mod: '' },
      { key: 'leave', label: t('Pending leave requests'), value: rs.pendingLeavesCount, icon: CalendarCheck2, perm: 'users:view', mod: '' },
      { key: 'duty', label: t('Upcoming duty assignments'), value: rs.upcomingDutiesCount, icon: CalendarDays, perm: 'users:view', mod: '' },
    ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod))

    const primary = allowed('users:create')
      ? { label: t('Onboard employee'), nav: 'Doctors & Staff', tab: 'Staff', intent: { openCreate: true }, icon: UserPlus }
      : null

    const secondary = [
      { label: t('Attendance'), nav: 'HR & Duty Roster', tab: '', intent: { tab: 'attendance' }, perm: 'users:view', mod: '', icon: Clock3 },
      { label: t('Duty roster'), nav: 'HR & Duty Roster', tab: '', intent: { tab: 'roster' }, perm: 'users:view', mod: '', icon: CalendarDays },
      { label: t('Leave approvals'), nav: 'HR & Duty Roster', tab: '', intent: { tab: 'leaves' }, perm: 'users:view', mod: '', icon: CalendarCheck2 },
    ].filter((a) => allowed(a.perm) && moduleEnabled(a.mod))

    return (
      <>
        <RoleHeader title="HR & Staff Operations" subtitle="Employee onboarding, daily attendance, rosters, and leave approvals" t={t} />
        <KpiGrid cards={kpis} loading={loading} error={error} language={language} t={t} />
        <ActionBar primary={primary} secondary={secondary} onNavigate={onNavigate} />
        <WorkQueueTable
          title={t('Pending leave & HR actions')}
          onViewAll={() => onNavigate('HR & Duty Roster', '', { tab: 'leaves' })}
          loading={loading}
          error={error}
          emptyLabel={t('No pending leave requests.')}
          columns={[t('Employee'), t('Action'), t('Dates / Role'), t('Status'), t('Action')]}
          rows={leaves.map((l) => (
            <tr key={l._id}>
              <td data-label={t('Employee')}><b>{l.employeeName || '—'}</b><br /><small>{l.employeeId || titleFromKey(l.role)}</small></td>
              <td data-label={t('Action')}>{titleFromKey(l.leaveType)}</td>
              <td data-label={t('Dates / Role')}>{String(l.startDate || '').slice(0, 10)} → {String(l.endDate || '').slice(0, 10)}</td>
              <td data-label={t('Status')}><span className="hd-status pending">{titleFromKey(l.status)}</span></td>
              <td data-label={t('Action')}>
                <button type="button" className="hd-row-cta" onClick={() => onNavigate('HR & Duty Roster', '', { tab: 'leaves' })}>{t('Open record')}</button>
              </td>
            </tr>
          ))}
          t={t}
        />
        <section className="hd-section">
          <div className="hd-section-head">
            <h2>{t('Department staffing')}</h2>
            <button type="button" className="text-link" onClick={() => onNavigate('Doctors & Staff', 'Departments')}>{t('View all')} <ChevronRight size={14} /></button>
          </div>
          {deptStaff.length ? (
            <div className="hd-list">
              {deptStaff.slice(0, 4).map((d) => (
                <button key={d._id || d.name} type="button" className="hd-row-btn" onClick={() => onNavigate('Doctors & Staff', 'Departments')}>
                  <div className="hd-appt-main"><b>{d.name}</b></div>
                  <span className="hd-slot">{formatNumber(d.doctorCount || 0, language)} {t('doctors')}</span>
                </button>
              ))}
            </div>
          ) : <p className="hd-empty">{t('No active departments configured.')}</p>}
        </section>
      </>
    )
  }

  // PART N — Custom Roles (permission-derived, never unrestricted Hospital Admin stats)
  const customKpis = [
    { key: 'appts', label: t("Today's appointments"), value: stats?.todayAppointments, icon: CalendarDays, perm: 'appointments:view', mod: 'appointments' },
    { key: 'tests', label: t('Pending lab tests'), value: stats?.pendingActions?.laboratory, icon: FlaskConical, perm: 'tests:view', mod: 'tests' },
    { key: 'rx', label: t('Pending prescriptions'), value: stats?.pendingPrescriptions, icon: Pill, perm: 'pharmacy:view', mod: 'pharmacy' },
    { key: 'beds', label: t('Available beds'), value: stats?.availableBeds, icon: BedDouble, perm: 'admissions:view', mod: 'admissions' },
  ].filter((c) => allowed(c.perm) && moduleEnabled(c.mod)).slice(0, 4)

  const customActions = [
    { label: t('My Workspace'), nav: 'My Workspace', tab: '', perm: '', mod: '', icon: Clock3 },
    { label: t('Appointments'), nav: 'Appointments', tab: 'Appointments', perm: 'appointments:view', mod: 'appointments', icon: CalendarDays },
    { label: t('Patients'), nav: 'Patients', tab: '', perm: 'patients:view', mod: 'patients', icon: Users },
    { label: t('Laboratory'), nav: 'Laboratory', tab: '', perm: 'tests:view', mod: 'tests', icon: FlaskConical },
  ].filter((a) => (!a.perm || allowed(a.perm)) && moduleEnabled(a.mod))

  return (
    <>
      <RoleHeader title={user?.customRoleName || 'Staff Workspace'} subtitle="Assigned tasks, attendance, and authorized modules" t={t} />
      <KpiGrid cards={customKpis} loading={loading} error={error} language={language} t={t} />
      <ActionBar primary={customActions[0]} secondary={customActions.slice(1, 4)} onNavigate={onNavigate} />
      <section className="hd-section">
        <div className="hd-section-head">
          <h2>{t('Authorized work queues')}</h2>
        </div>
        <p className="hd-empty">{t('Use the navigation menu or quick actions above to open your authorized department workflows.')}</p>
      </section>
    </>
  )
}
