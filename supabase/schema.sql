-- =====================================================================
--  Chanakya University NCC Naval Wing Portal — Supabase schema
--  Run this whole file once in:  Supabase Dashboard -> SQL Editor -> New query
--  It is safe to re-run.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id             uuid primary key references auth.users(id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 120),
  regimental_no  text not null check (regimental_no ~ '^[A-Za-z0-9/_-]{3,40}$'),
  email          text not null default '',
  phone          text not null default '' check (char_length(phone) <= 25),
  rank           text not null default 'Cadet (Cdt)',
  division       text not null default 'Senior Division (SD)',
  institution    text not null default 'Chanakya University' check (char_length(institution) <= 200),
  blood_group    text not null default '' check (blood_group in ('','A+','A-','B+','B-','AB+','AB-','O+','O-')),
  join_year      int  not null default (extract(year from now()))::int,
  role           text not null default 'cadet' check (role in ('cadet','admin')),
  avatar_url     text not null default '',
  bio            text not null default 'NCC Naval Wing Cadet at Chanakya University.' check (char_length(bio) <= 500),
  camps          text[] not null default '{}',
  awards         text[] not null default '{}',
  created_at     timestamptz not null default now()
);
-- Alumni commissioned into the services (set by the Officer; empty = not commissioned)
alter table public.profiles add column if not exists commissioned_as text not null default ''
  check (char_length(commissioned_as) <= 200);
-- Alumni = completed NCC ("commissioned"). They can no longer log in, but their camps and
-- awards stay on record and keep showing in the directory / achievements.
alter table public.profiles add column if not exists alumni boolean not null default false;
-- Year in NCC, set by the Officer. NULL = not set yet (the app counts it automatically, capped at 3).
alter table public.profiles add column if not exists ncc_year smallint;
alter table public.profiles drop constraint if exists profiles_ncc_year_check;
alter table public.profiles add constraint profiles_ncc_year_check check (ncc_year is null or ncc_year between 1 and 3);
alter table public.profiles add column if not exists completed_on date;
create unique index if not exists profiles_regno_unique on public.profiles (upper(regimental_no));

create table if not exists public.camps (
  name text primary key check (char_length(name) between 1 and 200)
);

create table if not exists public.reports (
  id              uuid primary key default gen_random_uuid(),
  cadet_id        uuid references public.profiles(id) on delete set null default auth.uid(),
  cadet_name      text not null,
  regimental_no   text not null,
  camp_name       text not null check (char_length(camp_name) between 1 and 200),
  report_type     text not null default 'Post-Camp Report' check (report_type in ('Pre-Camp Report','Post-Camp Report')),
  submission_date date not null default current_date,
  photo_ref       text not null default '',   -- storage path in 'reports' bucket, or external https URL
  file_name       text not null default '',
  file_ref        text not null default '',   -- storage path in 'reports' bucket
  status          text not null default 'Pending Review' check (status in ('Pending Review','Approved','Resubmission Requested')),
  admin_remarks   text not null default '',
  created_at      timestamptz not null default now()
);

create table if not exists public.gallery_photos (
  id             uuid primary key default gen_random_uuid(),
  uploader_id    uuid references public.profiles(id) on delete set null default auth.uid(),
  uploader_name  text not null,
  uploader_reg_no text not null,
  camp_name      text not null check (char_length(camp_name) between 1 and 200),
  title          text not null check (char_length(title) between 1 and 200),
  image_ref      text not null,               -- storage path in 'gallery' bucket, or external https URL
  caption        text not null default '' check (char_length(caption) <= 500),
  photo_date     date not null default current_date,
  tagged_cadets  text[] not null default '{}',
  created_at     timestamptz not null default now()
);

create table if not exists public.attendance (
  id             uuid primary key default gen_random_uuid(),
  att_date       date not null,
  regimental_no  text not null,
  cadet_name     text not null,
  rank           text not null default '',
  division       text not null default '',
  marked_by      text not null default '',
  marked_time    text not null default '',
  status         text not null default 'Present' check (status = 'Present'),  -- absent = no row
  created_at     timestamptz not null default now(),
  unique (att_date, regimental_no)
);

create table if not exists public.activity_logs (
  id             uuid primary key default gen_random_uuid(),
  cadet_name     text not null default '',
  regimental_no  text not null default '',
  type           text not null,
  title          text not null default '',
  details        text not null default '',
  camp_name      text not null default '',
  created_at     timestamptz not null default now()
);
create index if not exists activity_logs_created_idx on public.activity_logs (created_at desc);

-- Achievements submitted by cadets. They only become public (added to the cadet's
-- awards / camps) once the Officer approves them.
create table if not exists public.achievements (
  id             uuid primary key default gen_random_uuid(),
  cadet_id       uuid references public.profiles(id) on delete cascade default auth.uid(),
  cadet_name     text not null default '',
  regimental_no  text not null default '',
  kind           text not null check (kind in ('Award','Camp')),
  title          text not null check (char_length(title) between 1 and 200),
  achieved_on    date,
  description    text not null default '' check (char_length(description) <= 500),
  proof_ref      text not null default '',   -- storage path in 'reports' bucket, or external https URL
  status         text not null default 'Pending Review' check (status in ('Pending Review','Approved','Rejected')),
  admin_remarks  text not null default '',
  created_at     timestamptz not null default now()
);

