-- ParkAhead: operator dashboard.
-- Mall teams manage their own prices, zones and operating rules. ParkAhead's
-- commercial terms (booking fee, commission) can be changed only by a
-- ParkAhead admin (profiles.role = 'admin'). All writes go through these
-- functions, which validate them; direct table writes are closed.

drop policy if exists settings_manage on public.site_settings;
drop policy if exists zones_manage on public.zones;
drop policy if exists tariffs_manage on public.tariffs;
drop policy if exists levels_manage on public.levels;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create or replace function public.assert_site_access(p_site_id uuid, p_roles text[])
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'UNAUTHORIZED'; end if;
  if not (public.is_platform_admin() or public.is_site_member(p_site_id, p_roles)) then
    raise exception 'FORBIDDEN';
  end if;
end $$;

-- ---------------------------------------------------------------- reads

create or replace function public.ops_my_sites()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) from (
    select jsonb_build_object('id', s.id, 'name', s.name, 'city', s.city, 'timezone', s.timezone,
             'role', case when public.is_platform_admin() then 'admin' else m.role end) as x
    from public.sites s
    left join public.site_members m on m.site_id = s.id and m.user_id = auth.uid()
    where public.is_platform_admin() or m.user_id is not null
  ) t
$$;

-- KPIs for one day in the site's local time.
create or replace function public.ops_overview(p_site_id uuid, p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_tz text;
  v_day date;
  v_from timestamptz;
  v_to timestamptz;
  v_paid public.booking_status[] := array['reserved','active','completed','no_show']::public.booking_status[];
  v jsonb;
begin
  perform public.assert_site_access(p_site_id, array['owner','manager','viewer']);
  select timezone into v_tz from public.sites where id = p_site_id;
  v_day := coalesce(p_day, (now() at time zone v_tz)::date);
  v_from := v_day::timestamp at time zone v_tz;
  v_to := v_from + interval '1 day';

  select jsonb_build_object(
    'day', v_day,
    'bookings', count(*) filter (where b.status = any (v_paid)),
    'collected', coalesce(sum(b.total_payable) filter (where b.status = any (v_paid)), 0),
    'site_payout', coalesce(sum(b.site_payout) filter (where b.status = any (v_paid)), 0),
    'platform_revenue', coalesce(sum(b.platform_revenue) filter (where b.status = any (v_paid)), 0),
    'no_shows', count(*) filter (where b.status = 'no_show'),
    'by_status', coalesce((select jsonb_object_agg(status, n) from (
        select status::text as status, count(*) as n from public.bookings
        where site_id = p_site_id and created_at >= v_from and created_at < v_to group by status) s), '{}'::jsonb)
  ) into v
  from public.bookings b
  where b.site_id = p_site_id and b.created_at >= v_from and b.created_at < v_to;

  return v || jsonb_build_object(
    'overstay_billed', (select coalesce(sum(overstay_fee), 0) from public.bookings
                        where site_id = p_site_id and exited_at >= v_from and exited_at < v_to),
    'overstay_site', (select coalesce(sum(overstay_fee - overstay_commission), 0) from public.bookings
                      where site_id = p_site_id and exited_at >= v_from and exited_at < v_to),
    'parked_now', (select count(*) from public.bookings where site_id = p_site_id and status = 'active'),
    'reserved_now', (select count(*) from public.bookings where site_id = p_site_id and status = 'reserved'),
    'hourly', (select jsonb_agg(coalesce(c.n, 0) order by h.hr) from generate_series(0, 23) h(hr)
               left join (select extract(hour from start_at at time zone v_tz)::int as hr, count(*) as n
                          from public.bookings where site_id = p_site_id and status = any (v_paid)
                            and start_at >= v_from and start_at < v_to group by 1) c on c.hr = h.hr),
    'zones', (select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb) from public.zone_availability(p_site_id) a),
    'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.created_at desc, e.id desc), '[]'::jsonb) from (
                 select id, created_at, gate_code, direction, plate, source, decision
                 from public.gate_events where site_id = p_site_id order by created_at desc, id desc limit 12) e)
  );
end $$;

