-- ParkAhead: Razorpay payments, split settlement (Route) and refunds.
-- The app server creates Razorpay orders; these functions keep the database
-- side correct and idempotent: webhooks and app callbacks may arrive twice,
-- late or in any order.

-- The mall's Razorpay Route linked account. Its share is transferred to it at payment.
alter table public.site_settings add column razorpay_account_id text
  check (razorpay_account_id is null or razorpay_account_id ~ '^acc_[A-Za-z0-9]+$');

alter table public.payments
  add column currency text not null default 'INR',
  add column transfer_account text,
  add column transfer_amount numeric(10,2) not null default 0,
  add column refunded_amount numeric(10,2) not null default 0,
  add column error text;
create unique index payments_order_uidx on public.payments (provider_order_id) where provider_order_id is not null;

create table public.refunds (
  id                  uuid primary key default gen_random_uuid(),
  payment_id          uuid not null references public.payments(id) on delete cascade,
  amount              numeric(10,2) not null check (amount > 0),
  reason              text not null check (reason in ('late_payment','no_show','manual')),
  status              text not null default 'pending' check (status in ('pending','requested','processed','failed')),
  provider_refund_id  text unique,
  error               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index refunds_status_idx on public.refunds (status, created_at);

alter table public.refunds enable row level security;
create policy refunds_read on public.refunds for select to authenticated
  using (exists (select 1 from public.payments p join public.bookings b on b.id = p.booking_id
                 where p.id = payment_id and (b.user_id = auth.uid() or public.is_site_member(b.site_id))));

-- ---------------------------------------------------------------- helpers

create or replace function public.overstay_paid_total(p_booking_id uuid)
returns numeric language sql stable as $$
  select coalesce(sum(amount), 0) from public.payments
  where booking_id = p_booking_id and kind = 'overstay' and status = 'paid'
$$;

-- ---------------------------------------------------------------- payment lifecycle (service role)

-- Returns what to charge for a booking ('booking') or its unpaid overstay ('overstay'),
-- reusing an existing unpaid payment and its Razorpay order where possible.
create or replace function public.pay_prepare(p_booking_id uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b public.bookings;
  s public.site_settings;
  p public.payments;
  v_due numeric;
  v_share numeric;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if b.id is null then raise exception 'BOOKING_NOT_FOUND'; end if;
  select * into s from public.site_settings where site_id = b.site_id;

  if p_kind = 'booking' then
    if b.status <> 'pending_payment' or b.payment_expires_at <= now() then
      raise exception 'BOOKING_NOT_PAYABLE: status is %', b.status;
    end if;
    select * into p from public.payments where booking_id = b.id and kind = 'booking' order by created_at desc limit 1;
    v_due := b.total_payable;
    v_share := b.site_payout;
  elsif p_kind = 'overstay' then
    v_due := b.overstay_fee - public.overstay_paid_total(b.id);
    if v_due <= 0 then raise exception 'NOTHING_DUE'; end if;
    v_share := round(v_due * (b.overstay_fee - b.overstay_commission) / nullif(b.overstay_fee, 0), 2);
    select * into p from public.payments
    where booking_id = b.id and kind = 'overstay' and status = 'created' order by created_at desc limit 1;
    -- More time has been charged since the last order: start a fresh payment.
    if p.id is not null and p.amount <> v_due then
      if p.provider_order_id is null then
        update public.payments set amount = v_due where id = p.id returning * into p;
      else
        update public.payments set status = 'failed', error = 'superseded' where id = p.id;
        p := null;
      end if;
    end if;
  else
    raise exception 'INVALID_KIND';
  end if;

  if p.id is null then
    insert into public.payments (booking_id, kind, amount) values (b.id, p_kind, v_due) returning * into p;
  end if;
  if p.status = 'paid' then raise exception 'ALREADY_PAID'; end if;

  update public.payments set
    transfer_account = case when p.provider_order_id is null then s.razorpay_account_id else transfer_account end,
    transfer_amount  = case when p.provider_order_id is null
                            then (case when s.razorpay_account_id is null then 0 else greatest(least(v_share, v_due), 0) end)
                            else transfer_amount end
  where id = p.id returning * into p;

  return jsonb_build_object(
    'payment_id', p.id, 'booking_id', b.id, 'kind', p_kind, 'amount', p.amount, 'currency', p.currency,
    'order_id', p.provider_order_id, 'transfer_account', p.transfer_account, 'transfer_amount', p.transfer_amount,
    'receipt', left(replace(b.id::text, '-', ''), 24) || case when p_kind = 'overstay' then '-ov' else '' end,
    'vehicle_plate', b.vehicle_plate);
end $$;

create or replace function public.pay_attach_order(p_payment_id uuid, p_order_id text)
returns void language sql security definer set search_path = public as $$
  update public.payments set provider_order_id = p_order_id where id = p_payment_id and provider_order_id is null
$$;

-- What the checkout page shows. No personal data beyond the plate.
create or replace function public.pay_checkout_info(p_payment_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('payment_id', p.id, 'kind', p.kind, 'amount', p.amount, 'currency', p.currency,
                            'status', p.status, 'order_id', p.provider_order_id, 'booking_id', b.id,
                            'booking_status', b.status, 'vehicle_plate', b.vehicle_plate, 'site_name', s.name,
                            'duration_minutes', b.duration_minutes, 'start_at', b.start_at)
  from public.payments p join public.bookings b on b.id = p.booking_id join public.sites s on s.id = b.site_id
  where p.id = p_payment_id
$$;

-- A successful payment for an order (from the app callback or the webhook). Idempotent.
-- A booking payment that arrives after the booking expired is refunded in full.
create or replace function public.pay_mark_paid(p_order_id text, p_provider_payment_id text, p_amount_paise bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p public.payments;
  b public.bookings;
begin
  select * into p from public.payments where provider_order_id = p_order_id for update;
  if p.id is null then return jsonb_build_object('result', 'unknown_order'); end if;
  if p.status = 'paid' then return jsonb_build_object('result', 'already', 'booking_id', p.booking_id); end if;
  if p_amount_paise is not null and p_amount_paise <> round(p.amount * 100) then
    raise exception 'AMOUNT_MISMATCH: expected % paise, got %', round(p.amount * 100), p_amount_paise;
  end if;

  update public.payments set status = 'paid', provider_payment_id = p_provider_payment_id, paid_at = now(), error = null
  where id = p.id returning * into p;
  select * into b from public.bookings where id = p.booking_id for update;

  if p.kind = 'overstay' then
    update public.bookings set overstay_paid = public.overstay_paid_total(b.id) >= overstay_fee, updated_at = now()
    where id = b.id;
    return jsonb_build_object('result', 'overstay_paid', 'booking_id', b.id);
  end if;

  if b.status = 'pending_payment' then
    update public.bookings set status = 'reserved', updated_at = now() where id = b.id;
    return jsonb_build_object('result', 'reserved', 'booking_id', b.id);
  end if;

  -- Paid too late (payment window expired or booking cancelled): refund in full.
  insert into public.refunds (payment_id, amount, reason) values (p.id, p.amount, 'late_payment');
  return jsonb_build_object('result', 'refund_queued', 'booking_id', b.id);
end $$;

create or replace function public.pay_mark_failed(p_order_id text, p_reason text)
returns void language sql security definer set search_path = public as $$
  update public.payments set error = left(coalesce(p_reason, 'failed'), 300)
  where provider_order_id = p_order_id and status = 'created'
$$;

-- Refunds waiting to be sent to Razorpay.
create or replace function public.refunds_pending(p_limit int default 20)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select jsonb_build_object('refund_id', r.id, 'provider_payment_id', p.provider_payment_id, 'amount', r.amount,
                              'reverse_transfer', p.transfer_amount > 0, 'reason', r.reason, 'booking_id', p.booking_id) as x
    from public.refunds r join public.payments p on p.id = r.payment_id
    where r.status = 'pending' and p.provider_payment_id is not null
    order by r.created_at limit least(greatest(p_limit, 1), 100)) t
$$;

create or replace function public.refund_mark(p_refund_id uuid, p_status text, p_provider_refund_id text default null, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.refunds;
begin
  update public.refunds set status = p_status, provider_refund_id = coalesce(p_provider_refund_id, provider_refund_id),
    error = p_error, updated_at = now()
  where id = p_refund_id returning * into r;
  if r.id is not null and p_status in ('requested', 'processed') then
    update public.payments set refunded_amount = (select coalesce(sum(amount), 0) from public.refunds
                                                  where payment_id = r.payment_id and status in ('requested','processed')),
           status = case when (select coalesce(sum(amount), 0) from public.refunds
                               where payment_id = r.payment_id and status in ('requested','processed')) >= amount
                         then 'refunded' else status end
    where id = r.payment_id;
  end if;
end $$;

-- Refund status from the Razorpay webhook.
create or replace function public.refund_processed(p_provider_refund_id text, p_status text)
returns void language sql security definer set search_path = public as $$
  update public.refunds set status = case when p_status = 'processed' then 'processed' else 'failed' end, updated_at = now()
  where provider_refund_id = p_provider_refund_id
$$;

-- ---------------------------------------------------------------- updated booking functions

-- No-shows now queue the site's no-show refund share (of the parking fee), if any.
create or replace function public.expire_bookings()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_unpaid int;
  v_no_show int;
begin
  update public.bookings set status = 'payment_expired', updated_at = now()
  where status = 'pending_payment' and payment_expires_at <= now();
  get diagnostics v_unpaid = row_count;

  with gone as (
    update public.bookings set status = 'no_show', updated_at = now()
    where status = 'reserved' and hold_until <= now()
    returning id, site_id, parking_fee
  ), refundable as (
    select p.id as payment_id, round(g.parking_fee * s.no_show_refund_pct / 100, 2) as amount
    from gone g
    join public.site_settings s on s.site_id = g.site_id and s.no_show_refund_pct > 0
    join public.payments p on p.booking_id = g.id and p.kind = 'booking' and p.status = 'paid'
  ), queued as (
    insert into public.refunds (payment_id, amount, reason)
    select payment_id, amount, 'no_show' from refundable where amount > 0
  )
  select count(*) into v_no_show from gone;

  return jsonb_build_object('payment_expired', v_unpaid, 'no_show', v_no_show);
end $$;

-- Gate events: an overstay that was paid in the app now opens the exit.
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
  v_fee numeric;
  v_due numeric := 0;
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
      v_decision := 'not_app_booking'; v_open := null;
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
      v_fee := (v_over->>'overstay_fee')::numeric;
      v_due := greatest(v_fee - public.overstay_paid_total(v_booking.id), 0);

      if v_due > 0 and s.overstay_exit_policy = 'block_until_paid' then
        update public.bookings set
          overstay_minutes = (v_over->>'overstay_minutes')::int, overstay_fee = v_fee,
          overstay_commission = (v_over->>'overstay_commission')::numeric, overstay_paid = false, updated_at = now()
        where id = v_booking.id returning * into v_booking;
        v_decision := 'pay_overstay'; v_open := false;
      else
        update public.bookings set
          status = 'completed', exited_at = now(),
          overstay_minutes = (v_over->>'overstay_minutes')::int, overstay_fee = v_fee,
          overstay_commission = (v_over->>'overstay_commission')::numeric,
          overstay_paid = v_due = 0, updated_at = now()
        where id = v_booking.id returning * into v_booking;
        if v_due > 0 and not exists (select 1 from public.payments
                                     where booking_id = v_booking.id and kind = 'overstay' and status = 'created') then
          insert into public.payments (booking_id, kind, amount) values (v_booking.id, 'overstay', v_due);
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
    'overstay_fee', coalesce(v_booking.overstay_fee, 0),
    'overstay_due', v_due
  );
end $$;

-- The driver's bookings now include any overstay still to pay.
drop function public.my_bookings(uuid);
create function public.my_bookings(p_booking_id uuid default null)
returns table (id uuid, site_id uuid, site_name text, site_address text, latitude numeric, longitude numeric,
               zone_code text, level_name text, vehicle_plate text, status text,
               start_at timestamptz, planned_end_at timestamptz, hold_until timestamptz,
               payment_expires_at timestamptz, entered_at timestamptz, exited_at timestamptz,
               duration_minutes int, parking_fee numeric, booking_fee numeric, total_payable numeric,
               overstay_minutes int, overstay_fee numeric, overstay_paid boolean, overstay_due numeric,
               created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.id, b.site_id, s.name, s.address, s.latitude, s.longitude, z.code, l.name, b.vehicle_plate,
         b.status::text, b.start_at, b.planned_end_at, b.hold_until, b.payment_expires_at,
         b.entered_at, b.exited_at, b.duration_minutes, b.parking_fee, b.booking_fee, b.total_payable,
         b.overstay_minutes, b.overstay_fee, b.overstay_paid,
         greatest(b.overstay_fee - public.overstay_paid_total(b.id), 0), b.created_at
  from public.bookings b
  join public.sites s on s.id = b.site_id
  join public.zones z on z.id = b.zone_id
  join public.levels l on l.id = z.level_id
  where b.user_id = auth.uid()
    and (p_booking_id is null or b.id = p_booking_id)
  order by b.created_at desc
  limit 50
$$;
revoke execute on function public.my_bookings(uuid) from public, anon;
grant execute on function public.my_bookings(uuid) to authenticated;

-- The mall's Razorpay account joins ParkAhead's commercial terms (admin only).
create or replace function public.ops_update_settings(p_site_id uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_key text;
  v_commercial text[] := array['booking_fee','booking_fee_payer','commission_pct','min_commission','max_commission',
                               'razorpay_account_id'];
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
    razorpay_account_id     = case when p ? 'razorpay_account_id' then nullif(trim(p->>'razorpay_account_id'), '') else razorpay_account_id end,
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

do $$
declare f text;
begin
  foreach f in array array[
    'pay_prepare(uuid, text)', 'pay_attach_order(uuid, text)', 'pay_checkout_info(uuid)',
    'pay_mark_paid(text, text, bigint)', 'pay_mark_failed(text, text)', 'refunds_pending(int)',
    'refund_mark(uuid, text, text, text)', 'refund_processed(text, text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
