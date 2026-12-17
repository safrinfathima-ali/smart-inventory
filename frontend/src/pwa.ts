// Small helper that (1) registers the service worker in production builds and
// (2) tells the app whether the phone is offline or a new version is waiting.
import { useSyncExternalStore } from 'react'

type PwaState = { offline: boolean; updateReady: boolean }

let state: PwaState = {
  offline: typeof navigator !== 'undefined' && navigator.onLine === false,
  updateReady: false,
}
const listeners = new Set<() => void>()

function setState(patch: Partial<PwaState>) {
  state = { ...state, ...patch }
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const getSnapshot = () => state

export function usePwaState() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

let waitingWorker: ServiceWorker | null = null
let updateRequested = false

/** Called when the person taps "Update": activate the new version and reload. */
export function applyUpdate() {
  updateRequested = true
  if (waitingWorker) waitingWorker.postMessage({ type: 'SKIP_WAITING' })
  else window.location.reload()
}

export function startPwa() {
  window.addEventListener('online', () => setState({ offline: false }))
  window.addEventListener('offline', () => setState({ offline: true }))

  if (!('serviceWorker' in navigator)) return

  // Development: never use a service worker (it could serve old files). Remove any leftovers.
  if (!import.meta.env.PROD) {
    navigator.serviceWorker
      .getRegistrations()
      .then(registrations => registrations.forEach(registration => registration.unregister()))
      .catch(() => {})
    return
  }

  // Reload once after the new version has taken over (only if the person asked for it).
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateRequested) window.location.reload()
  })

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then(registration => {
        const markReady = () => {
          // Only treat it as an "update" if an older version is already running the app.
          if (registration.waiting && navigator.serviceWorker.controller) {
            waitingWorker = registration.waiting
            setState({ updateReady: true })
          }
        }

        markReady()

        // Check for a new version right away (browsers only do this once a day by themselves).
        registration.update().catch(() => {})

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing
          if (!installing) return
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed') markReady()
          })
        })

        // Look for a new version whenever the app comes back to the foreground.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') registration.update().catch(() => {})
        })
      })
      .catch(error => console.warn('Service worker could not be registered:', error))
  })
}
