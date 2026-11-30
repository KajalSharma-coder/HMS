import { useContext } from 'react'
import { CustomizationContext } from './customization-context'

export function useCustomization() {
  const value = useContext(CustomizationContext)
  if (!value) throw new Error('useCustomization must be used inside CustomizationProvider')
  return value
}
