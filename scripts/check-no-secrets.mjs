#!/usr/bin/env node
/**
 * Secret scanner.
 *
 * Two checks, both of which fail the build:
 *
 *  1. **No server-only env var name may appear in client code.** Reading
 *     `process.env.OPENAI_API_KEY` from a React Native file inlines the value
 *     into the bundle, where anyone can extract it. The names are the tripwire.
 *
 *  2. **No credential-shaped literal may appear anywhere committed.** Catches
 *     an API key pasted into a file during debugging and forgotten.
 *
 * Run: npm run check:secrets
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Names that must never appear under a client-bundled directory. */
const SERVER_ONLY_ENV_NAMES = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'OPENAI_API_KEY',
  'BARCODE_PROVIDER_API_KEY',
  'CANADA_PRICE_PROVIDER_API_KEY',
  'US_TAX_PROVIDER_API_KEY',
  'AMAZON_CA_ACCESS_KEY',
  'WALMART_CA_API_KEY',
  'GOOGLE_SHOPPING_API_KEY',
];

/** Directories whose contents are compiled into the mobile bundle. */
const CLIENT_DIRS = ['apps/mobile/src', 'packages'];

/** Directories skipped entirely. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.expo', 'dist', 'coverage', 'android', 'ios', 'build',
]);

const SCANNABLE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.sql', '.toml', '.yml', '.yaml',
]);

/** Literal patterns that look like real credentials. */
const CREDENTIAL_PATTERNS = [
  { name: 'OpenAI API key', pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: 'AWS access key id', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'GitHub token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: 'Slack token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'Stripe secret key', pattern: /\bsk_live_[A-Za-z0-9]{20,}\b/ },
  { name: 'Private key block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  // A JWT with a service_role claim would be a leaked Supabase service key.
  { name: 'Supabase service role JWT', pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/ },
];

/** This file necessarily contains the very names and patterns it searches for. */
const SELF = 'scripts/check-no-secrets.mjs';
const ALLOWED_NAME_REFERENCES = new Set([
  SELF,
  // Declares the contract; contains names only, never values.
  'packages/config/src/env.ts',
  '.env.example',
  'supabase/.env.example',
  'README.md',
  'docs/DEPLOYMENT.md',
  'docs/PROVIDERS.md',
  'docs/ARCHITECTURE.md',
  'SECURITY.md',
  'PRIVACY.md',
  'AGENTS.md',
]);

function walk(dir, files = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return files;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    let stats;
    try {
      stats = statSync(full);
    } catch {
      continue;
    }
    if (stats.isDirectory()) walk(full, files);
    else if (SCANNABLE_EXTENSIONS.has(extname(full))) files.push(full);
  }
  return files;
}

const problems = [];

/* --- Check 1: server-only names in client code --- */
for (const clientDir of CLIENT_DIRS) {
  for (const file of walk(join(ROOT, clientDir))) {
    const rel = relative(ROOT, file).replace(/\\/g, '/');
    if (ALLOWED_NAME_REFERENCES.has(rel)) continue;

    const content = readFileSync(file, 'utf8');
    for (const name of SERVER_ONLY_ENV_NAMES) {
      // Only an actual READ is a leak. Naming the variable in a comment, a
      // redaction test, or a documented contract is fine — and is exactly how
      // the codebase explains why these must stay server-side.
      const readPatterns = [
        new RegExp(`process\\.env\\.${name}\\b`),
        new RegExp(`process\\.env\\[\\s*['"\`]${name}['"\`]`),
        new RegExp(`Deno\\.env\\.get\\(\\s*['"\`]${name}['"\`]`),
        new RegExp(`requireServerEnv\\(\\s*['"\`]${name}['"\`]`),
        new RegExp(`optionalServerEnv\\(\\s*['"\`]${name}['"\`]`),
      ];
      const offending = readPatterns.find((pattern) => pattern.test(content));
      if (offending) {
        const line = content.slice(0, offending.exec(content).index).split('\n').length;
        problems.push(
          `${rel}:${line}: reads server-only variable ${name} from client code. ` +
            `Move this to a Supabase Edge Function — reading it here inlines the value into the bundle.`,
        );
      }
    }
  }
}

/* --- Check 2: credential-shaped literals anywhere --- */
for (const file of walk(ROOT)) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  if (rel === SELF) continue;

  const content = readFileSync(file, 'utf8');
  for (const { name, pattern } of CREDENTIAL_PATTERNS) {
    const match = pattern.exec(content);
    if (match) {
      const line = content.slice(0, match.index).split('\n').length;
      problems.push(`${rel}:${line}: possible ${name} committed to the repository.`);
    }
  }
}

if (problems.length > 0) {
  console.error('\n✖ Secret scan failed:\n');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('');
  process.exit(1);
}

console.log('✓ Secret scan passed: no server-only variables in client code, no credential literals.');
