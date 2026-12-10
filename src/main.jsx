import React from 'react'
import ReactDOM from 'react-dom/client'
import App from '@/App.jsx'
// Self-hosted variable font. Bundled rather than fetched from a CDN so the
// typography survives a till with no internet - a webfont from Google silently
// falls back to the system stack offline, which is exactly when the POS is in use.
import '@fontsource-variable/plus-jakarta-sans'
import '@/index.css'
import { cleanupLegacyServiceWorkers, registerServiceWorker } from '@/lib/pwa-lifecycle'

// Table QR codes printed before Dec 2026 point at `<any page>#/TableOrder?...`.
// The app routes by path, so those opened the page in front of the # (often the
// restaurant dashboard, which asks for a login). Rewrite them to the real page
// before the router starts, so every code already on a table keeps working.
if (typeof window !== 'undefined' && /^#\/?TableOrder\b/i.test(window.location.hash || '')) {
  const rest = window.location.hash.replace(/^#\/?TableOrder/i, '');
  window.history.replaceState(null, '', `/TableOrder${rest}`);
}

cleanupLegacyServiceWorkers().finally(() => {
  registerServiceWorker();
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <App />
)