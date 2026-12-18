import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { authRefresh, authWithOtp, listEntries, normalizeUrl, requestOtp } from './longdi'

const f = vi.fn()
const ok = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body })
const U = 'http://localhost:8080'

beforeEach(() => { vi.stubGlobal('fetch', f) })
afterEach(() => { vi.unstubAllGlobals(); f.mockReset() })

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
  f.mockResolvedValueOnce(ok({ items: Array.from({ length: 500 }, (_, i) => item(i)), totalPages: 2 })).mockResolvedValueOnce(ok({ items: [item(500)], totalPages: 2 }))
  expect(await listEntries(U, 't1', 'u1', '2026-12-01', '2026-12-31')).toHaveLength(501)
  expect(new URL(f.mock.calls[1][0]).searchParams.get('page')).toBe('2')
})
it("listEntries drops another user's Entry", async () => {
  f.mockResolvedValue(ok({ items: [{ id: 'e1', user: 'u1' }, { id: 'e2', user: 'u2' }] }))
  expect((await listEntries(U, 't1', 'u1', '2026-12-01', '2026-12-31')).map((e) => e.id)).toEqual(['e1'])
})
it('listEntries follows totalPages even when a page is short', async () => {
  f.mockResolvedValueOnce(ok({ items: [{ id: 'e1', user: 'u1' }], totalPages: 2 })).mockResolvedValueOnce(ok({ items: [{ id: 'e2', user: 'u1' }], totalPages: 2 }))
  expect((await listEntries(U, 't1', 'u1', '2026-12-01', '2026-12-31')).map((e) => e.id)).toEqual(['e1', 'e2'])
})
it('authRefresh refuses a 200 without a token', async () => { f.mockResolvedValue(ok({})); await expect(authRefresh(U, 't1')).rejects.toThrow('ลงดิ returned no token') })
it('falls back to the status text when the body has no message', async () => {
  f.mockResolvedValue({ ok: false, status: 502, statusText: 'Bad Gateway', json: async () => ({}) })
  await expect(authRefresh(U, 't1')).rejects.toThrow('ลงดิ 502: Bad Gateway')
})
