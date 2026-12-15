-- ParkAhead: row-level security and function permissions.

create or replace function public.is_site_member(p_site_id uuid, p_roles text[] default array['owner','manager','viewer'])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.site_members m
                 where m.site_id = p_site_id and m.user_id = auth.uid() and m.role = any (p_roles))
$$;

alter table public.sites         enable row level security;
alter table public.site_settings enable row level security;
alter table public.levels        enable row level security;
alter table public.zones         enable row level security;
alter table public.tariffs       enable row level security;
alter table public.profiles      enable row level security;
alter table public.site_members  enable row level security;
alter table public.bookings      enable row level security;
alter table public.payments      enable row level security;
alter table public.gate_events   enable row level security;

-- Site catalogue: public read of active sites; owners/managers edit their site.
create policy sites_read on public.sites for select to anon, authenticated using (is_active);
create policy sites_manage on public.sites for update to authenticated
  using (public.is_site_member(id, array['owner','manager']));

create policy levels_read on public.levels for select to anon, authenticated using (true);
create policy levels_manage on public.levels for all to authenticated
  using (public.is_site_member(site_id, array['owner','manager']))
  with check (public.is_site_member(site_id, array['owner','manager']));

create policy zones_read on public.zones for select to anon, authenticated using (true);
create policy zones_manage on public.zones for all to authenticated
  using (public.is_site_member(site_id, array['owner','manager']))
  with check (public.is_site_member(site_id, array['owner','manager']));

create policy tariffs_read on public.tariffs for select to anon, authenticated using (is_active);
create policy tariffs_manage on public.tariffs for all to authenticated
  using (public.is_site_member(site_id, array['owner','manager']))
  with check (public.is_site_member(site_id, array['owner','manager']));

-- Commercial settings: visible and editable only to the site's team.
create policy settings_read on public.site_settings for select to authenticated
  using (public.is_site_member(site_id));
create policy settings_manage on public.site_settings for update to authenticated
  using (public.is_site_member(site_id, array['owner','manager']));

create policy profiles_own on public.profiles for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and role = 'driver');

create policy members_own on public.site_members for select to authenticated
  using (user_id = auth.uid() or public.is_site_member(site_id, array['owner']));

-- Bookings: drivers see their own; site team sees their site's. Writes only via functions.
create policy bookings_read on public.bookings for select to authenticated
  using (user_id = auth.uid() or public.is_site_member(site_id));

create policy payments_read on public.payments for select to authenticated
  using (exists (select 1 from public.bookings b where b.id = booking_id
                 and (b.user_id = auth.uid() or public.is_site_member(b.site_id))));

create policy gate_events_read on public.gate_events for select to authenticated
  using (public.is_site_member(site_id));

-- Function permissions
revoke execute on function public.create_booking(uuid, text, int, timestamptz, uuid, text) from public, anon;
revoke execute on function public.cancel_booking(uuid) from public, anon;
revoke execute on function public.confirm_booking_payment(uuid, text) from public, anon, authenticated;
revoke execute on function public.expire_bookings() from public, anon, authenticated;
revoke execute on function public.process_gate_event(uuid, text, text, text, uuid, text) from public, anon, authenticated;

grant execute on function public.quote_price(uuid, int, timestamptz, text) to anon, authenticated;
grant execute on function public.zone_availability(uuid) to anon, authenticated;
grant execute on function public.create_booking(uuid, text, int, timestamptz, uuid, text) to authenticated;
grant execute on function public.cancel_booking(uuid) to authenticated;
grant execute on function public.confirm_booking_payment(uuid, text) to service_role;
grant execute on function public.expire_bookings() to service_role;
grant execute on function public.process_gate_event(uuid, text, text, text, uuid, text) to service_role;