create or replace function public.ops_bookings(
  p_site_id uuid, p_status text default null, p_query text default null, p_day date default null, p_limit int default 100
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_tz text;
  v_from timestamptz;
begin
  perform public.assert_site_access(p_site_id, array['owner','manager','viewer']);
  select timezone into v_tz from public.sites where id = p_site_id;
  v_from := case when p_day is null then null else p_day::timestamp at time zone v_tz end;
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object(
      'id', b.id, 'vehicle_plate', b.vehicle_plate, 'status', b.status, 'zone', z.code,
      'start_at', b.start_at, 'planned_end_at', b.planned_end_at, 'entered_at', b.entered_at, 'exited_at', b.exited_at,
      'duration_minutes', b.duration_minutes, 'total_payable', b.total_payable, 'site_payout', b.site_payout,
      'platform_revenue', b.platform_revenue, 'overstay_fee', b.overstay_fee, 'created_at', b.created_at) as x
    from public.bookings b join public.zones z on z.id = b.zone_id
    where b.site_id = p_site_id
      and (p_status is null or b.status::text = p_status)
      and (p_query is null or b.vehicle_plate like '%' || public.normalize_plate(p_query) || '%')
      and (v_from is null or (b.created_at >= v_from and b.created_at < v_from + interval '1 day'))
    order by b.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500)) t), '[]'::jsonb);
end $$;

create or replace function public.ops_tariffs(p_site_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_site_access(p_site_id, array['owner','manager','viewer']);
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.is_active desc, t.priority desc, t.created_at)
                   from public.tariffs t where t.site_id = p_site_id), '[]'::jsonb);
end $$;

create or replace function public.ops_zones(p_site_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_site_access(p_site_id, array['owner','manager','viewer']);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', z.id, 'code', z.code, 'level', l.name, 'level_ordinal', l.ordinal, 'total_slots', z.total_slots,
      'is_app_zone', z.is_app_zone, 'zone_type', z.zone_type, 'is_active', z.is_active,
      'held', public.zone_held(z.id)) order by l.ordinal, z.code)
    from public.zones z join public.levels l on l.id = z.level_id where z.site_id = p_site_id), '[]'::jsonb);
end $$;

