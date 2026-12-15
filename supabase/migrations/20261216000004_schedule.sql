-- ParkAhead: run booking expiry every minute.
-- Requires the pg_cron extension (Supabase: Database > Extensions > pg_cron).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('parkahead-expire-bookings', '* * * * *', 'select public.expire_bookings()');
  else
    raise notice 'pg_cron not available: schedule public.expire_bookings() another way';
  end if;
end $$;
