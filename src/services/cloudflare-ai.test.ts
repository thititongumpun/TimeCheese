import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }))
vi.mock('../lib/supabase', () => ({ supabase: { auth: { getSession } } }))

import { summarizeDescription, embedText, chatOverContext, transcribeAudio, translateToEnglish } from './cloudflare-ai'

beforeEach(() => {
  getSession.mockResolvedValue({ data: { session: { access_token: 'login-token' } } })
})

function mockJson(body: unknown, status = 200) {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
    JSON.stringify(body),
    { status, headers: { 'Content-Type': 'application/json' } },
  ))
}

describe('summarizeDescription', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('returns the summary from the configured Cloudflare Worker', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ summary: 'Prepared the weekly client report.' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ))

    await expect(summarizeDescription('Prepare client report')).resolves.toBe(
      'Prepared the weekly client report.',
    )
    expect(fetch).toHaveBeenCalledWith('https://example.workers.dev', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer login-token' },
      body: JSON.stringify({ description: 'Prepare client report' }),
    })
  })

  it('sends no Authorization header when nobody is signed in', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    getSession.mockResolvedValue({ data: { session: null } })
    mockJson({ error: 'Please sign in again.' }, 401)

    await expect(summarizeDescription('x')).rejects.toThrow('Please sign in again.')
    expect(vi.mocked(fetch).mock.calls[0][1]?.headers).toEqual({ 'Content-Type': 'application/json' })
  })

  it('throws when the Worker request fails', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ error: 'Workers AI unavailable' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    ))

    await expect(summarizeDescription('Prepare client report')).rejects.toThrow(
      'Workers AI unavailable',
    )
  })
})

describe('embedText', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('returns the embedding array and sends task:embed', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    mockJson({ embedding: [0.1, 0.2, 0.3] })

    await expect(embedText('database tuning')).resolves.toEqual([0.1, 0.2, 0.3])
    expect(fetch).toHaveBeenCalledWith('https://example.workers.dev', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer login-token' },
      body: JSON.stringify({ task: 'embed', text: 'database tuning' }),
    })
  })

  it('throws when the embedding is empty', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    mockJson({ embedding: [] })

    await expect(embedText('x')).rejects.toThrow('empty embedding')
  })
})

describe('chatOverContext', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('returns the answer and sends task:chat with question + context', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    mockJson({ response: 'You worked on the billing module.' })

    await expect(chatOverContext('what did I do?', '- entry')).resolves.toBe(
      'You worked on the billing module.',
    )
    expect(fetch).toHaveBeenCalledWith('https://example.workers.dev', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer login-token' },
      body: JSON.stringify({ task: 'chat', question: 'what did I do?', context: '- entry' }),
    })
  })
})

describe('transcribeAudio', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('returns the transcription and sends task:transcribe with base64 audio', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    mockJson({ text: 'Worked on billing module.' })

    await expect(transcribeAudio(new Blob(['ABC']))).resolves.toBe('Worked on billing module.')
    expect(fetch).toHaveBeenCalledWith('https://example.workers.dev', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer login-token' },
      body: JSON.stringify({ task: 'transcribe', audio: 'QUJD' }),
    })
  })

  it('throws when the Worker request fails', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      JSON.stringify({ error: 'Whisper unavailable' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    ))

    await expect(transcribeAudio(new Blob(['ABC']))).rejects.toThrow('Whisper unavailable')
  })
})

describe('translateToEnglish', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('returns the translation and sends task:translate with text', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    mockJson({ response: '- Worked on billing module.' })

    await expect(translateToEnglish('ทำ billing module')).resolves.toBe('- Worked on billing module.')
    expect(fetch).toHaveBeenCalledWith('https://example.workers.dev', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer login-token' },
      body: JSON.stringify({ task: 'translate', text: 'ทำ billing module' }),
    })
  })

  it('throws when the response has no usable field', async () => {
    vi.stubEnv('VITE_CLOUDFLARE_AI_URL', 'https://example.workers.dev')
    mockJson({})

    await expect(translateToEnglish('x')).rejects.toThrow(
      'Cloudflare AI returned an empty translation.',
    )
  })
})
