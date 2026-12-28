import { Languages } from 'lucide-react'
import { SUPPORTED_LANGUAGES } from '../../i18n/messages'
import './LanguageSelector.css'

export default function LanguageSelector({
  value = 'en',
  onChange,
  variant = 'default',
  className = '',
  ariaLabel = 'Select language',
}) {
  return (
    <label className={`cf-lang-select-wrap is-${variant} ${className}`.trim()}>
      <Languages size={14} className="cf-lang-icon" aria-hidden="true" />
      <select
        className="cf-lang-select"
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        aria-label={ariaLabel}
        data-testid="language-selector"
      >
        {SUPPORTED_LANGUAGES.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {lang.nativeName}
          </option>
        ))}
      </select>
    </label>
  )
}

