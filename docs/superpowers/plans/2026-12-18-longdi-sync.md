auto-approved design: no reply in 15 min (2026-12-18)

auto-approved plan: no reply in 15 min (2026-12-18 18:13). The 7 recommended answers in "Questions for the owner" stand until the owner says otherwise.

# ลงดิ → TimeCheese Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The TimeCheese CLI gains `longdi-login` and `sync`, which copy the owner's own ลงดิ Entries into `timesheets` as a personal backup, and the desktop app never sends a copied row to MSYNC.

**Architecture:** A pure function (`planSync`) turns (ลงดิ Entries, TimeCheese rows, projects) into a list of actions; `--dry-run` prints that list. Two thin services do the I/O: one calls ลงดิ's PocketBase API with `fetch`, one reads and writes Supabase directly (never through the Worker paths). `scripts/timesheet-cli.mjs` only prompts, wires and prints.

**Tech Stack:** Preact + Vite + Supabase JS, Vitest, Node `fetch`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-18-longdi-sync-design.md` (read it before any task).

**Repos:** all changes go to `/home/thiti/dev/TimeCheese`, branch `feat/longdi-sync`; every path and command below is relative to it. ลงดิ (`/home/thiti/mfec/INTERN/timesheet-tools`) is read only.

**Baseline (2026-12-18):** `rtk npx tsc --noEmit` prints `TypeScript: No errors found`; `rtk npx vitest run src/pages/Home.test.tsx` passes 8 tests.

## Rules for every builder

These three rules, and the "never" list, are repeated in each task because a builder sees only its own task.

1. Every shell command goes through `rtk` (`rtk git diff`, `rtk npx vitest run ...`; a raw command is `rtk proxy <cmd>`).
2. Find and read code with CodeGraph first where an index exists (ลงดิ repo: `codegraph explore "<question>"`, `codegraph node <symbol-or-file>`); grep and read only for what it missed. TimeCheese has no index: grep and read.
3. ponytail rules, level full: the smallest complete change, reuse before writing, no speculative abstraction, no new dependency for a few lines, comment only the why.

Never: push, tag, open a PR, run the SQL migration, call production ลงดิ, run `sync` without `--dry-run`, read `.env.local` or `secrets.txt`, or `git add` a path the task does not name (the tree already has unrelated modified files).

## Global Constraints

- ลงดิ calls use plain `fetch`. Local stack only: `http://localhost:8080` (Mailpit `http://localhost:8025`).
- The sync writes to the tables directly. It must not call `createTimesheet`, `updateTimesheet` or `updateArchivedTimesheet` (all three call the Cloudflare Worker).
- Compare times by their first 5 characters and dates by their first 10. Test fixtures for existing rows use the database's shapes: `start_time: '09:00:00'`, `date_memo: '2026-12-17T00:00:00+00:00'`.
- Token file: `~/.config/timecheese/longdi.json`, `{url, token, userId}`, mode 0600. The ลงดิ URL is never written into this repo; tests use `http://localhost:8080`.
- `longdi_entry_id` is optional on the TypeScript types (the column does not exist until the owner runs the migration).
- The 8-hour day cap is checked for a new copy only as far as `validateTimeslot` already does it, against hand-typed rows.
- Commit steps name exact paths and run one at a time (two tasks must not commit at once in one worktree).

## Files

| File | Change | Owner task |
|---|---|---|
| `supabase/migrations/20261218_longdi_entry_id.sql` | new: column + unique index on both tables | 2 |
| `src/types/index.ts` | `longdi_entry_id?` on `Timesheet`, `TimesheetInput` | 2 |
| `src/pages/Home.tsx`, `src/pages/Home.test.tsx` | Send guard | 3 |
| `src/lib/longdi-sync.ts` + `.test.ts` | new: types, `planSync`, `resolveRange`, `describeAction`, `countLine` | 4 |
| `src/services/longdi.ts` + `.test.ts` | new: ลงดิ API client | 5 |
| `src/services/longdi-sync.ts` + `.test.ts` | new: Supabase reads and writes | 6 |
| `src/services/timesheets.ts` | export `nextDay` (one word) | 6 |
| `src/lib/timesheet-cli.ts` + `.test.ts` | boolean flags in `parseArgs` | 7 |
| `scripts/timesheet-cli.mjs` | `longdi-login`, `sync` | 8 |
| `README.md`, `CLAUDE.md` | commands, column | 9 |

## Task order

| # | Task | Tier | Blocked by | Can run with |
|---|---|---|---|---|
| 1 | Probe ลงดิ routes on the local stack | mid | none | 2, 4, 7 |
| 2 | Migration file + type field | cheapest | none | 1, 4, 7 |
| 3 | Send guard in Home | cheapest | 2 | 5, 6 |
| 4 | Pure planner | mid | none | 1, 2, 7 |
| 5 | ลงดิ API client | cheapest | 1, 4 | 3, 6 |
| 6 | Supabase side of the sync | mid | 4 | 3, 5 |
| 7 | Boolean CLI flags | cheapest | none | 1, 2, 4 |
| 8 | CLI commands | mid | 1, 4, 5, 6, 7 | nothing |
| 9 | Docs + whole-branch check | cheapest | 3, 8 | nothing |

No two tasks edit the same file. Every pass check runs the whole-repo `tsc`, so tasks that run at the same time need separate worktrees; in one shared worktree, a `tsc` error in a file outside the task's own Files list is another task's half-written work: rerun the check after the batch, do not fix it.

## Review Focus

1. A linked copy whose Entry moved to another date, so the copy's date is outside the range: it is found by its id and updated, never inserted twice (tests in Tasks 4 and 6).
2. A linked copy whose Entry moved outside 09:00–18:00, onto a hand-typed row, or lost its text: skipped with the reason, copy kept, no database CHECK error (Task 4).
3. An Entry with blank Project Code and Task name: copied with `project_id` null; no blank project is created (Task 4).
4. A Lead's token returns a teammate's Entry: that row is dropped before planning (Task 5).
5. A range that returns 1000 rows from Supabase (its silent cap): the sync refuses and asks for a narrower range (Task 6).

---

### Task 1: Probe ลงดิ routes on the local stack

**Tier:** mid. **Blocked by:** none. **Files:** this plan file only ("Probe results" at the bottom).

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). In the ลงดิ repo use `codegraph explore` / `codegraph node` before grep. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag, open a PR, call production ลงดิ, or change a tracked file in the ลงดิ repo.