-- Requests to change the Full Name or Regimental Number (needs Officer approval)
create table if not exists public.profile_change_requests (
  id             uuid primary key default gen_random_uuid(),
  cadet_id       uuid references public.profiles(id) on delete cascade default auth.uid(),
  cadet_name     text not null default '',
  regimental_no  text not null default '',
  field          text not null check (field in ('name','regimental_no')),
  old_value      text not null default '',
  new_value      text not null check (char_length(new_value) between 1 and 120),
  status         text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  admin_remarks  text not null default '',
  created_at     timestamptz not null default now(),
  decided_at     timestamptz
);

-- ---------------------------------------------------------------------
-- 2. HELPER FUNCTIONS
-- ---------------------------------------------------------------------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.my_regimental_no() returns text
language sql stable security definer set search_path = public as $$
  select regimental_no from public.profiles where id = auth.uid();
$$;

-- Officer, or a cadet leader: Petty Officer Cadet, Cadet Captain, Senior Cadet Captain.
-- These may mark parade attendance.
create or replace function public.can_mark_attendance() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and not alumni
      and (role = 'admin' or rank in ('Petty Officer Cadet (PO Cdt)', 'Cadet Captain (CC)',
                                      'Senior Cadet Captain (SCC)'))
  );
$$;

-- Every date on which a parade was held (any attendance recorded). Lets a cadet
-- work out absent days without being able to read other cadets' rows.
create or replace function public.parade_dates() returns setof date
language sql stable security definer set search_path = public as $$
  select distinct att_date from public.attendance order by att_date;
$$;

-- Lets the login form accept Name / Regimental No. / Email. Returns the email only
-- when exactly one profile matches.
create or replace function public.get_login_email(p_identifier text) returns text
language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then max(email) else null end
  from public.profiles
  where upper(regimental_no) = upper(trim(p_identifier))
     or lower(name) = lower(trim(p_identifier))
     or lower(regexp_replace(name, '^((cdt\.|capt\.|po cdt\.|leading cdt\.|sub\. lt\.)\s*)+', '', 'i')) = lower(trim(p_identifier));
$$;

create or replace function public.regimental_exists(p_reg text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where upper(regimental_no) = upper(trim(p_reg)));
$$;

-- Officer-only: mark a cadet as having completed NCC ("commissioned") or reinstate them.
-- Completed cadets are banned in Supabase Auth, so they can no longer log in, while their
-- profile (camps, awards & medals) stays in the directory.
create or replace function public.admin_set_alumni(p_reg text, p_alumni boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public, auth as $$
declare v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only the Officer Admin can do this.';
  end if;
  select id into v_id from public.profiles where upper(regimental_no) = upper(trim(p_reg)) and role = 'cadet';
  if v_id is null then
    raise exception 'Cadet not found.';
  end if;
  update public.profiles
     set alumni = p_alumni,
         completed_on = case when p_alumni then current_date else null end,
         commissioned_as = case when p_alumni then left(coalesce(trim(p_detail), ''), 200) else '' end
   where id = v_id;
  update auth.users set banned_until = case when p_alumni then now() + interval '100 years' else null end
   where id = v_id;
end;
$$;

-- Officer-only: everything about one cadet in a single call (private profile fields, account info
-- from auth.users such as last login, and activity counts). Used by the "full profile" popup.
create or replace function public.admin_cadet_details(p_reg text) returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
declare
  p record;
  u record;
begin
  if not public.is_admin() then
    raise exception 'Only the Officer Admin can view full cadet details.';
  end if;
  select * into p from public.profiles where upper(regimental_no) = upper(trim(p_reg)) and role = 'cadet';
  if not found then
    raise exception 'Cadet not found.';
  end if;
  select * into u from auth.users where id = p.id;

  return jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'regimental_no', p.regimental_no,
    'email', p.email,
    'phone', p.phone,
    'rank', p.rank,
    'division', p.division,
    'institution', p.institution,
    'blood_group', p.blood_group,
    'bio', p.bio,
    'ncc_year', p.ncc_year,
    'camps', to_jsonb(p.camps),
    'awards', to_jsonb(p.awards),
    'alumni', p.alumni,
    'completed_on', p.completed_on,
    'commissioned_as', p.commissioned_as,
    'registered_on', p.created_at,
    'last_sign_in_at', u.last_sign_in_at,
    'email_confirmed_at', u.email_confirmed_at,
    'phone_confirmed_at', u.phone_confirmed_at,
    'login_disabled', (u.banned_until is not null and u.banned_until > now()),
    'reports_total',          (select count(*) from public.reports where cadet_id = p.id),
    'reports_approved',       (select count(*) from public.reports where cadet_id = p.id and status = 'Approved'),
    'reports_pending',        (select count(*) from public.reports where cadet_id = p.id and status = 'Pending Review'),
    'achievements_approved',  (select count(*) from public.achievements where cadet_id = p.id and status = 'Approved'),
    'achievements_pending',   (select count(*) from public.achievements where cadet_id = p.id and status = 'Pending Review'),
    'photos_uploaded',        (select count(*) from public.gallery_photos where uploader_id = p.id),
    'days_present',           (select count(*) from public.attendance where upper(regimental_no) = upper(p.regimental_no)),
    'recent_activity', (
      select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select type, title, created_at from public.activity_logs
         where upper(regimental_no) = upper(p.regimental_no)
         order by created_at desc limit 5
      ) x
    )
  );
