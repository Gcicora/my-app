-- BorderWorth initial schema
--
-- Design notes:
--
--  * The app is LOCAL-FIRST and anonymous. Every table below is optional from
--    the client's point of view — a user who never signs in keeps everything in
--    on-device storage and the app is fully functional. These tables exist for
--    (a) the server-side provider cache, which benefits every user, and
--    (b) opt-in sync once authentication is enabled.
--
--  * Money is stored as INTEGER MINOR UNITS (cents), never NUMERIC or FLOAT,
--    matching the calculation engine exactly. Rates are stored as BIGINT nano
--    units (1e-9) for the same reason.
--
--  * Every row carries provider/source metadata, a confidence value where one
--    applies, and the rule version that produced it, so any stored result can
--    be re-explained later.
--
--  * Soft deletion via `deleted_at` on user-owned records; hard deletion is
--    still available and is what the "delete my data" action performs.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type province_code as enum (
  'AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT'
);

create type currency_code as enum ('CAD', 'USD');

create type verdict_kind as enum ('BUY', 'MAYBE', 'SKIP', 'BLOCKED');

create type scan_kind as enum ('barcode', 'photo', 'manual', 'receipt');

create type traveller_kind as enum ('adult', 'dependent');

create type match_tier as enum (
  'exact_upc','exact_model','brand_title_size','brand_close_title','similar_only'
);

create type rate_kind as enum ('official_reference', 'user_entered', 'demo');

create type taxability_kind as enum ('taxable', 'exempt', 'reduced', 'unknown');

-- ---------------------------------------------------------------------------
-- Shared trigger: keep updated_at honest
-- ---------------------------------------------------------------------------

create or replace function set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Rule versions
-- ---------------------------------------------------------------------------

-- Mirrors the rule sets in packages/calculation-engine/src/rules so a stored
-- result can name the exact rules that produced it, including the date those
-- rules were last verified against the official source.
create table rule_version (
  id                text primary key,
  effective_date    date not null,
  description       text,
  source_names      text[] not null default '{}',
  last_verified_at  date not null,
  verification_method text not null check (verification_method in ('direct', 'search_summary')),
  created_at        timestamptz not null default now()
);

comment on column rule_version.verification_method is
  'direct = official source fetched and read; search_summary = verified indirectly and MUST be re-checked before production.';

-- ---------------------------------------------------------------------------
-- User profile and settings
-- ---------------------------------------------------------------------------

create table user_profile (
  id                uuid primary key default gen_random_uuid(),
  -- Null until authentication is enabled; anonymous local users have no row.
  auth_user_id      uuid unique,
  display_name      text,
  province_code     province_code not null default 'QC',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz
);

create trigger user_profile_updated_at
  before update on user_profile
  for each row execute function set_updated_at();

create table app_settings (
  id                     uuid primary key default gen_random_uuid(),
  user_profile_id        uuid not null references user_profile(id) on delete cascade,
  language               text not null default 'system' check (language in ('en','fr','system')),
  theme_preference       text not null default 'system' check (theme_preference in ('light','dark','system')),
  time_format            text not null default 'system' check (time_format in ('12h','24h','system')),
  province_code          province_code not null default 'QC',
  default_us_state_code  text not null default 'VT',
  card_markup_percent    numeric(5,3) not null default 2.5 check (card_markup_percent >= 0 and card_markup_percent <= 20),
  min_savings_cad_minor  integer not null default 1000 check (min_savings_cad_minor >= 0),
  min_savings_percent    numeric(5,2) not null default 10 check (min_savings_percent >= 0 and min_savings_percent <= 100),
  demo_mode              boolean not null default true,
  -- Analytics is opt-IN. The default must never be true.
  analytics_enabled      boolean not null default false,
  reduced_motion         boolean not null default false,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (user_profile_id)
);

create trigger app_settings_updated_at
  before update on app_settings
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- Exchange rates
-- ---------------------------------------------------------------------------

create table exchange_rate_snapshot (
  id                      uuid primary key default gen_random_uuid(),
  -- Nano units: 1.3600 is stored as 1_360_000_000.
  base_usd_cad_rate_nano  bigint not null check (base_usd_cad_rate_nano > 0),
  observation_date        date not null,
  retrieved_at            timestamptz not null default now(),
  provider                text not null,
  is_fallback_observation boolean not null default false,
  kind                    rate_kind not null default 'official_reference',
  created_at              timestamptz not null default now()
);

