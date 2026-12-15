# ParkAhead

Book a parking space at a mall, hospital or shopping complex up to 30 minutes ahead, pay by UPI, and drive in and out with no staff. ParkAhead plugs into each site's existing ANPR cameras and barriers; where a site has none, the driver scans a QR code at the gate.

**Status: Phase 1 (backend) complete.** Database, pricing engine, booking rules and gate logic, tested against Postgres with demo data for DLF Mall of India.

## How it works

- Each site has levels and zones. Zones marked `is_app_zone` are bookable in the app; the rest stay open for walk-ins. The demo mall reserves zone A on each of its 4 levels.
- A booking holds a space in an app zone. Capacity is tracked by counting bookings and gate events, so there are no sensors on individual slots.
- Prices are computed in the database from the site's tariffs and frozen on the booking.
- Bookings flow: `pending_payment` → `reserved` → `active` (entered) → `completed` (exited). Side exits: `payment_expired`, `no_show` (fee forfeited), `cancelled`.

## Configurable per site (`site_settings`)

| Setting | Demo value | Meaning |
|---|---|---|
| `booking_fee` | ₹10 | Flat fee per booking |
| `booking_fee_payer` | driver | `driver` adds it to the price; `site` deducts it from the site's payout |
| `commission_pct` | 15 | Platform commission on the parking fee |
| `min_commission` / `max_commission` | 0 / none | Floor and cap per booking |
| `max_advance_minutes` | 30 | How far ahead a booking can start |
| `hold_minutes` | 60 | Space held after start time; then `no_show` |
| `no_show_refund_pct` | 0 | Fee forfeited on no-show |
| `early_entry_minutes` | 15 | How early before start a car may enter |
| `overstay_grace_minutes` | 10 | Free minutes past the booked end |
| `overstay_block_price` / `_minutes` | none / 60 | Fixed price per block; if none, overstay is priced at tariff rates |
| `overstay_exit_policy` | allow_and_bill | Or `block_until_paid` to hold the barrier |

## Tariffs (`tariffs`)

The highest-priority active tariff matching the zone type, day of week and time of day (site local time) applies.

- `flat_window`: `{"price":70,"window_minutes":720,"repeat":true}`, i.e. ₹70 per started 12 hours
- `hourly`: `{"slabs":[{"minutes":60,"price":40},{"per_hour":20}],"daily_cap":200}`
- Optional in both: `free_minutes`, `multiplier` (peak pricing), `zone_surcharge` (e.g. `{"ev":50}`)

Demo tariffs are sample values, not the mall's actual rates: ₹70 per 12 hrs on weekdays, ₹100 per 12 hrs at weekends.

## Database API

| Function | Who calls it | Purpose |
|---|---|---|
| `quote_price(site, minutes, start_at, zone_type)` | App (anyone) | Price breakdown before booking |
| `zone_availability(site)` | App (anyone) | Free spaces per app zone |
| `create_booking(site, plate, minutes, start_at, level, zone_type)` | Signed-in driver | Picks an app zone, freezes the price, starts a 10-min payment window |
| `cancel_booking(booking)` | Driver | Cancel an unpaid booking |
| `confirm_booking_payment(booking, payment_id)` | Payment webhook (service role) | Marks the booking `reserved` |
| `process_gate_event(site, gate, direction, plate, booking, source)` | Site integration / QR service (service role) | Entry and exit decisions, overstay billing |
| `expire_bookings()` | Scheduler, every minute | Expires unpaid bookings and releases no-shows |

Gate decisions: `allow`, `not_app_booking` (walk-in, the site's own system decides), `too_early`, `pay_overstay`.

## Project layout

```
supabase/migrations/   schema, functions, row-level security, scheduler
supabase/seed.sql      DLF Mall of India demo: 4 levels x 6 zones, 2,000 spaces
tests/                 19 tests on an embedded Postgres (PGlite)
```

## Run the tests

```
npm install
npm test
```

## Deploy to Supabase

1. Create a Supabase project and enable the `pg_cron` extension.
2. Install the Supabase CLI, then `supabase link --project-ref <your-ref>`.
3. `supabase db push` applies the migrations; run `supabase/seed.sql` in the SQL editor for demo data.

Keys stay in Supabase and your local `.env`, never in the repo.

## Next phases

2. Mock mall integration: mock site API, signed QR codes, gate simulator
3. Driver app (Flutter, Android and iOS)
4. Operator dashboard (Next.js)
5. Razorpay payments with split settlement
6. Notifications, hardening, deployment
