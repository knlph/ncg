-- =====================================================================
-- NiamChat — complete Supabase schema
-- Run the whole file once in: Supabase Dashboard → SQL Editor → New query
-- Then follow README.md (owner passphrase, anonymous sign-ins, cron).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- TABLES
-- ---------------------------------------------------------------------
create table public.profiles (
  id                    uuid primary key default gen_random_uuid(),
  auth_id               uuid unique not null,          -- auth.users.id of the current session
  username              text not null,
  username_key          text not null unique,          -- normalised (anti look-alike) key
  rank                  text not null default 'normal' check (rank in ('owner','creator','admin','normal')),
  prev_rank             text check (prev_rank in ('creator','admin','normal')),  -- restored when a temp rank expires
  rank_expires_at       timestamptz,
  staff_suspended_until timestamptz,
  theme                 text not null default 'midnight',
  created_at            timestamptz not null default now(),
  last_seen             timestamptz not null default now(),
  message_count         int not null default 0,
  mute_until            timestamptz,
  mute_by               uuid,
  mute_by_level         int,
  mute_reason           text,
  ban_type              text check (ban_type in ('temp','perm')),
  ban_until             timestamptz,
  ban_reason            text
);
-- Only ONE owner can ever exist:
create unique index profiles_one_owner on public.profiles ((true)) where rank = 'owner';
create index profiles_rank_idx on public.profiles (rank);

create table public.app_secrets (key text primary key, value text not null);   -- no policies = unreadable by clients

create table public.settings (key text primary key, value jsonb not null);
insert into public.settings values
 ('auto_punish', '{"enabled":true,"tiers":{"2":{"a":"mute","s":300},"3":{"a":"mute","s":1800},"4":{"a":"ban","s":86400}}}');

create table public.rooms (
  id text primary key,
  name text not null,
  description text not null default '',
  min_level int not null default 1,              -- 1 normal, 2 admin+, 3 creator+
  slow_seconds int not null default 0,
  locked boolean not null default false,
  welcome text not null default '',
  blocked_words text[] not null default '{}'
);
insert into public.rooms (id,name,description,min_level,welcome) values
 ('public' ,'Public Chat' ,'Everyone hangs out here.',1,'Welcome to NiamChat! Be kind and have fun.'),
 ('admin'  ,'Admin Chat'  ,'Staff-only: Owner, Creators and Admins.',2,''),
 ('creator','Creator Chat','Owner and Creators only.',3,'');

