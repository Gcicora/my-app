/**
 * Environment-variable contract.
 *
 * Two rules, enforced by code review and by `scripts/check-no-secrets.mjs`:
 *
 *  1. Only `EXPO_PUBLIC_*` variables may be read from the mobile bundle. Anything
 *     read through `readServerEnv` must only ever run in a Supabase Edge Function
 *     or another server context.
 *  2. No secret value may have a default. A missing key is an explicit,
 *     surfaced error — never a silent fallback to a degraded mode.
 */

/** Names of variables that are safe to inline into the client bundle. */
export const PUBLIC_ENV_KEYS = [
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  'EXPO_PUBLIC_DEMO_MODE',
  'EXPO_PUBLIC_APP_ENV',
] as const;

/**
 * Names of variables that must NEVER appear in the client bundle. The secret
 * scanner asserts that none of these strings occur under `apps/mobile/src`.
 */
export const SERVER_ONLY_ENV_KEYS = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'OPENAI_API_KEY',
  'OPENAI_VISION_MODEL',
  'BARCODE_PROVIDER',
  'BARCODE_PROVIDER_API_KEY',
  'CANADA_PRICE_PROVIDER',
  'CANADA_PRICE_PROVIDER_API_KEY',
  'US_TAX_PROVIDER',
  'US_TAX_PROVIDER_API_KEY',
  'AMAZON_CA_ENDPOINT',
  'AMAZON_CA_ACCESS_KEY',
  'AMAZON_CA_PARTNER_TAG',
  'WALMART_CA_ENDPOINT',
  'WALMART_CA_API_KEY',
  'GOOGLE_SHOPPING_ENDPOINT',
  'GOOGLE_SHOPPING_API_KEY',
] as const;

export type PublicEnvKey = (typeof PUBLIC_ENV_KEYS)[number];
export type ServerOnlyEnvKey = (typeof SERVER_ONLY_ENV_KEYS)[number];

/** Default model for image extraction. Cost-efficient, supports Structured Outputs. */
export const DEFAULT_OPENAI_VISION_MODEL = 'gpt-4.1-mini';

/**
 * Reads a server-only variable. Throws rather than returning a placeholder so a
 * misconfigured deployment fails loudly at the edge instead of silently
 * producing fabricated results.
 */
export function requireServerEnv(
  key: ServerOnlyEnvKey,
  read: (k: string) => string | undefined,
): string {
  const value = read(key);
  if (value === undefined || value.trim() === '') {
    throw new Error(
      `Missing required server environment variable ${key}. ` +
        `Set it in the Supabase function secrets; see docs/DEPLOYMENT.md.`,
    );
  }
  return value;
}

/** Reads an optional server variable, returning `undefined` when unset. */
export function optionalServerEnv(
  key: ServerOnlyEnvKey,
  read: (k: string) => string | undefined,
): string | undefined {
  const value = read(key);
  return value === undefined || value.trim() === '' ? undefined : value;
}
