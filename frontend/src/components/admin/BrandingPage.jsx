import { useEffect, useMemo, useState } from 'react'
import { ImagePlus, Save, Building2, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { hospitalService } from '../../services/hospital.service'
import { useCustomization } from '../../customization/useCustomization'
import './BrandingPage.css'

const empty = { displayName: '', email: '', phone: '', address: '', primaryColor: '#176c75', secondaryColor: '#56b6a5', welcomeMessage: '', logoUrl: '', bannerUrl: '', externalLogoUrl: '' }
const accepted = new Set(['image/png', 'image/jpeg', 'image/webp'])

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
    hospitalService.getBranding(hospitalId).then(({ data }) => {
      if (active) {
        const b = data.data.branding || {}
        setForm({ ...empty, ...b, externalLogoUrl: b.logoSource === 'url' ? (b.logoUrl || '') : '' })
      }
    }).catch(() => toast.error(t('Could not load hospital branding.'))).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [hospitalId, t])
  const update = (key, value) => setForm((old) => ({ ...old, [key]: value }))
  async function save(event) {
    event.preventDefault()
    if (!hospitalId) return
    setBusy(true)
    try {
      await hospitalService.updateBranding(hospitalId, {
        displayName: form.displayName,
        email: form.email,
        phone: form.phone,
        address: form.address,
        primaryColor: form.primaryColor,
        secondaryColor: form.secondaryColor,
        welcomeMessage: form.welcomeMessage,
        ...(form.externalLogoUrl.trim() && !files.logo ? { logoUrl: form.externalLogoUrl.trim() } : {}),
      })
      for (const asset of ['logo', 'banner']) {
        const file = files[asset]
        if (file) await hospitalService.uploadBrandingImage(hospitalId, asset, await file.arrayBuffer(), file.type)
      }
      const { data } = await hospitalService.getBranding(hospitalId)
      const b = data.data.branding || {}
      setForm({ ...empty, ...b, externalLogoUrl: b.logoSource === 'url' ? (b.logoUrl || '') : '' }); setFiles({ logo: null, banner: null }); toast.success(t('Hospital branding saved.'))
    } catch (error) { toast.error(error.response?.data?.message || t('Unable to save branding. Please check the image format and size.')) }
    finally { setBusy(false) }
  }
  function chooseFile(asset, file) {
    if (!file) return
    if (!accepted.has(file.type) || file.size > 2 * 1024 * 1024) { toast.error(t('Choose a PNG, JPEG, or WebP image under 2 MB.')); return }
    setFiles((old) => ({ ...old, [asset]: file }))
    if (asset === 'logo') update('externalLogoUrl', '')
  }
  async function removeAsset(asset) {
    if (!hospitalId) return
    setBusy(true)
    try {
      await api.delete(`/hospitals/${hospitalId}/branding/${asset}`)
      setFiles((old) => ({ ...old, [asset]: null }))
      update(asset === 'logo' ? 'logoUrl' : 'bannerUrl', '')
      if (asset === 'logo') update('externalLogoUrl', '')
      toast.success(t('Branding image removed.'))
    } catch { toast.error(t('Could not remove branding image.')) }
    finally { setBusy(false) }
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
        <label>{t('Hospital logo external HTTPS URL (optional)')}<input type="url" placeholder="https://example.com/hospital-logo.png" value={form.externalLogoUrl} onChange={(e) => { update('externalLogoUrl', e.target.value); if (e.target.value) setFiles((old) => ({ ...old, logo: null })) }} /></label>
        {['logo','banner'].map((asset) => <div className="branding-upload" key={asset}><span>{asset === 'logo' ? t('Hospital logo (device upload)') : t('Optional portal banner')}<small>{t('PNG, JPEG, or WebP · max 2 MB · max 4 megapixels')}</small></span><div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><label className="file-picker"><ImagePlus size={17}/>{files[asset]?.name || t('Choose image')}<input aria-label={asset === 'logo' ? t('Hospital logo') : t('Optional portal banner')} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => chooseFile(asset, e.target.files?.[0])}/></label>{(form[`${asset}Url`] || files[asset]) && <button type="button" className="btn-secondary" onClick={() => removeAsset(asset)} disabled={busy}><Trash2 size={14}/> {t('Remove')}</button>}</div></div>)}
      </div>
      <div className="branding-actions"><p>{t('Images are stored with generated filenames. Existing invoice snapshots are not changed.')}</p><button className="primary-btn" disabled={busy}><Save size={15}/>{busy ? t('Saving…') : t('Save branding')}</button></div>
    </form>
  </div>
}
