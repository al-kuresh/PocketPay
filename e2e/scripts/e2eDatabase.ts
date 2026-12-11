// The reset script drops and re-creates this database, so it must be a disposable one: a plain
// lowercase name ending in _e2e. That refuses the dev DB (pocketpay) and the test DB (pocketpay_test),
// and the strict character set makes the name safe to put in DROP/CREATE DATABASE. At most 63
// characters: Postgres cuts longer identifiers, which would cut off the _e2e.
const E2E_NAME = /^[a-z][a-z0-9_]{0,58}_e2e$/

/** The database name in `url`, checked, and the URL of the server's `postgres` maintenance database. */
export function e2eDatabase(url: string): { name: string; maintenanceUrl: string } {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    // Not rethrown: Node's URL error carries the input, password included.
    throw new Error('The e2e database URL is not a valid URL')
  }
  // Only a plain postgres URL: pg takes the database from ?db= on other forms (socket:), so the path
  // checked here must be the database it really connects to.
  if ((u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') || u.search !== '') {
    throw new Error('The e2e database URL must be a postgres:// or postgresql:// URL with no query string')
  }
  const name = decodeURIComponent(u.pathname.slice(1))
  if (!E2E_NAME.test(name)) {
    // The name only: the URL holds the password.
    throw new Error(`The e2e reset only drops a database whose name ends in _e2e, not "${name}"`)
  }
  u.pathname = '/postgres'
  return { name, maintenanceUrl: u.toString() }
}