The route shapes in the spec are from memory. Read, not run: `deploy/lib-smoke.sh:29-39` and `deploy/smoke-entries.sh:15-32` in the ลงดิ repo already use request-otp, auth-with-otp, auth-refresh (`.record.id`), a bare-token `Authorization` header and a filtered records list. Use them as the model for the curl calls.

**Expected shapes (Task 5 is built on these):**

| Call | Expect |
|---|---|
| `POST /api/collections/users/request-otp` `{"email"}` | 200, body has `otpId` |
| `POST /api/collections/users/auth-with-otp` `{"otpId","password":<code>}` | 200, body has `token`, `record.id` |
| `POST /api/collections/users/auth-refresh`, header `Authorization: <token>` (no `Bearer`) | 200, body has `token`, `record.id` |
| same with `Authorization: x` | 401 or 403 |
| `GET /api/collections/entries/records?filter=user = "<id>" && date >= "2026-10-01" && date <= "2026-10-31"&sort=date,start&perPage=1&page=1&fields=id,user,date,start,end,task_code,task_name,annotation,detail,status` | 200, body has `items`; each item has exactly those 10 keys; `date` is `YYYY-MM-DD`, `start`/`end` are `HH:MM`; a page past the last returns `items: []` |

- [ ] **Step 1: Stack up.** `rtk proxy curl -sf http://localhost:8080/api/health` must return JSON. If it does not: in the ลงดิ repo run `rtk docker compose -f deploy/docker-compose.yml --profile dev up -d --build` (`deploy/.env` already exists; do not read or edit it). If the stack cannot start, stop and report.
- [ ] **Step 2: Sign in as `may@example.com` (Lead) and `ton@example.com` (Member)** with request-otp, the code from Mailpit, auth-with-otp. Delete old Mailpit mail for the address first. Wait 3 s between auth calls (the `*:auth` limit is 2 requests per 3 s, HTTP 429).
- [ ] **Step 3: Call auth-refresh** with May's token, then with `Authorization: x`.
- [ ] **Step 4: Seed one Entry for each user** on 2026-10-05 (May 09:00–10:00, Ton 10:00–11:00), the way `deploy/smoke-entries.sh:24-32` builds one. May's is required; if Ton's cannot be created, record why and go on.
- [ ] **Step 5: List as May** with the query in the table (`perPage=1`, pages 1 and 2). Then list once without the `user = ...` clause and confirm Ton's Entry appears: that is why the filter is required.
- [ ] **Step 6: Delete the two seeded Entries.** Leave the stack running (Task 8 uses it).
- [ ] **Step 7: Record** each call's status code and key list (no tokens, no codes) under "Probe results" at the bottom of this file.

**Pass check:** every row of the table matches what the stack returned. If any row differs, stop and report the difference; do not adapt Task 5.

- [ ] **Step 8: Commit** `rtk git add docs/superpowers/plans/2026-12-18-longdi-sync.md && rtk git commit -m "docs: ลงดิ route probe results"`

---

### Task 2: Migration file + type field

**Tier:** cheapest. **Blocked by:** none.

**Files:** Create `supabase/migrations/20261218_longdi_entry_id.sql`. Modify `src/types/index.ts`.

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). No CodeGraph index here: grep and read. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag, open a PR, or run this SQL anywhere: the file is written, not run.

- [ ] **Step 1: Write the migration** with exactly this content:

```sql
-- Run in the Supabase SQL editor.
-- Links a row to the ลงดิ Entry it was copied from (npm run timesheet -- sync). Null on hand-typed rows.
-- Whatever routine copies timesheets -> archived_timesheets must also carry this column,
-- or an archived copy loses its link (the sync re-links it only while its text is unchanged).
alter table timesheets add column if not exists longdi_entry_id text;
alter table archived_timesheets add column if not exists longdi_entry_id text;

create unique index if not exists timesheets_longdi_entry_id_key
  on timesheets (user_id, longdi_entry_id) where longdi_entry_id is not null;
create unique index if not exists archived_timesheets_longdi_entry_id_key
  on archived_timesheets (user_id, longdi_entry_id) where longdi_entry_id is not null;
```

- [ ] **Step 2: Add `longdi_entry_id?: string | null`** to `Timesheet` (comment: `// set on a row copied from ลงดิ`) and to `TimesheetInput` in `src/types/index.ts`. Optional, so no existing caller or fixture changes.

**Pass check:**
- `rtk proxy grep -c longdi_entry_id supabase/migrations/20261218_longdi_entry_id.sql` prints `6`.
- `rtk npx tsc --noEmit` prints `TypeScript: No errors found`.

- [ ] **Step 3: Commit** `rtk git add supabase/migrations/20261218_longdi_entry_id.sql src/types/index.ts && rtk git commit -m "feat(db): longdi_entry_id column for rows copied from ลงดิ"`

---

### Task 3: Send guard in Home

**Tier:** cheapest. **Blocked by:** 2.

**Files:** Modify `src/pages/Home.tsx` (`handleSendToAppsmith`, about line 457). Test `src/pages/Home.test.tsx` (`describe('Home Send to Msync')`).

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). No CodeGraph index here: grep and read. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag or open a PR.

**Interfaces:** Consumes `Timesheet.longdi_entry_id?: string | null` (Task 2).

- [ ] **Step 1: Write the failing tests** next to the holiday test:

