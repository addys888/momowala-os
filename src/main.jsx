import './lib/compat'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import MomoWalaOS from './MomoWalaOS.jsx'
import { ErrorBoundary } from './components/ErrorBoundary.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary><MomoWalaOS /></ErrorBoundary>
  </StrictMode>,
)

// Register the push service worker (enables reminder notifications). Harmless
// where unsupported; the app runs identically without it.
if (!__ANDROID_APP__ && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
