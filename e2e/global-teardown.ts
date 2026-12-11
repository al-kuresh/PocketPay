import { adminApi } from './helpers.ts'

/** After every run: the ledger must still reconcile (design §8). A thrown error fails the run. */
export default async function reconcile() {
  const api = await adminApi()
  try {
    const res = await api.post('admin/reconcile')
    if (!res.ok()) throw new Error(`POST /admin/reconcile: HTTP ${res.status()}`)
    const { data } = (await res.json()) as { data: { ok: boolean } }
    if (data.ok !== true) throw new Error(`The ledger does not reconcile after the run: ${JSON.stringify(data)}`)
    console.log('Ledger reconciles after the run.')
  } finally {
    await api.dispose()
  }
}