```tsx
const rowCopy: TimesheetWithProject = { ...rowSecond, id: 'ts-copy', description: 'Copied work', longdi_entry_id: 'e1' }

it('drops rows copied from ลงดิ and says how many', async () => {
  m.fetchTimesheets.mockResolvedValue({ data: [rowNormal, rowCopy], error: null })
  const { Home } = await import('./Home')
  render(<Home />)
  fireEvent.click(await screen.findByLabelText('Select all timesheets'))
  fireEvent.click(screen.getByRole('button', { name: /send to msync/i }))
  await waitFor(() => expect(m.invoke).toHaveBeenCalledTimes(1))
  const rows = JSON.parse(m.invoke.mock.calls[0][1].rowsJson)
  expect(rows.map((r: { description: string }) => r.description)).toEqual(['Polished summary'])
  expect(await screen.findByText(/Msync opened with 1 entry — click "Send" inside Msync\. — 1 ลงดิ copy skipped\./)).toBeTruthy()
})

it('sends nothing when only ลงดิ copies are selected', async () => {
  m.fetchTimesheets.mockResolvedValue({ data: [rowCopy], error: null })
  const { Home } = await import('./Home')
  render(<Home />)
  fireEvent.click(await screen.findByLabelText('Select all timesheets'))
  fireEvent.click(screen.getByRole('button', { name: /send to msync/i }))
  expect(await screen.findByText('Nothing to send — entries copied from ลงดิ are keyed by ลงดิ.')).toBeTruthy()
  expect(m.invoke).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run** `rtk npx vitest run src/pages/Home.test.tsx`. Expected: the 2 new tests FAIL, the 8 old ones pass.
- [ ] **Step 3: Implement.** In `handleSendToAppsmith`, drop rows with a truthy `longdi_entry_id` before the Holiday filter. Count them as `copies`. When nothing is left and `copies > 0`, set the error to the exact string above; otherwise keep the existing Holiday error. Append `` ` — ${copies} ลงดิ cop${copies === 1 ? 'y' : 'ies'} skipped.` `` to the success message after the holiday part, only when `copies > 0`. The holiday count must not include copies. One-line why-comment: ลงดิ already keys these; a second send is a duplicate in MSYNC.

**Pass check:**
- `rtk npx vitest run src/pages/Home.test.tsx` → `Tests  10 passed (10)`.
- `rtk npx tsc --noEmit` → `TypeScript: No errors found`.

- [ ] **Step 4: Commit** `rtk git add src/pages/Home.tsx src/pages/Home.test.tsx && rtk git commit -m "feat(home): never send rows copied from ลงดิ to Msync"`

---

### Task 4: Pure planner

**Tier:** mid. **Blocked by:** none.

**Files:** Create `src/lib/longdi-sync.ts`, `src/lib/longdi-sync.test.ts`.

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). No CodeGraph index here: grep and read. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag or open a PR.

**Interfaces:**
- Consumes: `validateTimeslot(start, end, others)` from `src/lib/timeslot.ts`; `ymd(d)` from `src/lib/missing-days.ts`.
- Produces (no I/O, no Supabase import):

```ts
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

// Throws `--prune refused: ลงดิ returned no Entries for <from>..<to>` when opts.prune and entries is empty.
export function planSync(entries: LongdiEntry[], rows: SyncRow[], projects: SyncProject[], opts: { from: string; to: string; prune?: boolean }): SyncAction[]
// Both undefined: 35 days back to 7 days ahead of today, local dates. Throws unless both or neither are given, both are YYYY-MM-DD, and from <= to.
export function resolveRange(from: string | undefined, to: string | undefined, today: Date): { from: string; to: string }
export function describeAction(a: SyncAction, prune: boolean): string | null // null for 'unchanged'
export function countLine(actions: SyncAction[], prune: boolean): string
```

**The decision for each Entry, in input order** (the tests do not fix this order by themselves):

1. `text` = `annotation` if it has non-space characters, else `detail`. No non-space text: `skip`, reason `no text`.
2. `row` = the row whose `longdi_entry_id` is the Entry's id, on any date (`timesheets` before `archived_timesheets`). If there is none: a row with no `longdi_entry_id` and the same date, start, end and `description === text` (the re-link case).
3. When there is no `row`, or its date, start or end differs from the Entry: `validateTimeslot(start, end, others)` where `others` are the rows on the Entry's date with no `longdi_entry_id` and both times set. An error: `skip` with that message as the reason. A `row` whose slot did not move is not checked.
4. Project: both `task_code` and `task_name` blank → `project_id` null, `newProject` null. Else the project with `project_no === task_code && project_name === task_name` (exact, active or not; several: smallest `inserted_at`). None → `project_id` null and `newProject` set.
5. `values` = `{ date_memo: date, start_time: start, end_time: end, description: text, is_complete: status === 'keyed', project_id, longdi_entry_id: id }`. No row → `insert`. Else `patch` = the `values` keys that differ from the row (dates by 10 characters, times by 5); when `newProject` is set the patch always carries `project_id: null`. Empty patch → `unchanged`; else `update` with `relink` true when the row had no `longdi_entry_id`.

After the Entries: one `gone` per row that has a `longdi_entry_id` not among the Entry ids and a date inside `from`..`to`.

The `--prune` refusal and the range checks live here, not in the `.mjs`, so that a test fails if either is removed and so that a dry run and a real run both pass through them. The refusal is what keeps a ลงดิ data loss from emptying the backup.

**Output lines** (`describeAction`; verb padded to 9 characters; ` +project` appended when `newProject` is set):

```
insert   2026-12-17 09:00-12:00 [MFE260055] Meeting
update   2026-12-17 09:00-12:00 [MFE260055] Meeting (description, is_complete)
re-link  2026-12-17 09:00-12:00 [MFE260055] Meeting
skip     2026-12-17 09:00-12:00 [MFE260055] Meeting: no text
gone     2026-12-17 09:00-12:00 timesheets: [MEET] weekly
```

The list in brackets is the patch keys other than `longdi_entry_id`, left out when there are none; `re-link` is an `update` with `relink` true. `gone` shows the row's table and the first line of its description; with `prune` true the verb is `prune`. `countLine` → `inserted 1, updated 0, re-linked 0, unchanged 2, skipped 1, gone 1` (`pruned 1` when `prune`).

- [ ] **Step 1: Write the failing tests** in `src/lib/longdi-sync.test.ts`:

```ts
const E = (o: Partial<LongdiEntry> = {}): LongdiEntry => ({ id: 'e1', user: 'u1', date: '2026-12-17', start: '09:00', end: '12:00', task_code: 'MFE260055', task_name: 'Meeting', annotation: '[MEET] weekly\n- sync', detail: '- sync', status: 'draft', ...o })
const R = (o: Partial<SyncRow> = {}): SyncRow => ({ table: 'timesheets', id: 't1', date_memo: '2026-12-17T00:00:00+00:00', start_time: '09:00:00', end_time: '12:00:00', description: '[MEET] weekly\n- sync', project_id: 'p1', is_complete: false, longdi_entry_id: 'e1', ...o })
const P: SyncProject[] = [{ id: 'p1', project_no: 'MFE260055', project_name: 'Meeting', inserted_at: '2026-01-01T00:00:00+00:00' }]
const typed = (o: Partial<SyncRow> = {}) => R({ id: 't9', longdi_entry_id: null, description: 'typed', ...o })
const plan = (e: LongdiEntry[], r: SyncRow[] = [], p = P) => planSync(e, r, p, { from: '2026-12-01', to: '2026-12-31' })

it('inserts an Entry that has no row', () => expect(plan([E()])).toEqual([{ kind: 'insert', entry: E(), newProject: null,
  values: { date_memo: '2026-12-17', start_time: '09:00', end_time: '12:00', description: '[MEET] weekly\n- sync', is_complete: false, project_id: 'p1', longdi_entry_id: 'e1' } }]))
