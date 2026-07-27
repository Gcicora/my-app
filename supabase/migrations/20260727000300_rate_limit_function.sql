-- Atomic rate-limit counter used by the edge functions.
--
-- Returns the request count for the caller in the current window AFTER
-- incrementing, so the caller compares against its own limit. Doing the
-- increment and the read in one statement avoids the check-then-act race that
-- would otherwise let concurrent requests slip past the limit.

create or replace function increment_rate_limit(
  p_bucket_key text,
  p_window_start timestamptz
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into rate_limit_counter (bucket_key, window_start, request_count)
  values (p_bucket_key, p_window_start, 1)
  on conflict (bucket_key, window_start)
    do update set request_count = rate_limit_counter.request_count + 1
  returning request_count into v_count;

  return v_count;
end;
$$;

comment on function increment_rate_limit is
  'Increments and returns the request count for a rate-limit bucket. Called by edge functions with the service role.';

-- Housekeeping: drop windows older than a day.
create or replace function prune_rate_limit_counters()
returns void
language sql
security definer
set search_path = public
as $$
  delete from rate_limit_counter where window_start < now() - interval '1 day';
$$;

-- Provider-cache housekeeping.
create or replace function prune_expired_provider_cache()
returns void
language sql
security definer
set search_path = public
as $$
  delete from provider_cache where expires_at < now();
$$;
