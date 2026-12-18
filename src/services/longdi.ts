import type { LongdiEntry } from '../lib/longdi-sync'

const PAGE_SIZE = 500

// Only the owner's sign-in leaves the local stack unencrypted, so plain http is for localhost alone.
export function normalizeUrl(input: string): string {
  const url = input.trim().replace(/\/+$/, '')
  const parsed = new URL(url)
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) throw new Error('ลงดิ URL must be https:// (http:// only on localhost)')
  return url
}

async function call<T>(url: string, path: string, opts: { method?: string; token?: string; body?: object } = {}): Promise<T> {
  const res = await fetch(`${url}${path}`, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: opts.token } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (res.status === 401 || res.status === 403) throw new Error('ลงดิ sign-in expired. Run: npm run timesheet -- longdi-login')
  if (!res.ok) throw new Error(`ลงดิ ${res.status}: ${json.message ?? res.statusText}`)
  return json as T
}

export async function requestOtp(url: string, email: string): Promise<string> {
  const { otpId } = await call<{ otpId: string }>(url, '/api/collections/users/request-otp', { method: 'POST', body: { email } })
  return otpId
}

export async function authWithOtp(url: string, otpId: string, code: string): Promise<{ token: string; userId: string }> {
  const res = await call<{ token: string; record: { id: string } }>(url, '/api/collections/users/auth-with-otp', { method: 'POST', body: { otpId, password: code } })
  if (!res.token) throw new Error('ลงดิ returned no token')
  return { token: res.token, userId: res.record.id }
}

export async function authRefresh(url: string, token: string): Promise<string> {
  const res = await call<{ token: string }>(url, '/api/collections/users/auth-refresh', { method: 'POST', token })
  if (!res.token) throw new Error('ลงดิ returned no token')
  return res.token
}

export async function listEntries(url: string, token: string, userId: string, from: string, to: string): Promise<LongdiEntry[]> {
  const out: LongdiEntry[] = []
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({
      filter: `user = "${userId}" && date >= "${from}" && date <= "${to}"`,
      sort: 'date,start',
      perPage: String(PAGE_SIZE),
      page: String(page),
      fields: 'id,user,date,start,end,task_code,task_name,annotation,detail,status',
    })
    const { items, totalPages } = await call<{ items: LongdiEntry[]; totalPages?: number }>(url, `/api/collections/entries/records?${q}`, { token })
    // A Lead's token can list a teammate's Entries, so keep only the signed-in user's.
    out.push(...items.filter((e) => e.user === userId))
    if (typeof totalPages === 'number' ? page >= totalPages : items.length < PAGE_SIZE) return out
  }
}