it('a second run changes nothing: database shapes equal ลงดิ shapes', () => expect(plan([E()], [R()])[0].kind).toBe('unchanged'))
it('updates only the fields that differ', () => expect(plan([E({ status: 'keyed', annotation: 'new' })], [R()])[0])
  .toMatchObject({ kind: 'update', relink: false, patch: { description: 'new', is_complete: true } }))
it('updates a linked archived row where it is', () => expect(plan([E({ status: 'keyed' })], [R({ table: 'archived_timesheets', id: 7 })])[0])
  .toMatchObject({ kind: 'update', row: { table: 'archived_timesheets', id: 7 } }))
it('finds a linked row whose date is outside the range', () => expect(plan([E()], [R({ date_memo: '2026-10-01T00:00:00+00:00' })]))
  .toMatchObject([{ kind: 'update', patch: { date_memo: '2026-12-17' } }]))
it('re-links an unlinked row with the same date, start, end and text', () => expect(plan([E()], [R({ longdi_entry_id: null })])[0])
  .toMatchObject({ kind: 'update', relink: true, patch: { longdi_entry_id: 'e1' } }))
it('uses detail when annotation is empty', () => expect(plan([E({ annotation: '' })])[0]).toMatchObject({ values: { description: '- sync' } }))
it('skips an Entry with no text', () => expect(plan([E({ annotation: '', detail: ' ' })])[0]).toMatchObject({ kind: 'skip', reason: 'no text' }))
it('skips an Entry outside 09:00–18:00', () => expect(plan([E({ start: '08:00' })])[0]).toMatchObject({ kind: 'skip', reason: expect.stringContaining('09:00–18:00') }))
it('skips an Entry that overlaps a hand-typed row in either table', () => expect(plan([E()], [typed({ table: 'archived_timesheets', id: 9, start_time: '11:00:00', end_time: '13:00:00' })])[0])
  .toMatchObject({ kind: 'skip', reason: expect.stringContaining('Overlaps') }))
it('ignores hand-typed rows with null times', () => expect(plan([E()], [typed({ start_time: null, end_time: null })])[0].kind).toBe('insert'))
it('does not check copies against each other', () => expect(plan([E({ id: 'e2' })], [R()]).map((a) => a.kind)).toEqual(['insert', 'gone']))
it('keeps a linked copy whose Entry moved outside the window', () => expect(plan([E({ start: '07:00', end: '08:00' })], [R()])[0].kind).toBe('skip'))
it('keeps a linked copy whose Entry moved onto a hand-typed row', () => expect(plan([E({ start: '13:00', end: '14:00' })], [R(), typed({ start_time: '13:00:00', end_time: '15:00:00' })])[0].kind).toBe('skip'))
it('does not slot-check a linked copy that did not move', () => expect(plan([E()], [R(), typed({ start_time: '10:00:00', end_time: '11:00:00' })])[0].kind).toBe('unchanged'))
it('matches the project pair exactly and takes the oldest', () => expect(plan([E()], [], [
  { ...P[0], id: 'newer', inserted_at: '2026-06-01T00:00:00+00:00' }, { ...P[0], id: 'older' }, { ...P[0], id: 'case', project_name: 'meeting', inserted_at: '2025-01-01T00:00:00+00:00' },
])[0]).toMatchObject({ values: { project_id: 'older' } }))
it('asks for a new project when no pair matches', () => expect(plan([E({ task_name: 'Other' })])[0])
  .toMatchObject({ values: { project_id: null }, newProject: { project_no: 'MFE260055', project_name: 'Other' } }))
it('a row that needs a new project always carries project_id in its patch', () => expect(plan([E({ task_name: 'Other' })], [R({ project_id: null })])[0])
  .toMatchObject({ kind: 'update', patch: { project_id: null }, newProject: { project_name: 'Other' } }))
it('blank Project Code and Task name: no project, none created', () => expect(plan([E({ task_code: '', task_name: '' })])[0])
  .toMatchObject({ values: { project_id: null }, newProject: null }))
it('reports copies in range whose Entry is not in the list, and only those', () => expect(plan([], [R(), R({ id: 't2', longdi_entry_id: 'e5', date_memo: '2026-10-01T00:00:00+00:00' }), typed()]))
  .toEqual([{ kind: 'gone', row: R() }]))
it('refuses --prune when ลงดิ returned no Entries', () => {
  expect(() => planSync([], [R()], P, { from: '2026-12-01', to: '2026-12-31', prune: true })).toThrow('--prune refused: ลงดิ returned no Entries for 2026-12-01..2026-12-31')
  expect(planSync([E({ id: 'e2' })], [R()], P, { from: '2026-12-01', to: '2026-12-31', prune: true }).map((a) => a.kind)).toEqual(['insert', 'gone'])
})
const TODAY = new Date(2026, 11, 18)
it('resolveRange defaults to 35 days back and 7 days ahead', () => expect(resolveRange(undefined, undefined, TODAY)).toEqual({ from: '2026-11-13', to: '2026-12-25' }))
it('resolveRange takes --from and --to only together, well formed and in order', () => {
  expect(resolveRange('2026-11-26', '2026-12-25', TODAY)).toEqual({ from: '2026-11-26', to: '2026-12-25' })
  expect(() => resolveRange('2026-11-26', undefined, TODAY)).toThrow()
  expect(() => resolveRange('2026-1-1', '2026-12-25', TODAY)).toThrow()
  expect(() => resolveRange('2026-12-02', '2026-12-01', TODAY)).toThrow()
})
it('describes each action', () => {
  const [ins] = plan([E()]); const [upd] = plan([E({ status: 'keyed', annotation: 'new' })], [R()]); const [rel] = plan([E()], [R({ longdi_entry_id: null })])
  expect(describeAction(ins, false)).toBe('insert   2026-12-17 09:00-12:00 [MFE260055] Meeting')
  expect(describeAction(upd, false)).toBe('update   2026-12-17 09:00-12:00 [MFE260055] Meeting (description, is_complete)')
  expect(describeAction(rel, false)).toBe('re-link  2026-12-17 09:00-12:00 [MFE260055] Meeting')
  expect(describeAction(plan([E({ annotation: '', detail: '' })])[0], false)).toBe('skip     2026-12-17 09:00-12:00 [MFE260055] Meeting: no text')
  expect(describeAction({ kind: 'gone', row: R() }, false)).toBe('gone     2026-12-17 09:00-12:00 timesheets: [MEET] weekly')
  expect(describeAction({ kind: 'gone', row: R() }, true)).toMatch(/^prune    /)
  expect(describeAction(plan([E({ task_name: 'Other' })])[0], false)).toMatch(/ \+project$/)
  expect(describeAction(plan([E()], [R()])[0], false)).toBeNull()
})
it('counts', () => expect(countLine([...plan([E()]), ...plan([E({ annotation: '', detail: '' })]), { kind: 'gone', row: R() }], false))
  .toBe('inserted 1, updated 0, re-linked 0, unchanged 0, skipped 1, gone 1'))
