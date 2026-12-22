-- =====================================================================
-- NiamChat add-on: push notifications (works when the app/tab is closed)
-- Run ONCE in the SQL Editor after schema.sql. Safe to re-run.
-- Only ADDS things; nothing existing is changed.
-- =====================================================================

create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  mode text not null default 'all' check (mode in ('all','important','off')),
  created_at timestamptz not null default now()
);
create index if not exists push_sub_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;   -- no policies: browsers can never read subscriptions

-- ---------- RPC: the browser registers / changes / removes its own subscription ----------
create or replace function public.save_push(p_endpoint text, p_p256dh text, p_auth text, p_mode text default 'all')
returns void language plpgsql security definer set search_path = public as $$
declare v profiles;
begin
  select * into v from profiles where auth_id = auth.uid();
  if v.id is null then raise exception 'Join NiamChat first'; end if;
  if p_mode not in ('all','important','off') then raise exception 'Bad mode'; end if;
  insert into push_subscriptions(user_id, endpoint, p256dh, auth, mode) values (v.id, p_endpoint, p_p256dh, p_auth, p_mode)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, mode = excluded.mode;
end $$;

create or replace function public.set_push_mode(p_endpoint text, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_mode not in ('all','important','off') then raise exception 'Bad mode'; end if;
  update push_subscriptions set mode = p_mode where endpoint = p_endpoint and user_id = my_id();
end $$;

create or replace function public.remove_push(p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from push_subscriptions where endpoint = p_endpoint and user_id = my_id();
end $$;

-- ---------- who gets notified, and what it says (called ONLY by the Edge Function) ----------
create or replace function public.push_plan(p_table text, p_id bigint)
returns table (r_endpoint text, r_p256dh text, r_auth text, r_title text, r_body text, r_tag text, r_url text)
language plpgsql security definer set search_path = public as $$
declare m messages; rm rooms; s profiles; c contact_messages; n notices; v_title text; v_body text; v_tag text; v_name text;
begin
  if p_table = 'messages' then
    select * into m from messages where id = p_id;
    if m.id is null then return; end if;
    select * into rm from rooms where id = m.room_id;
    select * into s from profiles where id = m.sender_id;
    v_name := case when s.rank = 'owner' then 'Niam | Owner' else coalesce(s.username, 'NiamChat') end;
    v_title := case m.kind when 'announcement' then '📢 Announcement from Niam'
                           when 'poll'         then '📊 New poll in ' || rm.name
                           when 'system'       then '⚙️ ' || rm.name
                           else v_name || ' · ' || rm.name end;
    v_body := left(m.content, 140); v_tag := 'room-' || m.room_id;
    return query
      select sub.endpoint, sub.p256dh, sub.auth, v_title, v_body, v_tag, './'::text
      from push_subscriptions sub join profiles p on p.id = sub.user_id
      where sub.mode <> 'off' and not is_banned(p) and lvl(eff_rank(p)) >= rm.min_level
        and p.id is distinct from m.sender_id
        and (sub.mode = 'all' or m.kind = 'announcement'
             or position('@' || lower(p.username) in lower(m.content)) > 0);

  elsif p_table = 'contact_messages' then
    select * into c from contact_messages where id = p_id;
    if c.id is null then return; end if;
    select * into s from profiles where id = c.sender_id;
    if s.rank = 'owner' then
      v_title := '📨 Niam replied to you';
      return query select sub.endpoint, sub.p256dh, sub.auth, v_title, left(c.content,140), 'contact'::text, './'::text
        from push_subscriptions sub where sub.user_id = c.thread_user and sub.mode <> 'off';
    else
      v_title := '📨 New message from ' || s.username;
      return query select sub.endpoint, sub.p256dh, sub.auth, v_title, left(c.content,140), 'contact'::text, './'::text
        from push_subscriptions sub join profiles p on p.id = sub.user_id where p.rank = 'owner' and sub.mode <> 'off';
    end if;

  elsif p_table = 'notices' then
    select * into n from notices where id = p_id;
    if n.id is null then return; end if;
    v_title := case n.kind when 'warning' then '⚠️ Official warning' when 'ban' then '🚨 NiamChat' else '💠 NiamChat' end;
    return query select sub.endpoint, sub.p256dh, sub.auth, v_title, left(n.body,140), 'notice'::text, './'::text
      from push_subscriptions sub where sub.user_id = n.user_id and sub.mode <> 'off';
  end if;
end $$;

revoke execute on function public.push_plan(text, bigint) from public, anon, authenticated;
grant  execute on function public.push_plan(text, bigint) to service_role;

-- ---------- notices for mutes and bans (so people get a notification when it happens) ----------
create or replace function public.notice_on_punish() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.mute_until is not null and new.mute_until > now() and new.mute_until is distinct from old.mute_until then
    insert into notices(user_id, kind, body)
    values (new.id, 'mute', 'You were muted until ' || to_char(new.mute_until at time zone 'UTC', 'HH24:MI') || ' UTC'
                            || coalesce(' — ' || new.mute_reason, '') || '. You can still read the chat.');
  end if;
  if new.ban_type is not null and (new.ban_type is distinct from old.ban_type or new.ban_until is distinct from old.ban_until) then
    insert into notices(user_id, kind, body, seen)
    values (new.id, 'ban', 'You have been banned from NiamChat. Reason: ' || coalesce(new.ban_reason, 'none given'), true);
  end if;
  return new;
end $$;

drop trigger if exists trg_notice_punish on public.profiles;
create trigger trg_notice_punish after update on public.profiles
  for each row execute function public.notice_on_punish();
