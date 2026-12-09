-- MedSupply AI · Supabase schema
-- Run once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Then seed it with:  npm run seed:cloud
--
-- Design:
--  • Reference data (facilities, medicines) and live data (batches, daily_usage).
--  • Clients can READ through row-level security but can never write tables
--    directly. Every change goes through commit_change(), which checks the
--    caller's role, rejects stale writes (optimistic locking on a version
--    number), applies the change atomically and writes the audit entry in the
--    same transaction. So no change can skip the audit log.
--  • network_meta.version is bumped on every commit; clients subscribe to it
--    over Supabase Realtime and pull the delta, so every screen stays in sync.

create extension if not exists pgcrypto;

-- ───────────── tables ─────────────
create table if not exists public.facilities (
  id text primary key,
  name text not null,
  type text not null check (type in ('Hospital','Clinic','Health Centre')),
  lat double precision not null,
  lng double precision not null,
  cold_storage boolean not null default false
);

create table if not exists public.medicines (
  id text primary key,
  name text not null,
  category text not null,
  unit_cost numeric(10,2) not null check (unit_cost >= 0),
  lead_time_days int not null check (lead_time_days > 0),
  essential boolean not null default false,
  cold_chain boolean not null default false,
  units_per_crate int not null check (units_per_crate > 0)
);

create table if not exists public.batches (
  batch_id text primary key,
  facility_id text not null references public.facilities(id),
  medicine_id text not null references public.medicines(id),
  quantity int not null check (quantity >= 0),
  expiry_date date not null,
  available_from date,            -- null = on the shelf; future date = in transit
  source text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
create index if not exists batches_fm on public.batches (facility_id, medicine_id);

-- One row per facility, medicine and day: units actually needed (served + unmet).
create table if not exists public.daily_usage (
  facility_id text not null references public.facilities(id),
  medicine_id text not null references public.medicines(id),
  day date not null,
  units int not null check (units >= 0),
  primary key (facility_id, medicine_id, day)
);
create index if not exists daily_usage_day on public.daily_usage (day);

-- Single row: the network clock and a version number for sync and locking.
create table if not exists public.network_meta (
  id int primary key default 1 check (id = 1),
  today date not null,
  history_days int not null,
  version bigint not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'pharmacist' check (role in ('manager','pharmacist')),
  facility_id text references public.facilities(id),
  approved boolean not null default false,
  created_at timestamptz not null default now()
);

-- Append-only: no update or delete policy exists, and commit_change is the only writer.
create table if not exists public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  user_id uuid references auth.users(id),
  actor text,
  kind text not null,
  message text not null,
  facility_ids text[] not null default '{}',
  version bigint,
  details jsonb
);
create index if not exists audit_log_at on public.audit_log (at desc);

-- ───────────── helpers ─────────────
create or replace function public.my_profile() returns public.profiles
language sql stable security definer set search_path = public as $$
  select * from public.profiles where id = auth.uid() and approved
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and approved)
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and approved and role = 'manager')
$$;

-- New sign-ups wait for a manager's approval; the very first user becomes the manager.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare first_user boolean;
begin
  select not exists (select 1 from public.profiles) into first_user;
  insert into public.profiles (id, email, full_name, role, approved)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)),
          case when first_user then 'manager' else 'pharmacist' end, first_user);
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────── row-level security ─────────────
alter table public.facilities   enable row level security;
alter table public.medicines    enable row level security;
alter table public.batches      enable row level security;
alter table public.daily_usage  enable row level security;
alter table public.network_meta enable row level security;
alter table public.profiles     enable row level security;
alter table public.audit_log    enable row level security;

drop policy if exists read_facilities on public.facilities;
create policy read_facilities on public.facilities for select to authenticated using (public.is_member());
drop policy if exists read_medicines on public.medicines;
create policy read_medicines on public.medicines for select to authenticated using (public.is_member());
drop policy if exists read_batches on public.batches;
create policy read_batches on public.batches for select to authenticated using (public.is_member());
drop policy if exists read_usage on public.daily_usage;
create policy read_usage on public.daily_usage for select to authenticated using (public.is_member());
drop policy if exists read_meta on public.network_meta;
create policy read_meta on public.network_meta for select to authenticated using (public.is_member());
drop policy if exists read_audit on public.audit_log;
create policy read_audit on public.audit_log for select to authenticated using (public.is_member());

drop policy if exists own_profile on public.profiles;
create policy own_profile on public.profiles for select to authenticated using (id = auth.uid() or public.is_manager());
drop policy if exists manager_updates_profiles on public.profiles;
create policy manager_updates_profiles on public.profiles for update to authenticated
  using (public.is_manager()) with check (public.is_manager());

