-- ParkAhead: read models for the driver app.

-- Bookable sites with live free spaces across their app zones.
create or replace function public.list_sites()
returns table (id uuid, name text, city text, address text, latitude numeric, longitude numeric,
               app_capacity int, app_free int, max_advance_minutes int, hold_minutes int)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.city, s.address, s.latitude, s.longitude,
         coalesce(sum(a.capacity), 0)::int, coalesce(sum(a.free), 0)::int,
         st.max_advance_minutes, st.hold_minutes
  from public.sites s
  join public.site_settings st on st.site_id = s.id
  left join lateral public.zone_availability(s.id) a on true
  where s.is_active
  group by s.id, st.max_advance_minutes, st.hold_minutes
  order by s.name
$$;

-- The signed-in driver's bookings, newest first (or one booking by id).
create or replace function public.my_bookings(p_booking_id uuid default null)
returns table (id uuid, site_id uuid, site_name text, site_address text, latitude numeric, longitude numeric,
               zone_code text, level_name text, vehicle_plate text, status text,
               start_at timestamptz, planned_end_at timestamptz, hold_until timestamptz,
               payment_expires_at timestamptz, entered_at timestamptz, exited_at timestamptz,
               duration_minutes int, parking_fee numeric, booking_fee numeric, total_payable numeric,
               overstay_minutes int, overstay_fee numeric, overstay_paid boolean, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.id, b.site_id, s.name, s.address, s.latitude, s.longitude, z.code, l.name, b.vehicle_plate,
         b.status::text, b.start_at, b.planned_end_at, b.hold_until, b.payment_expires_at,
         b.entered_at, b.exited_at, b.duration_minutes, b.parking_fee, b.booking_fee, b.total_payable,
         b.overstay_minutes, b.overstay_fee, b.overstay_paid, b.created_at
  from public.bookings b
  join public.sites s on s.id = b.site_id
  join public.zones z on z.id = b.zone_id
  join public.levels l on l.id = z.level_id
  where b.user_id = auth.uid()
    and (p_booking_id is null or b.id = p_booking_id)
  order by b.created_at desc
  limit 50
$$;

grant execute on function public.list_sites() to anon, authenticated;
revoke execute on function public.my_bookings(uuid) from public, anon;
grant execute on function public.my_bookings(uuid) to authenticated;
