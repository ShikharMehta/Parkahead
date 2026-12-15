-- ParkAhead: core schema
-- Sites (malls, hospitals, complexes) -> levels -> zones. Only zones flagged
-- is_app_zone are bookable in the app; the rest stay open for walk-ins.

create type public.booking_status as enum (
  'pending_payment',  -- created, waiting for payment
  'reserved',         -- paid, space held until hold_until
  'active',           -- vehicle entered
  'completed',        -- vehicle exited
  'no_show',          -- not used within the hold window; fee forfeited
  'cancelled',        -- cancelled before payment
  'payment_expired'   -- payment not completed in time
);

create table public.sites (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  city        text,
  address     text,
  latitude    numeric(9,6),
  longitude   numeric(9,6),
  timezone    text not null default 'Asia/Kolkata',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Every commercial and operational rule is configurable per site.
create table public.site_settings (
  site_id                 uuid primary key references public.sites(id) on delete cascade,
  booking_fee             numeric(10,2) not null default 10 check (booking_fee >= 0),
  booking_fee_payer       text not null default 'driver' check (booking_fee_payer in ('driver','site')),
  commission_pct          numeric(5,2) not null default 15 check (commission_pct between 0 and 100),
  min_commission          numeric(10,2) not null default 0 check (min_commission >= 0),
  max_commission          numeric(10,2) check (max_commission is null or max_commission >= 0),
  max_advance_minutes     int not null default 30 check (max_advance_minutes > 0),
  hold_minutes            int not null default 60 check (hold_minutes > 0),
  early_entry_minutes     int not null default 15 check (early_entry_minutes >= 0),
  payment_timeout_minutes int not null default 10 check (payment_timeout_minutes > 0),
  no_show_refund_pct      numeric(5,2) not null default 0 check (no_show_refund_pct between 0 and 100),
  -- Overstay: charged per block after a grace period. If block price is null,
  -- the overstay is priced by the site's tariff (extra time at tariff rates).
  overstay_grace_minutes  int not null default 10 check (overstay_grace_minutes >= 0),
  overstay_block_minutes  int not null default 60 check (overstay_block_minutes > 0),
  overstay_block_price    numeric(10,2) check (overstay_block_price is null or overstay_block_price >= 0),
  overstay_exit_policy    text not null default 'allow_and_bill'
                          check (overstay_exit_policy in ('allow_and_bill','block_until_paid')),
  updated_at              timestamptz not null default now()
);

create table public.levels (
  id        uuid primary key default gen_random_uuid(),
  site_id   uuid not null references public.sites(id) on delete cascade,
  name      text not null,
  ordinal   int not null,
  unique (site_id, ordinal)
);

create table public.zones (
  id           uuid primary key default gen_random_uuid(),
  site_id      uuid not null references public.sites(id) on delete cascade,
  level_id     uuid not null references public.levels(id) on delete cascade,
  code         text not null,
  total_slots  int not null check (total_slots >= 0),
  is_app_zone  boolean not null default false,
  zone_type    text not null default 'standard'
               check (zone_type in ('standard','ev','accessible','covered','premium')),
  is_active    boolean not null default true,
  unique (site_id, code)
);

-- Pricing rules. The highest-priority active tariff that matches the zone type,
-- day of week and time of day (site local time) at booking start wins.
-- mode = 'flat_window': {"price":70,"window_minutes":720,"repeat":true}
-- mode = 'hourly':      {"slabs":[{"minutes":60,"price":40},{"per_hour":20}],"daily_cap":200}
-- Optional in both:     "free_minutes", "multiplier", "zone_surcharge":{"ev":50}
create table public.tariffs (
  id            uuid primary key default gen_random_uuid(),
  site_id       uuid not null references public.sites(id) on delete cascade,
  name          text not null,
  mode          text not null check (mode in ('flat_window','hourly')),
  config        jsonb not null,
  zone_type     text,                 -- null = all zone types
  days_of_week  int[],                -- 0 = Sunday ... 6 = Saturday; null = every day
  start_time    time,                 -- null = all day
  end_time      time,
  valid_from    date,
  valid_to      date,
  priority      int not null default 0,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  phone       text,
  role        text not null default 'driver' check (role in ('driver','operator','admin')),
  created_at  timestamptz not null default now()
);

create table public.site_members (
  site_id  uuid not null references public.sites(id) on delete cascade,
  user_id  uuid not null references auth.users(id) on delete cascade,
  role     text not null default 'manager' check (role in ('owner','manager','viewer')),
  primary key (site_id, user_id)
);

create table public.bookings (
  id                  uuid primary key default gen_random_uuid(),
  site_id             uuid not null references public.sites(id),
  zone_id             uuid not null references public.zones(id),
  user_id             uuid references auth.users(id),
  vehicle_plate       text not null,
  status              public.booking_status not null default 'pending_payment',
  start_at            timestamptz not null,
  duration_minutes    int not null check (duration_minutes > 0),
  planned_end_at      timestamptz not null,
  hold_until          timestamptz not null,
  payment_expires_at  timestamptz,
  tariff_id           uuid references public.tariffs(id),
  -- Money, frozen at booking time
  parking_fee         numeric(10,2) not null,
  booking_fee         numeric(10,2) not null,
  commission          numeric(10,2) not null,
  site_payout         numeric(10,2) not null,
  platform_revenue    numeric(10,2) not null,
  total_payable       numeric(10,2) not null,
  price_breakdown     jsonb not null default '{}',
  qr_nonce            text not null default replace(gen_random_uuid()::text, '-', ''),
  -- Lifecycle
  entered_at          timestamptz,
  exited_at           timestamptz,
  overstay_minutes    int not null default 0,
  overstay_fee        numeric(10,2) not null default 0,
  overstay_commission numeric(10,2) not null default 0,
  overstay_paid       boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index bookings_zone_status_idx on public.bookings (zone_id, status);
create index bookings_site_plate_idx  on public.bookings (site_id, vehicle_plate, status);
create index bookings_user_idx        on public.bookings (user_id, created_at desc);
create index bookings_expiry_idx      on public.bookings (status, hold_until);

create table public.payments (
  id                   uuid primary key default gen_random_uuid(),
  booking_id           uuid not null references public.bookings(id) on delete cascade,
  kind                 text not null check (kind in ('booking','overstay')),
  amount               numeric(10,2) not null,
  status               text not null default 'created' check (status in ('created','paid','failed','refunded')),
  provider             text not null default 'razorpay',
  provider_order_id    text,
  provider_payment_id  text,
  created_at           timestamptz not null default now(),
  paid_at              timestamptz
);

create index payments_booking_idx on public.payments (booking_id);

-- Every entry/exit signal from a site's ANPR system or a QR scanner.
create table public.gate_events (
  id          bigint generated always as identity primary key,
  site_id     uuid not null references public.sites(id),
  gate_code   text not null,
  direction   text not null check (direction in ('entry','exit')),
  plate       text,
  booking_id  uuid references public.bookings(id),
  source      text not null check (source in ('anpr','qr','mock')),
  decision    text not null,
  detail      jsonb not null default '{}',
  created_at  timestamptz not null default now()
);

create index gate_events_site_idx on public.gate_events (site_id, created_at desc);