end;
$$;
revoke all on function public.admin_cadet_details(text) from public, anon;
grant execute on function public.admin_cadet_details(text) to authenticated;

-- Officer-only: permanently removes a cadet account (auth user + profile + attendance)
create or replace function public.admin_remove_cadet(p_reg text) returns void
language plpgsql security definer set search_path = public, auth as $$
declare v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only the Officer Admin can remove cadets.';
  end if;
  select id into v_id from public.profiles where upper(regimental_no) = upper(trim(p_reg)) and role = 'cadet';
  if v_id is null then
    raise exception 'Cadet not found.';
  end if;
  delete from public.attendance where upper(regimental_no) = upper(trim(p_reg));
  delete from auth.users where id = v_id;   -- cascades to profiles
end;
$$;

-- Officer approves / rejects a Name or Regimental No. change and carries it through
-- every table that stores it.
create or replace function public.decide_profile_change(p_id uuid, p_approve boolean, p_remarks text default '')
returns void language plpgsql security definer set search_path = public as $$
declare r public.profile_change_requests;
begin
  if not public.is_admin() then
    raise exception 'Only the Officer Admin can decide profile change requests.';
  end if;
  select * into r from public.profile_change_requests where id = p_id and status = 'Pending' for update;
  if not found then
    raise exception 'Request not found or already decided.';
  end if;

  if p_approve then
    if r.field = 'name' then
      update public.profiles set name = left(trim(r.new_value), 120) where id = r.cadet_id;
      update public.attendance set cadet_name = left(trim(r.new_value), 120) where upper(regimental_no) = upper(r.regimental_no);
      update public.reports set cadet_name = left(trim(r.new_value), 120) where cadet_id = r.cadet_id;
      update public.gallery_photos set uploader_name = left(trim(r.new_value), 120) where uploader_id = r.cadet_id;
      update public.achievements set cadet_name = left(trim(r.new_value), 120) where cadet_id = r.cadet_id;
    else
      if upper(trim(r.new_value)) !~ '^[A-Z0-9/_-]{3,40}$' then
        raise exception 'Regimental Number may only contain letters, digits, / - _ (3-40 characters).';
      end if;
      if exists (select 1 from public.profiles where upper(regimental_no) = upper(trim(r.new_value)) and id <> r.cadet_id) then
        raise exception 'That Regimental Number is already registered to another cadet.';
      end if;
      update public.profiles set regimental_no = upper(trim(r.new_value)) where id = r.cadet_id;
      update public.attendance set regimental_no = upper(trim(r.new_value)) where upper(regimental_no) = upper(r.regimental_no);
      update public.reports set regimental_no = upper(trim(r.new_value)) where cadet_id = r.cadet_id;
      update public.gallery_photos set uploader_reg_no = upper(trim(r.new_value)) where uploader_id = r.cadet_id;
      update public.achievements set regimental_no = upper(trim(r.new_value)) where cadet_id = r.cadet_id;
      update public.activity_logs set regimental_no = upper(trim(r.new_value)) where upper(regimental_no) = upper(r.regimental_no);
    end if;
  end if;

  update public.profile_change_requests
     set status = case when p_approve then 'Approved' else 'Rejected' end,
         admin_remarks = coalesce(p_remarks, ''), decided_at = now()
   where id = p_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. TRIGGERS
-- ---------------------------------------------------------------------

-- 3a. Create a profile whenever someone signs up (role is ALWAYS 'cadet' here)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_reg    text  := upper(nullif(trim(meta->>'regimental_no'), ''));
  v_name   text  := coalesce(nullif(trim(meta->>'name'), ''), split_part(coalesce(new.email, 'cadet'), '@', 1));
  v_rank   text  := coalesce(nullif(meta->>'rank', ''), 'Cadet (Cdt)');
  v_div    text  := coalesce(nullif(meta->>'division', ''), 'Senior Division (SD)');
  v_inst   text  := nullif(trim(meta->>'institution'), '');
begin
  if v_rank not in ('Cadet (Cdt)','Leading Cadet (LCdt)','Petty Officer Cadet (PO Cdt)','Cadet Captain (CC)') then
    v_rank := 'Cadet (Cdt)';
  end if;
  if v_div not in ('Senior Division (SD)','Senior Wing (SW)') then
    v_div := 'Senior Division (SD)';
  end if;
  if v_inst is null then
    v_inst := 'Chanakya University';
  elsif v_inst not ilike '%chanakya%' then
    v_inst := left(v_inst, 170) || ', Chanakya University';
  end if;

  insert into public.profiles (id, name, regimental_no, email, rank, division, institution)
  values (new.id, left(v_name, 120), coalesce(v_reg, 'USER-' || substr(new.id::text, 1, 8)),
          coalesce(new.email, ''), v_rank, v_div, v_inst);

  insert into public.activity_logs (cadet_name, regimental_no, type, title, details)
  values (left(v_name, 120), coalesce(v_reg, 'USER-' || substr(new.id::text, 1, 8)), 'Cadet Enrolment',
          'Enrolled in ' || v_div, 'Registered under ' || v_inst || ' with rank ' || v_rank || '.');
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3b. Keep profiles.email in sync when the auth email changes
create or replace function public.handle_user_email_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set email = coalesce(new.email, '') where id = new.id;
  return new;
