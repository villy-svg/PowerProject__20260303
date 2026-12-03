import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/globalTheme.css'
import App from './App.jsx'
import { AuthProvider } from './app/contexts/AuthContext';
import { otaUpdateService } from './services/core/otaUpdateService';
import { setupServiceWorker } from './services/core/serviceWorkerService';

// Confirm the current OTA bundle booted cleanly BEFORE any auth/network gates.
// @capgo/capacitor-updater rolls back to the previous bundle if notifyAppReady()
// is not called within appReadyTimeout (default 10s). Platform-guarded (no-op on web).
otaUpdateService.notifyAppReady();

// Web: register the PWA service worker. Native: remove any leftover worker/caches so OTA
// bundles are never shadowed by a stale precached shell. Non-blocking.
setupServiceWorker();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </StrictMode>,
)
