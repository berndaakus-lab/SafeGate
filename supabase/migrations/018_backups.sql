-- Per-school backups made by the app itself (Superadmin → Backups).
--
-- Once a day the app exports each school's rows (school, staff, parents,
-- students, pickup codes and logs, classes, payments, ...) into one gzipped
-- JSON file in the private "backups" storage bucket, at
-- backups/<school_id>/<timestamp>-<trigger>.json.gz. The superadmin can also
-- back up a school on demand and download any backup.
--
-- backups  : one row per backup attempt (successful or failed). school_id is
--            kept nullable with "on delete set null" so a deleted school's
--            backups survive, and school_name records whose backup it was.
-- job_runs : the "backups" row throttles the daily run across servers.
--
-- Old backups are pruned by the app: per school it keeps the last 7 days,
-- one per week for 4 weeks, one per month for 3 months, and every manual
-- backup from the last 7 days.
--
-- Run this BEFORE deploying the code that makes backups.

begin;

create table if not exists public.backups (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references public.schools(id) on delete set null,
  school_name text not null,
  trigger text not null check (trigger in ('auto', 'manual')),
  status text not null check (status in ('success', 'failed')),
  path text,
  size_bytes integer,
  row_counts jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists backups_school_idx on public.backups (school_id, created_at desc);
create index if not exists backups_created_idx on public.backups (created_at desc);

alter table public.backups enable row level security;
revoke all on public.backups from anon, authenticated;
grant select, insert, update, delete on public.backups to service_role;

insert into public.job_runs (name) values ('backups') on conflict do nothing;

-- Private bucket: files are only reachable through short-lived signed links
-- that the superadmin page creates. 50 MB per file is far above a school's
-- compressed data.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('backups', 'backups', false, 52428800, array['application/gzip'])
on conflict (id) do nothing;

commit;