end;
$$;
drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();

-- 3b-2. Phone numbers are verified by SMS OTP through Supabase Auth; this keeps profiles.phone in sync
create or replace function public.handle_user_phone_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles
     set phone = case
                   when coalesce(new.phone, '') = '' then ''
                   when left(new.phone, 1) = '+' then new.phone
                   else '+' || new.phone
                 end
   where id = new.id;
  return new;
end;
$$;
drop trigger if exists on_auth_user_phone_changed on auth.users;
create trigger on_auth_user_phone_changed after update of phone on auth.users
  for each row when (old.phone is distinct from new.phone)
  execute function public.handle_user_phone_change();

-- 3c. Cadets may not change their own role / name / regimental no / rank / division / camps / awards.
--     Name and Regimental No. change only through an approved request (profile_change_requests).
--     Rank stays Officer-only because it also grants attendance-marking rights.
--     (SQL editor + service role have auth.uid() = null, so they are not restricted.)
create or replace function public.protect_profile_columns() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and pg_trigger_depth() = 1 and not public.is_admin() then
    new.id := old.id;
    new.role := old.role;
    new.name := old.name;
    new.regimental_no := old.regimental_no;
    new.rank := old.rank;
    new.camps := old.camps;
    new.awards := old.awards;
    new.commissioned_as := old.commissioned_as;
    new.alumni := old.alumni;
    new.ncc_year := old.ncc_year;
    new.completed_on := old.completed_on;
    new.email := old.email;
    new.phone := old.phone;   -- changed only through OTP verification (auth.users -> trigger)
    new.join_year := old.join_year;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
drop trigger if exists protect_profile_columns on public.profiles;
create trigger protect_profile_columns before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- 3d. Reports: identity + status can't be forged by cadets
create or replace function public.protect_report() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' then
      new.cadet_id := auth.uid();
      select p.name, p.regimental_no into new.cadet_name, new.regimental_no
        from public.profiles p where p.id = auth.uid();
      new.status := 'Pending Review';
      new.admin_remarks := '';
    else
      new.cadet_id := old.cadet_id;
      new.cadet_name := old.cadet_name;
      new.regimental_no := old.regimental_no;
      new.status := 'Pending Review';
      new.admin_remarks := '';
    end if;
    new.submission_date := current_date;
  end if;
  return new;
end;
$$;
drop trigger if exists protect_report on public.reports;
create trigger protect_report before insert or update on public.reports
  for each row execute function public.protect_report();

-- 3e. A submitted report adds the camp to the camp list and to the cadet's "camps attended"
create or replace function public.reports_after_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.camps (name) values (new.camp_name) on conflict do nothing;
  update public.profiles
     set camps = array_append(camps, new.camp_name)
   where id = new.cadet_id and not (new.camp_name = any (camps));
  return new;
end;
$$;
drop trigger if exists reports_after_write on public.reports;
create trigger reports_after_write after insert or update of camp_name on public.reports
  for each row execute function public.reports_after_write();

-- 3f. Gallery: uploader identity comes from the profile, not from the client
create or replace function public.protect_gallery() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.uploader_id := auth.uid();
    select p.name, p.regimental_no into new.uploader_name, new.uploader_reg_no
      from public.profiles p where p.id = auth.uid();
  end if;
  return new;
end;
$$;
drop trigger if exists protect_gallery on public.gallery_photos;
create trigger protect_gallery before insert on public.gallery_photos
  for each row execute function public.protect_gallery();

-- 3g. Achievements: identity + status can't be forged by cadets
create or replace function public.protect_achievement() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.cadet_id := auth.uid();
    select p.name, p.regimental_no into new.cadet_name, new.regimental_no
      from public.profiles p where p.id = auth.uid();
    new.status := 'Pending Review';
    new.admin_remarks := '';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_achievement on public.achievements;
create trigger protect_achievement before insert on public.achievements
  for each row execute function public.protect_achievement();

-- 3h. When the Officer approves an achievement it becomes part of the cadet's public record
create or replace function public.achievement_approved() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Approved' and old.status is distinct from 'Approved' then
    if new.kind = 'Award' then
      update public.profiles set awards = array_append(awards, new.title)
       where id = new.cadet_id and not (new.title = any (awards));
    else
      insert into public.camps (name) values (new.title) on conflict do nothing;
      update public.profiles set camps = array_append(camps, new.title)
       where id = new.cadet_id and not (new.title = any (camps));
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists achievement_approved on public.achievements;
create trigger achievement_approved after update of status on public.achievements
  for each row execute function public.achievement_approved();

