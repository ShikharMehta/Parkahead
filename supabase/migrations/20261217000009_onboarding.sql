-- ParkAhead: production onboarding.
-- Run these from the Supabase SQL editor (or as a ParkAhead admin) to add real
-- sites, invite their staff and create gate scanner keys. Secrets are generated
-- here and shown once; only hashes are kept where possible.

-- Every new sign-up gets a profile, and pending invites are applied.
create table public.site_invites (
  site_id     uuid not null references public.sites(id) on delete cascade,
  email       text not null check (email = lower(email)),
  role        text not null check (role in ('owner','manager','viewer')),
  created_at  timestamptz not null default now(),
  primary key (site_id, email)
);
alter table public.site_invites enable row level security;  -- no policies: admin functions only

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  if new.email is not null then
    insert into public.site_members (site_id, user_id, role)
    select i.site_id, new.id, i.role from public.site_invites i where i.email = lower(new.email)
    on conflict (site_id, user_id) do update set role = excluded.role;
    update public.profiles set role = 'operator'
    where id = new.id and role = 'driver' and exists (select 1 from public.site_invites where email = lower(new.email));
    delete from public.site_invites where email = lower(new.email);
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Allowed: a signed-in ParkAhead admin, the SQL editor, or the service role.
-- Checks the role the request runs as (API calls run as anon/authenticated), not the connection's user.
create or replace function public.assert_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if public.is_platform_admin() then return; end if;
  if coalesce(current_setting('role', true), 'none') in ('none', 'postgres', 'supabase_admin', 'service_role') then return; end if;
  raise exception 'FORBIDDEN';
end $$;

create or replace function public.random_secret(p_bytes int default 24)
returns text language sql volatile as $$
  select string_agg(replace(gen_random_uuid()::text, '-', ''), '') from generate_series(1, greatest(1, ceil(p_bytes / 16.0)::int))
$$;

-- Make someone a ParkAhead admin (they must have signed in once).
create or replace function public.admin_make_platform_admin(p_email text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  perform public.assert_admin();
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then raise exception 'USER_NOT_FOUND: sign in once to the dashboard first'; end if;
  insert into public.profiles (id, role) values (v_id, 'admin') on conflict (id) do update set role = 'admin';
  return v_id;
end $$;

-- Create a site with its levels, zones, default settings and one all-day price.
-- p_site: {"name","slug","city","address","latitude","longitude","timezone"?,
--          "levels":[{"name":"P1","zones":[{"code":"P1-A","slots":84,"app_zone":true}, ...]}],
--          "tariff":{"name":"...","mode":"flat_window","config":{...}}}
-- Returns the site id and its webhook secret (give this to the mall's parking-system vendor).
create or replace function public.admin_create_site(p_site jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_site uuid;
  v_level uuid;
  v_lvl jsonb;
  v_zone jsonb;
  v_ord int := 0;
  v_secret text := public.random_secret(32);
begin
  perform public.assert_admin();
  if coalesce(trim(p_site->>'name'), '') = '' or coalesce(trim(p_site->>'slug'), '') = '' then
    raise exception 'INVALID_SITE: name and slug are required';
  end if;
  if jsonb_typeof(p_site->'levels') <> 'array' or jsonb_array_length(p_site->'levels') = 0 then
    raise exception 'INVALID_SITE: add at least one level with zones';
  end if;

  insert into public.sites (name, slug, city, address, latitude, longitude, timezone)
  values (trim(p_site->>'name'), lower(trim(p_site->>'slug')), p_site->>'city', p_site->>'address',
          (p_site->>'latitude')::numeric, (p_site->>'longitude')::numeric, coalesce(p_site->>'timezone', 'Asia/Kolkata'))
  returning id into v_site;

  insert into public.site_settings (site_id) values (v_site);

  for v_lvl in select * from jsonb_array_elements(p_site->'levels') loop
    v_ord := v_ord + 1;
    insert into public.levels (site_id, name, ordinal) values (v_site, v_lvl->>'name', v_ord) returning id into v_level;
    for v_zone in select * from jsonb_array_elements(coalesce(v_lvl->'zones', '[]'::jsonb)) loop
      insert into public.zones (site_id, level_id, code, total_slots, is_app_zone, zone_type)
      values (v_site, v_level, v_zone->>'code', (v_zone->>'slots')::int,
              coalesce((v_zone->>'app_zone')::boolean, false), coalesce(v_zone->>'type', 'standard'));
    end loop;
  end loop;

  if p_site ? 'tariff' then
    perform public.validate_tariff(p_site->'tariff'->>'mode', p_site->'tariff'->'config');
    insert into public.tariffs (site_id, name, mode, config)
    values (v_site, coalesce(p_site->'tariff'->>'name', 'Standard'), p_site->'tariff'->>'mode', p_site->'tariff'->'config');
  else
    raise exception 'INVALID_SITE: an all-day tariff is required';
  end if;

  insert into public.site_integrations (site_id, adapter, webhook_secret) values (v_site, 'mock', v_secret);
  return jsonb_build_object('site_id', v_site, 'webhook_secret', v_secret);
exception
  when unique_violation then raise exception 'INVALID_SITE: slug or zone code already used';
end $$;

-- Give someone access to a site's dashboard. Works before or after their first sign-in.
create or replace function public.admin_add_member(p_site_id uuid, p_email text, p_role text default 'manager')
returns text language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(p_email));
  v_id uuid;
begin
  perform public.assert_admin();
  if p_role not in ('owner','manager','viewer') then raise exception 'INVALID_ROLE'; end if;
  if not exists (select 1 from public.sites where id = p_site_id) then raise exception 'SITE_NOT_FOUND'; end if;
  select id into v_id from auth.users where lower(email) = v_email;
  if v_id is null then
    insert into public.site_invites (site_id, email, role) values (p_site_id, v_email, p_role)
    on conflict (site_id, email) do update set role = excluded.role;
    return 'invited';
  end if;
  insert into public.profiles (id, role) values (v_id, 'operator')
  on conflict (id) do update set role = case when profiles.role = 'driver' then 'operator' else profiles.role end;
  insert into public.site_members (site_id, user_id, role) values (p_site_id, v_id, p_role)
  on conflict (site_id, user_id) do update set role = excluded.role;
  return 'added';
end $$;

-- A QR scanner for a gate. Returns its device key once; only the hash is stored.
create or replace function public.admin_create_qr_gate(p_site_id uuid, p_code text, p_direction text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_key text := 'gk_' || public.random_secret(32);
begin
  perform public.assert_admin();
  insert into public.gates (site_id, code, direction, kind, device_key_hash)
  values (p_site_id, upper(trim(p_code)), p_direction, 'qr', encode(sha256(convert_to(v_key, 'UTF8')), 'hex'));
  return v_key;
end $$;

-- New webhook secret for a site's parking system (e.g. if it leaked). Shown once.
create or replace function public.admin_rotate_webhook_secret(p_site_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_secret text := public.random_secret(32);
begin
  perform public.assert_admin();
  update public.site_integrations set webhook_secret = v_secret, updated_at = now() where site_id = p_site_id;
  if not found then raise exception 'SITE_NOT_FOUND'; end if;
  return v_secret;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'admin_make_platform_admin(text)', 'admin_create_site(jsonb)', 'admin_add_member(uuid, text, text)',
    'admin_create_qr_gate(uuid, text, text)', 'admin_rotate_webhook_secret(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
