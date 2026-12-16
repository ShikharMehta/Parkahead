# ParkAhead

Book a parking space at a mall, hospital or shopping complex up to 30 minutes ahead, pay by UPI, and drive in and out with no staff. ParkAhead plugs into each site's existing ANPR cameras and barriers; where a site has none, the driver scans a QR code at the gate.

**Status: Phases 1–6 complete.** Backend (database, pricing, booking and gate rules), mock mall integration, signed QR codes, a local gate simulator, the Flutter driver app for Android and iOS, the operator dashboard for malls, Razorpay payments with the mall's share settled to it automatically, and production deployment: a one-click Supabase deploy, site onboarding, booking reminders, account deletion, privacy policy and terms, and signed Play Store builds. 66 backend tests and the app tests run on every push.

**Going live:** follow [GO-LIVE.md](GO-LIVE.md), step by step.

## Try the demo

Needs Node.js 22 or later.

```
npm install
npm run demo
```

![Gate simulator](docs/simulator.png)

The server prints three addresses:

| Address | What it is |
|---|---|
| http://localhost:8787/ | Gate simulator |
| http://localhost:8787/app/ | Driver app (web build; see the driver app section) |
| http://localhost:8787/ops/ | Operator dashboard (run `npm run build:dashboard` once first) |

The demo starts with a sample day of bookings at the demo mall, so the dashboard has data. Start empty with `DEMO_SAMPLE=0 npm run demo`.

Open http://localhost:8787. The simulator runs the real gate handlers on an embedded Postgres, so no Supabase account is needed. You can book and pay (test mode), drive in through the mall's ANPR lane or a QR scanner, move the clock to trigger a no-show or an overstay, and watch the app zones and gate log update live.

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

## Driver app (Flutter)

![Driver app screens](docs/app-screens.png)

The app lives in `app/`. Screens: malls with live free spaces, booking with a live price, the ticket (zone, level, QR code, status that updates as you enter and leave), booking history and settings.

**Get the Android app:** every push to `main` builds an APK. Open the repo's **Actions** tab, pick the latest **CI** run, and download **parkahead-android-apk** under Artifacts.

**Demo mode** (default) talks to the demo server and needs no sign-in. Run `npm run demo` on your laptop, then in the app's Settings set the server to your laptop's Wi-Fi address, e.g. `http://192.168.1.20:8787` (phone and laptop on the same Wi-Fi). The Android emulator uses `http://10.0.2.2:8787` automatically.

**Live mode** talks to Supabase with email sign-in:

```
flutter build apk --dart-define=PARKAHEAD_MODE=supabase \
  --dart-define=SUPABASE_URL=https://<project>.supabase.co --dart-define=SUPABASE_ANON_KEY=<anon key>
```

Payment opens Razorpay checkout (see Payments); on the demo server without Razorpay keys it is simulated.

