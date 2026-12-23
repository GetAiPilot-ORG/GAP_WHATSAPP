const STORAGE_KEY = 'gap_developer_api_sidebar_enabled'
const EVENT_NAME = 'gap:developer-api-sidebar-changed'

export function isDeveloperApiSidebarEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function setDeveloperApiSidebarEnabled(enabled) {
  const value = Boolean(enabled)
  try {
    localStorage.setItem(STORAGE_KEY, String(value))
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions)
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { enabled: value } }))
  }
  return value
}

export function subscribeDeveloperApiSidebarChange(callback) {
  if (typeof window === 'undefined') return () => {}

  const handleCustomEvent = (event) => {
    callback(Boolean(event?.detail?.enabled))
  }

  const handleStorageEvent = (event) => {
    if (event.key === STORAGE_KEY) {
      callback(event.newValue === 'true')
    }
  }

  window.addEventListener(EVENT_NAME, handleCustomEvent)
  window.addEventListener('storage', handleStorageEvent)

  return () => {
    window.removeEventListener(EVENT_NAME, handleCustomEvent)
    window.removeEventListener('storage', handleStorageEvent)
  }
}