-- One authoritative snapshot per provider per observation date.
create unique index exchange_rate_snapshot_provider_date
  on exchange_rate_snapshot (provider, observation_date)
  where kind = 'official_reference';

create index exchange_rate_snapshot_recent
  on exchange_rate_snapshot (observation_date desc);

-- ---------------------------------------------------------------------------
-- Trips and travellers
-- ---------------------------------------------------------------------------

create table trip (
  id                        uuid primary key default gen_random_uuid(),
  user_profile_id           uuid references user_profile(id) on delete cascade,
  name                      text not null,
  -- Exact instants, not dates: the exemption depends on elapsed hours.
  departure_at              timestamptz not null,
  return_at                 timestamptz,
  province_code             province_code not null,
  us_state_codes            text[] not null default '{}',
  card_markup_percent       numeric(5,3) not null default 2.5 check (card_markup_percent >= 0),
  exchange_rate_snapshot_id uuid references exchange_rate_snapshot(id),
  rule_version_id           text references rule_version(id),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  deleted_at                timestamptz,
  constraint trip_return_after_departure
    check (return_at is null or return_at >= departure_at)
);

create trigger trip_updated_at
  before update on trip
  for each row execute function set_updated_at();

create index trip_user_active on trip (user_profile_id) where deleted_at is null;