**Building locally:** install Flutter, then in `app/` run `./tool/ensure_platforms.sh` once (creates the Android, iOS and web folders with ParkAhead's settings), then `flutter run`. iOS builds need a Mac with Xcode.

## Operator dashboard (Next.js)

![Operator dashboard](docs/dashboard.png)

The dashboard lives in `dashboard/`. Pages:

- **Overview:** the day's bookings, money split, cars parked now, no-shows, overstay, bookings by hour, live app zones and gate activity (refreshes every 10 seconds)
- **Bookings:** search by vehicle number, filter by status and day
- **Pricing:** what drivers pay now, and an editor for flat or hourly prices, free periods, peak multipliers, days, times and zone types
- **Zones:** make any zone an app zone or return it to walk-ins, change space counts and zone types
- **Settings:** booking rules and overstay rules; ParkAhead's commercial terms

**Who can change what** (enforced in the database, not just the screen):

| | Mall owner / manager | Mall viewer | ParkAhead admin |
|---|---|---|---|
| See overview, bookings, prices, zones, settings | Yes | Yes | Yes, all sites |
| Change prices, zones, booking and overstay rules | Yes | No | Yes |
| Change booking fee and commission | No | No | Yes |

A zone with live bookings can't be shrunk below them, closed or taken out of the app, and a site always keeps one all-day price.

**Demo:** run `npm run build:dashboard` once, then `npm run demo` and open http://localhost:8787/ops/. Use the picker at the bottom left to switch between the mall manager and the ParkAhead admin.

**Live:** copy `dashboard/.env.example` to `dashboard/.env.local`, set `NEXT_PUBLIC_PARKAHEAD_MODE=supabase` with your Supabase URL and anon key, then deploy `dashboard/` to Vercel. Operators sign in with an email code; add them to `site_members` first (ParkAhead admins: `profiles.role = 'admin'`).

## Driver app API (`app-api` Edge Function)

| Route | Auth | Purpose |
|---|---|---|
| `GET /sites` | none | Malls with live free spaces in their app zones |
| `GET /quote?site_id=&minutes=&start_in=` | none | Price breakdown |
| `GET /bookings`, `GET /bookings/:id` | driver | My bookings |
| `POST /bookings` `{site_id, plate, minutes, start_in}` | driver | Create a booking (10-minute payment window) |
| `POST /bookings/:id/cancel` | driver | Cancel an unpaid booking |
| `POST /bookings/:id/qr` | driver | Signed QR code for a paid booking |
| `POST /bookings/:id/pay-test` | driver | Demo only; off unless `PARKAHEAD_TEST_PAYMENTS=true` |
| `DELETE /account` | driver | Erase my data and sign-in (refused while a booking is live or overstay is unpaid; money records are kept, anonymised) |

## Payments (Razorpay)

![Checkout page](docs/checkout.png)

1. The driver taps **Pay**. The server creates a Razorpay order for the booking. If the mall has a Razorpay Route linked account, the order carries a transfer of the mall's share (e.g. ₹59.50 of ₹80), which Razorpay settles to the mall after capture.
2. The app opens the hosted checkout page (the dashboard's `/pay`, with a 30-minute signed link). It works the same on Android, iOS and web: UPI, cards, net banking, wallets.
3. On success the page sends Razorpay's signature to the server, which checks it against **our** order id and confirms the booking. The ticket in the app updates by itself.
4. The `razorpay-webhook` function confirms the payment too, so it counts even if the driver closes the browser. Both paths are idempotent.

Edge cases handled:

| Case | What happens |
|---|---|
| Paid after the 10-minute payment window | Full refund, mall transfer reversed (`reverse_all`) |
| No-show | Fee kept; if the site sets a no-show refund %, that share of the parking fee is refunded |
| Overstay with "keep the barrier shut" | Exit holds; the app shows **Pay overstay**; the next exit scan opens |
| Overstay with "open and bill" | Gate opens; the amount shows as due in the app |
| Wrong amount or forged signature | Rejected |

Refunds are queued in the database and sent by the `payments-worker` function, which also expires bookings. Schedule it every few minutes (Supabase: Integrations → Cron → HTTP request) with header `x-worker-key`.

**Secrets** (never in the repo):

| Where | Name | Value |
|---|---|---|
| GitHub → Settings → Secrets → Actions | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Test keys; enables the live test-mode checks in CI |
| Laptop demo: `.env` next to `package.json` | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Test keys; the demo then uses real Razorpay test checkout |
| Supabase: `supabase secrets set` | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PARKAHEAD_CHECKOUT_URL`, `PARKAHEAD_WORKER_KEY` | Production |

The mall's linked account (`acc_...`) is set by a ParkAhead admin in the dashboard's Settings. Razorpay **Route** must be enabled on your Razorpay account for transfers.

## Gate integration (Edge Functions)

| Function | Called by | Auth | Purpose |
|---|---|---|---|
| `booking-qr` | Driver app | Supabase user token | Signed QR code for a paid booking |
| `gate-qr-scan` | QR scanner at a gate | `x-gate-key` device key (only its SHA-256 is stored) | Verifies the QR code, opens or keeps the barrier shut |
| `site-webhook` | The mall's parking system (ANPR) | HMAC signature with the site's secret | Reports a plate at a gate; reply says whether to open |

**QR codes** are `PA1.<payload>.<signature>` (HMAC-SHA256). They're issued once and stay valid until a day after the booked end, so they work in basements with no signal. Each code can open the entry once and the exit once.

**Site webhook** headers: `x-parkahead-site` (site id), `x-parkahead-timestamp` (unix seconds; events older than 5 minutes are refused), `x-parkahead-signature` (hex HMAC-SHA256 of `<timestamp>.<raw body>`). Body for the mock adapter:

```json
{ "gate_code": "G1-ENTRY", "direction": "entry", "plate": "UP16AB1234" }
```

Reply: `{"decision":"allow","open_barrier":true,...}`. `open_barrier: null` means the car is a walk-in and the mall's own system decides.

**Adapters:** each site's `site_integrations.adapter` is `mock` until the mall signs up. Add one adapter per parking-system vendor in `supabase/functions/_shared/adapters.ts`; nothing else changes.

## Project layout

```
supabase/migrations/        schema, functions, row-level security, scheduler, gates
supabase/seed.sql           DLF Mall of India demo: 4 levels x 6 zones, 2,000 spaces, demo gates
supabase/functions/         booking-qr, gate-qr-scan, site-webhook + shared handlers
supabase/functions/app-api  driver app REST API
supabase/functions/operator-api  operator dashboard REST API
dev/                        local demo server, gate simulator, embedded Postgres store
app/                        Flutter driver app (Android, iOS, web)
dashboard/                  Next.js operator dashboard (static export)
tests/                      66 backend tests on an embedded Postgres (PGlite) + live Razorpay test-mode checks
.github/workflows/ci.yml    tests, Deno type-check, dashboard build, app analysis, APK/AAB and web builds, screenshots
.github/workflows/deploy.yml  one-click production deploy to Supabase (run from the Actions tab)
GO-LIVE.md                  every account, secret and onboarding step for a real site
```

## Run the tests

```
npm install
npm test
```

## Phase 6: production

- **Deploy:** Actions → *Deploy to Supabase* → Run. Applies migrations, sets function secrets, deploys the seven functions, and schedules the payments worker (expiry, refunds and 90-day clean-up of walk-in gate reads) every minute.
- **Onboarding:** `admin_create_site`, `admin_add_member` (invite by email, linked on first sign-in), `admin_create_qr_gate`, `admin_rotate_webhook_secret`. Only a ParkAhead admin can run them (`admin_make_platform_admin`).
- **Driver app:** reminders 15 minutes before the hold ends and before the booked time ends; app icon; Settings links to privacy and terms and has *Delete my account*.
- **Website:** `/privacy` and `/terms` on the dashboard site (needed by Google Play and Razorpay). Set `NEXT_PUBLIC_LEGAL_ENTITY` and `NEXT_PUBLIC_SUPPORT_EMAIL`.
- **Store builds:** with `PROD_SUPABASE_URL` and the `ANDROID_*` secrets set, CI produces a signed `parkahead.aab` and live APK (artifact `parkahead-android-live`).

Full steps: [GO-LIVE.md](GO-LIVE.md).

Keys stay in Supabase, GitHub secrets and your local `.env`, never in the repo. The seed's scanner keys and webhook secret are **demo only**; never run `seed.sql` in production.