create table public.polls (
  id bigint generated always as identity primary key,
  room_id text not null references public.rooms(id),
  creator_id uuid not null references public.profiles(id),
  question text not null,
  options jsonb not null,
  ends_at timestamptz,
  closed boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.poll_votes (
  poll_id bigint references public.polls(id) on delete cascade,
  user_id uuid references public.profiles(id),
  option_idx int not null,
  primary key (poll_id, user_id)
);

create table public.messages (
  id bigint generated always as identity primary key,
  room_id text not null references public.rooms(id),
  sender_id uuid references public.profiles(id),
  kind text not null default 'text' check (kind in ('text','announcement','system','poll')),
  content text not null default '',
  poll_id bigint references public.polls(id),
  reply_to bigint,
  pinned boolean not null default false,
  created_at timestamptz not null default now()
);
create index messages_room_idx on public.messages (room_id, created_at desc);
create index messages_sender_idx on public.messages (sender_id);

create table public.deleted_messages (
  id bigint generated always as identity primary key,
  orig_id bigint, room_id text, sender_id uuid, content text,
  deleted_by uuid, deleted_at timestamptz not null default now()
);

create table public.contact_messages (
  id bigint generated always as identity primary key,
  thread_user uuid not null references public.profiles(id),
  sender_id uuid not null references public.profiles(id),
  content text not null,
  created_at timestamptz not null default now()
);
create index contact_thread_idx on public.contact_messages (thread_user, created_at);

create table public.reports (
  id bigint generated always as identity primary key,
  reporter_id uuid not null references public.profiles(id),
  target_id uuid not null references public.profiles(id),
  message_id bigint,
  excerpt text,
  reason text not null,
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create table public.mod_log (
  id bigint generated always as identity primary key,
  actor_id uuid, actor_rank text, actor_name text,
  target_id uuid, target_name text,
  action text not null, seconds int, reason text, detail text,
  created_at timestamptz not null default now()
);
create index mod_log_target_idx on public.mod_log (target_id, created_at desc);

create table public.notices (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id),
  kind text not null, body text not null,
  seen boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- HELPER FUNCTIONS
-- ---------------------------------------------------------------------
create or replace function public.lvl(r text) returns int language sql immutable as
$$ select case r when 'owner' then 4 when 'creator' then 3 when 'admin' then 2 else 1 end $$;

-- Anti look-alike key: i/1/l -> l, o/0 -> o, 3 -> e, 4 -> a, 5 -> s, 7 -> t, rn -> m, vv -> w, no underscores
create or replace function public.norm_name(s text) returns text language sql immutable as
$$ select replace(replace(replace(translate(lower(s),'013457i','oleastl'),'_',''),'rn','m'),'vv','w') $$;

-- Effective rank: handles expiry and staff suspension on every read
create or replace function public.eff_rank(p public.profiles) returns text language sql stable as
$$ select case
     when p.rank = 'owner' then 'owner'
     when p.staff_suspended_until is not null and p.staff_suspended_until > now() then 'normal'
     when p.rank_expires_at is not null and p.rank_expires_at <= now() then coalesce(p.prev_rank,'normal')
     else p.rank end $$;

create or replace function public.is_banned(p public.profiles) returns boolean language sql stable as
$$ select coalesce(p.ban_type = 'perm' or (p.ban_type = 'temp' and p.ban_until > now()), false) $$;

create or replace function public.my_id() returns uuid language sql stable security definer set search_path = public as
$$ select id from profiles where auth_id = auth.uid() $$;

create or replace function public.my_level() returns int language sql stable security definer set search_path = public as
$$ select case when is_banned(p) then 0 else lvl(eff_rank(p)) end from profiles p where p.auth_id = auth.uid() $$;

create or replace function public.can_read_room(rid text) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from profiles p, rooms r
                  where p.auth_id = auth.uid() and r.id = rid and not is_banned(p) and lvl(eff_rank(p)) >= r.min_level) $$;

-- Internal helpers (not callable from the client)
create or replace function public._actor() returns public.profiles language plpgsql security definer set search_path = public as $$
declare a profiles;
begin
  select * into a from profiles where auth_id = auth.uid();
  if a.id is null then raise exception 'Join NiamChat first'; end if;
  if is_banned(a) then raise exception 'You are banned'; end if;
  return a;
end $$;

create or replace function public._owner() returns public.profiles language plpgsql security definer set search_path = public as $$
declare a profiles;
begin
  a := _actor();
  if a.rank <> 'owner' then raise exception 'Owner only'; end if;
  return a;
end $$;

create or replace function public._log(a public.profiles, t public.profiles, act text, secs int, rsn text, det text default null)
returns void language sql security definer set search_path = public as $$
  insert into mod_log(actor_id,actor_rank,actor_name,target_id,target_name,action,seconds,reason,detail)
  values (a.id, eff_rank(a), case when a.rank='owner' then 'Niam' else a.username end, t.id, t.username, act, secs, rsn, det) $$;

create or replace function public._can_mod(a public.profiles, t public.profiles) returns void language plpgsql as $$
begin
  if t.id is null then raise exception 'User not found'; end if;
  if lvl(eff_rank(a)) < 2 or lvl(eff_rank(a)) <= lvl(eff_rank(t)) then
    raise exception 'You cannot moderate this user';   -- staff can never moderate equal or higher ranks
  end if;
end $$;

create or replace function public._check_name(p_name text, p_self uuid) returns text language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if p_name !~ '^[A-Za-z0-9_]{3,20}$' then raise exception 'Usernames are 3-20 letters, numbers or underscores'; end if;
  k := norm_name(p_name);
  if k ~ '(nlam|doneman|owner|admin|creator|moderator|staff|system)' then
    raise exception 'That username is reserved';
  end if;
  if exists (select 1 from profiles where username_key = k and (p_self is null or id <> p_self)) then
    raise exception 'That username is taken (or too similar to an existing one)';
  end if;
  return k;
end $$;

-- Expiry sweep (mutes, temp bans, temp ranks, suspensions, polls). Called by cron AND on every get_me().
create or replace function public.expire_state(p_id uuid default null) returns void language plpgsql security definer set search_path = public as $$
begin
  with x as (
    update profiles set rank = coalesce(prev_rank,'normal'), prev_rank = null, rank_expires_at = null
    where rank <> 'owner' and rank_expires_at <= now() and (p_id is null or id = p_id)
    returning id, username, rank)
  insert into mod_log(actor_rank,actor_name,target_id,target_name,action,detail)
  select 'system','System',id,username,'rank_expire','Temporary rank expired; now '||rank from x;
  update profiles set mute_until=null, mute_by=null, mute_by_level=null, mute_reason=null
    where mute_until <= now() and (p_id is null or id = p_id);
  update profiles set ban_type=null, ban_until=null, ban_reason=null
    where ban_type='temp' and ban_until <= now() and (p_id is null or id = p_id);
  update profiles set staff_suspended_until=null
    where staff_suspended_until <= now() and (p_id is null or id = p_id);
  if p_id is null then update polls set closed = true where not closed and ends_at <= now(); end if;
end $$;

revoke execute on function public._actor(), public._owner(),
  public._log(public.profiles, public.profiles, text, int, text, text),
  public._can_mod(public.profiles, public.profiles),
  public._check_name(text, uuid), public.expire_state(uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- TRIGGERS: the Owner rank can only be set through join_chat()
-- ---------------------------------------------------------------------
create or replace function public.guard_profiles() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.rank = 'owner' then raise exception 'The owner account cannot be deleted'; end if;
    return old;
  end if;
  if new.rank = 'owner' and (tg_op = 'INSERT' or old.rank <> 'owner')
     and coalesce(current_setting('niam.allow_owner', true), '') <> 'on' then
    raise exception 'The Owner rank cannot be assigned';
  end if;
  if tg_op = 'UPDATE' and old.rank = 'owner' and new.rank <> 'owner' then
    raise exception 'The Owner cannot be demoted';
  end if;
  return new;
end $$;
create trigger trg_guard_profiles before insert or update or delete on public.profiles
  for each row execute function public.guard_profiles();

-- ---------------------------------------------------------------------
-- VIEW: safe public profile data (no punishments, no auth ids)
-- ---------------------------------------------------------------------
create or replace view public.public_profiles as
  select p.id,
         case when p.rank = 'owner' then 'Niam' else p.username end as username,
         eff_rank(p) as rank,
         p.created_at, p.last_seen, p.message_count,
         (p.last_seen > now() - interval '90 seconds') as online
  from public.profiles p;
revoke all on public.public_profiles from anon;
grant select on public.public_profiles to authenticated;

-- ---------------------------------------------------------------------
-- ROW LEVEL SECURITY (clients can only READ; every write goes through RPCs)
-- ---------------------------------------------------------------------
alter table public.profiles         enable row level security;
alter table public.app_secrets      enable row level security;
alter table public.settings         enable row level security;
alter table public.rooms            enable row level security;
alter table public.messages         enable row level security;
alter table public.deleted_messages enable row level security;
alter table public.polls            enable row level security;
alter table public.poll_votes       enable row level security;
alter table public.contact_messages enable row level security;
alter table public.reports          enable row level security;
alter table public.mod_log          enable row level security;
alter table public.notices          enable row level security;

create policy profiles_read  on public.profiles for select to authenticated using (auth_id = auth.uid() or my_level() = 4);
create policy rooms_read     on public.rooms for select to authenticated using (true);
create policy messages_read  on public.messages for select to authenticated using (can_read_room(room_id));
create policy polls_read     on public.polls for select to authenticated using (can_read_room(room_id));
create policy votes_read     on public.poll_votes for select to authenticated
  using (exists (select 1 from polls where polls.id = poll_id and can_read_room(polls.room_id)));
create policy contact_read   on public.contact_messages for select to authenticated using (thread_user = my_id() or my_level() = 4);
create policy reports_read   on public.reports for select to authenticated using (my_level() >= 2);
create policy modlog_read    on public.mod_log for select to authenticated using (my_level() = 4);
create policy deleted_read   on public.deleted_messages for select to authenticated using (my_level() = 4);
create policy settings_read  on public.settings for select to authenticated using (my_level() = 4);
create policy notices_read   on public.notices for select to authenticated using (user_id = my_id());
create policy notices_seen   on public.notices for update to authenticated using (user_id = my_id()) with check (user_id = my_id());
revoke update on public.notices from authenticated;
grant update (seen) on public.notices to authenticated;

-- ---------------------------------------------------------------------
-- RPC: JOIN / ACCOUNT
-- ---------------------------------------------------------------------
create or replace function public.get_me() returns jsonb language plpgsql security definer set search_path = public as $$
declare v profiles;
begin
  select * into v from profiles where auth_id = auth.uid();
  if v.id is null then return null; end if;
  perform expire_state(v.id);
  update profiles set last_seen = now() where id = v.id returning * into v;
  return (to_jsonb(v) - 'auth_id') || jsonb_build_object(
    'eff_rank', eff_rank(v), 'banned', is_banned(v), 'muted', coalesce(v.mute_until > now(), false));
end $$;

create or replace function public.join_chat(p_username text, p_passphrase text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_name text := trim(coalesce(p_username,'')); v_hash text; v_cur profiles; v_owner profiles; v_key text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into v_cur from profiles where auth_id = auth.uid();

  if lower(v_name) = 'doneman123' then
    -- OWNER CLAIM: requires the secret passphrase (bcrypt hash stored in app_secrets)
    if v_cur.id is not null and v_cur.rank <> 'owner' then raise exception 'Sign out of your current account first'; end if;
    select value into v_hash from app_secrets where key = 'owner_hash';
    if v_hash is null then raise exception 'Owner passphrase is not configured on the server (see README step 4)'; end if;
    if p_passphrase is null or extensions.crypt(p_passphrase, v_hash) <> v_hash then
      perform pg_sleep(1.5);   -- slow down guessing
      raise exception 'Incorrect owner passphrase';
    end if;
    perform set_config('niam.allow_owner', 'on', true);
    select * into v_owner from profiles where rank = 'owner';
    if v_owner.id is not null then
      update profiles set auth_id = auth.uid() where id = v_owner.id;     -- re-bind owner to this device
    else
      insert into profiles(auth_id, username, username_key, rank) values (auth.uid(), 'Niam', '__owner__', 'owner');
    end if;
    return get_me();
  end if;

  if v_cur.id is not null then return get_me(); end if;
  v_key := _check_name(v_name, null);
  insert into profiles(auth_id, username, username_key) values (auth.uid(), v_name, v_key);
  return get_me();
end $$;

create or replace function public.rename_me(p_new text) returns jsonb language plpgsql security definer set search_path = public as $$
declare a profiles; k text;
begin
  a := _actor();
  if a.rank = 'owner' then raise exception 'The owner name is fixed'; end if;
  k := _check_name(trim(p_new), a.id);
  update profiles set username = trim(p_new), username_key = k where id = a.id;
  return get_me();
end $$;

create or replace function public.set_theme(p_theme text) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_theme not in ('midnight','sakura','ocean','amoled','crimson','arctic') then raise exception 'Unknown theme'; end if;
  update profiles set theme = p_theme where auth_id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- RPC: MESSAGING
-- ---------------------------------------------------------------------
create or replace function public.send_message(p_room text, p_content text, p_reply bigint default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v profiles; r rooms; c text := trim(coalesce(p_content,'')); w text; new_id bigint;
begin
  v := _actor();
  select * into r from rooms where id = p_room;
  if r.id is null or lvl(eff_rank(v)) < r.min_level then raise exception 'You cannot access this room'; end if;
  if c = '' then raise exception 'Message is empty'; end if;
  if length(c) > 4000 then raise exception 'Message is too long'; end if;           -- sanity cap only
  if v.mute_until is not null and v.mute_until > now() then raise exception 'You are muted until %', to_char(v.mute_until,'HH24:MI:SS'); end if;
  if r.locked and v.rank <> 'owner' then raise exception 'This room is locked'; end if;
  if v.rank <> 'owner' then
    if r.slow_seconds > 0 and exists (select 1 from messages where room_id = p_room and sender_id = v.id and kind='text'
         and created_at > now() - make_interval(secs => r.slow_seconds)) then
      raise exception 'Slow mode: wait % seconds between messages', r.slow_seconds;
    end if;
    foreach w in array r.blocked_words loop
      if trim(w) <> '' and position(lower(trim(w)) in lower(c)) > 0 then raise exception 'Your message contains a blocked word'; end if;
    end loop;
  end if;
  insert into messages(room_id, sender_id, content, reply_to) values (p_room, v.id, c, p_reply) returning id into new_id;
  update profiles set message_count = message_count + 1 where id = v.id;
  return new_id;
end $$;

create or replace function public.contact_send(p_thread uuid, p_content text) returns void language plpgsql security definer set search_path = public as $$
declare v profiles; c text := trim(coalesce(p_content,''));
begin
  select * into v from profiles where auth_id = auth.uid();       -- banned users may still appeal
  if v.id is null then raise exception 'Join NiamChat first'; end if;
  if c = '' or length(c) > 4000 then raise exception 'Invalid message'; end if;
  if v.rank <> 'owner' and v.id <> p_thread then raise exception 'Not your conversation'; end if;
  if not exists (select 1 from profiles where id = p_thread) then raise exception 'User not found'; end if;
  insert into contact_messages(thread_user, sender_id, content) values (p_thread, v.id, c);
end $$;

create or replace function public.contact_threads() returns table(uid uuid, uname text, last_at timestamptz, last_text text)
language plpgsql security definer set search_path = public as $$
begin
  perform _owner();
  return query
    select p.id, p.username, c.created_at, c.content
    from (select distinct on (thread_user) thread_user, created_at, content from contact_messages order by thread_user, created_at desc) c
    join profiles p on p.id = c.thread_user order by c.created_at desc;
end $$;

create or replace function public.report_user(p_target uuid, p_message bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a profiles; ex text;
begin
  a := _actor();
  if trim(coalesce(p_reason,'')) = '' then raise exception 'A reason is required'; end if;
  if p_target = a.id then raise exception 'You cannot report yourself'; end if;
  if p_message is not null then select left(content,200) into ex from messages where id = p_message and can_read_room(room_id); end if;
  insert into reports(reporter_id, target_id, message_id, excerpt, reason) values (a.id, p_target, p_message, ex, left(trim(p_reason),500));
end $$;

create or replace function public.resolve_report(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
begin
  if lvl(eff_rank(_actor())) < 2 then raise exception 'Staff only'; end if;
  update reports set status = 'resolved' where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- RPC: POLLS (Owner, Creator, Admin may create)
-- ---------------------------------------------------------------------
create or replace function public.create_poll(p_room text, p_question text, p_options text[], p_minutes int default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare a profiles; r rooms; pid bigint;
begin
  a := _actor();
  if lvl(eff_rank(a)) < 2 then raise exception 'Staff only'; end if;
  select * into r from rooms where id = p_room;
  if r.id is null or lvl(eff_rank(a)) < r.min_level then raise exception 'No access to that room'; end if;
  if trim(coalesce(p_question,'')) = '' or coalesce(array_length(p_options,1),0) not between 2 and 6 then
    raise exception 'A poll needs a question and 2-6 options'; end if;
  insert into polls(room_id, creator_id, question, options, ends_at)
    values (p_room, a.id, left(trim(p_question),300), to_jsonb(p_options), case when p_minutes > 0 then now() + make_interval(mins => p_minutes) end)
    returning id into pid;
  insert into messages(room_id, sender_id, kind, content, poll_id) values (p_room, a.id, 'poll', left(trim(p_question),300), pid);
  return pid;
end $$;

create or replace function public.vote_poll(p_poll bigint, p_option int) returns void language plpgsql security definer set search_path = public as $$
declare a profiles; p polls;
begin
  a := _actor();
  select * into p from polls where id = p_poll;
  if p.id is null or not can_read_room(p.room_id) then raise exception 'Poll not found'; end if;
  if p.closed or (p.ends_at is not null and p.ends_at <= now()) then raise exception 'This poll has ended'; end if;
  if p_option < 0 or p_option >= jsonb_array_length(p.options) then raise exception 'Invalid option'; end if;
  insert into poll_votes values (p_poll, a.id, p_option) on conflict (poll_id, user_id) do update set option_idx = excluded.option_idx;
end $$;

create or replace function public.end_poll(p_poll bigint) returns void language plpgsql security definer set search_path = public as $$
declare a profiles; p polls;
begin
  a := _actor();
  select * into p from polls where id = p_poll;
  if p.id is null then raise exception 'Poll not found'; end if;
  if a.rank <> 'owner' and p.creator_id <> a.id then raise exception 'You can only end your own polls'; end if;
  if lvl(eff_rank(a)) < 2 then raise exception 'Staff only'; end if;
  update polls set closed = true where id = p_poll;
end $$;

-- ---------------------------------------------------------------------
-- RPC: STAFF MODERATION (Owner / Creator / Admin)
-- ---------------------------------------------------------------------
create or replace function public.mod_mute(p_target uuid, p_seconds int, p_reason text default null) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare a profiles; t profiles; lim int; r text;
begin
  a := _actor();
  select * into t from profiles where id = p_target;
  perform _can_mod(a, t);
  if p_seconds is null or p_seconds <= 0 then raise exception 'Choose a mute duration'; end if;
  r := eff_rank(a);
  lim := case r when 'admin' then 300 when 'creator' then 43200 else null end;   -- owner: unlimited
  if lim is not null and p_seconds > lim then raise exception 'Your maximum mute is % seconds', lim; end if;
  if t.mute_until > now() and coalesce(t.mute_by_level,0) > lvl(r) then raise exception 'This user was muted by a higher rank'; end if;
  update profiles set mute_until = now() + make_interval(secs => p_seconds), mute_by = a.id, mute_by_level = lvl(r),
         mute_reason = nullif(trim(coalesce(p_reason,'')),'') where id = p_target;
  perform _log(a, t, 'mute', p_seconds, nullif(trim(coalesce(p_reason,'')),''));
  return now() + make_interval(secs => p_seconds);
end $$;

create or replace function public.mod_unmute(p_target uuid) returns void language plpgsql security definer set search_path = public as $$
declare a profiles; t profiles;
begin
  a := _actor();
  select * into t from profiles where id = p_target;
  if t.id is null then raise exception 'User not found'; end if;
  if lvl(eff_rank(a)) < 2 then raise exception 'Staff only'; end if;
  if a.rank <> 'owner' and t.mute_by is distinct from a.id then raise exception 'You can only remove mutes you issued'; end if;
  update profiles set mute_until=null, mute_by=null, mute_by_level=null, mute_reason=null where id = p_target;
  perform _log(a, t, 'unmute', null, null);
end $$;

create or replace function public.my_mutes() returns table(id uuid, username text, mute_until timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.username, p.mute_until from profiles p
  where p.mute_by = (select x.id from profiles x where x.auth_id = auth.uid()) and p.mute_until > now() $$;

create or replace function public.mod_delete_message(p_id bigint) returns void language plpgsql security definer set search_path = public as $$
declare a profiles; m messages; s profiles; r rooms;
begin
  a := _actor();
  select * into m from messages where id = p_id;
  if m.id is null then raise exception 'Message not found'; end if;
  select * into r from rooms where id = m.room_id;
  if lvl(eff_rank(a)) < r.min_level or lvl(eff_rank(a)) < 2 then raise exception 'No permission'; end if;
  if m.sender_id is null or m.sender_id = a.id then
    if a.rank <> 'owner' then raise exception 'You cannot delete this message'; end if;
  else
    select * into s from profiles where id = m.sender_id;
    perform _can_mod(a, s);
  end if;
  insert into deleted_messages(orig_id, room_id, sender_id, content, deleted_by) values (m.id, m.room_id, m.sender_id, m.content, a.id);
  delete from messages where id = p_id;
  perform _log(a, s, 'delete_message', null, null, left(m.content, 120));
end $$;

create or replace function public.mod_purge_user(p_target uuid, p_room text default null) returns int
language plpgsql security definer set search_path = public as $$
declare a profiles; t profiles; n int; v_lvl int;
begin
  a := _actor();
  select * into t from profiles where id = p_target;
  perform _can_mod(a, t);
  v_lvl := lvl(eff_rank(a));
  with d as (
    delete from messages m using rooms r
    where m.room_id = r.id and r.min_level <= v_lvl and m.sender_id = p_target and (p_room is null or m.room_id = p_room)
    returning m.*)
  insert into deleted_messages(orig_id, room_id, sender_id, content, deleted_by) select id, room_id, sender_id, content, a.id from d;
  get diagnostics n = row_count;
  perform _log(a, t, 'purge', null, null, n || ' messages' || coalesce(' in '||p_room,''));
  return n;
end $$;

-- ---------------------------------------------------------------------
-- RPC: OWNER ONLY
-- ---------------------------------------------------------------------
create or replace function public.owner_ban(p_target uuid, p_seconds int, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare a profiles; t profiles;
begin
  a := _owner();
  if trim(coalesce(p_reason,'')) = '' then raise exception 'A ban reason is required'; end if;
  select * into t from profiles where id = p_target;
  perform _can_mod(a, t);
  if p_seconds is null then
    update profiles set ban_type='perm', ban_until=null, ban_reason=trim(p_reason) where id = p_target;
  else
    if p_seconds <= 0 then raise exception 'Invalid duration'; end if;
    update profiles set ban_type='temp', ban_until = now() + make_interval(secs => p_seconds), ban_reason=trim(p_reason) where id = p_target;
  end if;
  perform _log(a, t, 'ban', p_seconds, trim(p_reason), case when p_seconds is null then 'permanent' else 'temporary' end);
end $$;

create or replace function public.owner_unban(p_target uuid) returns void language plpgsql security definer set search_path = public as $$
declare a profiles; t profiles;
begin
  a := _owner();
  select * into t from profiles where id = p_target;
  if t.id is null then raise exception 'User not found'; end if;
  update profiles set ban_type=null, ban_until=null, ban_reason=null where id = p_target;
  perform _log(a, t, 'unban', null, null);
end $$;

create or replace function public.owner_warn(p_target uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare a profiles; t profiles; n bigint; s jsonb; tier jsonb; secs int;
begin
  a := _owner();
  if trim(coalesce(p_reason,'')) = '' then raise exception 'A warning reason is required'; end if;
  select * into t from profiles where id = p_target;
  perform _can_mod(a, t);
  perform _log(a, t, 'warn', null, trim(p_reason));
  insert into notices(user_id, kind, body) values (t.id, 'warning', trim(p_reason));
  select count(*) into n from mod_log where target_id = t.id and action = 'warn';
  select value into s from settings where key = 'auto_punish';
  if s is not null and (s->>'enabled')::boolean then
    tier := s->'tiers'->(least(n,4)::text);
    if tier is not null then
      secs := (tier->>'s')::int;
      if tier->>'a' = 'mute' then
        update profiles set mute_until = now() + make_interval(secs => secs), mute_by = a.id, mute_by_level = 4,
               mute_reason = 'Automatic: '||n||' warnings' where id = t.id;
        perform _log(a, t, 'mute', secs, 'Automatic: '||n||' warnings', 'auto');
      elsif tier->>'a' = 'ban' then
        update profiles set ban_type='temp', ban_until = now() + make_interval(secs => secs), ban_reason = 'Automatic: '||n||' warnings' where id = t.id;
        perform _log(a, t, 'ban', secs, 'Automatic: '||n||' warnings', 'auto');
      end if;
    end if;
  end if;
end $$;

-- p_seconds null = permanent rank; otherwise temporary (previous rank restored on expiry)
create or replace function public.owner_set_rank(p_target uuid, p_rank text, p_seconds int default null) returns void
language plpgsql security definer set search_path = public as $$
declare a profiles; t profiles; base text;
begin
  a := _owner();
  if p_rank not in ('creator','admin','normal') then raise exception 'Invalid rank'; end if;
  select * into t from profiles where id = p_target;
  if t.id is null or t.rank = 'owner' then raise exception 'Cannot change this user'' rank'; end if;
  base := case when t.rank_expires_at is not null and t.rank_expires_at <= now() then coalesce(t.prev_rank,'normal') else t.rank end;
  if p_seconds is null or p_rank = 'normal' then
    update profiles set rank = p_rank, prev_rank = null, rank_expires_at = null where id = p_target;
  else
    update profiles set rank = p_rank, prev_rank = case when t.rank_expires_at > now() then t.prev_rank else base end,
           rank_expires_at = now() + make_interval(secs => p_seconds) where id = p_target;
  end if;
  insert into notices(user_id, kind, body) values (t.id, 'rank', 'Your rank is now '||p_rank||case when p_seconds is null then '' else ' (temporary)' end||'.');
  perform _log(a, t, 'rank_set', p_seconds, null, base||' -> '||p_rank);
end $$;

create or replace function public.owner_suspend_staff(p_target uuid, p_seconds int) returns void
language plpgsql security definer set search_path = public as $$
declare a profiles; t profiles;
begin
  a := _owner();
  select * into t from profiles where id = p_target;
  if t.id is null or t.rank = 'owner' then raise exception 'Cannot suspend this user'; end if;
  update profiles set staff_suspended_until = case when p_seconds > 0 then now() + make_interval(secs => p_seconds) end where id = p_target;
  perform _log(a, t, case when p_seconds > 0 then 'suspend' else 'unsuspend' end, nullif(p_seconds,0), null);
end $$;

create or replace function public.owner_announce(p_text text) returns void language plpgsql security definer set search_path = public as $$
declare a profiles;
begin
  a := _owner();
  if trim(coalesce(p_text,'')) = '' then raise exception 'Announcement is empty'; end if;
  insert into messages(room_id, sender_id, kind, content) values ('public', a.id, 'announcement', trim(p_text));
  perform _log(a, null, 'announce', null, null, left(trim(p_text),120));
end $$;

create or replace function public.owner_system(p_room text, p_text text) returns void language plpgsql security definer set search_path = public as $$
declare a profiles;
begin
  a := _owner();
  if trim(coalesce(p_text,'')) = '' then raise exception 'Message is empty'; end if;
  insert into messages(room_id, sender_id, kind, content) values (p_room, a.id, 'system', trim(p_text));
end $$;

create or replace function public.owner_pin(p_id bigint, p_pinned boolean) returns void language plpgsql security definer set search_path = public as $$
declare a profiles; rid text;
begin
  a := _owner();
  select room_id into rid from messages where id = p_id;
  if p_pinned then update messages set pinned = false where room_id = rid and pinned; end if;   -- one pin per room
  update messages set pinned = p_pinned where id = p_id;
  perform _log(a, null, case when p_pinned then 'pin' else 'unpin' end, null, null, 'message '||p_id);
end $$;

create or replace function public.owner_clear_room(p_room text) returns void language plpgsql security definer set search_path = public as $$
declare a profiles;
begin
  a := _owner();
  insert into deleted_messages(orig_id, room_id, sender_id, content, deleted_by)
    select id, room_id, sender_id, content, a.id from messages where room_id = p_room;
  delete from messages where room_id = p_room;
  perform _log(a, null, 'clear_room', null, null, p_room);
end $$;

create or replace function public.owner_lock_room(p_room text, p_locked boolean) returns void language plpgsql security definer set search_path = public as $$
declare a profiles;
begin
  a := _owner();
  update rooms set locked = p_locked where id = p_room;
  perform _log(a, null, 'lock_room', null, null, p_room||': '||case when p_locked then 'locked' else 'unlocked' end);
end $$;

create or replace function public.owner_update_room(p_room text, p_name text, p_desc text, p_slow int, p_welcome text, p_blocked text[])
returns void language plpgsql security definer set search_path = public as $$
declare a profiles;
begin
  a := _owner();
  if trim(coalesce(p_name,'')) = '' then raise exception 'Room name is required'; end if;
  update rooms set name = trim(p_name), description = coalesce(p_desc,''), slow_seconds = greatest(coalesce(p_slow,0),0),
         welcome = coalesce(p_welcome,''), blocked_words = coalesce(p_blocked,'{}') where id = p_room;
  perform _log(a, null, 'room_update', null, null, p_room);
end $$;

create or replace function public.owner_update_settings(p_value jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  perform _owner();
  update settings set value = p_value where key = 'auto_punish';
end $$;

-- ---------------------------------------------------------------------
-- REALTIME
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table
  public.messages, public.profiles, public.rooms, public.polls, public.poll_votes,
  public.contact_messages, public.reports, public.notices;

-- ---------------------------------------------------------------------
-- SCHEDULED EXPIRY (optional but recommended). Enable pg_cron first
-- (Dashboard → Database → Extensions → pg_cron), then run:
--
--   select cron.schedule('niamchat-expire', '* * * * *', $$ select public.expire_state() $$);
--
-- Expiry is ALSO enforced on every read (eff_rank / is_banned / mute checks) and in get_me(),
-- so nothing depends on cron being exact.
-- ---------------------------------------------------------------------
