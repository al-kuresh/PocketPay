import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspect } from 'node:util'
import { e2eDatabase } from './e2eDatabase.ts'

// The reset script drops this database: it must only ever be a disposable *_e2e one.
const url = (name: string) => `postgresql://pocketpay:s3cret@localhost:5433/${name}`

test('accepts a database whose name ends in _e2e, and points the maintenance URL at postgres', () => {
  assert.deepEqual(e2eDatabase(url('pocketpay_e2e')), {
    name: 'pocketpay_e2e',
    maintenanceUrl: url('postgres'),
  })
})

for (const name of ['pocketpay', 'pocketpay_test', 'postgres', 'e2e', 'pocketpay_e2e_old', 'pocketpay-e2e', 'Pocketpay_e2e', 'x"_e2e', '']) {
  test(`refuses the database "${name}"`, () => {
    assert.throws(() => e2eDatabase(url(name)), /only drops a database whose name ends in _e2e/)
  })
}

test('the refusal never shows the password', () => {
  assert.throws(
    () => e2eDatabase(url('pocketpay')),
    (e: Error) => !inspect(e).includes('s3cret') && e.message.includes('"pocketpay"'),
  )
})

test('refuses a URL that is not a URL, without echoing it', () => {
  assert.throws(
    () => e2eDatabase('postgresql://pocketpay:s3cret@ bad host/pocketpay_e2e'),
    // inspect shows the error's own properties too: Node's URL error keeps the input in e.input.
    (e: Error) => !inspect(e).includes('s3cret'),
  )
})

// pg reads the database from ?db= on a socket: URL, so the path alone isn't the database it connects to.
for (const bad of [
  'socket:/pocketpay_e2e?db=pocketpay',
  'postgresql://pocketpay:s3cret@localhost:5433/pocketpay_e2e?db=pocketpay',
  'mysql://pocketpay:s3cret@localhost/pocketpay_e2e',
]) {
  test(`refuses ${bad.split('@').pop()}: only postgres(ql):// with no query string`, () => {
    assert.throws(() => e2eDatabase(bad), /postgres:\/\/ or postgresql:\/\/ URL with no query string/)
  })
}

// Postgres cuts identifiers to 63 bytes, which would cut the _e2e off the name it drops.
test('accepts a 63-character name, refuses a 64-character one', () => {
  const name = (n: number) => 'p'.repeat(n - 4) + '_e2e'
  assert.equal(e2eDatabase(url(name(63))).name, name(63))
  assert.throws(() => e2eDatabase(url(name(64))), /only drops a database whose name ends in _e2e/)
})
