import { useCallback, useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Edit3,
  Eye,
  Film,
  Globe,
  Image as ImageIcon,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import api from '../../services/api'
import { useCustomization } from '../../customization/useCustomization'
import './TestimonialsPage.css'

const EMPTY_FORM = {
  organizationName: '',
  logoUrl: '',
  clientName: '',
  designation: '',
  testimonialText: '',
  translatedQuotes: { en: '', hi: '', mr: '', gu: '', te: '' },
  videoUrl: '',
  thumbnailUrl: '',
  published: false,
  consentConfirmed: false,
}

function isEmbedUrl(url) {
  return /^https:\/\/(www\.youtube-nocookie\.com\/embed\/|player\.vimeo\.com\/video\/)/i.test(String(url || ''))
}

function previewMediaSrc(url) {
  const val = String(url || '').trim()
  if (val.startsWith('/api/v1/public/testimonials/media/')) {
    return val.replace('/api/v1/public/testimonials/media/', '/api/v1/testimonials/media/')
  }
  return val
}

export default function TestimonialsPage() {
  const { t } = useCustomization()
  const [items, setItems] = useState([])
  const [storageStatus, setStorageStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadingKind, setUploadingKind] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState('')
  const [form, setForm] = useState(EMPTY_FORM)
  const [showTranslations, setShowTranslations] = useState(false)
  const [previewItem, setPreviewItem] = useState(null)
  const [previewPlaying, setPreviewPlaying] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get('/testimonials')
      setItems(res.data?.data?.testimonials || [])
      setStorageStatus(res.data?.data?.storageStatus || null)
    } catch (err) {
      toast.error(t(err?.response?.data?.message || 'Could not load testimonials'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  function openCreate() {
    setEditingId('')
    setForm(EMPTY_FORM)
    setShowTranslations(false)
    setModalOpen(true)
  }

  function openEdit(item) {
    setEditingId(item._id)
    setForm({
      organizationName: item.organizationName || '',
      logoUrl: item.logoUrl || '',
      clientName: item.clientName || '',
      designation: item.designation || '',
      testimonialText: item.testimonialText || '',
      translatedQuotes: {
        en: item.translatedQuotes?.en || '',
        hi: item.translatedQuotes?.hi || '',
        mr: item.translatedQuotes?.mr || '',
        gu: item.translatedQuotes?.gu || '',
        te: item.translatedQuotes?.te || '',
      },
      videoUrl: item.videoUrl || '',
      thumbnailUrl: item.thumbnailUrl || '',
      published: Boolean(item.published),
      consentConfirmed: Boolean(item.consentConfirmed),
    })
    setShowTranslations(
      Boolean(
        item.translatedQuotes?.en ||
          item.translatedQuotes?.hi ||
          item.translatedQuotes?.mr ||
          item.translatedQuotes?.gu ||
          item.translatedQuotes?.te
      )
    )
    setModalOpen(true)
  }

  async function handleFileUpload(kind, file) {
    if (!file) return
    const maxBytes = kind === 'video' ? 25 * 1024 * 1024 : 5 * 1024 * 1024
    if (file.size > maxBytes) {
      toast.error(kind === 'video' ? t('Video exceeds maximum allowed size (25 MB)') : t('Image exceeds maximum allowed size (5 MB)'))
      return
    }
    setUploadingKind(kind)
    try {
      const buf = await file.arrayBuffer()
      const res = await api.post(`/testimonials/upload?kind=${encodeURIComponent(kind)}`, buf, {
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
        },
        transformRequest: [(data) => data],
      })
      const url = res.data?.data?.url || ''
      if (kind === 'logo') setForm((prev) => ({ ...prev, logoUrl: url }))
      if (kind === 'thumbnail') setForm((prev) => ({ ...prev, thumbnailUrl: url }))
      if (kind === 'video') setForm((prev) => ({ ...prev, videoUrl: url }))
      toast.success(t('Media uploaded'))
    } catch (err) {
      toast.error(t(err?.response?.data?.message || 'Upload failed'))
    } finally {
      setUploadingKind('')
    }
  }

  async function handleSave(e) {
    e.preventDefault()
    if (form.published && !form.consentConfirmed) {
      toast.error(t('Client permission confirmation is required before publishing.'))
      return
    }
    setSaving(true)
    try {
      if (editingId) {
        await api.patch(`/testimonials/${editingId}`, form)
        toast.success(t('Testimonial updated'))
      } else {
        await api.post('/testimonials', form)
        toast.success(t('Testimonial created'))
      }
      setModalOpen(false)
      await loadAll()
    } catch (err) {
      toast.error(t(err?.response?.data?.message || 'Could not save testimonial'))
    } finally {
      setSaving(false)
    }
  }

  async function togglePublish(item) {
    if (!item.published && !item.consentConfirmed) {
      toast.error(t('Confirm client permission in Edit before publishing.'))
      return
    }
    try {
      await api.patch(`/testimonials/${item._id}`, { published: !item.published })
      toast.success(!item.published ? t('Testimonial published') : t('Testimonial unpublished'))
      await loadAll()
    } catch (err) {
      toast.error(t(err?.response?.data?.message || 'Could not update status'))
    }
  }

  async function handleDelete(item) {
    if (!window.confirm(t('Delete this testimonial permanently?'))) return
    try {
      await api.delete(`/testimonials/${item._id}`)
      toast.success(t('Testimonial deleted'))
      await loadAll()
    } catch (err) {
      toast.error(t(err?.response?.data?.message || 'Could not delete testimonial'))
    }
  }

  async function moveOrder(index, delta) {
    const target = index + delta
    if (target < 0 || target >= items.length) return
    const next = [...items]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    setItems(next)
    try {
      const res = await api.patch('/testimonials/reorder', { orderedIds: next.map((x) => x._id) })
      setItems(res.data?.data?.testimonials || next)
      toast.success(t('Display order updated'))
    } catch {
      toast.error(t('Could not reorder testimonials'))
      await loadAll()
    }
  }

  return (
    <div className="tm-page">
      <div className="tm-header">
        <div>
          <h1>{t('Client Testimonials')}</h1>
          <p>{t('Manage verified hospital & client testimonials, logos, and videos displayed on the Careflow HMS homepage.')}</p>
        </div>
        <div className="tm-actions">
          <button type="button" className="btn-secondary" onClick={loadAll} disabled={loading}>
            <RefreshCw size={15} /> {t('Refresh')}
          </button>
          <button type="button" className="primary-btn" onClick={openCreate} data-testid="add-testimonial-btn">
            <Plus size={15} /> {t('Add Testimonial')}
          </button>
        </div>
      </div>

      {storageStatus && !storageStatus.ready && (
        <div className="tm-alert" role="status">
          {t('Persistent object storage is not configured. External HTTPS image/video URLs can still be used, or configure FILE_STORAGE_PROVIDER=s3/r2 for uploads.')}
        </div>
      )}

      {loading ? (
        <div className="tm-empty">{t('Loading testimonials...')}</div>
      ) : items.length === 0 ? (
        <div className="tm-empty">
          <p>{t('No testimonials added yet. The homepage testimonial section remains hidden until at least one testimonial with confirmed client permission is published.')}</p>
          <button type="button" className="primary-btn" onClick={openCreate}>
            <Plus size={15} /> {t('Add Testimonial')}
          </button>
        </div>
      ) : (
        <div className="tm-list">
          {items.map((item, idx) => (
            <article key={item._id} className="tm-row-card" data-testid={`testimonial-row-${idx}`}>
              <div className="tm-row-order">
                <button type="button" className="tm-icon-btn" aria-label={t('Move up')} disabled={idx === 0} onClick={() => moveOrder(idx, -1)}>
                  <ArrowUp size={15} />
                </button>
                <span>#{idx + 1}</span>
                <button type="button" className="tm-icon-btn" aria-label={t('Move down')} disabled={idx === items.length - 1} onClick={() => moveOrder(idx, 1)}>
                  <ArrowDown size={15} />
                </button>
              </div>

              <div className="tm-row-logo">
                {item.logoUrl ? (
                  <img src={previewMediaSrc(item.logoUrl)} alt={item.organizationName} />
                ) : (
                  <div className="tm-logo-fallback"><ImageIcon size={20} /></div>
                )}
              </div>

              <div className="tm-row-body">
                <div className="tm-row-top">
                  <div>
                    <strong>{item.organizationName}</strong>
                    <div className="tm-row-author">{item.clientName} · {item.designation}</div>
                  </div>
                  <div className="tm-badges">
                    <span className={`tm-badge ${item.published ? 'is-live' : 'is-draft'}`}>
                      {item.published ? t('Published') : t('Draft')}
                    </span>
                    <span className={`tm-badge ${item.consentConfirmed ? 'is-consent' : 'is-warn'}`}>
                      {item.consentConfirmed ? t('Permission confirmed') : t('Permission pending')}
                    </span>
                    {item.videoUrl && <span className="tm-badge is-video"><Film size={12} /> {t('Video')}</span>}
                  </div>
                </div>
                <p className="tm-quote">“{item.testimonialText}”</p>
              </div>

              <div className="tm-row-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => { setPreviewItem(item); setPreviewPlaying(false) }}
                >
                  <Eye size={14} /> {t('Preview')}
                </button>
                <button type="button" className="btn-secondary" onClick={() => openEdit(item)}>
                  <Edit3 size={14} /> {t('Edit')}
                </button>
                <button type="button" className="btn-secondary" onClick={() => togglePublish(item)}>
                  {item.published ? t('Unpublish') : t('Publish')}
                </button>
                <button type="button" className="tm-icon-btn is-danger" aria-label={t('Delete')} onClick={() => handleDelete(item)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="tm-modal-backdrop" role="dialog" aria-modal="true" aria-label={editingId ? t('Edit Testimonial') : t('Add Testimonial')}>
          <form className="tm-modal" onSubmit={handleSave}>
            <div className="tm-modal-head">
              <h3>{editingId ? t('Edit Testimonial') : t('Add Testimonial')}</h3>
              <button type="button" className="tm-icon-btn" aria-label={t('Close')} onClick={() => setModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="tm-modal-body">
              <div className="tm-grid-2">
                <label className="tm-field">
                  <span>{t('Hospital / Organization Name *')}</span>
                  <input
                    required
                    minLength={2}
                    maxLength={160}
                    value={form.organizationName}
                    onChange={(e) => setForm({ ...form, organizationName: e.target.value })}
                    placeholder={t('e.g., Sunrise Multi-Specialty Hospital')}
                  />
                </label>

                <label className="tm-field">
                  <span>{t('Client Name *')}</span>
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    value={form.clientName}
                    onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                    placeholder={t('e.g., Dr. Rajesh Sharma')}
                  />
                </label>

                <label className="tm-field">
                  <span>{t('Designation *')}</span>
                  <input
                    required
                    minLength={2}
                    maxLength={140}
                    value={form.designation}
                    onChange={(e) => setForm({ ...form, designation: e.target.value })}
                    placeholder={t('e.g., Medical Director')}
                  />
                </label>

                <div className="tm-field">
                  <span>{t('Client Logo (PNG, JPEG, WebP · max 5 MB)')}</span>
                  <div className="tm-upload-row">
                    <input
                      value={form.logoUrl}
                      onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
                      placeholder={t('Upload logo or paste HTTPS URL')}
                    />
                    <label className="tm-upload-btn">
                      <Upload size={14} />
                      <span>{uploadingKind === 'logo' ? t('Uploading...') : t('Upload')}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        hidden
                        disabled={Boolean(uploadingKind)}
                        onChange={(e) => handleFileUpload('logo', e.target.files?.[0])}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <label className="tm-field">
                <span>{t('Written Testimonial (Original Language) *')}</span>
                <textarea
                  required
                  rows={3}
                  minLength={5}
                  maxLength={2000}
                  value={form.testimonialText}
                  onChange={(e) => setForm({ ...form, testimonialText: e.target.value })}
                  placeholder={t('Enter the authentic client quote...')}
                />
              </label>

              <div className="tm-translations-toggle">
                <button type="button" className="text-link" onClick={() => setShowTranslations((v) => !v)}>
                  <Globe size={14} /> {showTranslations ? t('Hide optional translated quotes') : t('Add optional approved translated quotes')}
                </button>
              </div>

              {showTranslations && (
                <div className="tm-translations-grid">
                  {['en', 'hi', 'mr', 'gu', 'te'].map((code) => (
                    <label key={code} className="tm-field">
                      <span>{t('Approved quote ({lang})', { lang: code.toUpperCase() })}</span>
                      <textarea
                        rows={2}
                        maxLength={2000}
                        value={form.translatedQuotes[code]}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            translatedQuotes: { ...form.translatedQuotes, [code]: e.target.value },
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              )}

              <div className="tm-grid-2">
                <div className="tm-field">
                  <span>{t('Video Testimonial (MP4/WebM <= 25 MB, YouTube, or Vimeo URL)')}</span>
                  <div className="tm-upload-row">
                    <input
                      value={form.videoUrl}
                      onChange={(e) => setForm({ ...form, videoUrl: e.target.value })}
                      placeholder="https://youtube.com/... or upload MP4"
                    />
                    <label className="tm-upload-btn">
                      <Upload size={14} />
                      <span>{uploadingKind === 'video' ? t('Uploading...') : t('Upload')}</span>
                      <input
                        type="file"
                        accept="video/mp4,video/webm"
                        hidden
                        disabled={Boolean(uploadingKind)}
                        onChange={(e) => handleFileUpload('video', e.target.files?.[0])}
                      />
                    </label>
                  </div>
                </div>

                <div className="tm-field">
                  <span>{t('Video Thumbnail (PNG, JPEG, WebP · max 5 MB)')}</span>
                  <div className="tm-upload-row">
                    <input
                      value={form.thumbnailUrl}
                      onChange={(e) => setForm({ ...form, thumbnailUrl: e.target.value })}
                      placeholder={t('Upload thumbnail or paste HTTPS URL')}
                    />
                    <label className="tm-upload-btn">
                      <Upload size={14} />
                      <span>{uploadingKind === 'thumbnail' ? t('Uploading...') : t('Upload')}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        hidden
                        disabled={Boolean(uploadingKind)}
                        onChange={(e) => handleFileUpload('thumbnail', e.target.files?.[0])}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="tm-consent-box">
                <label className="tm-check">
                  <input
                    type="checkbox"
                    checked={form.consentConfirmed}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        consentConfirmed: e.target.checked,
                        published: e.target.checked ? prev.published : false,
                      }))
                    }
                  />
                  <span>
                    {t('Client permission confirmed: I confirm that authorized client permission has been obtained to publish this organization logo, quote, and video.')}
                  </span>
                </label>

                <label className="tm-check">
                  <input
                    type="checkbox"
                    checked={form.published}
                    disabled={!form.consentConfirmed}
                    onChange={(e) => setForm({ ...form, published: e.target.checked })}
                  />
                  <span>{t('Publish on public homepage')}</span>
                </label>
              </div>
            </div>

            <div className="tm-modal-foot">
              <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>
                {t('Cancel')}
              </button>
              <button type="submit" className="primary-btn" disabled={saving || Boolean(uploadingKind)}>
                <CheckCircle2 size={15} /> {saving ? t('Saving...') : t('Save Testimonial')}
              </button>
            </div>
          </form>
        </div>
      )}

      {previewItem && (
        <div className="tm-modal-backdrop" role="dialog" aria-modal="true" aria-label={t('Testimonial Preview')} onClick={() => setPreviewItem(null)}>
          <div className="tm-preview-modal" onClick={(e) => e.stopPropagation()}>
            <div className="tm-modal-head">
              <h3>{t('Homepage Card Preview')}</h3>
              <button type="button" className="tm-icon-btn" aria-label={t('Close')} onClick={() => setPreviewItem(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="tm-preview-card">
              {/* 1. Client hospital/company logo */}
              <div className="tm-preview-logo">
                {previewItem.logoUrl ? (
                  <img src={previewMediaSrc(previewItem.logoUrl)} alt={previewItem.organizationName} />
                ) : (
                  <span className="tm-preview-org-badge">{previewItem.organizationName}</span>
                )}
              </div>

              {/* 2. Written testimonial */}
              <blockquote className="tm-preview-quote">“{previewItem.testimonialText}”</blockquote>

              {/* 3. Client name and designation */}
              <div className="tm-preview-author">
                <strong>{previewItem.clientName}</strong>
                <span>{previewItem.designation} · {previewItem.organizationName}</span>
              </div>

              {/* 4. Video testimonial with thumbnail and play button */}
              {previewItem.videoUrl && (
                <div className="tm-preview-video-wrap">
                  {!previewPlaying ? (
                    <button type="button" className="tm-video-thumb-btn" onClick={() => setPreviewPlaying(true)}>
                      {previewItem.thumbnailUrl ? (
                        <img src={previewMediaSrc(previewItem.thumbnailUrl)} alt={previewItem.clientName} />
                      ) : (
                        <div className="tm-video-thumb-fallback" />
                      )}
                      <span className="tm-play-circle"><Play size={22} /></span>
                    </button>
                  ) : isEmbedUrl(previewItem.videoUrl) ? (
                    <iframe
                      src={previewItem.videoUrl}
                      title={previewItem.clientName}
                      allow="encrypted-media; picture-in-picture"
                      allowFullScreen
                    />
                  ) : (
                    <video src={previewMediaSrc(previewItem.videoUrl)} controls autoPlay playsInline preload="metadata" />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

