import { describe, it, expect } from 'vitest'
import '../../src-tauri/scripts/msync-appsmith-core.js'

type TaskRow = {
  proj_code: string
  task_name: string
  task_des: string
  flag: string
  job_type: string
  cus_nickname: string
  pm: string
  sale: string
  start_period?: string | null
  end_period?: string | null
}

type MsyncCore = {
  HEADERS: Record<string, string>
  DEFAULT_PAGES: { my: string; create: string }
  NON_PROJECT_NO: string
  TIMESHEET_APP_ID: string
  periodOf: (dateYmd: string) => [number, number]
  openPeriodStart: (serverTodayYmd: string) => string
  workedHours: (startHm: string, endHm: string) => number
  decodeJwtExp: (token: string) => number | null
  isTokenExpired: (token: string, nowMs?: number, skewMs?: number) => boolean
  resolveTask: (tasks: TaskRow[], row: { date: string; projectNo: string; taskName?: string }) => { task: TaskRow } | { error: string }
  buildCreateRow: (
    row: { date: string; description: string; startTime?: string | null; endTime?: string | null; effort?: number },
    task: TaskRow,
    user: { user_code: string; user_name: string; cost_center: string; 'Timesheet Level': string },
  ) => Record<string, unknown>
  extractHm: (value: string) => string
  findOverlap: (
    newRows: Record<string, unknown>[],
    existingRows: Record<string, unknown>[],
  ) => { date: string; newSlot: string; existingSlot: string; source: 'batch' | 'msync' } | null
  buildExecutePayload: (
    act: { id: string; jsonPathKeys?: string[] },
    valueFn: (trimmedKey: string) => unknown,
  ) =>
    | { dto: Record<string, unknown>; parameterMap: Record<string, string>; parts: { key: string; value: string }[] }
    | { error: 'action-changed'; detail: string }
  parseExecuteResponse: (res: unknown) => { ok: true; body: unknown } | { ok: false; authExpired: boolean; error: string }
  resolvePageIds: (viewJson: unknown, fallback?: { my: string; create: string }) => { my: string; create: string }
  readAppsmithStore: (
    storage: Storage,
    preferredAppId: string,
    predicate?: (store: Record<string, unknown>) => boolean,
  ) => { appId: string; store: Record<string, unknown> } | null
}

const core = (globalThis as unknown as { __timesh1tMsyncCore: MsyncCore }).__timesh1tMsyncCore

