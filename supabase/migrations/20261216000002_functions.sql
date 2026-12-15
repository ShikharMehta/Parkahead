-- ParkAhead: pricing, booking and gate logic.
-- All money is computed in the database so the app cannot tamper with prices.

-- ---------------------------------------------------------------- helpers

create or replace function public.normalize_plate(p_plate text)
returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(p_plate, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

-- Fee for one chunk (<= 1 day) of an hourly tariff, walking its slabs.
-- {"minutes":60,"price":40} covers the next 60 minutes for a flat 40;
-- {"per_hour":20} charges every remaining started hour at 20.
create or replace function public.hourly_chunk_fee(p_config jsonb, p_minutes int)
returns numeric language plpgsql immutable as $$
declare
  v_remaining int := p_minutes;
  v_fee numeric := 0;
  v_slab jsonb;
begin
  if p_minutes <= 0 then return 0; end if;
  for v_slab in select * from jsonb_array_elements(coalesce(p_config->'slabs', '[]'::jsonb)) loop
    exit when v_remaining <= 0;
    if v_slab ? 'per_hour' then
      v_fee := v_fee + ceil(v_remaining / 60.0) * (v_slab->>'per_hour')::numeric;
      v_remaining := 0;
    else
      v_fee := v_fee + (v_slab->>'price')::numeric;
      v_remaining := v_remaining - (v_slab->>'minutes')::int;
    end if;
  end loop;
  if v_remaining > 0 then
    raise exception 'TARIFF_INCOMPLETE: hourly tariff needs a final per_hour slab';
  end if;
  return v_fee;
end $$;

-- Base fee of a tariff for a stay of p_minutes (before multiplier/surcharge).
create or replace function public.tariff_base_fee(p_mode text, p_config jsonb, p_minutes int)
returns numeric language plpgsql immutable as $$
declare
  v_billable int := greatest(p_minutes - coalesce((p_config->>'free_minutes')::int, 0), 0);
  v_cap numeric := (p_config->>'daily_cap')::numeric;
  v_days int;
  v_rest int;
  v_day_fee numeric;
  v_rest_fee numeric;
begin
  if v_billable = 0 then return 0; end if;

  if p_mode = 'flat_window' then
    if coalesce((p_config->>'repeat')::boolean, true) then
      return ceil(v_billable::numeric / (p_config->>'window_minutes')::int) * (p_config->>'price')::numeric;
    end if;
    return (p_config->>'price')::numeric;
  end if;

  -- hourly: slabs restart each 24h; optional daily cap per 24h
  v_days := v_billable / 1440;
  v_rest := v_billable % 1440;
  v_day_fee := public.hourly_chunk_fee(p_config, 1440);
  v_rest_fee := public.hourly_chunk_fee(p_config, v_rest);
  if v_cap is not null then
    v_day_fee := least(v_day_fee, v_cap);
    v_rest_fee := least(v_rest_fee, v_cap);
  end if;
  return v_days * v_day_fee + v_rest_fee;
end $$;

-- Final parking fee for a tariff row: base x multiplier + zone surcharge.
create or replace function public.tariff_fee(p_tariff public.tariffs, p_minutes int, p_zone_type text)
returns numeric language sql immutable as $$
  select round(
    public.tariff_base_fee(p_tariff.mode, p_tariff.config, p_minutes)
      * coalesce((p_tariff.config->>'multiplier')::numeric, 1)
    + coalesce((p_tariff.config->'zone_surcharge'->>p_zone_type)::numeric, 0)
  , 2)
$$;

-- The tariff that applies at a moment, for a zone type, in site local time.
create or replace function public.select_tariff(p_site_id uuid, p_zone_type text, p_at timestamptz)
returns public.tariffs language plpgsql stable as $$
declare
  v_tz text;
  v_local timestamp;
  v_tariff public.tariffs;
begin
  select timezone into v_tz from public.sites where id = p_site_id;
  if v_tz is null then raise exception 'SITE_NOT_FOUND'; end if;
  v_local := p_at at time zone v_tz;

  select t.* into v_tariff
  from public.tariffs t
  where t.site_id = p_site_id
    and t.is_active
    and (t.zone_type is null or t.zone_type = p_zone_type)
    and (t.days_of_week is null or extract(dow from v_local)::int = any (t.days_of_week))
    and (t.valid_from is null or v_local::date >= t.valid_from)
    and (t.valid_to   is null or v_local::date <= t.valid_to)
    and (
      t.start_time is null or t.end_time is null
      or (t.start_time <= t.end_time and v_local::time >= t.start_time and v_local::time < t.end_time)
      or (t.start_time >  t.end_time and (v_local::time >= t.start_time or v_local::time < t.end_time))
    )
  order by t.priority desc, (t.zone_type is not null) desc, t.created_at
  limit 1;

  if v_tariff.id is null then raise exception 'NO_TARIFF: no active tariff for this site'; end if;
  return v_tariff;
end $$;

-- Split a parking fee between site owner and platform using site settings.
create or replace function public.split_fee(p_site_id uuid, p_parking_fee numeric)
returns jsonb language plpgsql stable as $$
declare
  s public.site_settings;
  v_commission numeric;
  v_site numeric;
  v_total numeric;
begin
  select * into s from public.site_settings where site_id = p_site_id;
  if s.site_id is null then raise exception 'SITE_SETTINGS_MISSING'; end if;

  v_commission := round(p_parking_fee * s.commission_pct / 100, 2);
  v_commission := greatest(v_commission, s.min_commission);
  if s.max_commission is not null then v_commission := least(v_commission, s.max_commission); end if;
  v_commission := least(v_commission, p_parking_fee);   -- never more than the fee itself

  v_site := p_parking_fee - v_commission;
  if s.booking_fee_payer = 'driver' then
    v_total := p_parking_fee + s.booking_fee;
  else
    v_total := p_parking_fee;
    v_site := greatest(v_site - s.booking_fee, 0);
  end if;

  return jsonb_build_object(
    'parking_fee',      p_parking_fee,
    'booking_fee',      s.booking_fee,
    'booking_fee_payer', s.booking_fee_payer,
    'commission',       v_commission,
    'commission_pct',   s.commission_pct,
    'site_payout',      v_site,
    'platform_revenue', round(v_total - v_site, 2),
    'total_payable',    v_total
  );
end $$;

-- ---------------------------------------------------------------- public API

-- Price quote shown before booking.
create or replace function public.quote_price(
  p_site_id uuid,
  p_duration_minutes int,
  p_start_at timestamptz default now(),
  p_zone_type text default 'standard'
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_tariff public.tariffs;
  v_fee numeric;
begin
  if p_duration_minutes is null or p_duration_minutes <= 0 then
    raise exception 'INVALID_DURATION';
  end if;
  v_tariff := public.select_tariff(p_site_id, p_zone_type, p_start_at);
  v_fee := public.tariff_fee(v_tariff, p_duration_minutes, p_zone_type);
  return public.split_fee(p_site_id, v_fee)
    || jsonb_build_object('tariff_id', v_tariff.id, 'tariff_name', v_tariff.name,
                          'duration_minutes', p_duration_minutes, 'zone_type', p_zone_type);
end $$;

-- Spaces held in a zone right now: reserved + inside + unpaid bookings still in their payment window.
create or replace function public.zone_held(p_zone_id uuid)
returns int language sql stable as $$
  select count(*)::int from public.bookings b
  where b.zone_id = p_zone_id
    and (b.status in ('reserved','active')
         or (b.status = 'pending_payment' and b.payment_expires_at > now()))
$$;

-- Live availability of a site's app zones.
create or replace function public.zone_availability(p_site_id uuid)
returns table (zone_id uuid, zone_code text, level_name text, level_ordinal int,
               zone_type text, capacity int, held int, free int)
language sql stable security definer set search_path = public as $$
  select z.id, z.code, l.name, l.ordinal, z.zone_type, z.total_slots,
         public.zone_held(z.id),
         greatest(z.total_slots - public.zone_held(z.id), 0)
  from public.zones z
  join public.levels l on l.id = z.level_id
  where z.site_id = p_site_id and z.is_app_zone and z.is_active
  order by l.ordinal, z.code
$$;

-- Create a booking for the signed-in driver. Picks the app zone with the most
-- free spaces (on the preferred level if given) and freezes the price.
create or replace function public.create_booking(
  p_site_id uuid,
  p_vehicle_plate text,
  p_duration_minutes int,
  p_start_at timestamptz default now(),
  p_level_id uuid default null,
  p_zone_type text default 'standard'
) returns public.bookings language plpgsql security definer set search_path = public as $$
declare
  s public.site_settings;
  v_plate text := public.normalize_plate(p_vehicle_plate);
  v_zone public.zones;
  v_quote jsonb;
  v_booking public.bookings;
  v_start timestamptz := coalesce(p_start_at, now());
begin
  select * into s from public.site_settings where site_id = p_site_id;
  if s.site_id is null or not exists (select 1 from public.sites where id = p_site_id and is_active) then
    raise exception 'SITE_NOT_FOUND';
  end if;
  if length(v_plate) < 6 or length(v_plate) > 12 then raise exception 'INVALID_PLATE'; end if;
  if p_duration_minutes is null or p_duration_minutes <= 0 or p_duration_minutes > 7 * 1440 then
    raise exception 'INVALID_DURATION';
  end if;
  if v_start < now() - interval '5 minutes' then raise exception 'START_IN_PAST'; end if;
  if v_start > now() + make_interval(mins => s.max_advance_minutes) then
    raise exception 'TOO_FAR_AHEAD: bookings open % minutes before start', s.max_advance_minutes;
  end if;

  -- Serialise bookings per site so two drivers cannot take the last space.
  perform 1 from public.zones where site_id = p_site_id and is_app_zone for update;

  if exists (select 1 from public.bookings b
             where b.site_id = p_site_id and b.vehicle_plate = v_plate
               and (b.status in ('reserved','active')
                    or (b.status = 'pending_payment' and b.payment_expires_at > now()))) then
    raise exception 'PLATE_ALREADY_BOOKED';
  end if;

  select z.* into v_zone
  from public.zones z
  join public.levels l on l.id = z.level_id
  where z.site_id = p_site_id and z.is_app_zone and z.is_active
    and z.zone_type = coalesce(p_zone_type, 'standard')
    and z.total_slots - public.zone_held(z.id) > 0
  order by (p_level_id is not null and z.level_id = p_level_id) desc,
           z.total_slots - public.zone_held(z.id) desc,
           l.ordinal
  limit 1;

  if v_zone.id is null then raise exception 'NO_SPACE'; end if;

  v_quote := public.quote_price(p_site_id, p_duration_minutes, v_start, v_zone.zone_type);

  insert into public.bookings (
    site_id, zone_id, user_id, vehicle_plate, status, start_at, duration_minutes,
    planned_end_at, hold_until, payment_expires_at, tariff_id,
    parking_fee, booking_fee, commission, site_payout, platform_revenue, total_payable, price_breakdown
  ) values (
    p_site_id, v_zone.id, auth.uid(), v_plate, 'pending_payment', v_start, p_duration_minutes,
    v_start + make_interval(mins => p_duration_minutes),
    v_start + make_interval(mins => s.hold_minutes),
    now() + make_interval(mins => s.payment_timeout_minutes),
    (v_quote->>'tariff_id')::uuid,
    (v_quote->>'parking_fee')::numeric, (v_quote->>'booking_fee')::numeric,
    (v_quote->>'commission')::numeric, (v_quote->>'site_payout')::numeric,
    (v_quote->>'platform_revenue')::numeric, (v_quote->>'total_payable')::numeric, v_quote
  ) returning * into v_booking;

  insert into public.payments (booking_id, kind, amount)
  values (v_booking.id, 'booking', v_booking.total_payable);

  return v_booking;
end $$;

-- Called by the payment webhook (service role) once the payment succeeds.
create or replace function public.confirm_booking_payment(p_booking_id uuid, p_provider_payment_id text)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare
  v_booking public.bookings;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if v_booking.id is null then raise exception 'BOOKING_NOT_FOUND'; end if;
  if v_booking.status = 'reserved' then return v_booking; end if;  -- idempotent
  if v_booking.status <> 'pending_payment' then
    raise exception 'BOOKING_NOT_PAYABLE: status is %', v_booking.status;
  end if;

  update public.payments set status = 'paid', provider_payment_id = p_provider_payment_id, paid_at = now()
  where booking_id = p_booking_id and kind = 'booking';

  update public.bookings set status = 'reserved', updated_at = now()
  where id = p_booking_id returning * into v_booking;
  return v_booking;
end $$;

-- Driver cancels an unpaid booking.
create or replace function public.cancel_booking(p_booking_id uuid)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare
  v_booking public.bookings;
begin
  update public.bookings set status = 'cancelled', updated_at = now()
  where id = p_booking_id and user_id = auth.uid() and status = 'pending_payment'
  returning * into v_booking;
  if v_booking.id is null then raise exception 'CANNOT_CANCEL'; end if;
  return v_booking;
end $$;

-- Run every minute: expire unpaid bookings and release no-shows (fee forfeited).
create or replace function public.expire_bookings()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_unpaid int;
  v_no_show int;
begin
  update public.bookings set status = 'payment_expired', updated_at = now()
  where status = 'pending_payment' and payment_expires_at <= now();
  get diagnostics v_unpaid = row_count;

  update public.bookings set status = 'no_show', updated_at = now()
  where status = 'reserved' and hold_until <= now();
  get diagnostics v_no_show = row_count;

  return jsonb_build_object('payment_expired', v_unpaid, 'no_show', v_no_show);
end $$;

-- Overstay charge for a stay that runs past its booked end.
create or replace function public.overstay_charge(p_booking public.bookings, p_exit_at timestamptz)
returns jsonb language plpgsql stable as $$
declare
  s public.site_settings;
  v_zone_type text;
  v_tariff public.tariffs;
  v_over int;
  v_fee numeric := 0;
  v_commission numeric := 0;
begin
  select * into s from public.site_settings where site_id = p_booking.site_id;
  v_over := greatest(ceil(extract(epoch from (p_exit_at - p_booking.planned_end_at)) / 60)::int, 0);

  if v_over > s.overstay_grace_minutes then
    if s.overstay_block_price is not null then
      v_fee := ceil(v_over::numeric / s.overstay_block_minutes) * s.overstay_block_price;
    else
      select zone_type into v_zone_type from public.zones where id = p_booking.zone_id;
      select * into v_tariff from public.tariffs where id = p_booking.tariff_id;
      v_fee := public.tariff_fee(v_tariff, p_booking.duration_minutes + v_over, v_zone_type)
             - public.tariff_fee(v_tariff, p_booking.duration_minutes, v_zone_type);
    end if;
    v_fee := greatest(v_fee, 0);
    v_commission := least(round(v_fee * s.commission_pct / 100, 2), v_fee);
  end if;

  return jsonb_build_object('overstay_minutes', v_over, 'overstay_fee', v_fee,
                            'overstay_commission', v_commission);
end $$;

-- Entry/exit signal from a site's ANPR system or a QR scanner (service role only).
-- Pass p_booking_id when the QR code was already verified by the edge function.
create or replace function public.process_gate_event(
  p_site_id uuid,
  p_gate_code text,
  p_direction text,
  p_plate text default null,
  p_booking_id uuid default null,
  p_source text default 'anpr'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.site_settings;
  v_plate text := nullif(public.normalize_plate(p_plate), '');
  v_booking public.bookings;
  v_decision text;
  v_open boolean;
  v_over jsonb := '{}';
begin
  select * into s from public.site_settings where site_id = p_site_id;
  if s.site_id is null then raise exception 'SITE_NOT_FOUND'; end if;
  if p_direction not in ('entry','exit') then raise exception 'INVALID_DIRECTION'; end if;

  if p_direction = 'entry' then
    select * into v_booking from public.bookings b
    where b.site_id = p_site_id and b.status = 'reserved'
      and ((p_booking_id is not null and b.id = p_booking_id)
           or (p_booking_id is null and v_plate is not null and b.vehicle_plate = v_plate))
    order by b.start_at limit 1 for update;

    if v_booking.id is null then
      v_decision := 'not_app_booking'; v_open := null;   -- walk-in: the site's own system decides
    elsif now() < v_booking.start_at - make_interval(mins => s.early_entry_minutes) then
      v_decision := 'too_early'; v_open := false;
    else
      update public.bookings set status = 'active', entered_at = now(), updated_at = now()
      where id = v_booking.id returning * into v_booking;
      v_decision := 'allow'; v_open := true;
    end if;

  else -- exit
    select * into v_booking from public.bookings b
    where b.site_id = p_site_id and b.status = 'active'
      and ((p_booking_id is not null and b.id = p_booking_id)
           or (p_booking_id is null and v_plate is not null and b.vehicle_plate = v_plate))
    order by b.entered_at limit 1 for update;

    if v_booking.id is null then
      v_decision := 'not_app_booking'; v_open := null;
    else
      v_over := public.overstay_charge(v_booking, now());
      if (v_over->>'overstay_fee')::numeric > 0 and s.overstay_exit_policy = 'block_until_paid' then
        update public.bookings set
          overstay_minutes = (v_over->>'overstay_minutes')::int,
          overstay_fee = (v_over->>'overstay_fee')::numeric,
          overstay_commission = (v_over->>'overstay_commission')::numeric,
          updated_at = now()
        where id = v_booking.id returning * into v_booking;
        v_decision := 'pay_overstay'; v_open := false;
      else
        update public.bookings set
          status = 'completed', exited_at = now(),
          overstay_minutes = (v_over->>'overstay_minutes')::int,
          overstay_fee = (v_over->>'overstay_fee')::numeric,
          overstay_commission = (v_over->>'overstay_commission')::numeric,
          overstay_paid = (v_over->>'overstay_fee')::numeric = 0,
          updated_at = now()
        where id = v_booking.id returning * into v_booking;
        if v_booking.overstay_fee > 0 then
          insert into public.payments (booking_id, kind, amount) values (v_booking.id, 'overstay', v_booking.overstay_fee);
        end if;
        v_decision := 'allow'; v_open := true;
      end if;
    end if;
  end if;

  insert into public.gate_events (site_id, gate_code, direction, plate, booking_id, source, decision, detail)
  values (p_site_id, p_gate_code, p_direction, v_plate, v_booking.id, p_source, v_decision, v_over);

  return jsonb_build_object(
    'decision', v_decision,
    'open_barrier', v_open,
    'booking_id', v_booking.id,
    'zone_id', v_booking.zone_id,
    'overstay_fee', coalesce(v_booking.overstay_fee, 0)
  );
end $$;