-- 3i. Change requests: identity + status can't be forged
create or replace function public.protect_change_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = new.cadet_id;
  if p.id is null then
    raise exception 'Profile not found.';
  end if;
  new.cadet_name := p.name;
  new.regimental_no := p.regimental_no;
  new.old_value := case when new.field = 'name' then p.name else p.regimental_no end;
  new.new_value := case when new.field = 'regimental_no' then upper(trim(new.new_value)) else trim(new.new_value) end;
  if lower(new.old_value) = lower(new.new_value) then
    raise exception 'The new value is the same as the current one.';
  end if;
  if new.field = 'regimental_no' and new.new_value !~ '^[A-Z0-9/_-]{3,40}$' then
    raise exception 'Regimental Number may only contain letters, digits, / - _ (3-40 characters).';
  end if;
  new.status := 'Pending';
  new.admin_remarks := '';
  new.decided_at := null;
  return new;
end;
$$;
drop trigger if exists protect_change_request on public.profile_change_requests;
create trigger protect_change_request before insert on public.profile_change_requests
  for each row execute function public.protect_change_request();

-- ---------------------------------------------------------------------
-- 4. PUBLIC CADET DIRECTORY (no email / phone / blood group)
-- ---------------------------------------------------------------------
create or replace view public.cadet_directory as
  select id, name, regimental_no, rank, division, institution, join_year,
         role, avatar_url, bio, camps, awards, commissioned_as, alumni, completed_on
  from public.profiles
  where role = 'cadet';
grant select on public.cadet_directory to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.camps           enable row level security;
alter table public.reports         enable row level security;
alter table public.gallery_photos  enable row level security;
alter table public.attendance      enable row level security;
alter table public.activity_logs   enable row level security;
alter table public.achievements    enable row level security;
alter table public.profile_change_requests enable row level security;

-- profiles
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- camps
drop policy if exists camps_select on public.camps;
create policy camps_select on public.camps for select to anon, authenticated using (true);
drop policy if exists camps_insert on public.camps;
create policy camps_insert on public.camps for insert to authenticated with check (true);

-- reports (private: owner + officer)
drop policy if exists reports_select on public.reports;
create policy reports_select on public.reports for select to authenticated
  using (public.is_admin() or cadet_id = auth.uid());
drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check (cadet_id = auth.uid());
drop policy if exists reports_update on public.reports;
create policy reports_update on public.reports for update to authenticated
  using (public.is_admin() or cadet_id = auth.uid())
  with check (public.is_admin() or cadet_id = auth.uid());
drop policy if exists reports_delete on public.reports;
create policy reports_delete on public.reports for delete to authenticated
  using (public.is_admin() or cadet_id = auth.uid());

-- gallery (public read)
drop policy if exists gallery_select on public.gallery_photos;
create policy gallery_select on public.gallery_photos for select to anon, authenticated using (true);
drop policy if exists gallery_insert on public.gallery_photos;
create policy gallery_insert on public.gallery_photos for insert to authenticated
  with check (uploader_id = auth.uid());
drop policy if exists gallery_delete on public.gallery_photos;
create policy gallery_delete on public.gallery_photos for delete to authenticated
  using (uploader_id = auth.uid() or public.is_admin());

-- attendance (Officer + cadet leaders write; other cadets read only their own rows)
drop policy if exists attendance_select on public.attendance;
create policy attendance_select on public.attendance for select to authenticated
  using (public.can_mark_attendance() or regimental_no = public.my_regimental_no());
drop policy if exists attendance_admin_write on public.attendance;
drop policy if exists attendance_marker_write on public.attendance;
create policy attendance_marker_write on public.attendance for all to authenticated
  using (public.can_mark_attendance()) with check (public.can_mark_attendance());

-- achievements (private until approved: owner + officer can read; approval copies them to the profile)
drop policy if exists achievements_select on public.achievements;
create policy achievements_select on public.achievements for select to authenticated
  using (public.is_admin() or cadet_id = auth.uid());
drop policy if exists achievements_insert on public.achievements;
create policy achievements_insert on public.achievements for insert to authenticated
  with check (cadet_id = auth.uid());
drop policy if exists achievements_update on public.achievements;
create policy achievements_update on public.achievements for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists achievements_delete on public.achievements;
create policy achievements_delete on public.achievements for delete to authenticated
  using (public.is_admin() or (cadet_id = auth.uid() and status <> 'Approved'));

-- name / regimental-number change requests
drop policy if exists pcr_select on public.profile_change_requests;
create policy pcr_select on public.profile_change_requests for select to authenticated
  using (public.is_admin() or cadet_id = auth.uid());
drop policy if exists pcr_insert on public.profile_change_requests;
create policy pcr_insert on public.profile_change_requests for insert to authenticated
  with check (cadet_id = auth.uid());
drop policy if exists pcr_delete on public.profile_change_requests;
create policy pcr_delete on public.profile_change_requests for delete to authenticated
  using (public.is_admin() or (cadet_id = auth.uid() and status = 'Pending'));

-- activity log (officer reads; anyone signed in may log their own actions)
drop policy if exists logs_select on public.activity_logs;
create policy logs_select on public.activity_logs for select to authenticated using (public.is_admin());
drop policy if exists logs_insert on public.activity_logs;
create policy logs_insert on public.activity_logs for insert to authenticated
  with check (public.can_mark_attendance() or regimental_no = public.my_regimental_no());

