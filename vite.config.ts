import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// The web app and the API share one origin: /api is proxied, so there is no CORS.
const apiTarget = process.env.API_TARGET ?? 'http://127.0.0.1:3330';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: false,
      workbox: {
        // Precache the built app shell; serve index.html for navigations when offline.
        globPatterns: ['**/*.{js,css,html,svg}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        // API calls are never cached: a sale's state lives in IndexedDB, not in HTTP caches.
        runtimeCaching: [],
      },
    }),
  ],
  server: { port: 5283, strictPort: true, proxy: { '/api': apiTarget } },
  preview: { port: 5283, strictPort: true, proxy: { '/api': apiTarget } },
});
