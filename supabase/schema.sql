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
-- 7. REALTIME (live updates in the app)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles','camps','reports','gallery_photos','attendance','activity_logs','achievements','profile_change_requests'] loop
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