-- RPC permissions
revoke all on function public.admin_set_alumni(text, boolean, text) from public, anon;
grant execute on function public.admin_set_alumni(text, boolean, text) to authenticated;
revoke all on function public.admin_remove_cadet(text) from public, anon;
grant execute on function public.admin_remove_cadet(text) to authenticated;
grant execute on function public.get_login_email(text)   to anon, authenticated;
grant execute on function public.regimental_exists(text) to anon, authenticated;
revoke all on function public.parade_dates() from public, anon;
grant execute on function public.parade_dates() to authenticated;
revoke all on function public.decide_profile_change(uuid, boolean, text) from public, anon;
grant execute on function public.decide_profile_change(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------
-- 6. STORAGE BUCKETS + POLICIES
--    Files are stored as  <bucket>/<user-id>/<random>.<ext>
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars', 'avatars', true,  2097152, array['image/jpeg','image/png','image/webp','image/gif']),
  ('gallery', 'gallery', true,  8388608, array['image/jpeg','image/png','image/webp','image/gif']),
  ('reports', 'reports', false, 10485760, array['image/jpeg','image/png','image/webp','image/gif','application/pdf',
      'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars_gallery_read" on storage.objects;
create policy "avatars_gallery_read" on storage.objects for select to anon, authenticated
  using (bucket_id in ('avatars', 'gallery'));

drop policy if exists "avatars_write_own" on storage.objects;
create policy "avatars_write_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "gallery_write_own" on storage.objects;
create policy "gallery_write_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'gallery' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "gallery_delete_own_or_admin" on storage.objects;
create policy "gallery_delete_own_or_admin" on storage.objects for delete to authenticated
  using (bucket_id = 'gallery' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

drop policy if exists "reports_read_own_or_admin" on storage.objects;
create policy "reports_read_own_or_admin" on storage.objects for select to authenticated
  using (bucket_id = 'reports' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
drop policy if exists "reports_write_own" on storage.objects;
create policy "reports_write_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'reports' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "reports_delete_own_or_admin" on storage.objects;
create policy "reports_delete_own_or_admin" on storage.objects for delete to authenticated
  using (bucket_id = 'reports' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ---------------------------------------------------------------------
-- 6b. JOIN NCC (public recruitment form with an Officer on/off switch)
-- ---------------------------------------------------------------------
create table if not exists public.site_settings (
  key         text primary key,
  value       text not null default '',
  updated_at  timestamptz not null default now()
);
insert into public.site_settings (key, value) values ('join_open', 'false') on conflict do nothing;

create table if not exists public.join_applications (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (char_length(btrim(name)) between 2 and 120),
  course          text not null check (char_length(btrim(course)) between 1 and 120),
  specialization  text not null check (char_length(btrim(specialization)) between 1 and 120),
  year_semester   text not null check (char_length(btrim(year_semester)) between 1 and 60),
  phone           text not null check (char_length(phone) between 7 and 20),
  email           text not null check (char_length(email) <= 200 and email ~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  reason          text not null check (char_length(btrim(reason)) between 10 and 1000),
  status          text not null default 'New' check (status in ('New','Contacted','Shortlisted','Rejected')),
  created_at      timestamptz not null default now()
);
create unique index if not exists join_applications_email_unique on public.join_applications (lower(email));

create or replace function public.join_is_open() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true' from public.site_settings where key = 'join_open'), false);
$$;
grant execute on function public.join_is_open() to anon, authenticated;

alter table public.site_settings    enable row level security;
alter table public.join_applications enable row level security;

drop policy if exists settings_select on public.site_settings;
create policy settings_select on public.site_settings for select to anon, authenticated using (true);
drop policy if exists settings_admin_write on public.site_settings;
create policy settings_admin_write on public.site_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- anyone (even logged out) may apply, but ONLY while the Officer has the form switched on
drop policy if exists join_insert on public.join_applications;
create policy join_insert on public.join_applications for insert to anon, authenticated
  with check (public.join_is_open() and status = 'New');
drop policy if exists join_admin_all on public.join_applications;
create policy join_admin_all on public.join_applications for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant insert on public.join_applications to anon, authenticated;

-- ---------------------------------------------------------------------
-- 6c. EMAIL NOTIFICATIONS TO CADETS
--     Whenever the Officer changes something of a cadet, a row is queued in
--     email_outbox. A Database Webhook calls the "send-cadet-email" Edge Function,
--     which sends the mail (see README). Cadets' own actions never trigger mails.
-- ---------------------------------------------------------------------
create table if not exists public.email_outbox (
  id             uuid primary key default gen_random_uuid(),
  to_email       text not null,
  cadet_name     text not null default '',
  regimental_no  text not null default '',
  subject        text not null,
  heading        text not null default '',
  message        text not null default '',
  status         text not null default 'pending' check (status in ('pending','sent','failed')),
  error          text not null default '',
  created_at     timestamptz not null default now(),
  sent_at        timestamptz
);
alter table public.email_outbox enable row level security;
revoke all on public.email_outbox from anon, authenticated;
grant select on public.email_outbox to authenticated;
drop policy if exists outbox_admin_read on public.email_outbox;
create policy outbox_admin_read on public.email_outbox for select to authenticated
  using (public.is_admin());

create or replace function public.queue_cadet_email(
  p_email text, p_name text, p_reg text, p_subject text, p_heading text, p_message text
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(btrim(p_email), '') = '' then
    return;
  end if;
  insert into public.email_outbox (to_email, cadet_name, regimental_no, subject, heading, message)
  values (btrim(p_email), coalesce(p_name, ''), coalesce(p_reg, ''),
          left(p_subject, 200), left(coalesce(p_heading, ''), 300), left(coalesce(p_message, ''), 2000));
end;
$$;
revoke all on function public.queue_cadet_email(text, text, text, text, text, text) from public, anon, authenticated;

-- (1) rank / year in NCC / awards / commissioned (completed NCC) / reinstated
create or replace function public.notify_cadet_profile_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  lines text[] := '{}';
  subj  text := '';
  n     int;
begin
  if new.role <> 'cadet' or auth.uid() is null or auth.uid() = new.id or not public.is_admin() then
    return new;
  end if;

  if new.rank is distinct from old.rank then
    lines := lines || format('Your rank has been updated from %s to %s.', old.rank, new.rank);
    subj := 'Your rank has been updated';
  end if;

  if new.ncc_year is not null and new.ncc_year is distinct from old.ncc_year then
    lines := lines || format('Your Year in NCC has been set to %s Year.', (array['1st','2nd','3rd'])[new.ncc_year]);
    subj := 'Your Year in NCC has been updated';
  end if;

  -- awards copied over by the "achievement approved" trigger are announced by that approval mail instead
  if pg_trigger_depth() = 1 and new.awards is distinct from old.awards then
    lines := lines || ('Your awards and medals record has been updated. Current awards: '
                       || coalesce(nullif(array_to_string(new.awards, ', '), ''), 'none') || '.');
    subj := 'Your awards record has been updated';
  end if;

  if new.alumni is distinct from old.alumni then
    if new.alumni then
      lines := lines || ('You have been marked as having completed NCC'
                         || case when coalesce(new.commissioned_as, '') <> '' then ' (' || new.commissioned_as || ')' else '' end
                         || '. Congratulations! Your login is now switched off, but your camps and awards stay on record.');
      subj := 'You have completed NCC';
    else
      lines := lines || 'Your account has been reinstated by the Officer. You can log in again.'::text;
      subj := 'Your account has been reinstated';
    end if;
  end if;

  n := coalesce(array_length(lines, 1), 0);
  if n = 0 then
    return new;
  end if;

  perform public.queue_cadet_email(
    new.email, new.name, new.regimental_no,
    case when n = 1 then subj else 'Your NCC record has been updated' end,
    case when n = 1 then subj else 'Several updates were made to your NCC record' end,
    array_to_string(lines, E'\n'));
  return new;
end;
$$;
drop trigger if exists notify_cadet_profile_change on public.profiles;
create trigger notify_cadet_profile_change after update on public.profiles
  for each row execute function public.notify_cadet_profile_change();

-- (2) cadet account removed
create or replace function public.notify_cadet_removed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'cadet' and auth.uid() is not null and public.is_admin() then
    perform public.queue_cadet_email(
      old.email, old.name, old.regimental_no,
      'Your NCC cadet account has been removed',
      'Account removed',
      'The Associate NCC Officer has removed your cadet account from the Chanakya University NCC Naval Wing portal. '
      || 'If you think this is a mistake, please contact the NCC Officer.');
  end if;
  return old;
end;
$$;
drop trigger if exists notify_cadet_removed on public.profiles;
create trigger notify_cadet_removed before delete on public.profiles
  for each row execute function public.notify_cadet_removed();

-- (3) camp report approved / resubmission requested
create or replace function public.notify_report_review() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if auth.uid() is null or not public.is_admin()
     or new.status is not distinct from old.status or new.status = 'Pending Review' then
    return new;
  end if;
  select name, regimental_no, email into c from public.profiles where id = new.cadet_id;
  if not found then
    return new;
  end if;
  perform public.queue_cadet_email(
    c.email, c.name, c.regimental_no,
    case new.status when 'Approved' then 'Your camp report has been approved'
                    else 'Resubmission requested for your camp report' end,
    new.report_type || ' — ' || new.camp_name,
    case new.status
      when 'Approved' then 'The Officer has verified and approved your report.'
      else 'The Officer has asked you to resubmit this report.'
           || case when coalesce(new.admin_remarks, '') <> '' then E'\nOfficer remark: ' || new.admin_remarks else '' end
    end);
  return new;
end;
$$;
drop trigger if exists notify_report_review on public.reports;
create trigger notify_report_review after update of status on public.reports
  for each row execute function public.notify_report_review();

-- (4) camp report deleted by the Officer
create or replace function public.notify_report_deleted() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if auth.uid() is null or not public.is_admin() or old.cadet_id is null or old.cadet_id = auth.uid() then
    return old;
  end if;
  select name, regimental_no, email into c from public.profiles where id = old.cadet_id;
  if found then
    perform public.queue_cadet_email(
      c.email, c.name, c.regimental_no,
      'Your camp report was removed',
      old.report_type || ' — ' || old.camp_name,
      'The Officer has removed this report from the portal. Please contact the NCC Officer if you need to submit it again.');
  end if;
  return old;
end;
$$;
drop trigger if exists notify_report_deleted on public.reports;
create trigger notify_report_deleted before delete on public.reports
  for each row execute function public.notify_report_deleted();

-- (5) achievement (award / camp) approved or rejected
create or replace function public.notify_achievement_decision() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if auth.uid() is null or not public.is_admin()
     or new.status is not distinct from old.status or new.status = 'Pending Review' then
    return new;
  end if;
  select name, regimental_no, email into c from public.profiles where id = new.cadet_id;
  if not found then
    return new;
  end if;
  perform public.queue_cadet_email(
    c.email, c.name, c.regimental_no,
    case new.status when 'Approved' then 'Your achievement was approved' else 'Your achievement was not approved' end,
    new.kind || ': ' || new.title,
    case new.status
      when 'Approved' then 'The Officer approved this achievement. It is now shown on your profile.'
      else 'The Officer did not approve this achievement.'
           || case when coalesce(new.admin_remarks, '') <> '' then E'\nOfficer remark: ' || new.admin_remarks else '' end
    end);
  return new;
end;
$$;
drop trigger if exists notify_achievement_decision on public.achievements;
create trigger notify_achievement_decision after update of status on public.achievements
  for each row execute function public.notify_achievement_decision();

-- (6) Full Name / Regimental No. change request approved or rejected
create or replace function public.notify_change_request_decision() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c     record;
  label text;
begin
  if auth.uid() is null or not public.is_admin()
     or new.status is not distinct from old.status or new.status = 'Pending' then
    return new;
  end if;
  select name, regimental_no, email into c from public.profiles where id = new.cadet_id;
  if not found then
    return new;
  end if;
  label := case new.field when 'name' then 'Full Name' else 'Regimental Number' end;
  perform public.queue_cadet_email(
    c.email, c.name, c.regimental_no,
    format('Your %s change request was %s', label, lower(new.status)),
    format('%s change %s', label, lower(new.status)),
    case new.status
      when 'Approved' then format('Your %s was changed from "%s" to "%s".', label, new.old_value, new.new_value)
      else format('Your request to change your %s from "%s" to "%s" was not approved.', label, new.old_value, new.new_value)
           || case when coalesce(new.admin_remarks, '') <> '' then E'\nOfficer remark: ' || new.admin_remarks else '' end
    end);
  return new;
end;
$$;
drop trigger if exists notify_change_request_decision on public.profile_change_requests;
create trigger notify_change_request_decision after update of status on public.profile_change_requests
  for each row execute function public.notify_change_request_decision();

-- (7) gallery photo of a cadet removed by the Officer
create or replace function public.notify_gallery_removed() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if auth.uid() is null or not public.is_admin() or old.uploader_id is null or old.uploader_id = auth.uid() then
    return old;
  end if;
  select name, regimental_no, email into c from public.profiles where id = old.uploader_id;
  if found then
    perform public.queue_cadet_email(
      c.email, c.name, c.regimental_no,
      'Your gallery photo was removed',
      old.title,
      'The Officer has removed your photo "' || old.title || '" (' || old.camp_name || ') from the gallery.');
  end if;
  return old;
end;
$$;
drop trigger if exists notify_gallery_removed on public.gallery_photos;
create trigger notify_gallery_removed before delete on public.gallery_photos
  for each row execute function public.notify_gallery_removed();

-- ---------------------------------------------------------------------
-- 7. REALTIME (live updates in the app)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles','camps','reports','gallery_photos','attendance','activity_logs','achievements','profile_change_requests','site_settings','join_applications'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 8. SEED: standard camp list
-- ---------------------------------------------------------------------
insert into public.camps (name) values
  ('Republic Day Camp (RDC) - New Delhi'),
  ('All India Nau Sainik Camp (NSC) - INS Chilka'),
  ('Combined Annual Training Camp (CATC) - Bengaluru'),
  ('Sailing Expedition & Whaler Pulling - Chilka'),
  ('Sea Training Deployment - INS Mumbai'),
  ('All India Yachting Regatta - INS Mandovi'),
  ('Ek Bharat Shreshtha Bharat (EBSB) Camp - Goa'),
  ('Coastal Trekking & Disaster Management Camp')
on conflict do nothing;

-- =====================================================================
-- 9. CREATE THE OFFICER (ADMIN) ACCOUNT — do this AFTER running the above
--
--   a) Dashboard -> Authentication -> Users -> Add user -> Create new user
--        Email:    ano.navy@chanakyauniversity.edu.in   (use your real officer email)
--        Password: choose a strong password
--        Tick "Auto Confirm User"
--   b) Then run this (edit the values):
--
--   update public.profiles
--      set role = 'admin',
--          name = 'Sub. Lt. Dr. Pradeep Kumar Sharma',
--          regimental_no = 'CU-ANO-NAVY-01',
--          rank = 'Associate NCC Officer (ANO)',
--          division = 'Chanakya University Naval Wing HQ'
--    where email = 'ano.navy@chanakyauniversity.edu.in';
-- =====================================================================
