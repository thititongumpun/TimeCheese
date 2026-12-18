import { describe, it, expect } from 'vitest'
import { parseArgs, resolveProject, checkSyncFlags } from './timesheet-cli'

const P = [
  { id: '1', project_no: 'BAY', project_name: 'Bank of Ayudhya' },
  { id: '2', project_no: 'BAY2', project_name: 'Other' },
  { id: '3', project_no: 'KBK', project_name: 'Kafka Lab' },
]

describe('resolveProject', () => {
  it('prefers exact project_no case-insensitively', () => expect(resolveProject(P, 'bay').id).toBe('1'))
  it('falls back to substring on name', () => expect(resolveProject(P, 'kafka').id).toBe('3'))
  it('throws with candidates when ambiguous', () => expect(() => resolveProject(P, 'ba')).toThrow(/Ambiguous[\s\S]*BAY2/))
  it('throws when nothing matches', () => expect(() => resolveProject(P, 'zzz')).toThrow(/No match/))
})

describe('parseArgs', () => {
  it('parses command and flags', () =>
    expect(parseArgs(['add', '--date', '2026-01-02', '--start', '09:00'])).toEqual({
      cmd: 'add', flags: { date: '2026-01-02', start: '09:00' },
    }))
  it('rejects dangling flag', () => expect(() => parseArgs(['add', '--date'])).toThrow())
  it('reads --dry-run and --prune without a value', () =>
    expect(parseArgs(['sync', '--dry-run', '--from', '2026-11-26', '--prune'])).toEqual({
      cmd: 'sync', flags: { 'dry-run': 'true', from: '2026-11-26', prune: 'true' },
    }))
  it('rejects a flag used as another flag\'s value', () => {
    expect(() => parseArgs(['sync', '--dryrun', '--prune'])).toThrow('Bad argument: --dryrun')
    expect(() => parseArgs(['sync', '--from', '--dry-run'])).toThrow('Bad argument: --from')
  })
})

describe('checkSyncFlags', () => {
  it('accepts the four sync flags', () =>
    expect(() => checkSyncFlags({ from: '2026-11-26', to: '2026-12-25', 'dry-run': 'true', prune: 'true' }, {})).not.toThrow())
  it('rejects an unknown flag', () =>
    expect(() => checkSyncFlags({ dryrun: 'true' }, {})).toThrow('Unknown flag for sync: --dryrun'))
  it('rejects a run where npm kept a flag for itself', () => {
    for (const k of ['npm_config_dry_run', 'npm_config_prune', 'npm_config_from', 'npm_config_to'])
      expect(() => checkSyncFlags({}, { [k]: 'true' })).toThrow(/after "--"/)
    expect(() => checkSyncFlags({}, { npm_config_dry_run: '' })).not.toThrow()
  })
})
