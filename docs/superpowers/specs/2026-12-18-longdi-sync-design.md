# ลงดิ → TimeCheese sync (personal backup)

Status: draft, waiting for approval. Size: medium (one new module, one migration, a small guard in Home).

## Why

The owner now logs time in ลงดิ (the team timesheet tool), and ลงดิ sends it to MSYNC. TimeCheese is no longer where entries are typed. The owner wants their own ลงดิ Entries copied into TimeCheese as a second, personal copy.

## Goals

- One command copies the owner's ลงดิ Entries for a date range into TimeCheese.
- Running it again changes nothing unless ลงดิ changed.
- A copied row holds what ลงดิ holds: date, start, end, Project Code, Task name, the full Memo text, and whether it is keyed.

## Non-goals

- TimeCheese → ลงดิ. One direction only.
- A sync button in the desktop app. The sync logic lives in `src/` so a button can call it later.
- Rules, Pick Lists, Tag templates. Only the finished Memo text is copied.
- MSYNC rows that have no ลงดิ Entry (for example Leave keyed straight into MSYNC). They are not copied.
- Any change to ลงดิ. Any change to the `mfec-timesheet` skill.

## Anti-goals

- A copied row must never be sent to MSYNC from TimeCheese. ลงดิ already keys it; a second send is a duplicate in the system of record.
- The sync must never delete or overwrite a row the owner typed in TimeCheese.
- Losing data in ลงดิ must not empty the backup.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| A | An AI agent reads ลงดิ through its MCP `list_entries` and feeds a TimeCheese CLI import | `list_entries` returns only `detail`, not the Tag line, so ลงดิ needs a change and a deploy. Sync runs only when an agent is asked. |
| **B (picked)** | The TimeCheese CLI signs in to ลงดิ with email OTP once, then reads Entries from ลงดิ's API | No change to ลงดิ. Can run from cron. Keeps one more token file on the machine. |
| C | ลงดิ pushes to Supabase | Rejected: the company server would hold the keys of a personal Supabase project. |

The owner picked B on 2026-12-18.

## What the owner sees

```
npm run timesheet -- longdi-login                     # asks ลงดิ URL, email, OTP code
npm run timesheet -- sync                             # 35 days back to 7 days ahead
npm run timesheet -- sync --from 2026-11-26 --to 2026-12-25
npm run timesheet -- sync --prune                     # also delete copies whose Entry is gone
```

`sync` prints one line per row it inserted, updated, skipped (with the reason) or found gone, then the counts. It exits non-zero only on a real failure (not signed in, network, database), not on skips.

## Design

### ลงดิ side (read only)

ลงดิ is PocketBase behind Caddy. The CLI uses plain `fetch`, no new dependency.

- Sign in: `POST /api/collections/users/request-otp` `{email}` → `otpId`, then `POST /api/collections/users/auth-with-otp` `{otpId, password: <code>}` → `{token, record}`.
- Save `{url, token, userId}` to `~/.config/timecheese/longdi.json`, mode 0600, the same way `session.json` is saved.
- Every `sync` first calls `POST /api/collections/users/auth-refresh` and saves the new token. Tokens last 90 days and refresh slides them forward. A 401 prints `Run: npm run timesheet -- longdi-login`.
- Read: `GET /api/collections/entries/records`, filter `user = "<userId>" && date >= "<from>" && date <= "<to>"`, sorted by `date,start`, all pages. The `user` filter is required: a Lead's token can also list teammates' Entries.
- Fields used: `id`, `date`, `start`, `end`, `task_code`, `task_name`, `annotation`, `detail`, `status`.

### TimeCheese storage

New migration, run by hand in the Supabase SQL editor like the others:

- `timesheets.longdi_entry_id text` (nullable) and the same column on `archived_timesheets`.
- A unique index on `(user_id, longdi_entry_id)` where the id is not null, on both tables.

`projects` is not changed. It is shared by every TimeCheese user.

### How an Entry maps to a row

| TimeCheese | From ลงดิ |
|---|---|
| `longdi_entry_id` | `id` |
| `date_memo` | `date` |
| `start_time`, `end_time` | `start`, `end` |
| `description` | `annotation`, or `detail` when `annotation` is empty |
| `is_complete` | `status == "keyed"` |
| `ai_summary` | always null: the Worker is never called for a copied row, on insert or update |
| `project_id` | the `projects` row with `project_no == task_code` and `project_name == task_name`, exact match, active or not. None: create it with `is_active = false`, so it shows on the row but not in anyone's project picker. Several: the oldest. |

### Rules for each Entry

1. A row with this `longdi_entry_id` exists in `timesheets` or `archived_timesheets`: update it there if a mapped field differs, otherwise leave it.
2. No such row, and the Entry has no text, falls outside 09:00–18:00, or overlaps a row on that date that has no `longdi_entry_id` (in either table): skip it and report why. Hand-typed rows always win.
3. Otherwise insert into `timesheets`.

Copied rows are not checked against each other; ลงดิ already refuses overlapping Entries.

Copies in the range whose Entry no longer exists in ลงดิ are reported as gone and kept. `--prune` deletes them. `--prune` refuses to run when ลงดิ returned no Entries at all for the range.

### Desktop app

"Send to Appsmith" drops rows that have a `longdi_entry_id`, the same way it drops Holiday rows, and says how many it dropped. This reaches users only with the next app release.

### Code shape

- A pure function decides the actions from (ลงดิ Entries, linked rows, unlinked rows, projects). It has the unit tests.
- Thin service functions do the Supabase reads and writes; the two new CLI commands in `scripts/timesheet-cli.mjs` do the ลงดิ calls and the printing.
- Tests first, per the repo's Vitest setup. The Home guard gets a test in `Home.test.tsx`.
- README and CLAUDE.md get the new commands and the new column.

## Constraints

- Only the owner's own Entries leave ลงดิ, into the owner's own rows (RLS `auth.uid() = user_id`).
- Verify the ลงดิ calls against a local ลงดิ stack (Mailpit shows the OTP), not production. The first production run is the owner's.
- The ลงดิ URL is typed at login and stored in the token file. It is not written into this repo.

## Open, needs the owner

- **The Sunday archive job is not in this repo.** If it does not copy `longdi_entry_id` into `archived_timesheets`, an archived copy loses its link and the next sync inserts it again. The job's SQL must be checked and, if it lists columns, extended. Until then, do not sync a range that reaches before the last Sunday.
- The migration is run by the owner. The sync fails with a clear message until the column exists.

## Left to the builder

- File and function names, the exact output wording, and how the range default is computed.
- Whether the day's 8-hour cap is checked for a new copy (the overlap check is required; the cap is not).
