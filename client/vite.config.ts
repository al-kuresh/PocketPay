import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Dev only: forward /api and /uploads to the Express server so the browser sees one origin (no CORS, cookies just work).
    proxy: {
      '/api': 'http://localhost:4000',
      '/uploads': 'http://localhost:4000',
    },
    // The i18n test checks error codes against docs/api.md. Allow docs/ only: '..' would expose server/.env.
    fs: { allow: ['.', '../docs'] },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // The laptop (7.1 GB, 16 cores) runs out of memory with one worker per core; CI runners (16 GB) use the default.
    maxWorkers: process.env.CI ? undefined : 3,
  },
})
