// Playwright's webServer starts this. It runs the API with the e2e environment alone: webServer would
// pass the whole shell environment along (its env is merged over process.env), this does not.
import { spawn } from 'node:child_process'
import { RUN_DIR, serverEnv, tsxArgs } from '../config.ts'

const api = spawn(process.execPath, tsxArgs('src/server.ts'), {
  cwd: RUN_DIR, // uploads/ here; no .env here
  env: serverEnv(),
  stdio: 'inherit',
})
api.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => api.kill(signal))
