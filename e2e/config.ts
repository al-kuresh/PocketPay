// What the e2e run touches, in one place: its ports, its database, its run directory, and the
// environment its server-side processes get. Read by playwright.config.ts and scripts/.
import { randomBytes } from 'node:crypto'
import path from 'node:path'

// The seeded demo accounts' PIN (server/src/db/seed.ts). Public on purpose (the live demo), but kept out of
// CI artifacts all the same (scripts/failureArtifact.ts).
export const DEMO_PIN = '48213'

export const SERVER_DIR = path.resolve(import.meta.dirname, '../server')
export const CLIENT_DIR = path.resolve(import.meta.dirname, '../client')

// Not the dev ports (API 4000, Vite 5173), so the dev servers and the suite can run side by side.
export const API_PORT = 4100
export const WEB_PORT = 5273
export const API_URL = `http://localhost:${API_PORT}`
export const WEB_URL = `http://localhost:${WEB_PORT}`

// The Docker Postgres the dev and test databases live in (docker-compose.yml), its own database.
// scripts/db.ts drops and re-creates it, so it must end in _e2e (scripts/e2eDatabase.ts refuses anything else).
export const DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgresql://pocketpay:pocketpay@localhost:5433/pocketpay_e2e'

// The API and the seed run here: LocalStorage writes ./uploads (the seed's KYC images, the suite's
// uploads), and there is no .env here to load. scripts/db.ts empties it on every reset. Inside the
// repo (git-ignored), not a fixed name in the shared /tmp, where another user could create it first.
export const RUN_DIR = path.resolve(import.meta.dirname, '.run')

/**
 * The whole environment of the e2e API, the migrations and the seed. Only PATH and HOME come from
 * the shell, so nothing from server/.env or the developer's shell reaches the e2e server.
 * DOTENV_PATH names a file that doesn't exist: dotenv/config (server.ts, seed.ts, prisma.config.ts)
 * then loads nothing, from whatever directory the process starts in.
 */
export function serverEnv(): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    DOTENV_PATH: path.join(RUN_DIR, 'no.env'),
    // development, not test: with test the server skips every rate limit and the request log.
    NODE_ENV: 'development',
    PORT: String(API_PORT),
    CLIENT_ORIGIN: WEB_URL,
    DATABASE_URL,
    // Throwaway, new on every start: nothing signed by one run is valid in the next.
    JWT_SECRET: randomBytes(48).toString('base64'),
    FILE_URL_SECRET: randomBytes(48).toString('base64'),
    OTP_DEV_ECHO: 'true',
    KYC_AUTO_APPROVE: 'false',
    STORAGE_DRIVER: 'local',
    // Raises the login, OTP and admin limits (server/src/config/env.ts refuses it unless NODE_ENV is development or test).
    E2E_RELAXED_LIMITS: 'true',
  }
}

/**
 * `node` arguments that run a server file with the server's own tsx (no shell, no PATH lookup) and
 * the server's tsconfig: tsx would otherwise look for one upward from the run dir and find e2e's.
 */
export function tsxArgs(file: string): string[] {
  return [path.join(SERVER_DIR, 'node_modules/tsx/dist/cli.mjs'), '--tsconfig', path.join(SERVER_DIR, 'tsconfig.json'), path.join(SERVER_DIR, file)]
}
