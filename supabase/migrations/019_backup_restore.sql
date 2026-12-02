-- Backup encryption and restore (Superadmin → Backups).
--
-- backups.encrypted        : whether the stored file is encrypted with BACKUP_KEY
--                            (encrypted files are not gzip, so the bucket must
--                            also accept application/octet-stream).
-- backups.trigger          : adds 'pre-restore', the safety backup taken just
--                            before a school is restored.
-- backup_restores          : audit log of every restore attempt.
-- restore_school_backup()  : puts one school's data back from a backup, in a
--                            single transaction. It deletes that school's rows
--                            and re-inserts the backup's rows; if anything
--                            fails the whole thing rolls back and the school is
--                            left exactly as it was. Other schools are never
--                            touched (every delete is scoped to the school, and
--                            every row in the backup must belong to it).
--                            Only the server (service_role) may call it, and the
--                            app only does so when "Allow restoring" is switched
--                            on in the backup settings.
--
-- Run this BEFORE deploying the code that uses encryption or restore.

begin;

alter table public.backups add column if not exists encrypted boolean not null default false;

alter table public.backups drop constraint if exists backups_trigger_check;
alter table public.backups
  add constraint backups_trigger_check check (trigger in ('auto', 'manual', 'pre-restore'));

update storage.buckets
set allowed_mime_types = array['application/gzip', 'application/octet-stream']
where id = 'backups';

create table if not exists public.backup_restores (
  id uuid primary key default gen_random_uuid(),
  backup_id uuid references public.backups(id) on delete set null,
  safety_backup_id uuid references public.backups(id) on delete set null,
  school_id uuid not null,
  school_name text not null,
  restored_by text,
  status text not null check (status in ('success', 'failed')),
  row_counts jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists backup_restores_created_idx on public.backup_restores (created_at desc);

alter table public.backup_restores enable row level security;
revoke all on public.backup_restores from anon, authenticated;
grant select, insert, update, delete on public.backup_restores to service_role;

-- Inserts the rows of one table from a JSON array. Only columns present in the
-- backup are written (so a backup made before a column was added still
-- restores, using that column's default), and generated columns are skipped.
create or replace function public.restore_insert_rows(p_table text, p_rows jsonb)
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  cols text;
  n integer;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    return 0;
  end if;

  select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position)
  into cols
  from information_schema.columns c
  where c.table_schema = 'public'
    and c.table_name = p_table
    and c.is_generated = 'NEVER'
    and (p_rows -> 0) ? c.column_name::text;

  if cols is null then
    raise exception 'No matching columns for table %', p_table;
  end if;

  execute format(
    'insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)',
    p_table, cols, cols, p_table
  ) using p_rows;
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.restore_school_backup(p_school_id uuid, p_data jsonb)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  school_row jsonb := p_data -> 'schools' -> 0;
  scoped text[] := array['staff', 'parents', 'school_classes', 'students', 'payments',
                         'subscription_reminders', 'student_corrections', 'pickup_approvals'];
  insert_order text[] := array['staff', 'parents', 'school_classes', 'students', 'authorized_persons',
                               'standing_pass_children', 'pickup_codes', 'pickup_logs', 'pickup_approvals',
                               'student_corrections', 'notification_logs', 'push_subscriptions', 'payments',
                               'subscription_reminders'];
  counts jsonb := '{}'::jsonb;
  t text;
  n integer;
  cols text;
begin
  if school_row is null or (school_row ->> 'id') is distinct from p_school_id::text then
    raise exception 'This backup does not belong to this school';
  end if;

  -- Every school-owned row in the backup must be this school's
  foreach t in array scoped loop
    if exists (
      select 1 from jsonb_array_elements(coalesce(p_data -> t, '[]'::jsonb)) r
      where (r ->> 'school_id') is distinct from p_school_id::text
    ) then
      raise exception 'Backup contains rows from another school (%)', t;
    end if;
  end loop;

  -- 1. Remove the school's current data, children first
  delete from public.pickup_logs where student_id in (select id from public.students where school_id = p_school_id);
  delete from public.pickup_codes
    where parent_id in (select id from public.parents where school_id = p_school_id)
       or student_id in (select id from public.students where school_id = p_school_id);
  delete from public.standing_pass_children
    where student_id in (select id from public.students where school_id = p_school_id)
       or person_id in (select id from public.authorized_persons
                        where parent_id in (select id from public.parents where school_id = p_school_id));
  delete from public.notification_logs
    where parent_id in (select id from public.parents where school_id = p_school_id)
       or student_id in (select id from public.students where school_id = p_school_id);
  delete from public.push_subscriptions where parent_id in (select id from public.parents where school_id = p_school_id);
  delete from public.pickup_approvals where school_id = p_school_id;
  delete from public.student_corrections where school_id = p_school_id;
  delete from public.authorized_persons where parent_id in (select id from public.parents where school_id = p_school_id);
  delete from public.students where school_id = p_school_id;
  delete from public.parents where school_id = p_school_id;
  delete from public.school_classes where school_id = p_school_id;
  delete from public.staff where school_id = p_school_id;
  delete from public.payments where school_id = p_school_id;
  delete from public.subscription_reminders where school_id = p_school_id;

  -- 2. The school row itself is updated in place (never deleted, so other
  --    records that point at it, such as the backups list, stay linked)
  if exists (select 1 from public.schools where id = p_school_id) then
    select string_agg(format('%I = r.%I', c.column_name, c.column_name), ', ')
    into cols
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'schools'
      and c.column_name <> 'id'
      and c.is_generated = 'NEVER'
      and school_row ? c.column_name::text;
    if cols is not null then
      execute format(
        'update public.schools s set %s from jsonb_populate_record(null::public.schools, $1) r where s.id = $2',
        cols
      ) using school_row, p_school_id;
    end if;
  else
    perform public.restore_insert_rows('schools', jsonb_build_array(school_row));
    -- Re-link the backups of a school that had been deleted
    update public.backups set school_id = p_school_id
    where school_id is null and path like p_school_id::text || '/%';
  end if;

  -- 3. Put the backup's rows back, parents before children
  foreach t in array insert_order loop
    n := public.restore_insert_rows(t, coalesce(p_data -> t, '[]'::jsonb));
    counts := counts || jsonb_build_object(t, n);
  end loop;

  return counts;
end;
$$;

revoke all on function public.restore_insert_rows(text, jsonb) from public, anon, authenticated;
revoke all on function public.restore_school_backup(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.restore_insert_rows(text, jsonb) to service_role;
grant execute on function public.restore_school_backup(uuid, jsonb) to service_role;

commit;
