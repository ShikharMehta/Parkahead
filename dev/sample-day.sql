-- Demo only: a realistic recent history at DLF Mall of India so the operator
-- dashboard has something to show. Loaded by the demo server, never in production.
do $$
declare
  v_site uuid := '11111111-1111-4111-8111-111111111111';
  v_zones uuid[];
  v_driver uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  v_start timestamptz;
  v_dur int;
  v_status public.booking_status;
  v_entered timestamptz;
  v_exited timestamptz;
  v_plate text;
  v_q jsonb;
  b public.bookings;
  v_over jsonb;
  i int;
begin
  select array_agg(id order by code) into v_zones from public.zones where site_id = v_site and is_app_zone;

  for i in 1 .. 46 loop
    v_start := now() - make_interval(mins => i * 17 + (i * 7) % 11);
    v_dur := (array[60, 120, 120, 180, 240, 720])[1 + i % 6];
    v_plate := (array['UP16', 'DL3C', 'HR26', 'UP14', 'DL8C', 'UP32'])[1 + i % 6]
               || chr(65 + i % 26) || chr(65 + (i * 7) % 26) || lpad(((i * 739) % 10000)::text, 4, '0');
    v_q := public.quote_price(v_site, v_dur, v_start, 'standard');
    v_entered := v_start + make_interval(mins => (i * 3) % 14);
    v_exited := null;

    if i % 13 = 0 then
      v_status := 'no_show'; v_entered := null;
    elsif v_start + make_interval(mins => v_dur) < now() - interval '5 minutes' then
      v_status := 'completed';
      v_exited := least(now() - interval '2 minutes',
                        v_start + make_interval(mins => v_dur - 12 + case when i % 9 = 0 then 100 else (i * 5) % 9 end));
    else
      v_status := 'active';
    end if;

    insert into public.bookings (site_id, zone_id, user_id, vehicle_plate, status, start_at, duration_minutes,
      planned_end_at, hold_until, tariff_id, parking_fee, booking_fee, commission, site_payout, platform_revenue,
      total_payable, price_breakdown, entered_at, exited_at, created_at)
    values (v_site, v_zones[1 + i % array_length(v_zones, 1)], v_driver, v_plate, v_status, v_start, v_dur,
      v_start + make_interval(mins => v_dur), v_start + interval '60 minutes', (v_q->>'tariff_id')::uuid,
      (v_q->>'parking_fee')::numeric, (v_q->>'booking_fee')::numeric, (v_q->>'commission')::numeric,
      (v_q->>'site_payout')::numeric, (v_q->>'platform_revenue')::numeric, (v_q->>'total_payable')::numeric,
      v_q, v_entered, v_exited, v_start - interval '12 minutes')
    returning * into b;

    insert into public.payments (booking_id, kind, amount, status, paid_at, provider_payment_id)
    values (b.id, 'booking', b.total_payable, 'paid', b.created_at, 'sample_' || i);

    if v_exited is not null then
      v_over := public.overstay_charge(b, v_exited);
      update public.bookings set overstay_minutes = (v_over->>'overstay_minutes')::int,
        overstay_fee = (v_over->>'overstay_fee')::numeric, overstay_commission = (v_over->>'overstay_commission')::numeric,
        overstay_paid = true
      where id = b.id;
    end if;
    if v_entered is not null then
      insert into public.gate_events (site_id, gate_code, direction, plate, booking_id, source, decision, created_at)
      values (v_site, case when i % 4 = 0 then 'Q1-ENTRY' else 'G1-ENTRY' end, 'entry', v_plate, b.id,
              case when i % 4 = 0 then 'qr' else 'anpr' end, 'allow', v_entered);
    end if;
    if v_exited is not null then
      insert into public.gate_events (site_id, gate_code, direction, plate, booking_id, source, decision, created_at)
      values (v_site, 'G1-EXIT', 'exit', v_plate, b.id, 'anpr', 'allow', v_exited);
    end if;
    -- A few walk-ins the mall's own system handled.
    if i % 5 = 0 then
      insert into public.gate_events (site_id, gate_code, direction, plate, source, decision, created_at)
      values (v_site, 'G1-ENTRY', 'entry', 'UP16W' || lpad(i::text, 5, '0'), 'anpr', 'not_app_booking', v_start + interval '3 minutes');
    end if;
  end loop;
end $$;
