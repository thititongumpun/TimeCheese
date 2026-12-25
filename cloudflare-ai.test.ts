import { afterEach, describe, it, expect, vi } from 'vitest'
import worker, { restoreBracketTags, dropInventedTags, mergeTagGroups } from './cloudflare-ai'

describe('restoreBracketTags', () => {
  it('restores a truncated multi-tag run', () => {
    const original = '[IMP][PersonnelCost]\n- conduct SIT tests'
    const summary = '[IMP]\n- Conduct SIT tests.'
    expect(restoreBracketTags(original, summary)).toBe('[IMP][PersonnelCost]\n- Conduct SIT tests.')
  })

  it('leaves an intact run untouched', () => {
    const original = '[INVX][CICD] deploy'
    const summary = '[INVX][CICD]\n- Deploy.'
    expect(restoreBracketTags(original, summary)).toBe('[INVX][CICD]\n- Deploy.')
  })

  it('does not touch body text or single tags that survived', () => {
    const original = '[INVX] update cluster'
    const summary = '[INVX]\n- Update innovest x cluster.'
    expect(restoreBracketTags(original, summary)).toBe('[INVX]\n- Update innovest x cluster.')
  })

  it('handles multiple runs independently', () => {
    const original = '[INVX]\n[IMP][PersonnelCost]'
    const summary = '[INVX]\n[IMP]'
    expect(restoreBracketTags(original, summary)).toBe('[INVX]\n[IMP][PersonnelCost]')
  })
})

describe('mergeTagGroups', () => {
  it('folds a heading the model reprinted per entry into one group', () => {
    const summary = '[IMP]\n- Prepare the script.\n\n[IMP]\n- Redeploy the connector.\n\n[IMP]\n- Test bind mount.'
    expect(mergeTagGroups(summary)).toBe(
      '[IMP]\n- Prepare the script.\n- Redeploy the connector.\n- Test bind mount.'
    )
  })

  it('keeps a different tag run separate and preserves first-appearance order', () => {
    const summary = '[IMP][PersonnelCost]\n- Recheck upload data.\n\n[IMP]\n- Draft a plan.\n\n[IMP][PersonnelCost]\n- Sync NBC DB.'
    expect(mergeTagGroups(summary)).toBe(
      '[IMP][PersonnelCost]\n- Recheck upload data.\n- Sync NBC DB.\n\n[IMP]\n- Draft a plan.'
    )
  })

  it('drops a bullet repeated verbatim under the same tag', () => {
    expect(mergeTagGroups('[IMP]\n- Fix SFTP.\n\n[IMP]\n- Fix SFTP.')).toBe('[IMP]\n- Fix SFTP.')
  })

  it('leaves out a heading with nothing under it', () => {
    expect(mergeTagGroups('[IMP]\n- Fix SFTP.\n\n[Other]\n-')).toBe('[IMP]\n- Fix SFTP.')
  })

  it('returns untagged text unchanged', () => {
    expect(mergeTagGroups('- Just a bullet.\n- Another.')).toBe('- Just a bullet.\n- Another.')
  })
})

describe('dropInventedTags', () => {
  it('unwraps a tag the model invented', () => {
    expect(dropInventedTags('VACTION', '- Vacation from [DATE] to [DATE].'))
      .toBe('- Vacation from DATE to DATE.')
  })

  it('keeps tags that were in the original', () => {
    expect(dropInventedTags('[IMP] fix', '[IMP]\n- Fix.')).toBe('[IMP]\n- Fix.')
  })
})

