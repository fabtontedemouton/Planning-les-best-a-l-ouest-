-- BEST A L'OUEST V2 — schéma neuf pour le projet best-a-l-ouest-v2
-- À exécuter une seule fois dans Supabase > SQL Editor du NOUVEAU projet.
create extension if not exists pgcrypto;

create table if not exists public.team_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.member_credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  pin_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.member_login_attempts (
  attempt_key text primary key,
  attempts integer not null default 0,
  window_started_at timestamptz not null default now()
);

create or replace function public.consume_member_login_attempt(p_key text)
returns boolean language plpgsql security definer set search_path = public as $$
declare current_attempts integer; started timestamptz;
begin
  insert into public.member_login_attempts(attempt_key, attempts, window_started_at)
  values (p_key, 1, now())
  on conflict (attempt_key) do update set
    attempts = case when public.member_login_attempts.window_started_at < now() - interval '15 minutes' then 1 else public.member_login_attempts.attempts + 1 end,
    window_started_at = case when public.member_login_attempts.window_started_at < now() - interval '15 minutes' then now() else public.member_login_attempts.window_started_at end;
  select attempts, window_started_at into current_attempts, started from public.member_login_attempts where attempt_key = p_key;
  return current_attempts <= 5;
end; $$;

create or replace function public.clear_member_login_attempts(p_key text)
returns void language sql security definer set search_path = public as $$
  delete from public.member_login_attempts where attempt_key = p_key;
$$;
revoke all on function public.consume_member_login_attempt(text) from public, anon, authenticated;
revoke all on function public.clear_member_login_attempts(text) from public, anon, authenticated;
grant execute on function public.consume_member_login_attempt(text) to service_role;
grant execute on function public.clear_member_login_attempts(text) to service_role;

create table if not exists public.availability (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.team_members(user_id) on delete cascade,
  day date not null,
  status text not null check (status in ('available','limited','unavailable')),
  note text not null default '' check (note in ('','M','S')),
  unique(user_id, day),
  check ((status = 'limited' and note in ('M','S')) or (status <> 'limited' and note = ''))
);

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.team_members(user_id),
  title text not null,
  day date not null,
  start_time time not null default '00:00',
  end_time time not null default '23:59',
  note text not null default '',
  status text not null default 'scheduled' check (status in ('scheduled','cancelled')),
  created_at timestamptz not null default now()
);

create table if not exists public.job_participants (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  user_id uuid not null references public.team_members(user_id) on delete cascade,
  status text not null default 'invited' check (status in ('invited','accepted','declined')),
  responded_at timestamptz,
  unique(job_id,user_id)
);

create table if not exists public.day_notes (
  day date primary key,
  comment text not null default '',
  updated_by uuid not null references public.team_members(user_id),
  updated_at timestamptz not null default now()
);

alter table public.team_members enable row level security;
alter table public.member_credentials enable row level security;
alter table public.member_login_attempts enable row level security;
alter table public.availability enable row level security;
alter table public.jobs enable row level security;
alter table public.job_participants enable row level security;
alter table public.day_notes enable row level security;

-- Les identifiants PIN et les compteurs d'essais ne sont accessibles qu'au service_role.
revoke all on public.member_credentials, public.member_login_attempts from anon, authenticated;

drop policy if exists "team read" on public.team_members;
create policy "team read" on public.team_members for select to authenticated using (true);
drop policy if exists "availability read team" on public.availability;
create policy "availability read team" on public.availability for select to authenticated using (exists(select 1 from public.team_members x where x.user_id = auth.uid() and x.active));
drop policy if exists "availability own write" on public.availability;
create policy "availability own write" on public.availability for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "jobs read team" on public.jobs;
create policy "jobs read team" on public.jobs for select to authenticated using (exists(select 1 from public.team_members x where x.user_id = auth.uid() and x.active));
drop policy if exists "jobs create team" on public.jobs;
create policy "jobs create team" on public.jobs for insert to authenticated with check (created_by = auth.uid());
drop policy if exists "jobs creator update" on public.jobs;
create policy "jobs creator update" on public.jobs for update to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid());
drop policy if exists "participants read team" on public.job_participants;
create policy "participants read team" on public.job_participants for select to authenticated using (exists(select 1 from public.team_members x where x.user_id = auth.uid() and x.active));
drop policy if exists "participants creator invite" on public.job_participants;
create policy "participants creator invite" on public.job_participants for insert to authenticated with check (exists(select 1 from public.jobs j where j.id = job_id and j.created_by = auth.uid()));
drop policy if exists "participant self response" on public.job_participants;
create policy "participant self response" on public.job_participants for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "day notes read team" on public.day_notes;
create policy "day notes read team" on public.day_notes for select to authenticated using (exists(select 1 from public.team_members x where x.user_id = auth.uid() and x.active));
drop policy if exists "day notes insert team" on public.day_notes;
create policy "day notes insert team" on public.day_notes for insert to authenticated with check (updated_by = auth.uid());
drop policy if exists "day notes update team" on public.day_notes;
create policy "day notes update team" on public.day_notes for update to authenticated using (exists(select 1 from public.team_members x where x.user_id = auth.uid() and x.active)) with check (updated_by = auth.uid());

do $$ begin
  alter publication supabase_realtime add table public.team_members;
  alter publication supabase_realtime add table public.availability;
  alter publication supabase_realtime add table public.jobs;
  alter publication supabase_realtime add table public.job_participants;
  alter publication supabase_realtime add table public.day_notes;
exception when duplicate_object then null; when undefined_object then null; end $$;
