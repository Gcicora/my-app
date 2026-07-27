/**
 * Central branding configuration.
 *
 * This is the ONE place the product name lives. Nothing else in the codebase
 * should hardcode "BorderWorth" — import `BRAND` instead. Renaming the product
 * is a single edit here plus the `slug`/`scheme` in `apps/mobile/app.json`.
 */
export const BRAND = {
  /** Display name shown in the UI, headers and documents. */
  name: 'BorderWorth',
  /** Short name for tight spaces (tab bars, splash). */
  shortName: 'BorderWorth',
  /** One-line positioning statement. Translated via the `brand.tagline` i18n key. */
  taglineKey: 'brand.tagline',
  /** Reverse-DNS identifier used for bundle ids and storage namespacing. */
  bundleIdentifier: 'ca.borderworth.app',
  /** Deep-link scheme. Must match `expo.scheme` in app.json. */
  scheme: 'borderworth',
  /** Storage key prefix. Bumping this invalidates all persisted local state. */
  storageNamespace: 'borderworth.v1',
  /** Support/contact address surfaced in Settings and SECURITY.md. */
  supportEmail: 'support@borderworth.example',
  /** Brand colours. The full theme derives from these; see apps/mobile/src/theme. */
  colors: {
    /** Deep border-crossing navy — primary surface accent. */
    primary: '#0E3A5C',
    /** Canadian red, used for the maple-leaf mark and destructive actions. */
    maple: '#C8102E',
    /** Verdict colours. Always paired with an icon + text label, never colour alone. */
    buy: '#0F7B4F',
    maybe: '#B26A00',
    skip: '#A62121',
  },
} as const;

export type Brand = typeof BRAND;
