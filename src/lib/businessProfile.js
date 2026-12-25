export const BUSINESS_PROFILE_DEFAULTS = Object.freeze({
  businessName: 'MWALIMU UNIFORMS',
  tagline: 'Quality School Uniforms & Accessories',
  phone: '+254 729 899 174',
  address: 'Londiani Town, Kericho',
  thankYou: 'Thank you for shopping with us!',
  exchangePolicy: 'Exchange within 7 days with receipt',
})

const STORAGE_PREFIX = 'mwalimu-pos.business-profile.'

export function getBusinessProfile() {
  return Object.fromEntries(
    Object.entries(BUSINESS_PROFILE_DEFAULTS).map(([field, defaultValue]) => [
      field,
      window.localStorage.getItem(`${STORAGE_PREFIX}${field}`) ?? defaultValue,
    ])
  )
}

export function saveBusinessProfile(profile) {
  const saved = {}
  for (const [field, defaultValue] of Object.entries(BUSINESS_PROFILE_DEFAULTS)) {
    const value = String(profile[field] ?? defaultValue).trim()
    window.localStorage.setItem(`${STORAGE_PREFIX}${field}`, value)
    saved[field] = value
  }
  return saved
}