function makeJwt(payload: Record<string, unknown>): string {
  const b64url = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.sig`
}

describe('msync-appsmith-core', () => {
  it('exposes all 17 expected helpers and constants', () => {
    expect(Object.keys(core).sort()).toEqual([
      'DEFAULT_PAGES',
      'HEADERS',
      'NON_PROJECT_NO',
      'TIMESHEET_APP_ID',
      'buildCreateRow',
      'buildExecutePayload',
      'decodeJwtExp',
      'extractHm',
      'findOverlap',
      'isTokenExpired',
      'openPeriodStart',
      'parseExecuteResponse',
      'periodOf',
      'readAppsmithStore',
      'resolvePageIds',
      'resolveTask',
      'workedHours',
    ])
  })

  describe('periodOf', () => {
    it('returns same month before the 26th', () => {
      expect(core.periodOf('2026-11-25')).toEqual([2026, 11])
    })

    it('rolls to next month on the 26th', () => {
      expect(core.periodOf('2026-11-26')).toEqual([2026, 12])
    })

    it('rolls year over on Dec 26', () => {
      expect(core.periodOf('2026-12-26')).toEqual([2027, 1])
    })
  })

  describe('openPeriodStart', () => {
    it('returns 26th of current month when day >= 26', () => {
      expect(core.openPeriodStart('2026-11-27')).toBe('2026-11-26')
    })

    it('returns 26th of previous month when day < 26', () => {
      expect(core.openPeriodStart('2026-11-25')).toBe('2026-10-26')
    })

    it('wraps January to prior year December 26th', () => {
      expect(core.openPeriodStart('2026-01-10')).toBe('2025-12-26')
    })
  })

  describe('workedHours', () => {
    it('deducts lunch 12:00-13:00', () => {
      expect(core.workedHours('09:00', '18:00')).toBe(8)
      expect(core.workedHours('09:00', '12:00')).toBe(3)
      expect(core.workedHours('13:00', '18:00')).toBe(5)
      expect(core.workedHours('10:00', '15:00')).toBe(4)
      expect(core.workedHours('11:30', '12:30')).toBe(0.5)
    })
  })

  describe('decodeJwtExp and isTokenExpired', () => {
    it('decodes base64url JWT exp and checks skew', () => {
      const future = makeJwt({ exp: 2_000_000_000 })
      expect(core.decodeJwtExp(future)).toBe(2_000_000_000)
      expect(core.isTokenExpired(future, 1_999_999_000_000)).toBe(false)
      expect(core.isTokenExpired(future, 1_999_999_975_000)).toBe(true) // within 30s skew
      expect(core.isTokenExpired(future, 2_000_000_001_000)).toBe(true)
    })

    it('handles malformed tokens safely', () => {
      expect(core.decodeJwtExp('not-a-jwt')).toBeNull()
      expect(core.decodeJwtExp('')).toBeNull()
      expect(core.isTokenExpired('not-a-jwt')).toBe(true)
    })
  })

  describe('resolveTask', () => {
    const base = {
      cus_nickname: 'CUST',
      pm: 'PM',
      sale: 'SALE',
      start_period: null,
      end_period: null,
    }

    it('matches Non-Project MFE260055 strictly by task_des or task_name and ignores inactive', () => {
      const tasks: TaskRow[] = [
        { ...base, proj_code: 'MFE260055', task_name: 'T-INACTIVE', task_des: 'Holiday', flag: 'n', job_type: 'Internal' },
        { ...base, proj_code: 'MFE260055', task_name: 'T-ADMIN', task_des: 'Admin Support', flag: 'y', job_type: 'Internal' },
        { ...base, proj_code: 'MFE260055', task_name: 'T-CODE-ONLY', task_des: 'Other', flag: 'y', job_type: 'Internal' },
      ]
      expect(core.resolveTask(tasks, { date: '2026-11-27', projectNo: 'MFE260055', taskName: 'Admin Support' })).toEqual({
        task: tasks[1],
      })
      expect(core.resolveTask(tasks, { date: '2026-11-27', projectNo: 'MFE260055', taskName: 'T-CODE-ONLY' })).toEqual({
        task: tasks[2],
      })
      expect(core.resolveTask(tasks, { date: '2026-11-27', projectNo: 'MFE260055', taskName: 'Holiday' })).toHaveProperty('error')
      expect(core.resolveTask(tasks, { date: '2026-11-27', projectNo: 'MFE260055', taskName: 'Missing' })).toHaveProperty('error')
    })

    it('prefers IMP, then PRESALE, then first active row for project rows', () => {
      const tFirst: TaskRow = { ...base, proj_code: 'P001', task_name: 'T1', task_des: 'Design', flag: 'y', job_type: 'Project' }
      const tPresale: TaskRow = { ...base, proj_code: 'P001', task_name: 'T2', task_des: 'PRESALE Support', flag: 'y', job_type: 'Project' }
      const tImp: TaskRow = { ...base, proj_code: 'P001', task_name: 'T3', task_des: 'IMP Phase', flag: 'y', job_type: 'Project' }

      expect(core.resolveTask([tFirst, tPresale, tImp], { date: '2026-11-27', projectNo: 'P001' })).toEqual({ task: tImp })
      expect(core.resolveTask([tFirst, tPresale], { date: '2026-11-27', projectNo: 'P001' })).toEqual({ task: tPresale })
      expect(core.resolveTask([tFirst], { date: '2026-11-27', projectNo: 'P001' })).toEqual({ task: tFirst })
      expect(core.resolveTask([], { date: '2026-11-27', projectNo: 'P001' })).toHaveProperty('error')
    })

    it('rejects dates outside start_period and end_period', () => {
      const tasks: TaskRow[] = [
        {
          ...base,
          proj_code: 'P002',
          task_name: 'T1',
          task_des: 'IMP',
          flag: 'y',
          job_type: 'Project',
          start_period: '2026-11-01T00:00:00',
          end_period: '2026-11-30T23:59:59',
        },
      ]
      expect(core.resolveTask(tasks, { date: '2026-10-31', projectNo: 'P002' })).toHaveProperty('error')
      expect(core.resolveTask(tasks, { date: '2026-12-01', projectNo: 'P002' })).toHaveProperty('error')
      expect(core.resolveTask(tasks, { date: '2026-11-15', projectNo: 'P002' })).toEqual({ task: tasks[0] })
    })
  })

  describe('buildCreateRow', () => {
    const user = {
      user_code: 'U001',
      user_name: 'Alice Dev',
      cost_center: 'CC10',
      'Timesheet Level': 'L3',
    }
    const projectTask: TaskRow = {
      proj_code: 'PRJ100',
      task_name: 'JOB-1',
      task_des: 'Implementation',
      flag: 'y',
      job_type: 'Project',
      cus_nickname: 'ACME',
      pm: 'Bob PM',
      sale: 'Carol Sale',
    }

    it('produces exact 31 fields with clamped week bounds and ERP code handling', () => {
      const row = core.buildCreateRow(
        { date: '2026-11-26', description: 'Built API', startTime: '09:00', endTime: '18:00' },
        projectTask,
        user,
      )
      expect(Object.keys(row)).toHaveLength(31)
      expect(row).toEqual({
        working_date: '2026-11-26',
        working_month: 12,
        working_year: '2026',
        user_code: 'U001',
        user: 'Alice Dev',
        user_biz_unit_code: 'CC10',
        project_customer_code: 'ACME',
        project_pm: 'Bob PM',
        project_sale: 'Carol Sale',
        project_code: 'PRJ100',
        project_erp_code: 'PRJ100',
        job_task_number: 'JOB-1',
        task_group: 'Implementation',
        task_name: 'Implementation',
        proj_type: 'Project',
        start_time: '2026-11-26 09:00',
        end_time: '2026-11-26 18:00',
        input_start_date: '2026-11-26 09:00',
        input_end_date: '2026-11-26 18:00',
        input_start_time: '2026-11-26 09:00',
        input_end_time: '2026-11-26 18:00',
        presale_flag: 1,
        effort: '8.00',
        memo: 'Built API',
        sr: '',
        approve_status_id: 0,
        created_by: 'Alice Dev',
        date_start_week: '2026-11-26', // Thu 26 Nov: Sunday is Nov 22 -> clamped to bop Nov 26
        date_end_week: '2026-11-28',
        timesheet_level: 'L3',
        flag_new_ts: 'appsmith',
      })

      const internalTask: TaskRow = { ...projectTask, proj_code: 'MFE260055', job_type: 'Internal' }
      const dec26 = core.buildCreateRow(
        { date: '2026-12-26', description: 'Year end', startTime: '09:00', endTime: '12:00' },
        internalTask,
        user,
      )
      expect(dec26.working_year).toBe(2027)
      expect(dec26.working_month).toBe(1)
      expect(dec26.project_erp_code).toBeNull()
      expect(dec26.effort).toBe('3.00')
      expect(dec26.date_start_week).toBe('2026-12-26')
      expect(dec26.date_end_week).toBe('2026-12-26') // Sat Dec 26
    })

    it('clamps date_end_week to 25th at period end', () => {
      const row = core.buildCreateRow(
        { date: '2026-11-25', description: 'Cutoff day', startTime: '09:00', endTime: '18:00' },
        projectTask,
        user,
      )
      expect(row.date_start_week).toBe('2026-11-22')
      expect(row.date_end_week).toBe('2026-11-25')
    })
  })

  describe('findOverlap', () => {
    it('detects MSYNC and intra-batch overlaps while allowing touching slots and other dates', () => {
      const newRows = [
        { working_date: '2026-11-27', start_time: '2026-11-27 09:00', end_time: '2026-11-27 12:00' },
        { working_date: '2026-11-27', start_time: '2026-11-27 13:00', end_time: '2026-11-27 18:00' },
      ]
      expect(
        core.findOverlap(newRows, [{ working_date: '2026-11-27', start_time: '12:00:00', end_time: '13:00:00' }]),
      ).toBeNull()
      expect(
        core.findOverlap(newRows, [{ working_date: '2026-11-28', start_time: '09:00:00', end_time: '18:00:00' }]),
      ).toBeNull()

      expect(
        core.findOverlap(newRows, [{ working_date: '2026-11-27', start_time: '2026-11-27T11:30:00', end_time: '2026-11-27T14:00:00' }]),
      ).toEqual({
        date: '2026-11-27',
        newSlot: '09:00-12:00',
        existingSlot: '11:30-14:00',
        source: 'msync',
      })

      expect(
        core.findOverlap(
          [
            { working_date: '2026-11-27', start_time: '09:00', end_time: '14:00' },
            { working_date: '2026-11-27', start_time: '13:00', end_time: '18:00' },
          ],
          [],
        ),
      ).toEqual({
        date: '2026-11-27',
        newSlot: '09:00-14:00',
        existingSlot: '13:00-18:00',
        source: 'batch',
      })
    })
  })

  describe('buildExecutePayload', () => {
    it('trims whitespace on lookup while keeping raw keys in parameterMap and supports arrays/null/number', () => {
      const payload = core.buildExecutePayload(
        {
          id: 'act-1',
          jsonPathKeys: [' this.params.data ', 'this.params.body', 'nullable', 'num'],
        },
        (k) => {
          if (k === 'this.params.data') return { p_user_code: 'U1' }
          if (k === 'this.params.body') return [{ a: 1 }]
          if (k === 'nullable') return null
          if (k === 'num') return 2
          return undefined
        },
      )
      expect(payload).toEqual({
        dto: {
          actionId: 'act-1',
          viewMode: true,
          paramProperties: {
            k0: { datatype: 'object', blobIdentifiers: [] },
            k1: { datatype: { array: ['object'] }, blobIdentifiers: [] },
            k2: { datatype: 'null', blobIdentifiers: [] },
            k3: { datatype: 'number', blobIdentifiers: [] },
          },
          analyticsProperties: { isUserInitiated: false },
        },
        parameterMap: {
          ' this.params.data ': 'k0',
          'this.params.body': 'k1',
          nullable: 'k2',
          num: 'k3',
        },
        parts: [
          { key: 'k0', value: '{"p_user_code":"U1"}' },
          { key: 'k1', value: '[{"a":1}]' },
          { key: 'k2', value: 'null' },
          { key: 'k3', value: '2' },
        ],
      })
    })

    it('returns action-changed when a binding maps to undefined', () => {
      expect(
        core.buildExecutePayload({ id: 'act-2', jsonPathKeys: ['new_unknown_key'] }, () => undefined),
      ).toEqual({ error: 'action-changed', detail: 'new_unknown_key' })
    })
  })

  describe('parseExecuteResponse', () => {
    it('returns ok: true on execution success', () => {
      expect(core.parseExecuteResponse({ data: { isExecutionSuccess: true, body: [1, 2] } })).toEqual({
        ok: true,
        body: [1, 2],
      })
    })

    it('flags authExpired on 401 statusCode or PGRST301', () => {
      expect(
        core.parseExecuteResponse({
          data: { isExecutionSuccess: false, statusCode: '401 UNAUTHORIZED', body: { message: 'JWT expired' } },
        }),
      ).toEqual({ ok: false, authExpired: true, error: '401 UNAUTHORIZED: JWT expired' })

      expect(
        core.parseExecuteResponse({
          data: { isExecutionSuccess: false, statusCode: '400 BAD_REQUEST', body: { code: 'PGRST301', message: 'JWT' } },
        }),
      ).toEqual({ ok: false, authExpired: true, error: '400 BAD_REQUEST: JWT' })
    })

    it('returns authExpired: false on non-auth 400/500 errors', () => {
      expect(
        core.parseExecuteResponse({
          data: { isExecutionSuccess: false, statusCode: '500 INTERNAL_SERVER_ERROR', body: { message: 'DB error' } },
        }),
      ).toEqual({ ok: false, authExpired: false, error: '500 INTERNAL_SERVER_ERROR: DB error' })
    })
  })

  describe('resolvePageIds', () => {
    it('extracts my and create page ids and falls back to defaults', () => {
      expect(
        core.resolvePageIds({
          data: {
            pages: {
              data: {
                pages: [
                  { id: 'page-my', slug: 'my-timesheet', name: 'My Timesheet' },
                  { id: 'page-create', slug: 'create-timesheet', name: 'Create Timesheet' },
                ],
              },
            },
          },
        }),
      ).toEqual({ my: 'page-my', create: 'page-create' })

      expect(core.resolvePageIds({})).toEqual(core.DEFAULT_PAGES)
    })
  })

  describe('readAppsmithStore', () => {
    it('selects Timesheet store even when Park store appears first in localStorage', () => {
      localStorage.clear()
      localStorage.setItem(
        'APPSMITH_LOCAL_STORE-6879ec5adb118046b8ddd8a0',
        JSON.stringify({ userInfo: { code: 'P001' }, userCode: 'P001' }),
      )
      localStorage.setItem(
        'APPSMITH_LOCAL_STORE-69a15ccb4eef3b34a1786de4',
        JSON.stringify({ access_token: 'tok', users_map: { user_code: 'U001' } }),
      )

      const hit = core.readAppsmithStore(
        localStorage,
        core.TIMESHEET_APP_ID,
        (s) => !!(s.access_token && (s.users_map as { user_code?: string } | undefined)?.user_code),
      )
      expect(hit).toEqual({
        appId: '69a15ccb4eef3b34a1786de4',
        store: { access_token: 'tok', users_map: { user_code: 'U001' } },
      })
    })

    it('falls back to scanning when preferredAppId is absent and ignores malformed JSON', () => {
      localStorage.clear()
      localStorage.setItem('APPSMITH_LOCAL_STORE-bad', '{not-json')
      localStorage.setItem(
        'APPSMITH_LOCAL_STORE-other',
        JSON.stringify({ access_token: 'tok2', users_map: { user_code: 'U002' } }),
      )

      const hit = core.readAppsmithStore(
        localStorage,
        core.TIMESHEET_APP_ID,
        (s) => !!(s.access_token && (s.users_map as { user_code?: string } | undefined)?.user_code),
      )
      expect(hit?.appId).toBe('other')
      localStorage.clear()
      expect(core.readAppsmithStore(localStorage, core.TIMESHEET_APP_ID)).toBeNull()
    })
  })
})
