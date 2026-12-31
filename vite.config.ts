import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Le compagnon local (dossier companion/) pilote Wireproxy. On l'expose sous
  // /companion pour que l'application n'ait jamais à appeler 127.0.0.1 depuis le
  // navigateur : c'est le serveur Vite qui relaie, en développement comme en aperçu.
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/companion': {
        target: process.env.YAZZY_COMPANION_URL || 'http://127.0.0.1:8787',
        changeOrigin: true,
        ws: false,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyRequest) => {
            // Origine locale : le compagnon refuse les origines distantes.
            proxyRequest.setHeader('origin', 'http://127.0.0.1:8787');
          });
        },
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/companion': {
        target: process.env.YAZZY_COMPANION_URL || 'http://127.0.0.1:8787',
        changeOrigin: true,
        ws: false,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyRequest) => {
            proxyRequest.setHeader('origin', 'http://127.0.0.1:8787');
          });
        },
      },
    },
  },
});
