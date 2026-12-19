import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SyncAction, SyncRow, LongdiEntry, RowValues } from '../lib/longdi-sync'

const { mockFrom, mockCreateProject, aiSpies } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockCreateProject: vi.fn(),
  aiSpies: { a: vi.fn(), b: vi.fn(), c: vi.fn() },
}))
vi.mock('../lib/supabase', () => ({ supabase: { from: mockFrom } }))
vi.mock('./auth-user', () => ({ getAuthenticatedUserId: vi.fn().mockResolvedValue('u1') }))
vi.mock('./projects', () => ({ createProject: mockCreateProject }))
vi.mock('./cloudflare-ai', () => ({
  summarizeDescription: aiSpies.a,
  embedText: aiSpies.b,
  summarizeMonth: aiSpies.c,
}))

import { fetchSyncRows, applySync } from './longdi-sync'

function makeChain(result: any) {
  const chain: any = {
    select: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    lt: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
  }
  chain.then = (f: any) => Promise.resolve(result).then(f)
  return chain
}

const entry = { id: 'e1' } as LongdiEntry
const values: RowValues = { date_memo: '2026-12-01', start_time: '09:00', end_time: '10:00', description: 'x', is_complete: false, project_id: null, longdi_entry_id: 'e1' }
const dbRow = { id: 'r1', date_memo: '2026-12-01T00:00:00+00:00', start_time: '09:00:00', end_time: '10:00:00', description: 'x', project_id: null, is_complete: false, longdi_entry_id: 'e1' }
const row = (table: SyncRow['table'], id: string | number): SyncRow => ({ ...dbRow, table, id })

