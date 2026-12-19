-- Run in the Supabase SQL editor.
-- The Sunday archive job: moves finished rows from timesheets to archived_timesheets,
-- every Sunday 00:00 UTC. It runs inside the database (pg_cron), so no database
-- password is stored anywhere. Re-running this file replaces the job.
-- A column added to both tables must be added to all three lists below.
-- Runs are logged in cron.job_run_details; stop the job with
--   select cron.unschedule('archive-timesheets');
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule('archive-timesheets', '0 0 * * 0', $$
  with moved as (
    delete from timesheets where is_complete = true
    returning id, user_id, date_memo, description, project_id, inserted_at, is_complete, ai_summary, start_time, end_time, longdi_entry_id
  )
  insert into archived_timesheets (id, user_id, date_memo, description, project_id, inserted_at, is_complete, ai_summary, start_time, end_time, longdi_entry_id)
  select id, user_id, date_memo, description, project_id, inserted_at, is_complete, ai_summary, start_time, end_time, longdi_entry_id from moved
$$);
