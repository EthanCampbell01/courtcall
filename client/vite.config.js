import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    // Service worker: the app shell (HTML, JS, CSS, fonts, icons) is cached on the phone,
    // so repeat visits open without waiting on the network. API data is never cached here.
    VitePWA({
      registerType: 'autoUpdate',
      manifest: false, // public/manifest.json is used as-is
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2,png}'],
        globIgnores: ['**/*latin-ext*', '**/og-image.png'], // fetched on demand / only for link previews
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/status/],
        cleanupOutdatedCaches: true,
        importScripts: ['/push-handler.js'], // push + notification click handlers
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
  },
});
