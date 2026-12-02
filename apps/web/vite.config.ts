import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// API target for `vite` dev only; the built app is served by @darbar/server at /app.
const api = process.env.DARBAR_API ?? 'http://127.0.0.1:4899';

export default defineConfig({
  base: '/app/',
  envDir: '../..', // the root .env; only VITE_* reaches the bundle

  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', proxy: { '/api': { target: api, changeOrigin: true } } },
  preview: { host: '127.0.0.1', proxy: { '/api': { target: api, changeOrigin: true } } },
  build: { outDir: 'dist', emptyOutDir: true },
});
