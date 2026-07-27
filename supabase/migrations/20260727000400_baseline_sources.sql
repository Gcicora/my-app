-- Cross-source baseline validation.
--
-- Adds the provenance needed to tell genuine corroboration from one pipeline
-- reporting five times, plus a table recording each validated baseline so a
-- stored verdict can be re-explained later.

-- How much weight a source's word carries. This is about DIRECTNESS and
-- INDEPENDENCE, not brand quality: a retailer's own feed is a primary
-- observation, while an aggregator is reporting someone else's listing.
create type source_trust as enum (
  'primary_retailer',
  'aggregator',
  'community',
  'user',
  'demo'
);

create type baseline_status as enum (
  'corroborated',
  'single_source',
  'conflicting',
  'insufficient'
);

alter table retail_offer
  -- Stable id of the source SYSTEM. Two offers sharing this are NOT independent
  -- corroboration of each other, however many listings they represent.
  add column source_id text not null default 'unknown',
  add column source_trust source_trust not null default 'aggregator';

create index retail_offer_source on retail_offer (source_id);

-- Backfill provenance for rows written before this migration.
update retail_offer
set source_id = split_part(source, '#', 1)
where source_id = 'unknown';

update retail_offer set source_trust = 'demo' where is_demo_data = true;
update retail_offer set source_trust = 'user' where source_id = 'manual';
update retail_offer set source_trust = 'community' where source_id = 'open-prices';
update retail_offer set source_trust = 'primary_retailer'
  where source_id in ('amazon-ca', 'walmart-ca');

create table baseline_validation (
  id                        uuid primary key default gen_random_uuid(),
  basket_item_id            uuid references basket_item(id) on delete cascade,
  status                    baseline_status not null,
  -- Null only when status = 'insufficient'.
  consensus_price_cad_minor integer check (consensus_price_cad_minor is null or consensus_price_cad_minor >= 0),
  low_price_cad_minor       integer,
  high_price_cad_minor      integer,
  spread_percent            numeric(8,3),
  accepted_count            integer not null default 0 check (accepted_count >= 0),
  -- Distinct source SYSTEMS among the accepted observations. Corroboration
  -- requires >= 2; this is the number the verdict actually keys on.
  independent_source_count  integer not null default 0 check (independent_source_count >= 0),
  contributing_sources      jsonb not null default '[]'::jsonb,
  -- Rejected observations are retained, not discarded: a user who sees
  -- "Reseller C$1,899.99 — excluded, 192% above the others" can tell the app
  -- was being careful rather than lucky.
  rejected_observations     jsonb not null default '[]'::jsonb,
  confidence                numeric(4,3) not null check (confidence >= 0 and confidence <= 1),
  warning_keys              text[] not null default '{}',
  is_demo_data              boolean not null default false,
  created_at                timestamptz not null default now(),
  constraint baseline_range_ordered
    check (
      low_price_cad_minor is null
      or high_price_cad_minor is null
      or high_price_cad_minor >= low_price_cad_minor
    ),
  constraint baseline_consensus_present
    check ((status = 'insufficient') = (consensus_price_cad_minor is null))
);

create index baseline_validation_item on baseline_validation (basket_item_id);

alter table baseline_validation enable row level security;

comment on table baseline_validation is
  'Cross-source consensus over Canadian offers: weighted median with MAD outlier rejection. Corroboration is counted by distinct source system, never by listing count.';

comment on column baseline_validation.independent_source_count is
  'Distinct source systems among accepted observations. Five listings from one aggregator count as 1.';
