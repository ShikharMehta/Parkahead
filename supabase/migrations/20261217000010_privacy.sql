-- ParkAhead: account deletion and data retention (matches the privacy policy).

-- Removes a driver's personal data. Money records stay (accounting law) but are
-- unlinked from the person and the vehicle number is erased.
-- The caller's auth user is then deleted by the server (admin API).
create or replace function public.delete_my_data()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_ids uuid[];
begin
  if v_uid is null then raise exception 'UNAUTHORIZED'; end if;
  if exists (select 1 from public.bookings where user_id = v_uid
             and (status in ('reserved', 'active') or (status = 'pending_payment' and payment_expires_at > now()))) then
    raise exception 'LIVE_BOOKING: finish or wait out your current booking first';
  end if;
  if exists (select 1 from public.bookings where user_id = v_uid and overstay_fee > public.overstay_paid_total(id)) then
    raise exception 'AMOUNT_DUE: pay the overstay charge first';
  end if;

  select coalesce(array_agg(id), '{}') into v_ids from public.bookings where user_id = v_uid;
  update public.gate_events set plate = null where booking_id = any (v_ids);
  update public.bookings set user_id = null, vehicle_plate = 'DELETED', updated_at = now() where id = any (v_ids);
  delete from public.site_members where user_id = v_uid;
  delete from public.site_invites where email = (select lower(email) from auth.users where id = v_uid);
  delete from public.profiles where id = v_uid;
  return jsonb_build_object('bookings_anonymised', cardinality(v_ids));
end $$;

revoke execute on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;

-- Gate reads of cars that were not ParkAhead bookings (walk-ins) are kept 90 days.
create or replace function public.purge_old_records()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_events int;
begin
  delete from public.gate_events where booking_id is null and created_at < now() - interval '90 days';
  get diagnostics v_events = row_count;
  return jsonb_build_object('walk_in_gate_events_deleted', v_events);
end $$;

revoke execute on function public.purge_old_records() from public, anon, authenticated;
grant execute on function public.purge_old_records() to service_role;