describe('longdi-sync service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('fetchSyncRows reads both tables by range and by link, and tags the table', async () => {
    const chain = makeChain({ data: [dbRow], error: null })
    mockFrom.mockReturnValue(chain)

    const rows = await fetchSyncRows('2026-12-01', '2026-12-31', ['e1'])

    expect(mockFrom).toHaveBeenCalledWith('timesheets')
    expect(mockFrom).toHaveBeenCalledWith('archived_timesheets')
    expect(chain.eq).toHaveBeenCalledWith('user_id', 'u1')
    expect(chain.gte).toHaveBeenCalledWith('date_memo', '2026-12-01')
    expect(chain.lt).toHaveBeenCalledWith('date_memo', '2027-01-01')
    expect(chain.in).toHaveBeenCalledWith('longdi_entry_id', ['e1'])
    expect(rows.map((r) => r.table).sort()).toEqual(['archived_timesheets', 'timesheets'])
  })

  it('fetchSyncRows returns a row once when both reads find it', async () => {
    mockFrom.mockReturnValue(makeChain({ data: [dbRow], error: null }))

    const rows = await fetchSyncRows('2026-12-01', '2026-12-31', ['e1'])

    expect(rows.filter((r) => r.table === 'timesheets')).toHaveLength(1)
    expect(rows.filter((r) => r.table === 'archived_timesheets')).toHaveLength(1)
  })

  it('fetchSyncRows skips the link read when there are no Entries', async () => {
    const chain = makeChain({ data: [], error: null })
    mockFrom.mockReturnValue(chain)

    await fetchSyncRows('2026-12-01', '2026-12-31', [])

    expect(chain.in).not.toHaveBeenCalled()
  })

  it('fetchSyncRows names the migration when the column is missing', async () => {
    mockFrom.mockReturnValue(makeChain({ data: null, error: { message: 'column timesheets.longdi_entry_id does not exist' } }))

    await expect(fetchSyncRows('2026-12-01', '2026-12-31', ['e1'])).rejects.toThrow(/20261218_longdi_entry_id\.sql/)
  })

  it('fetchSyncRows refuses a range that hits the 1000-row cap', async () => {
    const data = Array.from({ length: 1000 }, (_, i) => ({ ...dbRow, id: `r${i}` }))
    mockFrom.mockReturnValue(makeChain({ data, error: null }))

    await expect(fetchSyncRows('2026-12-01', '2026-12-31', [])).rejects.toThrow(/Narrow/)
  })

  it('insert writes straight to timesheets with a null summary', async () => {
    const chain = makeChain({ data: [{ id: 'n1' }], error: null })
    mockFrom.mockReturnValue(chain)

    const res = await applySync([{ kind: 'insert', entry, values, newProject: null }], { prune: false })

    expect(res).toEqual([null])
    expect(mockFrom).toHaveBeenCalledWith('timesheets')
    expect(chain.insert).toHaveBeenCalledWith({ ...values, ai_summary: null, user_id: 'u1' })
    expect(aiSpies.a).not.toHaveBeenCalled()
    expect(aiSpies.b).not.toHaveBeenCalled()
    expect(aiSpies.c).not.toHaveBeenCalled()
  })

  it('update of archived text clears the summary and the embedding', async () => {
    const chain = makeChain({ data: [{ id: 7 }], error: null })
    mockFrom.mockReturnValue(chain)

    const res = await applySync([{ kind: 'update', entry, row: row('archived_timesheets', 7), patch: { description: 'new' }, relink: false, newProject: null }], { prune: false })

    expect(res).toEqual([null])
    expect(mockFrom).toHaveBeenCalledWith('archived_timesheets')
    expect(chain.update).toHaveBeenCalledWith({ description: 'new', ai_summary: null, embedding: null })
    expect(chain.eq).toHaveBeenCalledWith('id', 7)
  })

  it('update without a text change leaves the summary alone', async () => {
    const chain = makeChain({ data: [{ id: 'r1' }], error: null })
    mockFrom.mockReturnValue(chain)

    await applySync([{ kind: 'update', entry, row: row('timesheets', 'r1'), patch: { is_complete: true }, relink: false, newProject: null }], { prune: false })

    expect(chain.update).toHaveBeenCalledWith({ is_complete: true })
  })

  it('creates a missing project once, inactive, and uses its id', async () => {
    const chain = makeChain({ data: [{ id: 'n1' }], error: null })
    mockFrom.mockReturnValue(chain)
    mockCreateProject.mockResolvedValue({ data: { id: 'p9' }, error: null })
    const newProject = { project_no: 'P1', project_name: 'Task' }
    const a: SyncAction = { kind: 'insert', entry, values, newProject }

    await applySync([a, a], { prune: false })

    expect(mockCreateProject).toHaveBeenCalledTimes(1)
    expect(mockCreateProject).toHaveBeenCalledWith({ ...newProject, is_active: false })
    expect(chain.insert).toHaveBeenCalledTimes(2)
    for (const call of chain.insert.mock.calls) expect(call[0].project_id).toBe('p9')
  })

  it('gone writes nothing without prune', async () => {
    const res = await applySync([{ kind: 'gone', row: row('timesheets', 'r1') }], { prune: false })

    expect(mockFrom).not.toHaveBeenCalled()
    expect(res).toEqual([null])
  })

  it('prune deletes only a linked row and checks it came back', async () => {
    const chain = makeChain({ data: [], error: null })
    mockFrom.mockReturnValue(chain)

    const res = await applySync([{ kind: 'gone', row: row('timesheets', 'r1') }], { prune: true })

    expect(chain.delete).toHaveBeenCalled()
    expect(chain.eq).toHaveBeenCalledWith('id', 'r1')
    expect(chain.not).toHaveBeenCalledWith('longdi_entry_id', 'is', null)
    expect(res[0]).toMatch(/RLS blocks DELETE/)
  })

  it('an update that returns no row is a failure', async () => {
    mockFrom.mockReturnValue(makeChain({ data: [], error: null }))

    const res = await applySync([{ kind: 'update', entry, row: row('timesheets', 'r1'), patch: { is_complete: true }, relink: false, newProject: null }], { prune: false })

    expect(res[0]).toMatch(/RLS blocks UPDATE/)
  })

  it('one failed action does not stop the next', async () => {
    mockFrom
      .mockReturnValueOnce(makeChain({ data: null, error: { message: 'boom' } }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'n1' }], error: null }))
    const a: SyncAction = { kind: 'insert', entry, values, newProject: null }

    const res = await applySync([a, a], { prune: false })

    expect(res).toEqual([expect.any(String), null])
  })
})
