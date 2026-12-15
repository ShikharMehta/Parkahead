-- ParkAhead demo data: DLF Mall of India, Noida.
-- 4 levels x 6 zones = 2,000 spaces. Zone A on each level is the app zone;
-- the other zones stay open for walk-ins. Tariffs below are sample values
-- for the demo, not the mall's actual rates.

insert into public.sites (id, name, slug, city, address, latitude, longitude, timezone)
values ('11111111-1111-4111-8111-111111111111', 'DLF Mall of India', 'dlf-mall-of-india-noida',
        'Noida', 'Sector 18, Noida, Uttar Pradesh', 28.567200, 77.321000, 'Asia/Kolkata');

insert into public.site_settings (site_id, booking_fee, booking_fee_payer, commission_pct, min_commission,
                                  max_advance_minutes, hold_minutes, overstay_grace_minutes,
                                  overstay_exit_policy, no_show_refund_pct)
values ('11111111-1111-4111-8111-111111111111', 10, 'driver', 15, 0, 30, 60, 10, 'allow_and_bill', 0);

insert into public.levels (site_id, name, ordinal)
select '11111111-1111-4111-8111-111111111111', 'P' || n, n from generate_series(1, 4) n;

-- 24 zones: 8 with 84 spaces and 16 with 83 spaces = 2,000
insert into public.zones (site_id, level_id, code, total_slots, is_app_zone)
select l.site_id, l.id, l.name || '-' || z.letter,
       case when z.idx <= 2 then 84 else 83 end,
       z.letter = 'A'
from public.levels l
cross join (select chr(64 + i) as letter, i as idx from generate_series(1, 6) i) z
where l.site_id = '11111111-1111-4111-8111-111111111111';

-- Gates. ANPR lanes belong to the mall's own system; QR scanners are the fallback.
-- DEMO-ONLY device keys and webhook secret below. Replace them for any real site.
insert into public.gates (site_id, code, direction, kind, device_key_hash) values
  ('11111111-1111-4111-8111-111111111111', 'G1-ENTRY', 'entry', 'anpr', null),
  ('11111111-1111-4111-8111-111111111111', 'G1-EXIT',  'exit',  'anpr', null),
  ('11111111-1111-4111-8111-111111111111', 'Q1-ENTRY', 'entry', 'qr', encode(sha256('demo-scanner-entry'::bytea), 'hex')),
  ('11111111-1111-4111-8111-111111111111', 'Q1-EXIT',  'exit',  'qr', encode(sha256('demo-scanner-exit'::bytea), 'hex'));

insert into public.site_integrations (site_id, adapter, webhook_secret)
values ('11111111-1111-4111-8111-111111111111', 'mock', 'demo-webhook-secret');

insert into public.tariffs (site_id, name, mode, config, days_of_week, priority) values
  ('11111111-1111-4111-8111-111111111111', 'Weekday: Rs 70 per 12 hrs', 'flat_window',
   '{"price":70,"window_minutes":720,"repeat":true}', null, 0),
  ('11111111-1111-4111-8111-111111111111', 'Weekend: Rs 100 per 12 hrs', 'flat_window',
   '{"price":100,"window_minutes":720,"repeat":true}', array[0,6], 10);
