# ลงดิ → TimeCheese sync (personal backup)

**auto-approved: no reply in 15 min** (2026-12-18 17:36). The owner picked the approach; the doc itself was not read back. A late reply overrides it.

Size: medium (one new module, one migration, a small guard in Home).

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
npm run timesheet -- sync --dry-run                   # print what would happen, write nothing
npm run timesheet -- sync                             # 35 days back to 7 days ahead
npm run timesheet -- sync --from 2026-11-26 --to 2026-12-25
npm run timesheet -- sync --prune                     # also delete copies whose Entry is gone
```

`sync` prints one line per row it inserted, updated, re-linked, skipped (with the reason) or found gone, then the counts. It exits non-zero only on a real failure (not signed in, network, database), not on skips.

The first run will mostly skip days that already have hand-typed rows. That is expected: those days are already in TimeCheese.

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

`TimesheetInput` and the `Timesheet` type gain the field. `projects` is not changed; it is shared by every TimeCheese user.

### How an Entry maps to a row

| TimeCheese | From ลงดิ |
|---|---|
| `longdi_entry_id` | `id` |
| `date_memo` | `date` |
| `start_time`, `end_time` | `start`, `end` |
| `description` | `annotation`, or `detail` when `annotation` is empty (ลงดิ renders `annotation` on save; it is empty only for a draft that has neither a Rule nor its own Tag line) |
| `is_complete` | `status == "keyed"` |
| `ai_summary` | always null for a copy |
| `project_id` | the `projects` row with `project_no == task_code` and `project_name == task_name`, exact match, active or not. None: create it with `is_active = false`. Several: the oldest. |

A project row the sync creates stays out of the project pickers (they list active rows only) but every user sees it on the Projects page.

**Comparing.** Supabase returns `start_time` as `HH:MM:SS` and `date_memo` as a timestamp string; ลงดิ gives `HH:MM` and `YYYY-MM-DD`. Compare times by their first 5 characters and dates by their first 10. Test fixtures for existing rows must use the database's shapes, or a second run would report updates that are not real.

**No Worker.** The sync writes to the tables directly. It must not go through `createTimesheet`'s summarize path, `updateTimesheet` or `updateArchivedTimesheet`: all three call the Cloudflare Worker when the text changes. When the sync changes the text of an archived row it sets that row's `embedding` to null, so "Index archive" rebuilds it later.

### Rules for each Entry

1. **Linked.** A row with this `longdi_entry_id` exists in `timesheets` or `archived_timesheets`: update it there if a mapped field differs, otherwise leave it. A copy belongs to the sync: an edit the owner made to it in the app is overwritten.
2. **Re-link.** No linked row, but a row without a `longdi_entry_id` has the same date, start, end and text: treat it as the copy, set its `longdi_entry_id`, then apply rule 1. This repairs a copy whose link was lost when it was archived (see "Needs the owner").
3. **Skip.** Otherwise, if the Entry has no text, falls outside 09:00–18:00, or overlaps a row on that date that has no `longdi_entry_id` (in either table): skip it and report why. Hand-typed rows always win.
4. **Insert** into `timesheets`.

Copies are not checked against each other; ลงดิ already refuses overlapping Entries.

**Gone.** Copies in the range whose Entry no longer exists in ลงดิ are reported and kept. `--prune` deletes them, in either table, and checks the delete returned the row (the `.select()` check `deleteProject` uses), because RLS can block a delete without an error. `--prune` refuses to run when ลงดิ returned no Entries at all for the range.

### Desktop app

"Send to Appsmith" drops rows that have a `longdi_entry_id`, the same way it drops Holiday rows, and says how many it dropped.

### Code shape

- A pure function decides the actions from (ลงดิ Entries, linked rows, unlinked rows, projects). It has the unit tests, and `--dry-run` prints its result.
- Thin service functions do the Supabase reads and writes; the two new CLI commands in `scripts/timesheet-cli.mjs` do the ลงดิ calls and the printing.
- Tests first, per the repo's Vitest setup. The Home guard gets a test in `Home.test.tsx`.
- README and CLAUDE.md get the new commands and the new column.

## Constraints

- Only the owner's own Entries leave ลงดิ, into the owner's own rows (RLS `auth.uid() = user_id`).
- Verify the ลงดิ calls against a local ลงดิ stack (Mailpit shows the OTP), not production. The first production run is the owner's, starting with `--dry-run`.
- The ลงดิ URL is typed at login and stored in the token file. It is not written into this repo.

## Needs the owner, in this order

1. **Run the migration** in the Supabase SQL editor. The sync fails with a clear message until the column exists.
2. **Extend the Sunday archive job** so it copies `longdi_entry_id` into `archived_timesheets`. The job is not in this repo; the July archive migration's comment suggests it lists its columns, so it will drop the link as it stands. If it does, rule 2 re-links an archived copy on the next sync, but only while its text is unchanged; a copy whose Entry changed after archiving is then skipped as an overlap and reported.
3. **Install an app release that has the Send guard before the first real sync.** Until then the installed app can still send a copied, not yet keyed row to MSYNC.
4. Run `sync --dry-run`, read it, then `sync`.

## Amendments from planning (2026-12-18)

The planner found gaps in the rules above. The plan is built on these answers; where they differ from the text above, these win. None has been confirmed by the owner yet.

1. **Rule 1 also checks before it writes.** A linked copy whose Entry moved outside 09:00–18:00, onto a hand-typed row, or lost its text is skipped with the reason and kept as it is. Both tables have a 09:00–18:00 CHECK, so a blind update would fail on every run.
2. **Linked rows are found by `longdi_entry_id`, not by date range**, so an Entry moved to another date updates its copy instead of being inserted twice.
3. **`ai_summary`** is null on insert and whenever the sync rewrites the text. A re-linked row whose text is unchanged keeps its summary.
4. **An Entry with blank Project Code and Task name** is copied with no project. No blank project row is created.
5. **"Gone" cannot tell a deleted Entry from one moved to a date outside the range.** Accepted and documented: `--prune` may delete such a copy, and a later sync covering the new date copies it again.
6. **`--prune` in `archived_timesheets`** may be blocked: the repo has no DELETE policy for that table. A blocked delete is reported per row and the run exits non-zero. The optional policy is an owner step.
7. **The ลงดิ calls live in `src/services/longdi.ts`**, not in the `.mjs`, so paging and the `user` filter have tests.
8. **`longdi-login` refuses a plain `http://` URL** except on localhost, so the token never travels unencrypted.
9. **401 and 403 both mean "sign in again"**, as in ลงดิ's own web app.
10. **`longdi_entry_id` is optional on the TypeScript types**, because the column does not exist until the migration runs.

## Amendments from review (2026-12-18)

11. **A dry run must not be able to turn into a real run by a typing slip.** `sync` refuses any flag it does not know, a flag used as another flag's value (`--dryrun --prune`), and a run where npm kept a flag for itself (`npm run timesheet sync --dry-run` without `--`).
12. **The ลงดิ list follows the response's `totalPages`**, and a 2xx reply without a token is refused, so a truncated list or a proxy page cannot make `--prune` delete copies or wipe the saved token.
13. **The counts leave out actions that failed.**
14. **Kept by the owner (2026-12-19):** rule 2 (re-link) lets a hand-typed row that has the same date, start, end and text as an Entry become a copy, which the anti-goal "never overwrite a hand-typed row" reads against. It is kept, documented in the README, and visible in a dry run as `re-link`.

## Left to the builder

- File and function names, the exact output wording, and how the range default is computed.
- Whether the day's 8-hour cap is checked for a new copy (the overlap check is required; the cap is not).