```

- [ ] **Step 2: Run** `rtk npx vitest run src/lib/longdi-sync.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the four functions per the Interfaces block.

**Pass check:**
- `rtk npx vitest run src/lib/longdi-sync.test.ts` → `Tests  25 passed (25)`.
- `rtk npx tsc --noEmit` → `TypeScript: No errors found`.

- [ ] **Step 4: Commit** `rtk git add src/lib/longdi-sync.ts src/lib/longdi-sync.test.ts && rtk git commit -m "feat(sync): pure planner for ลงดิ Entries"`

---

### Task 5: ลงดิ API client

**Tier:** cheapest. **Blocked by:** 1 (shapes confirmed), 4 (`LongdiEntry`).

**Files:** Create `src/services/longdi.ts`, `src/services/longdi.test.ts`.

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). No CodeGraph index here: grep and read. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag, open a PR, or call any ลงดิ server from this task (tests stub `fetch`).

**Interfaces:**
- Consumes: `LongdiEntry` from `src/lib/longdi-sync.ts`; the shapes in Task 1's table. If "Probe results" at the bottom of this file reports a difference, stop and report.
- Produces (no Node-only import, so the desktop app can call it later):

```ts
export function normalizeUrl(input: string): string // trims, strips trailing "/"; throws unless https://, or http:// on localhost / 127.0.0.1
export async function requestOtp(url: string, email: string): Promise<string> // otpId
export async function authWithOtp(url: string, otpId: string, code: string): Promise<{ token: string; userId: string }>
export async function authRefresh(url: string, token: string): Promise<string> // the new token
export async function listEntries(url: string, token: string, userId: string, from: string, to: string): Promise<LongdiEntry[]>
```

