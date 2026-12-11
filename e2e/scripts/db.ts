// npm run db:reset (and the first half of npm test): a fresh e2e database, migrated and seeded.
// Drops and re-creates only a database whose name ends in _e2e; never `prisma migrate reset`.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { DATABASE_URL, RUN_DIR, SERVER_DIR, serverEnv, tsxArgs } from '../config.ts'
import { e2eDatabase } from './e2eDatabase.ts'

const { name, maintenanceUrl } = e2eDatabase(DATABASE_URL)

// The server's pg: the e2e package installs nothing but Playwright.
interface PgClient {
  connect(): Promise<void>
  query(sql: string): Promise<unknown>
  end(): Promise<void>
}
const { Client } = createRequire(path.join(SERVER_DIR, 'package.json'))('pg') as {
  Client: new (options: { connectionString: string }) => PgClient
}

// DROP/CREATE DATABASE can't run inside the database itself, so through the maintenance database.
const admin = new Client({ connectionString: maintenanceUrl })
await admin.connect()
try {
  // The name passed e2eDatabase's [a-z0-9_] check, so quoting it is enough. FORCE: an API left
  // running by an aborted run may still hold connections.
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
  await admin.query(`CREATE DATABASE "${name}"`)
} finally {
  await admin.end()
}

// An empty run dir: last run's uploads go, and there is no .env in it.
rmSync(RUN_DIR, { recursive: true, force: true })
mkdirSync(RUN_DIR, { recursive: true })

const env = serverEnv()
// From server/: Prisma resolves prisma.config.ts there. DOTENV_PATH keeps it off server/.env.
execFileSync(path.join(SERVER_DIR, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], { cwd: SERVER_DIR, env, stdio: 'inherit' })
// From the run dir, so the demo KYC images land in its uploads/, where the e2e API reads them.
execFileSync(process.execPath, tsxArgs('prisma/seed.ts'), { cwd: RUN_DIR, env, stdio: 'inherit' })
console.log(`e2e database ${name} is fresh; run dir ${RUN_DIR}`)