create or replace function public.ops_settings(p_site_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_site_access(p_site_id, array['owner','manager','viewer']);
  return (select to_jsonb(s) from public.site_settings s where s.site_id = p_site_id)
    || jsonb_build_object('can_edit_commercial', public.is_platform_admin(),
                          'can_edit', public.is_platform_admin() or public.is_site_member(p_site_id, array['owner','manager']));
end $$;

-- ---------------------------------------------------------------- writes

create or replace function public.validate_tariff(p_mode text, p_config jsonb)
returns void language plpgsql immutable as $$
declare
  v_slabs jsonb;
  v_n int;
  i int;
begin
  if jsonb_typeof(p_config) <> 'object' then raise exception 'INVALID_TARIFF: config must be an object'; end if;
  if coalesce((p_config->>'free_minutes')::numeric, 0) < 0 then raise exception 'INVALID_TARIFF: free minutes cannot be negative'; end if;
  if p_config ? 'multiplier' and (p_config->>'multiplier')::numeric <= 0 then raise exception 'INVALID_TARIFF: multiplier must be above 0'; end if;

  if p_mode = 'flat_window' then
    if (p_config->>'price') is null or (p_config->>'price')::numeric < 0 then raise exception 'INVALID_TARIFF: price required'; end if;
    if (p_config->>'window_minutes') is null or (p_config->>'window_minutes')::int <= 0 then
      raise exception 'INVALID_TARIFF: window length required';
    end if;
  elsif p_mode = 'hourly' then
    v_slabs := p_config->'slabs';
    if jsonb_typeof(v_slabs) <> 'array' or jsonb_array_length(v_slabs) = 0 then raise exception 'INVALID_TARIFF: add at least one rate'; end if;
    v_n := jsonb_array_length(v_slabs);
    if not (v_slabs->(v_n - 1) ? 'per_hour') or (v_slabs->(v_n - 1)->>'per_hour')::numeric < 0 then
      raise exception 'INVALID_TARIFF: the last rate must be a price per hour';
    end if;
    for i in 0 .. v_n - 2 loop
      if coalesce((v_slabs->i->>'minutes')::int, 0) <= 0 or coalesce((v_slabs->i->>'price')::numeric, -1) < 0 then
        raise exception 'INVALID_TARIFF: each opening rate needs minutes and a price';
      end if;
    end loop;
    if p_config ? 'daily_cap' and (p_config->>'daily_cap')::numeric < 0 then raise exception 'INVALID_TARIFF: daily cap cannot be negative'; end if;
  else
    raise exception 'INVALID_TARIFF: unknown mode';
  end if;
  perform public.tariff_base_fee(p_mode, p_config, 60);
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'INVALID_TARIFF: numbers only';
end $$;

-- Create (no id) or update a tariff. Returns the saved tariff.
create or replace function public.ops_save_tariff(p_site_id uuid, p_tariff jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := nullif(p_tariff->>'id', '')::uuid;
  v public.tariffs;
  v_days int[] := case when jsonb_typeof(p_tariff->'days_of_week') = 'array'
                       then array(select jsonb_array_elements_text(p_tariff->'days_of_week')::int) end;
begin
  perform public.assert_site_access(p_site_id, array['owner','manager']);
  if coalesce(trim(p_tariff->>'name'), '') = '' then raise exception 'INVALID_TARIFF: name required'; end if;
  perform public.validate_tariff(p_tariff->>'mode', p_tariff->'config');
  if v_days is not null and (cardinality(v_days) = 0 or exists (select 1 from unnest(v_days) d where d < 0 or d > 6)) then
    raise exception 'INVALID_TARIFF: days must be 0 (Sun) to 6 (Sat)';
  end if;

  if v_id is null then
    insert into public.tariffs (site_id, name, mode, config, zone_type, days_of_week, start_time, end_time, priority, is_active)
    values (p_site_id, trim(p_tariff->>'name'), p_tariff->>'mode', p_tariff->'config', nullif(p_tariff->>'zone_type', ''),
            v_days, nullif(p_tariff->>'start_time', '')::time, nullif(p_tariff->>'end_time', '')::time,
            coalesce((p_tariff->>'priority')::int, 0), coalesce((p_tariff->>'is_active')::boolean, true))
    returning * into v;
  else
    update public.tariffs set
      name = trim(p_tariff->>'name'), mode = p_tariff->>'mode', config = p_tariff->'config',
      zone_type = nullif(p_tariff->>'zone_type', ''), days_of_week = v_days,
      start_time = nullif(p_tariff->>'start_time', '')::time, end_time = nullif(p_tariff->>'end_time', '')::time,
      priority = coalesce((p_tariff->>'priority')::int, 0), is_active = coalesce((p_tariff->>'is_active')::boolean, true)
    where id = v_id and site_id = p_site_id
    returning * into v;
    if v.id is null then raise exception 'TARIFF_NOT_FOUND'; end if;
  end if;

  if not exists (select 1 from public.tariffs where site_id = p_site_id and is_active and zone_type is null
                 and days_of_week is null and start_time is null and valid_from is null and valid_to is null) then
    raise exception 'NEED_BASE_TARIFF: keep one active tariff that applies every day, all day';
  end if;
  return to_jsonb(v);
end $$;

create or replace function public.ops_update_zone(p_site_id uuid, p_zone_id uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  z public.zones;
  v_held int;
  v_key text;
begin
  perform public.assert_site_access(p_site_id, array['owner','manager']);
  for v_key in select jsonb_object_keys(p_patch) loop
    if v_key not in ('total_slots','is_app_zone','zone_type','is_active') then raise exception 'UNKNOWN_FIELD: %', v_key; end if;
  end loop;

  select * into z from public.zones where id = p_zone_id and site_id = p_site_id for update;
  if z.id is null then raise exception 'ZONE_NOT_FOUND'; end if;
  v_held := public.zone_held(z.id);

  if v_held > 0 and ((p_patch->>'is_app_zone')::boolean is false or (p_patch->>'is_active')::boolean is false
                     or (p_patch ? 'zone_type' and p_patch->>'zone_type' <> z.zone_type)) then
    raise exception 'ZONE_HAS_BOOKINGS: % live bookings in this zone', v_held;
  end if;
  if p_patch ? 'total_slots' and (p_patch->>'total_slots')::int < v_held then
    raise exception 'ZONE_HAS_BOOKINGS: % spaces are booked right now', v_held;
  end if;

  update public.zones set
    total_slots = coalesce((p_patch->>'total_slots')::int, total_slots),
    is_app_zone = coalesce((p_patch->>'is_app_zone')::boolean, is_app_zone),
    zone_type   = coalesce(p_patch->>'zone_type', zone_type),
    is_active   = coalesce((p_patch->>'is_active')::boolean, is_active)
  where id = z.id returning * into z;
  return to_jsonb(z) || jsonb_build_object('held', v_held);
exception
  when check_violation or invalid_text_representation then raise exception 'INVALID_ZONE';
end $$;

-- Operating rules: mall owners and managers. Commercial terms: ParkAhead admins only.
create or replace function public.ops_update_settings(p_site_id uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_key text;
  v_commercial text[] := array['booking_fee','booking_fee_payer','commission_pct','min_commission','max_commission'];
  v_operational text[] := array['max_advance_minutes','hold_minutes','early_entry_minutes','payment_timeout_minutes',
                                'no_show_refund_pct','overstay_grace_minutes','overstay_block_minutes',
                                'overstay_block_price','overstay_exit_policy'];
  p jsonb := p_patch;
begin
  perform public.assert_site_access(p_site_id, array['owner','manager']);
  for v_key in select jsonb_object_keys(p) loop
    if v_key = any (v_commercial) then
      if not public.is_platform_admin() then raise exception 'FORBIDDEN_COMMERCIAL: only ParkAhead can change %', v_key; end if;
    elsif not (v_key = any (v_operational)) then
      raise exception 'UNKNOWN_SETTING: %', v_key;
    end if;
  end loop;

  update public.site_settings set
    booking_fee             = case when p ? 'booking_fee' then (p->>'booking_fee')::numeric else booking_fee end,
    booking_fee_payer       = case when p ? 'booking_fee_payer' then p->>'booking_fee_payer' else booking_fee_payer end,
    commission_pct          = case when p ? 'commission_pct' then (p->>'commission_pct')::numeric else commission_pct end,
    min_commission          = case when p ? 'min_commission' then (p->>'min_commission')::numeric else min_commission end,
    max_commission          = case when p ? 'max_commission' then (p->>'max_commission')::numeric else max_commission end,
    max_advance_minutes     = case when p ? 'max_advance_minutes' then (p->>'max_advance_minutes')::int else max_advance_minutes end,
    hold_minutes            = case when p ? 'hold_minutes' then (p->>'hold_minutes')::int else hold_minutes end,
    early_entry_minutes     = case when p ? 'early_entry_minutes' then (p->>'early_entry_minutes')::int else early_entry_minutes end,
    payment_timeout_minutes = case when p ? 'payment_timeout_minutes' then (p->>'payment_timeout_minutes')::int else payment_timeout_minutes end,
    no_show_refund_pct      = case when p ? 'no_show_refund_pct' then (p->>'no_show_refund_pct')::numeric else no_show_refund_pct end,
    overstay_grace_minutes  = case when p ? 'overstay_grace_minutes' then (p->>'overstay_grace_minutes')::int else overstay_grace_minutes end,
    overstay_block_minutes  = case when p ? 'overstay_block_minutes' then (p->>'overstay_block_minutes')::int else overstay_block_minutes end,
    overstay_block_price    = case when p ? 'overstay_block_price' then (p->>'overstay_block_price')::numeric else overstay_block_price end,
    overstay_exit_policy    = case when p ? 'overstay_exit_policy' then p->>'overstay_exit_policy' else overstay_exit_policy end,
    updated_at = now()
  where site_id = p_site_id;
  return public.ops_settings(p_site_id);
exception
  when check_violation or invalid_text_representation or not_null_violation then raise exception 'INVALID_SETTING';
end $$;

-- Price preview for the tariff editor.
create or replace function public.ops_quote(p_site_id uuid, p_minutes int, p_at timestamptz default now(), p_zone_type text default 'standard')
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_site_access(p_site_id, array['owner','manager','viewer']);
  return public.quote_price(p_site_id, p_minutes, p_at, p_zone_type);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'ops_my_sites()', 'ops_overview(uuid, date)', 'ops_bookings(uuid, text, text, date, int)', 'ops_tariffs(uuid)',
    'ops_zones(uuid)', 'ops_settings(uuid)', 'ops_save_tariff(uuid, jsonb)', 'ops_update_zone(uuid, uuid, jsonb)',
    'ops_update_settings(uuid, jsonb)', 'ops_quote(uuid, int, timestamptz, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
