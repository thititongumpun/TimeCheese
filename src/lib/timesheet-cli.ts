// Pure helpers for scripts/timesheet-cli.mjs (arg parsing + project resolution).
type Project = { id: string; project_no: string | null; project_name: string }

// Flags that take no value; they are stored as 'true'.
const BOOLEAN_FLAGS = new Set(['--dry-run', '--prune'])

// "--key value" pairs plus the BOOLEAN_FLAGS; first bare word is the command.
export function parseArgs(argv: string[]): { cmd: string; flags: Record<string, string> } {
  const [cmd = '', ...rest] = argv
  const flags: Record<string, string> = {}
  for (let i = 0; i < rest.length; ) {
    const k = rest[i]
    if (BOOLEAN_FLAGS.has(k)) {
      flags[k.slice(2)] = 'true'
      i += 1
      continue
    }
    const v = rest[i + 1]
    if (!k.startsWith('--') || v === undefined || v.startsWith('--')) throw new Error(`Bad argument: ${k}`)
    flags[k.slice(2)] = v
    i += 2
  }
  return { cmd, flags }
}

// Throws unless every flag is one sync knows and npm has not kept one for itself.
export function checkSyncFlags(flags: Record<string, string>, env: Record<string, string | undefined>): void {
  for (const k of Object.keys(flags)) if (!['from', 'to', 'dry-run', 'prune'].includes(k)) throw new Error(`Unknown flag for sync: --${k}`)
  if (['npm_config_dry_run', 'npm_config_prune', 'npm_config_from', 'npm_config_to'].some((k) => env[k]))
    throw new Error('npm kept a flag for itself. Put flags after "--": npm run timesheet -- sync --dry-run')
}

// Exact project_no (case-insensitive) wins; else substring of no/name. Throws listing candidates.
export function resolveProject<T extends Project>(projects: T[], query: string): T {
  const q = query.trim().toLowerCase()
  const exact = projects.filter((p) => (p.project_no ?? '').toLowerCase() === q)
  if (exact.length === 1) return exact[0]
  const hits = exact.length ? exact : projects.filter(
    (p) => (p.project_no ?? '').toLowerCase().includes(q) || p.project_name.toLowerCase().includes(q),
  )
  if (hits.length === 1) return hits[0]
  const list = (hits.length ? hits : projects).map((p) => `${p.project_no}\t${p.project_name}`).join('\n')
  throw new Error(`${hits.length ? 'Ambiguous' : 'No match for'} project "${query}". Candidates:\n${list}`)
}