describe('fetch dispatch', () => {
  const post = (payload: unknown, mockRun: ReturnType<typeof vi.fn>) =>
    worker.fetch(
      new Request('http://w', {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: { 'Content-Type': 'application/json' },
      }),
      { AI: { run: mockRun } } as never,
    )

  it('transcribe happy path returns trimmed text and calls Whisper with expected args', async () => {
    const mockRun = vi.fn().mockResolvedValue({ text: ' hello ' })
    const res = await post({ task: 'transcribe', audio: 'QUJD' }, mockRun)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ text: 'hello' })
    expect(mockRun).toHaveBeenCalledWith('@cf/openai/whisper-large-v3-turbo', {
      audio: 'QUJD',
      task: 'transcribe',
      language: 'th',
    })
  })

  it('transcribe without audio returns 400', async () => {
    const mockRun = vi.fn()
    const res = await post({ task: 'transcribe' }, mockRun)
    expect(res.status).toBe(400)
  })

  it('transcribe with empty text from AI returns 502', async () => {
    const mockRun = vi.fn().mockResolvedValue({ text: '   ' })
    const res = await post({ task: 'transcribe', audio: 'QUJD' }, mockRun)
    expect(res.status).toBe(502)
  })

  it('translate happy path applies restoreBracketTags', async () => {
    const mockRun = vi.fn().mockResolvedValue({ response: '[IMP]\n- Test database' })
    const res = await post({ task: 'translate', text: '[IMP][PersonelCost]\n1 ทดสอบ' }, mockRun)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.response).toBe('[IMP][PersonelCost]\n- Test database')
  })

  it('translate drops invented tags when input has none', async () => {
    const mockRun = vi.fn().mockResolvedValue({ response: '[SUMMARY]\n- Test database' })
    const res = await post({ task: 'translate', text: 'ทดสอบฐานข้อมูล' }, mockRun)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.response).not.toContain('[SUMMARY]')
    expect(body.response).toContain('- Test database')
  })

  it('translate without text returns 400', async () => {
    const mockRun = vi.fn()
    const res = await post({ task: 'translate' }, mockRun)
    expect(res.status).toBe(400)
  })
})

describe('login check', () => {
  afterEach(() => vi.unstubAllGlobals())

  const run = vi.fn()
  const settings = { REQUIRE_LOGIN: 'true', SUPABASE_URL: 'https://db.example/', SUPABASE_ANON_KEY: 'anon' }
  const call = (authorization?: string, env: Record<string, string> = settings) => {
    run.mockReset().mockResolvedValue({ response: '- Fixed.' })
    return worker.fetch(
      new Request('http://w', {
        method: 'POST',
        body: JSON.stringify({ description: 'fix' }),
        headers: authorization ? { Authorization: authorization } : {},
      }),
      { AI: { run }, ...env } as never,
    )
  }
  const supabaseSays = (body: unknown, status = 200) => {
    const mock = vi.fn().mockResolvedValue(Response.json(body, { status }))
    vi.stubGlobal('fetch', mock)
    return mock
  }

  it('lets an approved user through and asks Supabase with their token', async () => {
    const supabase = supabaseSays(true)
    expect((await call('Bearer t')).status).toBe(200)
    const [url, init] = supabase.mock.calls[0]
    expect(url).toBe('https://db.example/rest/v1/rpc/is_approved')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer t', apikey: 'anon' })
  })

  it.each([
    ['a user who is not approved', false, 200, 403],
    ['an expired or made-up token', { message: 'JWT expired' }, 401, 401],
    ['Supabase having a problem', { message: 'oops' }, 500, 503],
    ['an answer that is not exactly true', 'true', 200, 403],
  ])('refuses %s without using AI', async (_name, body, status, expected) => {
    supabaseSays(body, status)
    expect((await call('Bearer t')).status).toBe(expected)
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses a request with no token, without asking Supabase', async () => {
    const supabase = supabaseSays(true)
    expect((await call()).status).toBe(401)
    expect(supabase).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses when Supabase cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
    expect((await call('Bearer t')).status).toBe(503)
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses when the check is on but not set up', async () => {
    expect((await call('Bearer t', { REQUIRE_LOGIN: 'true' })).status).toBe(500)
    expect(run).not.toHaveBeenCalled()
  })

  it('allows the Authorization header from the app (CORS)', async () => {
    const res = await worker.fetch(new Request('http://w', { method: 'OPTIONS' }), {} as never)
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
  })
})