- Every call sends `Content-Type: application/json`; authenticated calls send `Authorization: <token>` (no `Bearer`).
- A 401 or 403 throws `ลงดิ sign-in expired. Run: npm run timesheet -- longdi-login`. Any other non-2xx throws `ลงดิ <status>: <body.message>`.
- `listEntries`: query params `filter` = `user = "<userId>" && date >= "<from>" && date <= "<to>"`, `sort` = `date,start`, `perPage` = `500`, `page`, `fields` = `id,user,date,start,end,task_code,task_name,annotation,detail,status`. Read pages until one has fewer than 500 items. Drop any item whose `user` is not `userId` (a Lead's token can list teammates).

- [ ] **Step 1: Write the failing tests** (`vi.stubGlobal('fetch', f)`, `vi.unstubAllGlobals()` in `afterEach`; `ok = (body, status = 200) => ({ ok: status < 300, status, json: async () => body })`; `U = 'http://localhost:8080'`):

```ts
it('normalizeUrl trims and strips the trailing slash', () => expect(normalizeUrl(' https://x.example/ ')).toBe('https://x.example'))
it('normalizeUrl allows http only on localhost', () => { expect(normalizeUrl(U)).toBe(U); expect(() => normalizeUrl('http://x.example')).toThrow() })
it('requestOtp posts the email and returns otpId', async () => {
  f.mockResolvedValue(ok({ otpId: 'o1' }))
  expect(await requestOtp(U, 'a@b.c')).toBe('o1')
  expect(f).toHaveBeenCalledWith(`${U}/api/collections/users/request-otp`, expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'a@b.c' }) }))
})
it('authWithOtp sends the code as password and returns token and user id', async () => {
  f.mockResolvedValue(ok({ token: 't1', record: { id: 'u1' } }))
  expect(await authWithOtp(U, 'o1', '123456')).toEqual({ token: 't1', userId: 'u1' })
  expect(f.mock.calls[0][1].body).toBe(JSON.stringify({ otpId: 'o1', password: '123456' }))
})
it('authRefresh sends the bare token and returns the new one', async () => {
  f.mockResolvedValue(ok({ token: 't2', record: { id: 'u1' } }))
  expect(await authRefresh(U, 't1')).toBe('t2')
  expect(f.mock.calls[0][0]).toBe(`${U}/api/collections/users/auth-refresh`)
  expect(f.mock.calls[0][1].headers.Authorization).toBe('t1')
})
it('a 401 says to sign in again', async () => { f.mockResolvedValue(ok({ message: 'x' }, 401)); await expect(authRefresh(U, 't1')).rejects.toThrow(/longdi-login/) })
it('another failure carries the status and message', async () => { f.mockResolvedValue(ok({ message: 'boom' }, 500)); await expect(authRefresh(U, 't1')).rejects.toThrow('ลงดิ 500: boom') })
it('listEntries filters by the signed-in user and the range, sorted', async () => {
  f.mockResolvedValue(ok({ items: [] }))
  await listEntries(U, 't1', 'u1', '2026-12-01', '2026-12-31')
  const q = new URL(f.mock.calls[0][0]).searchParams
  expect(q.get('filter')).toBe('user = "u1" && date >= "2026-12-01" && date <= "2026-12-31"')
  expect(q.get('sort')).toBe('date,start')
  expect(f.mock.calls[0][1].headers.Authorization).toBe('t1')
})
it('listEntries reads every page', async () => {
  const item = (i: number) => ({ id: `e${i}`, user: 'u1' })
  f.mockResolvedValueOnce(ok({ items: Array.from({ length: 500 }, (_, i) => item(i)) })).mockResolvedValueOnce(ok({ items: [item(500)] }))
  expect(await listEntries(U, 't1', 'u1', '2026-12-01', '2026-12-31')).toHaveLength(501)
  expect(new URL(f.mock.calls[1][0]).searchParams.get('page')).toBe('2')
})
it("listEntries drops another user's Entry", async () => {
  f.mockResolvedValue(ok({ items: [{ id: 'e1', user: 'u1' }, { id: 'e2', user: 'u2' }] }))
  expect((await listEntries(U, 't1', 'u1', '2026-12-01', '2026-12-31')).map((e) => e.id)).toEqual(['e1'])
})
```

- [ ] **Step 2: Run** `rtk npx vitest run src/services/longdi.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the five functions; one private helper does the `fetch`, the status check and the JSON.

**Pass check:**
- `rtk npx vitest run src/services/longdi.test.ts` → `Tests  10 passed (10)`.
- `rtk npx tsc --noEmit` → `TypeScript: No errors found`.

- [ ] **Step 4: Commit** `rtk git add src/services/longdi.ts src/services/longdi.test.ts && rtk git commit -m "feat(sync): ลงดิ API client (OTP sign-in, refresh, own Entries)"`

---

### Task 6: Supabase side of the sync

**Tier:** mid. **Blocked by:** 4.

**Files:** Create `src/services/longdi-sync.ts`, `src/services/longdi-sync.test.ts`. Modify `src/services/timesheets.ts` (add `export` to `nextDay`, nothing else).

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). No CodeGraph index here: grep and read. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag, open a PR, or run anything against the real Supabase project (tests mock `../lib/supabase`).

**Interfaces:**
- Consumes: `SyncRow`, `SyncAction`, `SyncTable` (Task 4); `nextDay` from `./timesheets`; `getAuthenticatedUserId` from `./auth-user`; `createProject` from `./projects`; `supabase` from `../lib/supabase`.
- Produces:

```ts
// Rows of both tables that are in [from, to] or linked to one of entryIds. Throws on any error.
export async function fetchSyncRows(from: string, to: string, entryIds: string[]): Promise<SyncRow[]>
// One result per action, in order: null when it worked or needed no write, else the error message. Never throws for one row.
export async function applySync(actions: SyncAction[], opts: { prune: boolean }): Promise<(string | null)[]>
```

`fetchSyncRows`, for each of the two tables:
- Columns: `id, date_memo, start_time, end_time, description, project_id, is_complete, longdi_entry_id` (never `*`: the archive has a large `embedding` column).
- Range read: `.eq('user_id', userId).gte('date_memo', from).lt('date_memo', nextDay(to))`.
- Linked read: `.eq('user_id', userId).in('longdi_entry_id', chunk)`, 100 ids per request; none when `entryIds` is empty.
- Tag each row with its `table`; return each `table`+`id` once.
- An error whose message contains `longdi_entry_id` throws `Column longdi_entry_id is missing. Run supabase/migrations/20261218_longdi_entry_id.sql in the Supabase SQL editor first.` Other errors throw their message.
- A range read that returns 1000 rows throws `Range too large (Supabase returns at most 1000 rows). Narrow --from/--to.` Mark it with a `shortcut:` comment.

`applySync`, per action:
- `insert`: into `timesheets`, `{ ...values, ai_summary: null, user_id }`, `.select('id')`.
- `update`: on `row.table`, `.update(patch).eq('id', row.id).select('id')`. When the patch has `description`, add `ai_summary: null`, and on `archived_timesheets` also `embedding: null` ("Index archive" rebuilds it). No row back → `Nothing was updated — RLS blocks UPDATE on <table>?`
- `gone`: nothing unless `opts.prune`. With it: `.delete().eq('id', row.id).not('longdi_entry_id', 'is', null).select('id')` (the `not` makes deleting a hand-typed row impossible). No row back → `Nothing was deleted — the row is already gone, or RLS blocks DELETE on <table>.`
- `newProject` set: `createProject({ ...newProject, is_active: false })` once per code+name pair within the call, and write its id as `project_id`.
- `unchanged`, `skip`: no call.

- [ ] **Step 1: Write the failing tests.** Mock as `src/services/projects.test.ts` does (`vi.hoisted`, `makeChain`); make the chain awaitable with `chain.then = (f: any) => Promise.resolve(result).then(f)` and add `gte`, `lt`, `in`, `not` as `mockReturnThis()`. Mock `./auth-user` to return `'u1'`, `./projects` (`createProject`), and `./cloudflare-ai` (three spies). One `it` per line:

| Test name | Asserts |
|---|---|
| `fetchSyncRows reads both tables by range and by link, and tags the table` | `from` called with both table names; `gte('date_memo', '2026-12-01')`, `lt('date_memo', '2027-01-01')` for `to = '2026-12-31'`; `in('longdi_entry_id', ['e1'])`; result rows carry `table` |
| `fetchSyncRows returns a row once when both reads find it` | same row from range and link read → length 1 per table |
| `fetchSyncRows skips the link read when there are no Entries` | `in` not called |
| `fetchSyncRows names the migration when the column is missing` | error `{ message: 'column timesheets.longdi_entry_id does not exist' }` → rejects with `/20261218_longdi_entry_id\.sql/` |
| `fetchSyncRows refuses a range that hits the 1000-row cap` | 1000 rows → rejects with `/Narrow/` |
| `insert writes straight to timesheets with a null summary` | `insert` called with `{ ...values, ai_summary: null, user_id: 'u1' }`; the three `cloudflare-ai` spies not called |
| `update of archived text clears the summary and the embedding` | `update` called with `{ description: 'new', ai_summary: null, embedding: null }` on `archived_timesheets`, `eq('id', 7)` |
| `update without a text change leaves the summary alone` | patch `{ is_complete: true }` → `update` called with exactly that |
| `creates a missing project once, inactive, and uses its id` | two actions with the same `newProject` → `createProject` called once with `is_active: false`; both writes carry the returned id |
| `gone writes nothing without prune` | `from` not called; result `[null]` |
| `prune deletes only a linked row and checks it came back` | `not('longdi_entry_id', 'is', null)` called; `{ data: [] }` → result matches `/RLS blocks DELETE/` |
| `an update that returns no row is a failure` | `{ data: [] }` → result matches `/RLS blocks UPDATE/` |
| `one failed action does not stop the next` | first chain errors, second succeeds → `[expect.any(String), null]` |

- [ ] **Step 2: Run** `rtk npx vitest run src/services/longdi-sync.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** both functions and export `nextDay`.

**Pass check:**
- `rtk npx vitest run src/services/longdi-sync.test.ts` → `Tests  13 passed (13)`.
- `rtk npx vitest run src/services/timesheets.test.ts` → 0 failed.
- `rtk npx tsc --noEmit` → `TypeScript: No errors found`.

- [ ] **Step 4: Commit** `rtk git add src/services/longdi-sync.ts src/services/longdi-sync.test.ts src/services/timesheets.ts && rtk git commit -m "feat(sync): read and write copied rows without the Worker"`

---

### Task 7: Boolean CLI flags

**Tier:** cheapest. **Blocked by:** none.

**Files:** Modify `src/lib/timesheet-cli.ts` (`parseArgs`), `src/lib/timesheet-cli.test.ts`.

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). No CodeGraph index here: grep and read. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag or open a PR.

