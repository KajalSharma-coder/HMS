import { useEffect, useMemo, useState } from 'react'
import { ImagePlus, Save, Building2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { hospitalService } from '../../services/hospital.service'
import { useCustomization } from '../../customization/useCustomization'
import './BrandingPage.css'

const empty = { displayName: '', email: '', phone: '', address: '', primaryColor: '#176c75', secondaryColor: '#56b6a5', welcomeMessage: '', logoUrl: '', bannerUrl: '' }
const accepted = new Set(['image/png', 'image/jpeg'])

export default function BrandingPage({ user }) {
  const { t } = useCustomization()
  const hospitalId = user?.hospital?.id || user?.hospital?._id
  const [form, setForm] = useState(empty)
  const [files, setFiles] = useState({ logo: null, banner: null })
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const previews = useMemo(() => ({ logo: files.logo ? URL.createObjectURL(files.logo) : '', banner: files.banner ? URL.createObjectURL(files.banner) : '' }), [files])
  useEffect(() => () => { Object.values(previews).filter(Boolean).forEach((url) => URL.revokeObjectURL(url)) }, [previews])
  useEffect(() => {
    let active = true
    hospitalService.getBranding(hospitalId).then(({ data }) => { if (active) setForm({ ...empty, ...data.data.branding }) }).catch(() => toast.error(t('Could not load hospital branding.'))).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [hospitalId, t])
  const update = (key, value) => setForm((old) => ({ ...old, [key]: value }))
  async function save(event) {
    event.preventDefault()
    if (!hospitalId) return
    setBusy(true)
    try {
      await hospitalService.updateBranding(hospitalId, { displayName: form.displayName, email: form.email, phone: form.phone, address: form.address, primaryColor: form.primaryColor, secondaryColor: form.secondaryColor, welcomeMessage: form.welcomeMessage })
      for (const asset of ['logo', 'banner']) {
        const file = files[asset]
        if (file) await hospitalService.uploadBrandingImage(hospitalId, asset, await file.arrayBuffer(), file.type)
      }
      const { data } = await hospitalService.getBranding(hospitalId)
      setForm({ ...empty, ...data.data.branding }); setFiles({ logo: null, banner: null }); toast.success(t('Hospital branding saved.'))
    } catch (error) { toast.error(error.response?.data?.message || t('Unable to save branding. Please check the image format and size.')) }
    finally { setBusy(false) }
  }
  function chooseFile(asset, file) {
    if (!file) return
    if (!accepted.has(file.type) || file.size > 2 * 1024 * 1024) { toast.error(t('Choose a PNG or JPEG image under 2 MB.')); return }
    setFiles((old) => ({ ...old, [asset]: file }))
  }
  if (loading) return <div className="chart-empty" role="status">{t('Loading branding settings…')}</div>
  return <div className="custom-page branding-page">
    <div className="custom-heading"><div><span className="eyebrow">{t('Hospital settings')}</span><h1>{t('Hospital branding')}</h1><p>{t('Manage the identity patients see in the portal.')}</p></div></div>
    <form className="panel branding-form" onSubmit={save}>
      <div className="branding-preview" style={{ '--brand-preview': form.primaryColor, '--brand-secondary-preview': form.secondaryColor }}>
        {files.banner ? <img className="branding-banner-preview" src={previews.banner} alt="Selected banner preview"/> : form.bannerUrl ? <img className="branding-banner-preview" src={form.bannerUrl} alt="Current hospital banner"/> : <div className="branding-banner-placeholder"/>}
        <div className="branding-preview-hospital">{files.logo ? <img src={previews.logo} alt="Selected logo preview"/> : form.logoUrl ? <img src={form.logoUrl} alt="Current hospital logo"/> : <span><Building2 size={22}/></span>}<div><strong>{form.displayName || t('Hospital name')}</strong><small>{form.welcomeMessage || t('Welcome message preview')}</small></div></div>
      </div>
      <div className="branding-fields">
        <label>{t('Display name')}<input maxLength={120} minLength={2} required value={form.displayName} onChange={(e) => update('displayName', e.target.value)} /></label>
        <label>{t('Contact email')}<input type="email" maxLength={254} value={form.email} onChange={(e) => update('email', e.target.value)} /></label>
        <label>{t('Contact phone')}<input type="tel" maxLength={24} value={form.phone} onChange={(e) => update('phone', e.target.value)} /></label>
        <label>{t('Address')}<textarea maxLength={400} rows={3} value={form.address} onChange={(e) => update('address', e.target.value)} /></label>
        <label>{t('Primary color')}<span className="brand-color-input"><input aria-label={t('Primary color')} type="color" value={form.primaryColor} onChange={(e) => update('primaryColor', e.target.value)} /><code>{form.primaryColor}</code></span></label>
        <label>{t('Secondary color')}<span className="brand-color-input"><input aria-label={t('Secondary color')} type="color" value={form.secondaryColor} onChange={(e) => update('secondaryColor', e.target.value)} /><code>{form.secondaryColor}</code></span></label>
        <label className="full-field">{t('Portal welcome message')}<textarea maxLength={300} rows={3} value={form.welcomeMessage} onChange={(e) => update('welcomeMessage', e.target.value)} /></label>
        {['logo','banner'].map((asset) => <label className="branding-upload" key={asset}><span>{asset === 'logo' ? t('Hospital logo') : t('Optional portal banner')}<small>{t('PNG or JPEG · max 2 MB · max 4 megapixels')}</small></span><span className="file-picker"><ImagePlus size={17}/>{files[asset]?.name || t('Choose image')}<input aria-label={asset === 'logo' ? t('Hospital logo') : t('Optional portal banner')} type="file" accept="image/png,image/jpeg" onChange={(e) => chooseFile(asset, e.target.files?.[0])}/></span></label>)}
      </div>
      <div className="branding-actions"><p>{t('Images are stored with generated filenames. Existing invoice snapshots are not changed.')}</p><button className="primary-btn" disabled={busy}><Save size={15}/>{busy ? t('Saving…') : t('Save branding')}</button></div>
    </form>
  </div>
}
