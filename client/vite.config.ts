import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

// The dev API. The e2e suite sets API_PROXY_TARGET to its own server; '' (unset) means the default.
const api = process.env.API_PROXY_TARGET || 'http://localhost:4000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Dev only: forward /api and /uploads to the Express server so the browser sees one origin (no CORS, cookies just work).
    proxy: {
      '/api': api,
      '/uploads': api,
    },
    // The i18n test checks error codes against docs/api.md. Allow docs/ only: '..' would expose server/.env.
    fs: { allow: ['.', '../docs'] },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    // The laptop (7.1 GB, 16 cores) runs out of memory with one worker per core; CI runners (16 GB) use the default.
    maxWorkers: process.env.CI ? undefined : 3,
    // `npm run test:coverage`. include lists every source file, so a file no test imports still counts (as 0%).
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
      // text: the table in the terminal; coverage.txt: the same table for the CI job summary; html: the CI artifact.
      reporter: ['text', ['text', { file: 'coverage.txt' }], 'html'],
      // Minimums on the code that shows or sends money (docs/design.md §12, "Coverage"). Each glob is
      // checked on its files together. Every number is the measured one (2026-12-11) rounded down,
      // minus 1. vite.config.test.ts fails if a glob stops matching any file.
      thresholds: {
        'src/lib/money.ts': { statements: 99, branches: 99, functions: 99, lines: 99 },
        'src/lib/uuid.ts': { statements: 99, branches: 99, functions: 99, lines: 99 },
        'src/lib/dates.ts': { statements: 95, branches: 94, functions: 99, lines: 99 },
        'src/features/transfer/**': { statements: 97, branches: 89, functions: 97, lines: 98 },
        'src/pages/admin/FloatTopUp.tsx': { statements: 95, branches: 87, functions: 99, lines: 99 },
        'src/pages/admin/Rules.tsx': { statements: 95, branches: 90, functions: 96, lines: 96 },
        'src/api/client.ts': { statements: 99, branches: 80, functions: 99, lines: 99 },
      },
    },
  },
})
