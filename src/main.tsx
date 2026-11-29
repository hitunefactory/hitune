import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './hooks/usePwaInstall'
import App from './App'

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = Boolean(navigator.serviceWorker.controller)
  let reloading = false
  let pendingReload = false

  const tryReloadForNewVersion = () => {
    if (reloading) return
    if (window.location.pathname.startsWith('/orders/new')) {
      pendingReload = true
      return
    }
    reloading = true
    window.location.reload()
  }

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return
    tryReloadForNewVersion()
  })

  window.addEventListener('popstate', () => {
    if (pendingReload) tryReloadForNewVersion()
  })

  window.setInterval(() => {
    if (pendingReload && !window.location.pathname.startsWith('/orders/new')) {
      tryReloadForNewVersion()
    }
  }, 4000)

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {})
        window.setInterval(() => {
          reg.update().catch(() => {})
        }, 60 * 1000)
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {})
          }
        })
      })
      .catch((err) => {
        console.warn('Service worker registration failed:', err)
      })
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