-- ───────────── the only write path ─────────────
-- p_kind: transfer | order | scan | import | sim | undo | reset | other
create or replace function public.commit_change(
  p_expected_version bigint,
  p_kind text,
  p_message text,
  p_upserts jsonb default '[]',        -- [{batchId, facilityId, medicineId, quantity, expiryDate, availableFrom, source}]
  p_deletes text[] default '{}',       -- batch ids
  p_usage jsonb default '[]',          -- [{f, m, day, units}]
  p_usage_delete_from date default null,
  p_today date default null,
  p_history_days int default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me public.profiles;
  cur public.network_meta;
  touched text[];
  new_version bigint;
begin
  me := public.my_profile();
  if me.id is null then raise exception 'not signed in or not approved' using errcode = '42501'; end if;

  select * into cur from public.network_meta where id = 1 for update;
  if cur.version <> p_expected_version then
    raise exception 'stale: data changed since you loaded it (version % vs %)', cur.version, p_expected_version using errcode = '40001';
  end if;

  -- which facilities does this change touch?
  select coalesce(array_agg(distinct f), '{}') into touched from (
    select x->>'facilityId' as f from jsonb_array_elements(p_upserts) x
    union select facility_id from public.batches where batch_id = any(p_deletes)
    union select facility_id from public.batches where batch_id in (select x->>'batchId' from jsonb_array_elements(p_upserts) x)
  ) s where f is not null;

  if me.role <> 'manager' then
    if p_kind in ('sim','reset') or p_usage <> '[]'::jsonb or p_usage_delete_from is not null or p_today is not null then
      raise exception 'only a district manager can change the network clock or history' using errcode = '42501';
    end if;
    if p_kind = 'transfer' then
      if not (me.facility_id = any(touched)) then
        raise exception 'pharmacists can only approve transfers to or from their own facility' using errcode = '42501';
      end if;
    elsif exists (select 1 from unnest(touched) t where t <> me.facility_id) then
      raise exception 'pharmacists can only change stock at their own facility' using errcode = '42501';
    end if;
  end if;

  delete from public.batches where batch_id = any(p_deletes);

  insert into public.batches (batch_id, facility_id, medicine_id, quantity, expiry_date, available_from, source, updated_at, updated_by)
  select x->>'batchId', x->>'facilityId', x->>'medicineId', (x->>'quantity')::int, (x->>'expiryDate')::date,
         nullif(x->>'availableFrom','')::date, x->>'source', now(), me.id
  from jsonb_array_elements(p_upserts) x
  on conflict (batch_id) do update set
    facility_id = excluded.facility_id, medicine_id = excluded.medicine_id, quantity = excluded.quantity,
    expiry_date = excluded.expiry_date, available_from = excluded.available_from, source = excluded.source,
    updated_at = now(), updated_by = me.id;

  if p_usage_delete_from is not null then
    delete from public.daily_usage where day >= p_usage_delete_from;
  end if;
  insert into public.daily_usage (facility_id, medicine_id, day, units)
  select x->>'f', x->>'m', (x->>'day')::date, (x->>'units')::int from jsonb_array_elements(p_usage) x
  on conflict (facility_id, medicine_id, day) do update set units = excluded.units;

  update public.network_meta set
    version = version + 1,
    today = coalesce(p_today, today),
    history_days = coalesce(p_history_days, history_days),
    updated_at = now(), updated_by = me.id
  where id = 1 returning version into new_version;

  insert into public.audit_log (user_id, actor, kind, message, facility_ids, version, details)
  values (me.id, coalesce(me.full_name, me.email), p_kind, p_message, touched, new_version,
          jsonb_build_object('upserts', jsonb_array_length(p_upserts), 'deletes', coalesce(array_length(p_deletes,1),0),
                             'usageRows', jsonb_array_length(p_usage)));
  return new_version;
end $$;

revoke all on function public.commit_change from public, anon;
grant execute on function public.commit_change to authenticated;

-- ───────────── realtime ─────────────
do $$ begin
  begin alter publication supabase_realtime add table public.network_meta; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.audit_log; exception when duplicate_object then null; end;
end $$;

-- ───────────── SMS alerts (added later; safe to re-run) ─────────────
alter table public.profiles add column if not exists phone text;
alter table public.profiles add column if not exists sms_lang text not null default 'en';
do $$ begin
  alter table public.profiles add constraint profiles_sms_lang check (sms_lang in ('en','hi'));
exception when duplicate_object then null; end $$;

-- One row per alert ever sent; the primary key stops the same alert going out twice
-- when several dashboards are open at once.
create table if not exists public.sms_log (
  key text primary key,
  at timestamptz not null default now(),
  triggered_by uuid references auth.users(id),
  status text not null default 'claimed',
  recipients int not null default 0,
  details jsonb
);
alter table public.sms_log enable row level security;
drop policy if exists read_sms_log on public.sms_log;
create policy read_sms_log on public.sms_log for select to authenticated using (public.is_manager());

-- Returns true for exactly one caller per alert key.
create or replace function public.claim_alert(p_key text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_member() then raise exception 'not approved' using errcode = '42501'; end if;
  insert into public.sms_log (key, triggered_by) values (p_key, auth.uid()) on conflict (key) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function public.finish_alert(p_key text, p_status text, p_recipients int, p_details jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'not approved' using errcode = '42501'; end if;
  update public.sms_log set status = p_status, recipients = p_recipients, details = p_details
  where key = p_key and triggered_by = auth.uid();
end $$;

-- Who gets an alert: approved staff at the facility (stock alerts) plus all managers.
-- Phone numbers never reach a browser: only the server (service-role key) may call this.
create or replace function public.alert_recipients(p_facility text) returns table (name text, phone text, lang text)
language sql stable security definer set search_path = public as $$
  select coalesce(full_name, email), phone, sms_lang from public.profiles
  where approved and phone is not null
    and (role = 'manager' or (p_facility is not null and facility_id = p_facility))
$$;

-- Everyone may set their own alert phone number and language (nothing else on their profile).
create or replace function public.set_my_alerts(p_phone text, p_lang text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if p_phone is not null and p_phone !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'phone must look like +919876543210' using errcode = '22023'; end if;
  update public.profiles set phone = p_phone, sms_lang = coalesce(p_lang, 'en') where id = auth.uid();
end $$;

revoke all on function public.claim_alert, public.finish_alert, public.alert_recipients, public.set_my_alerts from public, anon, authenticated;
grant execute on function public.claim_alert, public.finish_alert, public.set_my_alerts to authenticated;
grant execute on function public.alert_recipients to service_role;

-- ───────────────────────── Scaling: compact usage history ─────────────────────────
-- One row per facility × medicine with the daily units as an array, instead of one
-- row per day. ~90 rows instead of ~16,000 today; stays small as the network grows.
-- security invoker: row-level security on daily_usage still applies.
create or replace function public.usage_series(p_since date default null)
returns table (facility_id text, medicine_id text, days date[], units int[])
language sql stable security invoker set search_path = public as $$
  select u.facility_id, u.medicine_id, array_agg(u.day order by u.day), array_agg(u.units order by u.day)
  from public.daily_usage u
  where p_since is null or u.day >= p_since
  group by u.facility_id, u.medicine_id
$$;
revoke all on function public.usage_series from public, anon;
grant execute on function public.usage_series to authenticated;

-- ───────────────────────── Monitoring: client error log ─────────────────────────
-- Written only by the server (service_role) from /api/log; managers can read it.
create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  message text not null,
  detail jsonb
);
alter table public.client_errors enable row level security;
drop policy if exists read_errors on public.client_errors;
create policy read_errors on public.client_errors for select to authenticated using (public.is_manager());

-- ───────────────────────── Rate limiting (shared by every server instance) ─────────────────────────
-- Counts AI/API calls per signed-in user per minute and per day. The user is always auth.uid(),
-- so nobody can spend or reset someone else's quota. Returns true when the call is allowed.
create table if not exists public.rate_hits (
  user_id uuid not null,
  bucket text not null,            -- 'm:<minute>' or 'd:<day>'
  n int not null default 0,
  primary key (user_id, bucket)
);
alter table public.rate_hits enable row level security; -- no policies: only the function below touches it

create or replace function public.take_rate(p_per_minute int default 30, p_per_day int default 300)
returns boolean language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); m int; d int;
begin
  if uid is null then return false; end if;
  insert into rate_hits as r values (uid, 'm:' || to_char(now() at time zone 'utc', 'YYYYMMDDHH24MI'), 1)
    on conflict (user_id, bucket) do update set n = r.n + 1 returning n into m;
  insert into rate_hits as r values (uid, 'd:' || to_char(now() at time zone 'utc', 'YYYYMMDD'), 1)
    on conflict (user_id, bucket) do update set n = r.n + 1 returning n into d;
  if random() < 0.01 then -- occasional cleanup of old counters
    delete from rate_hits where bucket < 'm:' || to_char(now() at time zone 'utc' - interval '1 hour', 'YYYYMMDDHH24MI') and bucket like 'm:%'
       or bucket < 'd:' || to_char(now() at time zone 'utc' - interval '2 days', 'YYYYMMDD') and bucket like 'd:%';
  end if;
  return m <= least(p_per_minute, 30) and d <= least(p_per_day, 300);
end $$;
revoke all on function public.take_rate from public, anon;
grant execute on function public.take_rate to authenticated;
