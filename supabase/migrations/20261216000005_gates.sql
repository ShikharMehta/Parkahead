-- ParkAhead: gate devices and site integrations.

-- QR scanners (and, for reference, a site's ANPR lanes). Each scanner
-- authenticates with a device key; only its SHA-256 hash is stored.
create table public.gates (
  id               uuid primary key default gen_random_uuid(),
  site_id          uuid not null references public.sites(id) on delete cascade,
  code             text not null,
  direction        text not null check (direction in ('entry','exit')),
  kind             text not null check (kind in ('qr','anpr')),
  device_key_hash  text unique,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (site_id, code)
);

-- How each site's own parking system talks to ParkAhead.
-- adapter = 'mock' until the mall signs up; then its vendor adapter.
-- webhook_secret signs every event the site sends. Service role only.
create table public.site_integrations (
  site_id         uuid primary key references public.sites(id) on delete cascade,
  adapter         text not null default 'mock',
  webhook_secret  text not null,
  is_active       boolean not null default true,
  updated_at      timestamptz not null default now()
);

alter table public.gates enable row level security;
alter table public.site_integrations enable row level security;

create policy gates_read on public.gates for select to authenticated
  using (public.is_site_member(site_id));
-- site_integrations: no policies, so only the service role can read secrets.
