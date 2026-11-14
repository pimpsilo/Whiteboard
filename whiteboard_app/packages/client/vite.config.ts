import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// All deps bundled locally for air-gapped installs — no CDN imports anywhere in src.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/assets': 'http://localhost:8080',
    },
  },
});