`parseArgs` takes `--key value` pairs only (`src/lib/timesheet-cli.ts:8-12`), so `sync --dry-run` throws today.

**Interfaces:** Produces `parseArgs(argv: string[]): { cmd: string; flags: Record<string, string> }` (unchanged signature). `--dry-run` and `--prune` take no value and are stored as `'true'`.

- [ ] **Step 1: Write the failing tests** in `describe('parseArgs')`:

```ts
it('reads --dry-run and --prune without a value', () =>
  expect(parseArgs(['sync', '--dry-run', '--from', '2026-11-26', '--prune'])).toEqual({
    cmd: 'sync', flags: { 'dry-run': 'true', from: '2026-11-26', prune: 'true' },
  }))
```

- [ ] **Step 2: Run** `rtk npx vitest run src/lib/timesheet-cli.test.ts`. Expected: the new test FAILS with `Bad argument`.
- [ ] **Step 3: Implement** with a named list of the two boolean flags. The existing `rejects dangling flag` test must still pass.

**Pass check:** `rtk npx vitest run src/lib/timesheet-cli.test.ts` → `Tests  7 passed (7)`; `rtk npx tsc --noEmit` → `TypeScript: No errors found`.

- [ ] **Step 4: Commit** `rtk git add src/lib/timesheet-cli.ts src/lib/timesheet-cli.test.ts && rtk git commit -m "feat(cli): boolean flags --dry-run and --prune"`

---

### Task 8: CLI commands

**Tier:** mid. **Blocked by:** 1, 4, 5, 6, 7.

**Files:** Modify `scripts/timesheet-cli.mjs`.

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). No CodeGraph index here: grep and read. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag, open a PR, call production ลงดิ, or run `sync` without `--dry-run`. There is no test Supabase: a real `sync` would write a dev user's Entries into the owner's tables. Run the CLI only with `HOME` set to a temp directory, as in the pass check, so it can reach neither the owner's Supabase session nor their token file.

**Interfaces (all loaded with the existing `load()`):** `normalizeUrl`, `requestOtp`, `authWithOtp`, `authRefresh`, `listEntries` from `/src/services/longdi.ts`; `planSync`, `resolveRange`, `describeAction`, `countLine` from `/src/lib/longdi-sync.ts`; `fetchSyncRows`, `applySync` from `/src/services/longdi-sync.ts`; `fetchProjects` from `/src/services/projects.ts`.

- [ ] **Step 1: Share what exists.** The Supabase session restore (lines 49-53) becomes a function that `projects`, `add` and `sync` call. The 0600 file write in `save` serves both `session.json` and `longdi.json`. Update the usage comment and the `Commands:` error to `login | projects | add | longdi-login | sync`.
- [ ] **Step 2: `longdi-login`.** Ask `ลงดิ URL: ` (through `normalizeUrl`), `Email: `, call `requestOtp`, ask `OTP code: `, call `authWithOtp`, write `{url, token, userId}`, print `Signed in to ลงดิ as <email>`.
- [ ] **Step 3: `sync`, in this order** (ลงดิ before Supabase, so a ลงดิ problem never touches the database):
  1. No `longdi.json` → `Not signed in to ลงดิ. Run: npm run timesheet -- longdi-login`.
  2. `resolveRange(flags.from, flags.to, new Date())` (it throws on a bad range).
  3. `authRefresh`, write the new token, `listEntries`; print `ลงดิ: <n> Entries <from>..<to>`.
  4. Restore the Supabase session; `fetchProjects()`; `fetchSyncRows(from, to, ids)`.
  5. `planSync(entries, rows, projects, { from, to, prune })`, on a dry run too: it is what refuses `--prune` when ลงดิ returned no Entries.
  6. `--dry-run`: print each non-null `describeAction(a, prune)` line, `countLine(actions, prune)`, then `dry run: nothing written`.
  7. Otherwise `applySync(actions, { prune })`; print each line, with ` FAILED: <message>` when its result is not null; `countLine`; any failure → `fail('<n> failed')`.

  Every thrown error already reaches `fail` (exit code 1); a skip is not a failure.

**Pass check** (local ลงดิ stack from Task 1 must answer `rtk proxy curl -sf http://localhost:8080/api/health`):

```bash
rtk npx vitest run            # 0 failed
rtk proxy bash -c 'T=$(mktemp -d); M=http://localhost:8025
curl -s -X DELETE "$M/api/v1/search?query=to:may@example.com" >/dev/null
( echo http://localhost:8080; sleep 5; echo may@example.com; sleep 6
  id=$(curl -s "$M/api/v1/search?query=to:may@example.com" | jq -r ".messages[0].ID")
  curl -s "$M/api/v1/message/$id" | jq -r .Text | grep -oE "[0-9]{6,}" | head -1
) | HOME=$T node scripts/timesheet-cli.mjs longdi-login
stat -c %a $T/.config/timecheese/longdi.json
jq -r "keys|join(\",\")" $T/.config/timecheese/longdi.json
HOME=$T node scripts/timesheet-cli.mjs sync --dry-run; echo "exit=$?"
HOME=$T node scripts/timesheet-cli.mjs sync --dry-run --from 2026-12-02 --to 2026-12-01; echo "exit=$?"
rm -rf $T'
```

Expected, in order: `Signed in to ลงดิ as may@example.com`; `600`; `token,url,userId`; `ลงดิ: <n> Entries <from>..<to>` then `Not logged in. Run: npm run timesheet login` and `exit=1` (the temp `HOME` has no Supabase session, so nothing is read from or written to Supabase); a range error and `exit=1`. If the piped prompts do not line up, lengthen the sleeps; do not change `ask`.

- [ ] **Step 4: Commit** `rtk git add scripts/timesheet-cli.mjs && rtk git commit -m "feat(cli): longdi-login and sync"`

---

### Task 9: Docs + whole-branch check

**Tier:** cheapest. **Blocked by:** 3, 8.

**Files:** Modify `README.md`, `CLAUDE.md`.

**Rules (apply to this task):** every shell command through `rtk` (raw: `rtk proxy <cmd>`). No CodeGraph index here: grep and read. ponytail full: smallest complete change, reuse before writing, no speculative abstraction, no new dependency, comment only the why. Never push, tag or open a PR. Do not write a ลงดิ URL into either file.

