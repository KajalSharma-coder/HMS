import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Check, Copy, Download, ExternalLink, Info } from 'lucide-react'
import { hospitalService } from '../../services/hospital.service'
import { Modal } from '../ui/Modal'
import { useCustomization } from '../../customization/useCustomization'

const accessibilityNotice = {
  local: 'Local development link — only reachable on this computer. Set PUBLIC_PORTAL_URL for mobile or external access.',
  lan: 'LAN test link — reachable by phones on the same local network.',
  preview: 'Private preview link — requires preview authentication. Set PUBLIC_PORTAL_URL to a public HTTPS URL for patients.',
  public: 'Public HTTPS patient portal link — ready for patient mobile scanning.',
}

export default function HospitalQrDialog({ hospitalId, onClose }) {
  const { t } = useCustomization()
  const [qr, setQr] = useState(null)
  const [error, setError] = useState('')
  const [copiedKey, setCopiedKey] = useState('')

  useEffect(() => {
    let live = true
    hospitalService
      .getQr(hospitalId)
      .then(async ({ data }) => {
        const item = data.data
        const image = await QRCode.toDataURL(item.url, {
          width: 320,
          margin: 2,
          color: { dark: '#087E8B', light: '#ffffff' },
        })
        if (live) setQr({ ...item, image })
      })
      .catch((e) => {
        if (live) setError(e.response?.data?.message || t('Could not generate QR code'))
      })
    return () => {
      live = false
    }
  }, [hospitalId, t])

  async function copyLink(value, key = 'primary') {
    if (!value) return
    try {
      await navigator.clipboard?.writeText(value)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(''), 2000)
    } catch {
      // Clipboard may be unavailable in non-secure contexts
    }
  }

  return (
    <Modal isOpen onClose={onClose} title={t('Patient portal QR code')}>
      <div className="qr-dialog">
        {qr ? (
          <>
            {qr.logoUrl && (
              <img className="qr-hospital-logo" src={qr.logoUrl} alt={`${qr.hospitalName} logo`} />
            )}
            <b>{qr.hospitalName}</b>
            <img src={qr.image} alt={`QR code for ${qr.hospitalName} patient portal`} />
            <div className="qr-url-row">
              <a href={qr.url} target="_blank" rel="noreferrer">
                <ExternalLink size={15} />
                <span>{qr.url}</span>
              </a>
              <button type="button" className="btn-secondary" onClick={() => copyLink(qr.url, 'primary')}>
                {copiedKey === 'primary' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === 'primary' ? t('Copied') : t('Copy')}</span>
              </button>
            </div>
            {qr.localUrl && qr.localUrl !== qr.url && (
              <div className="qr-url-row">
                <a href={qr.localUrl} target="_blank" rel="noreferrer">
                  <ExternalLink size={15} />
                  <span>{t('Localhost')}: {qr.localUrl}</span>
                </a>
                <button type="button" className="btn-secondary" onClick={() => copyLink(qr.localUrl, 'local')}>
                  {copiedKey === 'local' ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedKey === 'local' ? t('Copied') : t('Copy')}</span>
                </button>
              </div>
            )}
            {qr.outdatedConfiguredUrl && (
              <p className="qr-accessibility-note is-non-public" role="status">
                <Info size={14} />
                <span>{t('Configured portal URL had an outdated IP; using active LAN IP instead.')}</span>
              </p>
            )}
            <p className={`qr-accessibility-note ${qr.isPubliclyAccessible ? 'is-public' : 'is-non-public'}`}>
              <Info size={14} />
              <span>{t(accessibilityNotice[qr.accessibility] || accessibilityNotice.local)}</span>
            </p>
            <a
              className="primary-btn"
              href={qr.image}
              download={`${qr.hospitalName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-patient-portal-qr.png`}
            >
              <Download size={16} /> {t('Download QR')}
            </a>
          </>
        ) : (
          <p>{error || t('Preparing QR code…')}</p>
        )}
      </div>
    </Modal>
  )
}
