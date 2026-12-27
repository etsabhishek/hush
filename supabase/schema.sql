-- Hush anonymous matchmaking. Run once in Supabase SQL Editor.
-- Enable Authentication > Sign In > Allow anonymous sign-ins first.
create extension if not exists pgcrypto;

create table if not exists public.hush_queue (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mode text not null check (mode in ('text','video')),
  gender text not null check (gender in ('male','female','other','unspecified')),
  looking_for text not null check (looking_for in ('any','male','female','other')),
  interests text[] not null default '{}',
  created_at timestamptz not null default now()
);
create table if not exists public.hush_matches (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('text','video')),
  status text not null default 'active' check (status in ('active','ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create table if not exists public.hush_match_participants (
  match_id uuid not null references public.hush_matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (match_id,user_id),
  unique (user_id)
);
create table if not exists public.hush_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id,blocked_id),
  check (blocker_id <> blocked_id)
);
create table if not exists public.hush_reports (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.hush_matches(id),
  reporter_id uuid not null references auth.users(id),
  reported_id uuid not null references auth.users(id),
  reason text not null,
  created_at timestamptz not null default now()
);
create index if not exists hush_queue_pool_idx on public.hush_queue(mode,created_at);
alter table public.hush_queue enable row level security;
alter table public.hush_matches enable row level security;
alter table public.hush_match_participants enable row level security;
alter table public.hush_blocks enable row level security;
alter table public.hush_reports enable row level security;
revoke all on public.hush_queue,public.hush_matches,public.hush_match_participants,public.hush_blocks,public.hush_reports from anon,authenticated;

create or replace function public.match_hush_user(p_mode text,p_gender text,p_looking_for text,p_interests text[] default '{}')
returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare v_user uuid:=auth.uid(); v_candidate uuid; v_match uuid;
begin
 if v_user is null then raise exception 'Anonymous guest session required'; end if;
 if p_mode not in ('text','video') or p_gender not in ('male','female','other','unspecified') or p_looking_for not in ('any','male','female','other') then raise exception 'Invalid matching preferences'; end if;
 delete from public.hush_queue where created_at < now()-interval '3 minutes';
 select m.id,p.user_id into v_match,v_candidate from public.hush_matches m
 join public.hush_match_participants mine on mine.match_id=m.id and mine.user_id=v_user
 join public.hush_match_participants p on p.match_id=m.id and p.user_id<>v_user
 where m.status='active' limit 1;
 if v_match is not null then return jsonb_build_object('status','matched','match_id',v_match,'partner_id',v_candidate); end if;
 insert into public.hush_queue(user_id,mode,gender,looking_for,interests)
 values(v_user,p_mode,p_gender,p_looking_for,coalesce(p_interests,'{}'))
 on conflict(user_id) do update set mode=excluded.mode,gender=excluded.gender,looking_for=excluded.looking_for,interests=excluded.interests;
 perform 1 from public.hush_queue where user_id=v_user for update;
 select q.user_id into v_candidate from public.hush_queue q
 where q.user_id<>v_user and q.mode=p_mode
 and (q.looking_for='any' or q.looking_for=p_gender)
 and (p_looking_for='any' or p_looking_for=q.gender)
 and not exists(select 1 from public.hush_match_participants mp join public.hush_matches m on m.id=mp.match_id where mp.user_id=q.user_id and m.status='active')
 and not exists(select 1 from public.hush_blocks b where (b.blocker_id=v_user and b.blocked_id=q.user_id) or (b.blocker_id=q.user_id and b.blocked_id=v_user))
 order by q.created_at asc for update skip locked limit 1;
 if v_candidate is null then return jsonb_build_object('status','waiting'); end if;
 delete from public.hush_queue where user_id in(v_user,v_candidate);
 insert into public.hush_matches(mode) values(p_mode) returning id into v_match;
 insert into public.hush_match_participants(match_id,user_id) values(v_match,v_user),(v_match,v_candidate);
 return jsonb_build_object('status','matched','match_id',v_match,'partner_id',v_candidate);
end; $$;

create or replace function public.leave_hush_queue() returns void language plpgsql security definer set search_path=public,auth as $$
begin if auth.uid() is not null then delete from public.hush_queue where user_id=auth.uid(); end if; end; $$;

create or replace function public.leave_hush_match() returns void language plpgsql security definer set search_path=public,auth as $
declare v_user uuid:=auth.uid(); v_match uuid;
begin
 if v_user is null then return; end if;
 delete from public.hush_queue where user_id=v_user;
 select m.id into v_match from public.hush_matches m
 join public.hush_match_participants p on p.match_id=m.id
 where p.user_id=v_user and m.status='active' limit 1;
 if v_match is not null then
   update public.hush_matches set status='ended',ended_at=now() where id=v_match;
   delete from public.hush_match_participants where match_id=v_match;
 end if;
end; $;

create or replace function public.block_hush_user(p_user_id uuid) returns void language plpgsql security definer set search_path=public,auth as $$
begin
 if auth.uid() is null or p_user_id=auth.uid() then raise exception 'Invalid block request'; end if;
 insert into public.hush_blocks(blocker_id,blocked_id) values(auth.uid(),p_user_id) on conflict do nothing;
end; $$;

create or replace function public.report_hush_user(p_match_id uuid,p_reason text) returns void language plpgsql security definer set search_path=public,auth as $$
declare v_partner uuid;
begin
 select user_id into v_partner from public.hush_match_participants where match_id=p_match_id and user_id<>auth.uid() limit 1;
 if auth.uid() is null or v_partner is null then raise exception 'Active conversation not found'; end if;
 insert into public.hush_reports(match_id,reporter_id,reported_id,reason) values(p_match_id,auth.uid(),v_partner,left(coalesce(p_reason,'Report'),500));
end; $$;

grant execute on function public.match_hush_user(text,text,text,text[]) to authenticated;
grant execute on function public.leave_hush_queue() to authenticated;
grant execute on function public.leave_hush_match() to authenticated;
grant execute on function public.block_hush_user(uuid) to authenticated;
grant execute on function public.report_hush_user(uuid,text) to authenticated;

create policy "Hush participants read room broadcasts" on realtime.messages for select to authenticated using (
 exists(select 1 from public.hush_match_participants p join public.hush_matches m on m.id=p.match_id
 where p.user_id=auth.uid() and m.status='active' and realtime.topic()='room:'||m.id::text)
);
create policy "Hush participants send room broadcasts" on realtime.messages for insert to authenticated with check (
 exists(select 1 from public.hush_match_participants p join public.hush_matches m on m.id=p.match_id
 where p.user_id=auth.uid() and m.status='active' and realtime.topic()='room:'||m.id::text)
);
