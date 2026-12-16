# ParkAhead go-live checklist

Everything needed to take ParkAhead from the demo to a real site, in order. Each step says **where** to do it and **what to copy where**. Nothing secret ever goes in the repo or in a chat.

Rough running cost at launch: Supabase free tier, Vercel Hobby (free), Razorpay per-transaction fees only, Google Play US$25 once, Apple Developer US$99 a year (only when you add iOS).

---

## 1. Supabase (database, sign-in, server functions)

1. Create a project at supabase.com. Region: **Mumbai (ap-south-1)**. Save the database password.
2. **Database → Extensions:** turn on `pg_cron` and `pg_net`.
3. **Authentication → Sign In / Providers → Email:** keep Email on. Sign-in uses a 6-digit code, not a link.
4. **Authentication → Emails → Templates:** in both **Magic link** and **Confirm signup**, replace the body with a code, for example:
   `<h2>Your ParkAhead code</h2><p>Enter this code in the app: <strong>{{ .Token }}</strong></p><p>It expires in 1 hour.</p>`
5. **Authentication → Emails → SMTP:** add your own SMTP (Amazon SES, Brevo, Zoho, etc.). Supabase's built-in mailer is for testing only and sends very few emails an hour.
6. **Authentication → URL configuration:** Site URL = your dashboard address from step 3 (e.g. `https://ops.parkahead.in`).
7. Note these (**Project Settings → API / General**): project ref, project URL, anon key.
8. Create an access token at **Account → Access tokens** (for GitHub to deploy).

## 2. GitHub secrets (repo → Settings → Secrets and variables → Actions)

Create an environment named **production** (Settings → Environments) and add the deploy secrets there. Generate random values with `openssl rand -hex 32`.

| Secret | Value | Used by |
|---|---|---|
| `SUPABASE_ACCESS_TOKEN` | token from 1.8 | deploy |
| `SUPABASE_PROJECT_REF` | project ref | deploy |
| `SUPABASE_DB_PASSWORD` | database password | deploy |
| `QR_SIGNING_SECRET` | random 64 hex | deploy (signs QR codes) |
| `PARKAHEAD_WORKER_KEY` | random 64 hex | deploy (scheduler → payments worker) |
| `PARKAHEAD_CHECKOUT_URL` | `https://<dashboard>/pay` | deploy (Razorpay page) |
| `PROD_RAZORPAY_KEY_ID` | `rzp_live_…` (step 4) | deploy only |
| `PROD_RAZORPAY_KEY_SECRET` | live key secret | deploy only |
| `PROD_RAZORPAY_WEBHOOK_SECRET` | webhook secret you choose in step 4 | deploy only |
| `PROD_SUPABASE_URL` | project URL | live app build |
| `PROD_SUPABASE_ANON_KEY` | anon key (public by design) | live app build |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | step 5 | signed Android builds |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | **test keys only** (`rzp_test_…`) | CI tests and demo |

Repository **variable** (Variables tab, not secret): `PROD_WEB_URL` = dashboard address, so the app links to the privacy policy and terms.

> CI refuses to run with a live key in `RAZORPAY_KEY_ID`. Live keys live only in the `PROD_*` secrets, which only the deploy workflow reads.

## 3. Operator website on Vercel (dashboard, Razorpay page, privacy, terms)

1. vercel.com → **Add New → Project** → import `ShikharMehta/Parkahead`. **Root directory:** `dashboard`. Framework: Next.js (detected).
2. Environment variables:
   - `NEXT_PUBLIC_PARKAHEAD_MODE` = `supabase`
   - `NEXT_PUBLIC_SUPABASE_URL` = project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = anon key
   - `NEXT_PUBLIC_LEGAL_ENTITY` = your company or proprietor name (shown on privacy and terms)
   - `NEXT_PUBLIC_SUPPORT_EMAIL` = support address
3. Deploy, then add your domain (e.g. `ops.parkahead.in`). Check `/privacy`, `/terms` and `/pay` open.
4. Have the privacy policy and terms reviewed by a lawyer before launch; they are a solid starting draft, not legal advice.

## 4. Razorpay (live)

