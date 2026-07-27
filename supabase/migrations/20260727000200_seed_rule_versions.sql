-- Seeds the rule-version registry.
--
-- This mirrors packages/calculation-engine/src/rules/ruleset-2026-07.ts. The
-- TypeScript rule set is the authority for calculation; this table exists so a
-- stored result can be traced to the exact rules and verification status that
-- produced it, and so an operator can audit rule freshness in SQL.
--
-- ⚠️  verification_method is 'search_summary': the CBSA and CRA pages were
-- verified through search results citing them, because the build environment's
-- network policy blocked direct access to those domains. Re-verify against the
-- primary sources and update this row before any production release.

insert into rule_version (
  id,
  effective_date,
  description,
  source_names,
  last_verified_at,
  verification_method
) values (
  '2026.07.0',
  '2026-07-01',
  'Initial BorderWorth rule set: CBSA personal exemptions (24h C$200 all-or-nothing, 48h C$800, 7-day C$800), GST/HST/PST/QST rates by province, and conservative MFN duty ranges by category.',
  array[
    'CBSA Memorandum D2-3-1 — Personal Exemptions for Residents Returning to Canada',
    'CBSA Memorandum D2-3-6 — Non-commercial Provincial Tax Collection Programs',
    'CBSA — I Declare: A guide for residents returning to Canada',
    'CRA — GST/HST rates by province',
    'Revenu Quebec — QST rate',
    'Canadian Customs Tariff — MFN rates'
  ],
  '2026-07-27',
  'search_summary'
)
on conflict (id) do update set
  effective_date      = excluded.effective_date,
  description         = excluded.description,
  source_names        = excluded.source_names,
  last_verified_at    = excluded.last_verified_at,
  verification_method = excluded.verification_method;
