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
