/* eslint-env node */
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const base = env.VITE_BASE_URL || '/'
  return {
    base,
    plugins: [
      react(),
      VitePWA({
        // Unified custom Service Worker (src/sw.js) combining Workbox precaching +
        // mandatory NetworkOnly Supabase/Storage rules + W3C Web Push handlers.
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.js',
        registerType: 'autoUpdate',
        // Registered manually in src/services/core/serviceWorkerService.js so it can be
        // skipped inside the Capacitor native app (stale-bundle risk with OTA updates).
        injectRegister: false,
        // Only precache the core app icon; avoid precaching large store screenshots
        // that are only read by the browser's install prompt.
        includeAssets: ['logos/powerpod-logo-512.png'],
        manifest: {
          id: base,
          name: "PowerProject",
          short_name: "PowerProject",
          description: "Enterprise project management by PowerPod",
          start_url: base,
          display: "standalone",
          orientation: "portrait",
          background_color: "#050505",
          theme_color: "#050505",
          icons: [
            {
              src: "logos/powerpod-logo-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any"
            },
            {
              src: "logos/powerpod-logo-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable"
            }
          ],
          screenshots: [
            {
              src: "screenshots/screenshot-mobile.png",
              sizes: "1024x1024",
              type: "image/png",
              form_factor: "narrow",
              label: "PowerProject Mobile Dashboard"
            },
            {
              src: "screenshots/screenshot-desktop.png",
              sizes: "1024x1024",
              type: "image/png",
              form_factor: "wide",
              label: "PowerProject Desktop Dashboard"
            }
          ]
        },
        injectManifest: {
          // Precache ONLY the core boot shell (HTML + entry/core chunks) so first-load
          // bandwidth is not choked by downloading 60+ lazy route chunks & 919KB exceljs.
          // Lazy route chunks under /assets/ are cached on-demand via src/sw.js.
          globPatterns: [
            'index.html',
            'assets/index-*.{js,css}',
            'assets/vendor-react-*.js',
            'assets/vendor-supabase-*.js',
            'assets/powerpod-logo-*.png',
          ],
          globIgnores: ['**/vendor-excel-*.js', '**/logos/powerpod-logo.svg'],
        },
      }),
    ],
    server: { open: true },
    test: {
      environment: 'happy-dom',
      setupFiles: ['./src/test/setup.js'],
      clearMocks: true,
    },
    build: {
      // Android 8 WebView fix: target ES2015 so Vite/Rollup transpiles modern
      // syntax (numeric separators, optional chaining, etc.) that Chrome 64
      // (Android 8 WebView) does not support. Without this, Vite defaults to
      // 'modules' which passes ES2021+ syntax through untranspiled.
      // ES2015 is safe for all WebViews since Android 5 (API 21+).
      target: 'es2015',
      rollupOptions: {
        output: {
          // Only explicitly chunk core boot libraries & heavy on-demand exceljs.
          // Avoid a catch-all 'vendor' chunk, which forces lazy-route dependencies
          // (react-datepicker, date-fns, papaparse, qrcode.react, etc.) into the
          // eagerly preloaded boot bundle.
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (
                id.includes('/react/') ||
                id.includes('/react-dom/') ||
                id.includes('/scheduler/') ||
                id.includes('\\react\\') ||
                id.includes('\\react-dom\\') ||
                id.includes('\\scheduler\\')
              ) {
                return 'vendor-react';
              }
              if (id.includes('@supabase')) return 'vendor-supabase';
              if (id.includes('exceljs')) return 'vendor-excel';
            }
          }
        }
      },
      chunkSizeWarningLimit: 1000,
    }
  }
})