1. Complete KYC and activate the live account. Website for KYC: the Vercel address (it shows privacy, terms and contact).
2. Ask Razorpay to enable **Route** (it pays each mall its share automatically).
3. **Settings → API keys → live:** generate keys → `PROD_RAZORPAY_KEY_ID` / `PROD_RAZORPAY_KEY_SECRET`.
4. **Settings → Webhooks → Add:** URL `https://<project-ref>.supabase.co/functions/v1/razorpay-webhook`; secret = a random value you also save as `PROD_RAZORPAY_WEBHOOK_SECRET`; events: `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`.
5. For each mall: **Route → Linked accounts → create** with the mall's bank details. Copy its `acc_…` id into that site's dashboard **Settings → Razorpay account** (ParkAhead admin only).

## 5. Android signing key (once, keep forever)

On your laptop (Java installed):

```
keytool -genkey -v -keystore parkahead-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
```

- Base64 it (`base64 -w0 parkahead-upload.jks` on Linux/Mac, `certutil -encode` on Windows) → `ANDROID_KEYSTORE_BASE64`.
- Passwords and alias → the other three `ANDROID_*` secrets.
- Back the `.jks` file and passwords up somewhere safe outside GitHub. Losing it means asking Google to reset the upload key.

## 6. Deploy

1. GitHub → **Actions → Deploy to Supabase → Run workflow**. It applies the migrations, sets the function secrets, deploys all seven functions and schedules the payments worker every minute. Its summary lists the function URLs.
2. Push any commit (or re-run CI). With `PROD_SUPABASE_URL` set, CI also builds **parkahead-android-live**: `parkahead.aab` for the Play Store and `parkahead-live.apk` for testing.
3. Do **not** run `supabase/seed.sql` in production; it contains demo keys.

## 7. First admin and first site

1. Sign in to the dashboard once with your email (code by email). This creates your user.
2. Supabase **SQL editor**:
   ```sql
   select public.admin_make_platform_admin('you@yourcompany.com');
   ```
3. Create the site (adjust levels, zones and price):
   ```sql
   select public.admin_create_site('{
     "name": "DLF Mall of India", "slug": "dlf-moi", "city": "Noida", "address": "Sector 18",
     "latitude": 28.5672, "longitude": 77.3211,
     "levels": [
       {"name": "P1", "zones": [{"code": "P1-A", "slots": 84, "app_zone": true}, {"code": "P1-B", "slots": 83}]}
     ],
     "tariff": {"name": "Weekday", "mode": "flat_window", "config": {"window_minutes": 720, "price": 70, "repeat": true}}
   }');
   ```
   Save the returned `site_id`. The returned `webhook_secret` goes to the mall's ANPR vendor only.
4. Invite the mall's staff (works before they sign up):
   ```sql
   select public.admin_add_member('<site_id>', 'manager@mall.com', 'manager');
   ```
5. QR gates (only where there is no ANPR):
   ```sql
   select public.admin_create_qr_gate('<site_id>', 'Q1-ENTRY', 'entry');
   ```
   The returned `gk_…` key is shown once; put it in the scanner's config.
6. In the dashboard, check the price (Pricing), app zones (Zones), booking fee, commission and Razorpay account (Settings).

## 8. Google Play

1. Create a developer account at play.google.com/console (US$25 once; ID verification). A personal account must run a closed test with 12 testers for 14 days before production; an organisation account (needs a D-U-N-S number) skips that.
2. **Create app** → ParkAhead, free.
3. **App content:** privacy policy URL `https://<dashboard>/privacy`; Data safety (email, vehicle number, purchase history; collected, shared with the car park operator and payment processor, encrypted in transit, deletable); **account deletion URL** = `https://<dashboard>/privacy#your-rights` (the app also has **Settings → Delete my account**); no ads; target audience 18+.
4. **App signing:** let Google manage the app signing key; your `.jks` is the upload key.
5. Upload `parkahead.aab` to **Testing → Closed testing**, add testers, then promote to production.
6. Store listing: name, short description, icon (`app/assets/icon/icon.png`), at least 2 phone screenshots (`docs/app-screens.png` shows the layout).

## 9. iPhone (later)

Needs a Mac with Xcode and an Apple Developer account (US$99 a year). Run `bash tool/ensure_platforms.sh`, open `app/ios/Runner.xcworkspace`, set the team and bundle id `com.parkahead.app`, then build with the same `--dart-define` values as the Android live build.

## 10. Before the first real car

- [ ] Book, pay ₹1 (temporary test price), drive in and out at the real gate, refund it.
- [ ] Payment lands in Razorpay; the mall's share appears in its linked account after settlement.
- [ ] A no-show expires after the hold time; overstay is charged as set.
- [ ] Gate log in the dashboard shows the entries.
- [ ] Support email answered; gate help-point staff know the app exists.
