import { validateTimeslot } from './timeslot'
import { ymd } from './missing-days'

export type LongdiEntry = { id: string; user: string; date: string; start: string; end: string; task_code: string; task_name: string; annotation: string; detail: string; status: string }
export type SyncTable = 'timesheets' | 'archived_timesheets'
// Database shapes: date_memo is a timestamp string, times are HH:MM:SS. Archived ids are numbers.
export type SyncRow = { table: SyncTable; id: string | number; date_memo: string; start_time: string | null; end_time: string | null; description: string; project_id: string | null; is_complete: boolean; longdi_entry_id: string | null }
export type SyncProject = { id: string; project_no: string | null; project_name: string; inserted_at: string }
export type RowValues = { date_memo: string; start_time: string; end_time: string; description: string; is_complete: boolean; project_id: string | null; longdi_entry_id: string }
export type NewProject = { project_no: string; project_name: string }
export type SyncAction =
  | { kind: 'insert'; entry: LongdiEntry; values: RowValues; newProject: NewProject | null }
  | { kind: 'update'; entry: LongdiEntry; row: SyncRow; patch: Partial<RowValues>; relink: boolean; newProject: NewProject | null }
  | { kind: 'unchanged'; entry: LongdiEntry; row: SyncRow }
  | { kind: 'skip'; entry: LongdiEntry; reason: string }
  | { kind: 'gone'; row: SyncRow }

const day = (s: string) => s.slice(0, 10)
const hhmm = (s: string | null) => (s ?? '').slice(0, 5)

export function planSync(entries: LongdiEntry[], rows: SyncRow[], projects: SyncProject[], opts: { from: string; to: string; prune?: boolean }): SyncAction[] {
  if (opts.prune && entries.length === 0) throw new Error(`--prune refused: ลงดิ returned no Entries for ${opts.from}..${opts.to}`)
  const byLink = (table: SyncTable, id: string) => rows.find((r) => r.table === table && r.longdi_entry_id === id)
  const actions: SyncAction[] = []

  for (const entry of entries) {
    const text = entry.annotation.trim() ? entry.annotation : entry.detail
    if (!text.trim()) { actions.push({ kind: 'skip', entry, reason: 'no text' }); continue }

    const row = byLink('timesheets', entry.id) ?? byLink('archived_timesheets', entry.id) ??
      rows.find((r) => !r.longdi_entry_id && day(r.date_memo) === entry.date && hhmm(r.start_time) === entry.start && hhmm(r.end_time) === entry.end && r.description === text)

    const moved = !row || day(row.date_memo) !== entry.date || hhmm(row.start_time) !== entry.start || hhmm(row.end_time) !== entry.end
    if (moved) {
      const others = rows.flatMap((r) => !r.longdi_entry_id && day(r.date_memo) === entry.date && r.start_time && r.end_time ? [{ start_time: r.start_time, end_time: r.end_time }] : [])
      const err = validateTimeslot(entry.start, entry.end, others)
      if (err) { actions.push({ kind: 'skip', entry, reason: err }); continue }
    }

    let project_id: string | null = null
    let newProject: NewProject | null = null
    if (entry.task_code || entry.task_name) {
      const match = projects
        .filter((p) => p.project_no === entry.task_code && p.project_name === entry.task_name)
        .sort((a, b) => a.inserted_at.localeCompare(b.inserted_at))[0]
      if (match) project_id = match.id
      else newProject = { project_no: entry.task_code, project_name: entry.task_name }
    }

    const values: RowValues = { date_memo: entry.date, start_time: entry.start, end_time: entry.end, description: text, is_complete: entry.status === 'keyed', project_id, longdi_entry_id: entry.id }
    if (!row) { actions.push({ kind: 'insert', entry, values, newProject }); continue }

    const current = { ...row, date_memo: day(row.date_memo), start_time: hhmm(row.start_time), end_time: hhmm(row.end_time) }
    const patch: Partial<RowValues> = {}
    for (const k of Object.keys(values) as (keyof RowValues)[]) {
      // A project still to be created has no id yet, so the row must be told it has none.
      if (values[k] !== current[k] || (k === 'project_id' && newProject)) Object.assign(patch, { [k]: values[k] })
    }
    actions.push(Object.keys(patch).length ? { kind: 'update', entry, row, patch, relink: !row.longdi_entry_id, newProject } : { kind: 'unchanged', entry, row })
  }

  const ids = new Set(entries.map((e) => e.id))
  for (const row of rows) {
    if (row.longdi_entry_id && !ids.has(row.longdi_entry_id) && day(row.date_memo) >= opts.from && day(row.date_memo) <= opts.to) actions.push({ kind: 'gone', row })
  }
  return actions
}

export function resolveRange(from: string | undefined, to: string | undefined, today: Date): { from: string; to: string } {
  if (from === undefined && to === undefined) {
    const at = (offset: number) => ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset))
    return { from: at(-35), to: at(7) }
  }
  if (from === undefined || to === undefined) throw new Error('--from and --to must be given together')
  for (const d of [from, to]) if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Not a YYYY-MM-DD date: ${d}`)
  if (from > to) throw new Error(`--from ${from} is after --to ${to}`)
  return { from, to }
}

export function describeAction(a: SyncAction, prune: boolean): string | null {
  if (a.kind === 'unchanged') return null
  if (a.kind === 'gone') {
    const r = a.row
    return `${(prune ? 'prune' : 'gone').padEnd(9)}${day(r.date_memo)} ${hhmm(r.start_time)}-${hhmm(r.end_time)} ${r.table}: ${r.description.split('\n')[0]}`
  }
  const e = a.entry
  const verb = a.kind === 'update' && a.relink ? 're-link' : a.kind
  let line = `${verb.padEnd(9)}${e.date} ${e.start}-${e.end} [${e.task_code}] ${e.task_name}`
  if (a.kind === 'skip') return `${line}: ${a.reason}`
  if (a.kind === 'update' && !a.relink) {
    const keys = Object.keys(a.patch).filter((k) => k !== 'longdi_entry_id')
    if (keys.length) line += ` (${keys.join(', ')})`
  }
  return a.newProject ? `${line} +project` : line
}

export function countLine(actions: SyncAction[], prune: boolean): string {
  const n = (f: (a: SyncAction) => boolean) => actions.filter(f).length
  const updates = (relink: boolean) => n((a) => a.kind === 'update' && a.relink === relink)
  return `inserted ${n((a) => a.kind === 'insert')}, updated ${updates(false)}, re-linked ${updates(true)}, unchanged ${n((a) => a.kind === 'unchanged')}, skipped ${n((a) => a.kind === 'skip')}, ${prune ? 'pruned' : 'gone'} ${n((a) => a.kind === 'gone')}`
}