create table traveller (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references trip(id) on delete cascade,
  display_name text not null,
  -- Organisational only. It does NOT change the exemption amount: CBSA personal
  -- exemptions are per person regardless of age.
  kind         traveller_kind not null default 'adult',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

create trigger traveller_updated_at
  before update on traveller
  for each row execute function set_updated_at();

create index traveller_trip on traveller (trip_id) where deleted_at is null;

-- ---------------------------------------------------------------------------
-- Products
-- ---------------------------------------------------------------------------

create table product (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  brand              text,
  model              text,
  variant            text,
  category           text not null default 'unknown',
  raw_category       text,
  package_quantity   numeric(12,4) check (package_quantity is null or package_quantity > 0),
  package_unit       text,
  country_of_origin  text,
  image_urls         text[] not null default '{}',
  source             text not null default 'manual',
  confidence         numeric(4,3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz
);

create trigger product_updated_at
  before update on product
  for each row execute function set_updated_at();

create table product_identifier (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references product(id) on delete cascade,
  -- Canonical GTIN-13 so a UPC-A and its EAN-13 form are the same identifier.
  gtin13      text not null check (gtin13 ~ '^\d{13}$'),
  raw_value   text not null,
  format      text not null default 'unknown',
  checksum_valid boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (product_id, gtin13)
);

create index product_identifier_gtin on product_identifier (gtin13);

-- ---------------------------------------------------------------------------
-- Scans
-- ---------------------------------------------------------------------------

create table scan (
  id               uuid primary key default gen_random_uuid(),
  user_profile_id  uuid references user_profile(id) on delete cascade,
  trip_id          uuid references trip(id) on delete set null,
  product_id       uuid references product(id) on delete set null,
  kind             scan_kind not null,
  barcode          text,
  -- Photos are NOT stored by default. This holds a path only when the user has
  -- explicitly chosen to keep the image; the extraction pipeline always deletes
  -- its temporary copy.
  stored_image_path text,
  extraction       jsonb,
  confidence       numeric(4,3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  source           text not null default 'manual',
  created_at       timestamptz not null default now(),
  deleted_at       timestamptz
);

create index scan_user_recent on scan (user_profile_id, created_at desc) where deleted_at is null;

-- ---------------------------------------------------------------------------
-- Tax and customs estimates
-- ---------------------------------------------------------------------------

create table sales_tax_estimate (
  id                     uuid primary key default gen_random_uuid(),
  state_code             text not null,
  zip_code               text,
  city                   text,
  state_rate_nano        bigint not null default 0 check (state_rate_nano >= 0),
  county_rate_nano       bigint not null default 0 check (county_rate_nano >= 0),
  city_rate_nano         bigint not null default 0 check (city_rate_nano >= 0),
  special_rate_nano      bigint not null default 0 check (special_rate_nano >= 0),
  combined_rate_nano     bigint not null default 0 check (combined_rate_nano >= 0),
  taxability             taxability_kind not null default 'taxable',
  exemption_threshold_minor integer,
  source                 text not null,
  confidence             numeric(4,3) not null check (confidence >= 0 and confidence <= 1),
  effective_date         date,
  -- Must be true whenever the rate is a state average rather than a resolved
  -- local rate. The UI relies on this to avoid presenting a guess as exact.
  is_state_level_approximation boolean not null default true,
  created_at             timestamptz not null default now()
);

create table customs_estimate (
  id                       uuid primary key default gen_random_uuid(),
  province_code            province_code not null,
  category                 text not null,
  exempt_value_cad_minor   integer not null default 0,
  dutiable_value_cad_minor integer not null default 0 check (dutiable_value_cad_minor >= 0),
  country_of_origin        text,
  cusma_eligibility        text not null default 'unknown'
                             check (cusma_eligibility in ('eligible','not_eligible','unknown')),
  -- Low and high scenarios: an estimate is a RANGE whenever origin or tariff
  -- classification is uncertain. `expected` mirrors the high (conservative) case.
  low_duty_cad_minor       integer not null default 0,
  low_total_cad_minor      integer not null default 0,
  high_duty_cad_minor      integer not null default 0,
  high_total_cad_minor     integer not null default 0,
  expected_total_cad_minor integer not null default 0,
  gst_hst_cad_minor        integer not null default 0,
  pst_qst_cad_minor        integer not null default 0,
  surtax_cad_minor         integer not null default 0,
  is_range                 boolean not null default false,
  assumptions              jsonb not null default '[]'::jsonb,
  confidence               numeric(4,3) not null check (confidence >= 0 and confidence <= 1),
  rule_version_id          text references rule_version(id),
  source_last_verified_at  date,
  created_at               timestamptz not null default now(),
  constraint customs_estimate_range_ordered
    check (high_total_cad_minor >= low_total_cad_minor)
);

-- ---------------------------------------------------------------------------
-- Retail offers and comparison
-- ---------------------------------------------------------------------------

create table retail_offer (
  id                    uuid primary key default gen_random_uuid(),
  product_id            uuid references product(id) on delete cascade,
  retailer              text not null,
  title                 text not null,
  price_cad_minor       integer not null check (price_cad_minor >= 0),
  shipping_cad_minor    integer check (shipping_cad_minor is null or shipping_cad_minor >= 0),
  availability          text not null default 'unknown'
                          check (availability in ('in_stock','out_of_stock','unknown')),
  package_quantity      numeric(12,4),
  package_unit          text,
  url                   text,
  match_tier            match_tier not null default 'similar_only',
  match_score           numeric(4,3) not null default 0 check (match_score >= 0 and match_score <= 1),
  match_explanation_key text not null default 'match.similar_only',
  source                text not null,
  is_demo_data          boolean not null default false,
  retrieved_at          timestamptz not null default now(),
  created_at            timestamptz not null default now()
);

create index retail_offer_product on retail_offer (product_id, match_score desc);

create table comparison_result (
  id                          uuid primary key default gen_random_uuid(),
  basket_item_id              uuid,
  selected_offer_id           uuid references retail_offer(id) on delete set null,
  us_checkout_total_usd_minor integer not null,
  us_checkout_total_cad_minor integer not null,
  border_total_cad_minor      integer not null default 0,
  all_in_us_cad_minor         integer not null,
  canadian_checkout_cad_minor integer,
  savings_cad_minor           integer not null default 0,
  savings_percent             numeric(8,3),
  verdict                     verdict_kind not null,
  reasons                     jsonb not null default '[]'::jsonb,
  confidence                  numeric(4,3) not null check (confidence >= 0 and confidence <= 1),
  rule_version_id             text references rule_version(id),
  exchange_rate_snapshot_id   uuid references exchange_rate_snapshot(id),
  created_at                  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Basket
-- ---------------------------------------------------------------------------

create table basket_item (
  id                          uuid primary key default gen_random_uuid(),
  trip_id                     uuid not null references trip(id) on delete cascade,
  -- Exactly one traveller. This column is what makes exemption pooling
  -- structurally impossible: an item cannot be split across travellers.
  traveller_id                uuid not null references traveller(id) on delete cascade,
  product_id                  uuid references product(id) on delete set null,
  quantity                    integer not null default 1 check (quantity > 0),
  us_shelf_price_usd_minor    integer not null check (us_shelf_price_usd_minor >= 0),
  us_sale_price_usd_minor     integer check (us_sale_price_usd_minor is null or us_sale_price_usd_minor >= 0),
  us_state_code               text not null,
  zip_code                    text,
  manual_sales_tax_rate_nano  bigint check (manual_sales_tax_rate_nano is null or manual_sales_tax_rate_nano >= 0),
  canadian_price_cad_minor    integer check (canadian_price_cad_minor is null or canadian_price_cad_minor >= 0),
  canadian_retailer           text,
  selected_offer_id           uuid references retail_offer(id) on delete set null,
  sales_tax_estimate_id       uuid references sales_tax_estimate(id) on delete set null,
  customs_estimate_id         uuid references customs_estimate(id) on delete set null,
  accompanies                 boolean not null default true,
  has_receipt                 boolean not null default false,
  notes                       text,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  deleted_at                  timestamptz,
  constraint basket_item_sale_not_above_shelf
    check (us_sale_price_usd_minor is null or us_sale_price_usd_minor <= us_shelf_price_usd_minor)
);

create trigger basket_item_updated_at
  before update on basket_item
  for each row execute function set_updated_at();

create index basket_item_trip on basket_item (trip_id) where deleted_at is null;
create index basket_item_traveller on basket_item (traveller_id) where deleted_at is null;

alter table comparison_result
  add constraint comparison_result_basket_item_fk
  foreign key (basket_item_id) references basket_item(id) on delete cascade;

-- ---------------------------------------------------------------------------
-- Receipts
-- ---------------------------------------------------------------------------

create table receipt (
  id               uuid primary key default gen_random_uuid(),
  trip_id          uuid references trip(id) on delete cascade,
  retailer         text,
  purchased_at     timestamptz,
  currency         currency_code not null default 'USD',
  subtotal_minor   integer,
  sales_tax_minor  integer,
  total_minor      integer,
  source           text not null default 'manual',
  confidence       numeric(4,3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  -- Set only when the user explicitly saves the image.
  stored_image_path text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);

create trigger receipt_updated_at
  before update on receipt
  for each row execute function set_updated_at();

create table receipt_line (
  id                uuid primary key default gen_random_uuid(),
  receipt_id        uuid not null references receipt(id) on delete cascade,
  -- Set once the user confirms which basket item this line belongs to.
  basket_item_id    uuid references basket_item(id) on delete set null,
  description       text,
  quantity          numeric(12,4),
  unit_price_minor  integer,
  discount_minor    integer,
  line_total_minor  integer,
  confidence        numeric(4,3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  -- OCR output is never auto-accepted; this flips only after the user confirms.
  is_confirmed      boolean not null default false,
  created_at        timestamptz not null default now()
);

create index receipt_line_receipt on receipt_line (receipt_id);

-- ---------------------------------------------------------------------------
-- Provider cache
-- ---------------------------------------------------------------------------

-- Shared server-side cache for barcode and pricing lookups. Cutting repeat
-- calls is both a cost control and a courtesy to free upstream services such as
-- Open Food Facts.
create table provider_cache (
  cache_key    text primary key,
  provider     text not null,
  payload      jsonb not null,
  stored_at    timestamptz not null default now(),
  expires_at   timestamptz not null,
  hit_count    integer not null default 0
);

create index provider_cache_expiry on provider_cache (expires_at);

-- ---------------------------------------------------------------------------
-- Rate limiting
-- ---------------------------------------------------------------------------

-- Fixed-window counters for the expensive endpoints. Keyed by a hash of the
-- caller identity so no raw IP or token is ever persisted.
create table rate_limit_counter (
  bucket_key    text not null,
  window_start  timestamptz not null,
  request_count integer not null default 0,
  primary key (bucket_key, window_start)
);

create index rate_limit_counter_window on rate_limit_counter (window_start);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

-- RLS is enabled everywhere with NO permissive policies by default. The anon
-- key therefore grants no direct table access at all; edge functions use the
-- service role. Policies for authenticated per-user access are added in the
-- migration that turns authentication on.

alter table user_profile        enable row level security;
alter table app_settings        enable row level security;
alter table trip                enable row level security;
alter table traveller           enable row level security;
alter table product             enable row level security;
alter table product_identifier  enable row level security;
alter table scan                enable row level security;
alter table sales_tax_estimate  enable row level security;
alter table customs_estimate    enable row level security;
alter table retail_offer        enable row level security;
alter table comparison_result   enable row level security;
alter table basket_item         enable row level security;
alter table receipt             enable row level security;
alter table receipt_line        enable row level security;
alter table provider_cache      enable row level security;
alter table rate_limit_counter  enable row level security;
alter table exchange_rate_snapshot enable row level security;
alter table rule_version        enable row level security;

-- Rule versions are public reference data: safe and useful to read anonymously.
create policy rule_version_public_read on rule_version
  for select to anon, authenticated using (true);

-- Exchange-rate snapshots are public reference data too.
create policy exchange_rate_public_read on exchange_rate_snapshot
  for select to anon, authenticated using (true);
