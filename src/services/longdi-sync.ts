import { supabase } from '../lib/supabase'
import type { SyncAction, SyncRow, SyncTable } from '../lib/longdi-sync'
import { getAuthenticatedUserId } from './auth-user'
import { createProject } from './projects'
import { nextDay } from './timesheets'

const TABLES: SyncTable[] = ['timesheets', 'archived_timesheets']
// Never `*`: the archive has a large `embedding` column.
const COLUMNS = 'id, date_memo, start_time, end_time, description, project_id, is_complete, longdi_entry_id'
const MISSING_COLUMN = 'Column longdi_entry_id is missing. Run supabase/migrations/20261218_longdi_entry_id.sql in the Supabase SQL editor first.'

function check(error: { message: string } | null) {
  if (error) throw new Error(error.message.includes('longdi_entry_id') ? MISSING_COLUMN : error.message)
}

export async function fetchSyncRows(from: string, to: string, entryIds: string[]): Promise<SyncRow[]> {
  const userId = await getAuthenticatedUserId()
  const out: SyncRow[] = []
  for (const table of TABLES) {
    const seen = new Set<string | number>()
    const add = (rows: Omit<SyncRow, 'table'>[]) => {
      for (const r of rows) if (!seen.has(r.id)) { seen.add(r.id); out.push({ ...r, table }) }
    }
    const range = await supabase.from(table).select(COLUMNS).eq('user_id', userId).gte('date_memo', from).lt('date_memo', nextDay(to))
    check(range.error)
    // shortcut: a full page means Supabase may have cut the rest silently; refuse instead of paging, until ranges this big matter.
    if (range.data!.length >= 1000) throw new Error('Range too large (Supabase returns at most 1000 rows). Narrow --from/--to.')
    add(range.data as unknown as Omit<SyncRow, 'table'>[])
    for (let i = 0; i < entryIds.length; i += 100) {
      const linked = await supabase.from(table).select(COLUMNS).eq('user_id', userId).in('longdi_entry_id', entryIds.slice(i, i + 100))
      check(linked.error)
      add(linked.data as unknown as Omit<SyncRow, 'table'>[])
    }
  }
  return out
}

export async function applySync(actions: SyncAction[], opts: { prune: boolean }): Promise<(string | null)[]> {
  const projectIds = new Map<string, Promise<string>>()
  const projectId = (p: { project_no: string; project_name: string }) => {
    const key = JSON.stringify([p.project_no, p.project_name])
    if (!projectIds.has(key)) {
      projectIds.set(key, createProject({ ...p, is_active: false }).then(({ data, error }) => {
        if (error || !data) throw new Error(error?.message ?? 'Project was not created.')
        return data.id as string
      }))
    }
    return projectIds.get(key)!
  }

  const userId = actions.some((a) => a.kind === 'insert') ? await getAuthenticatedUserId() : undefined
  const results: (string | null)[] = []
  for (const a of actions) {
    try {
      results.push(await applyOne(a))
    } catch (e) {
      results.push(e instanceof Error ? e.message : String(e))
    }
  }
  return results

  async function applyOne(a: SyncAction): Promise<string | null> {
    if (a.kind === 'insert') {
      const values = { ...a.values, ...(a.newProject && { project_id: await projectId(a.newProject) }) }
      const { error } = await supabase.from('timesheets').insert({ ...values, ai_summary: null, user_id: userId }).select('id')
      return error ? error.message : null
    }
    if (a.kind === 'update') {
      const patch: Record<string, unknown> = { ...a.patch }
      if (a.newProject) patch.project_id = await projectId(a.newProject)
      if ('description' in patch) {
        patch.ai_summary = null
        if (a.row.table === 'archived_timesheets') patch.embedding = null // "Index archive" rebuilds it
      }
      const { data, error } = await supabase.from(a.row.table).update(patch).eq('id', a.row.id).select('id')
      if (error) return error.message
      return data?.length ? null : `Nothing was updated — RLS blocks UPDATE on ${a.row.table}?`
    }
    if (a.kind === 'gone' && opts.prune) {
      // The `not` makes deleting a hand-typed row impossible, even for a wrong id.
      const { data, error } = await supabase.from(a.row.table).delete().eq('id', a.row.id).not('longdi_entry_id', 'is', null).select('id')
      if (error) return error.message
      return data?.length ? null : `Nothing was deleted — the row is already gone, or RLS blocks DELETE on ${a.row.table}.`
    }
    return null
  }
}