- [ ] **Step 1: README.** Add `longdi_entry_id` (nullable; set on a row copied from ลงดิ) to the `timesheets` line under "Database". Add a section "ลงดิ sync (CLI)" before "Releases" with the five command lines from the spec's "What the owner sees" block, verbatim, and these facts in plain sentences:
  - It copies only your own ลงดิ Entries, one way, as a personal backup; a second run changes nothing unless ลงดิ changed.
  - A day's hand-typed rows always win: an Entry that overlaps one is skipped and reported.
  - A copy belongs to the sync: an edit made to it in the app is overwritten.
  - `gone` means ลงดิ returned no Entry with that id for the range (deleted, or moved to a date outside it); copies are kept unless `--prune`.
  - "Send to Msync" never sends a copied row.
  - First use, in order: run `supabase/migrations/20261218_longdi_entry_id.sql`, extend the Sunday archive job to carry `longdi_entry_id`, install an app release with the Send guard, then `sync --dry-run`, then `sync`.
- [ ] **Step 2: CLAUDE.md.** Add `longdi_entry_id` to the `timesheets` paragraph under "Database". Add one paragraph "**ลงดิ sync (CLI)**" under "Architecture": the three files and what each owns (`src/lib/longdi-sync.ts` decides, `src/services/longdi.ts` calls ลงดิ, `src/services/longdi-sync.ts` reads and writes Supabase), that it must never go through `createTimesheet` / `updateTimesheet` / `updateArchivedTimesheet`, that fixtures use database shapes (`HH:MM:SS`, timestamp `date_memo`), where the token file is, and that Home drops rows with `longdi_entry_id` from "Send to Msync".

**Pass check:**
- `rtk proxy grep -c "npm run timesheet -- " README.md` prints `5` or more.
- `rtk proxy bash -c 'grep -q longdi_entry_id CLAUDE.md && grep -q longdi_entry_id README.md && echo ok'` prints `ok`.
- `rtk npx vitest run` → 0 failed.
- `rtk npx tsc --noEmit` → `TypeScript: No errors found`.
- `rtk git status --short` shows no file from the Files table (all committed).

- [ ] **Step 3: Commit** `rtk git add README.md CLAUDE.md && rtk git commit -m "docs: ลงดิ sync commands and the longdi_entry_id column"`

---

## Questions for the owner

Each has a recommended answer, and the plan is built on it. A different answer changes the task named.

1. **A linked copy whose Entry moved outside 09:00–18:00, onto a hand-typed row, or lost its text.** The spec's rule 1 updates it without a check; both tables have a 09:00–18:00 CHECK (`supabase/migrations/20260707_timeslot_columns.sql`, `20260709_archived_timeslot_columns.sql`), so that update would fail on every run. **Recommended:** skip it with the reason and keep the copy as it is (Task 4).
2. **`--prune` in `archived_timesheets`.** The repo has no DELETE policy for that table (its UPDATE policy only arrived in `20261118_archived_update_policy.sql`), and the live policies are not in the repo. **Recommended:** add no policy now; a blocked delete is reported per row and the run exits non-zero (Task 6). If you want pruning in the archive, the policy is in "Only the owner" below.
3. **`ai_summary` on a row the sync touches.** The spec says "always null for a copy". **Recommended:** null on insert and whenever the sync rewrites the text (the monthly digest reads `ai_summary || description`, `src/services/timesheets.ts:200`, so a stale summary would hide the synced text); a re-linked row whose text is unchanged keeps its summary, so a hand-typed row is never stripped (Task 6).
4. **"Gone" cannot tell deleted from moved.** Entries are read by date range, so an Entry moved to a date outside the range also shows as gone, and `--prune` deletes its copy; a later sync that covers the new date copies it again. **Recommended:** accept it and say so in the README (Task 9). The exact answer costs one more ลงดิ call per run.
5. **An Entry with blank Project Code and Task name.** The spec would create a project with blank fields. **Recommended:** copy it with no project (Task 4).
6. **Where the ลงดิ calls live.** The spec puts them in `scripts/timesheet-cli.mjs` (spec line 112). **Recommended:** `src/services/longdi.ts`, because Vitest does not reach the `.mjs`, and paging and the `user` filter need tests (Task 5). It also serves the spec's "a button can call it later".

7. **Plain `http://` ลงดิ URLs.** Not in the spec. **Recommended:** `longdi-login` refuses `http://` except on `localhost` / `127.0.0.1`, so the 90-day token never travels unencrypted (Task 5). Dropping the check removes one test and one line.

## Only the owner

No task does any of these.

1. Run `supabase/migrations/20261218_longdi_entry_id.sql` in the Supabase SQL editor.
2. Extend the Sunday archive job so it copies `longdi_entry_id` into `archived_timesheets`.
3. Optional, only for `--prune` in the archive: `create policy "owner can delete archived" on archived_timesheets for delete using (auth.uid() = user_id);`
4. Review the branch, merge, bump the version and cut a release that has the Send guard; install it before the first real sync.
5. `npm run timesheet -- longdi-login` against the real ลงดิ, then `sync --dry-run`, read it, then `sync`.

## Probe results

Probed 2026-12-18 on the local stack (`http://localhost:8080`). Every row of the expected-shapes table matches.

| Call | Status | Body keys / notes |
|---|---|---|
| `POST /api/collections/users/request-otp` (May, Ton) | 200 | `otpId` |
| `POST /api/collections/users/auth-with-otp` | 200 | `record`, `token`; `record.id` present |
| `POST /api/collections/users/auth-refresh`, `Authorization: <token>` (no `Bearer`) | 200 | `record`, `token`; `record.id` = May's id |
| same, `Authorization: x` | 401 | `status`, `message`, `data` |
| `GET .../entries/records?filter=user = "<may>" && date >= "2026-10-01" && date <= "2026-10-31"&sort=date,start&perPage=1&page=1&fields=...` | 200 | top: `items`, `page`, `perPage`, `totalItems`, `totalPages`; item keys exactly `annotation, date, detail, end, id, start, status, task_code, task_name, user` (the 10 asked for); `date` `2026-10-05`, `start`/`end` `09:00`/`10:00`, `status` `draft` |
| same, `page=2` | 200 | `items: []` |
| same without the `user = ...` clause, pages 1 and 2 | 200 | page 1 is May's 09:00 Entry, page 2 is Ton's 10:00 Entry: a Lead's list includes a teammate's rows, so the `user` filter is required |

Notes for Task 5:
- Creating an Entry needs `detail` of at least 10 characters (400 otherwise); seeding used the smoke script's `- weekly   sync with team` and rule `Internal / Weekly meeting`. This does not affect reads.
- Seeded Entries 2026-10-05, May 09:00-10:00 and Ton 10:00-11:00, both deleted (204 each); a list by id as both users then returned 0 items.
