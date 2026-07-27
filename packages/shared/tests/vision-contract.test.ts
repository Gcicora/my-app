/**
 * Contract tests for the vision/receipt extraction schemas.
 *
 * Three things must stay in lockstep or the photo flow breaks in production:
 *   1. The Zod schema the client validates against.
 *   2. The JSON Schema sent to OpenAI Structured Outputs.
 *   3. The copy of that JSON Schema in the Deno edge function.
 *
 * These tests fail the build the moment any of the three drifts.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RECEIPT_JSON_SCHEMA,
  VISION_JSON_SCHEMA,
  receiptExtractionSchema,
  safeParse,
  visionExtractionSchema,
} from '../src/schemas';

const ROOT = join(import.meta.dirname, '../../..');

describe('Zod schema and JSON Schema agree', () => {
  it('the vision schemas describe the same fields', () => {
    const jsonFields = Object.keys(VISION_JSON_SCHEMA.properties).sort();
    const zodFields = Object.keys(visionExtractionSchema.shape).sort();
    expect(jsonFields).toEqual(zodFields);
  });

  it('every vision field is required, so the model cannot omit one', () => {
    const required = [...VISION_JSON_SCHEMA.required].sort();
    const all = Object.keys(VISION_JSON_SCHEMA.properties).sort();
    expect(required).toEqual(all);
  });

  it('the receipt schemas describe the same fields', () => {
    const jsonFields = Object.keys(RECEIPT_JSON_SCHEMA.properties).sort();
    const zodFields = Object.keys(receiptExtractionSchema.shape).sort();
    expect(jsonFields).toEqual(zodFields);
  });

  it('rejects additional properties so the model cannot smuggle fields through', () => {
    expect(VISION_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(RECEIPT_JSON_SCHEMA.additionalProperties).toBe(false);
  });
});

describe('edge-function schema mirror', () => {
  it('matches the shared package exactly', () => {
    const edgeSource = readFileSync(
      join(ROOT, 'supabase/functions/_shared/schemas.ts'),
      'utf8',
    );
    const sharedSource = readFileSync(join(ROOT, 'packages/shared/src/schemas.ts'), 'utf8');

    for (const name of ['VISION_JSON_SCHEMA', 'RECEIPT_JSON_SCHEMA']) {
      const edge = extractObjectLiteral(edgeSource, name);
      const shared = extractObjectLiteral(sharedSource, name);
      expect(
        edge,
        `${name} has drifted between packages/shared and supabase/functions. ` +
          `Run: npm run sync:edge-schemas`,
      ).toBe(shared);
    }
  });
});

function extractObjectLiteral(source: string, name: string): string {
  const marker = `export const ${name} = {`;
  const markerIndex = source.indexOf(marker);
  if (markerIndex === -1) throw new Error(`Could not find ${name}`);
  const start = source.indexOf('{', markerIndex);
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced braces in ${name}`);
}

describe('vision extraction validation', () => {
  const valid = {
    productName: 'Classic Quilted Vest',
    brand: 'Northbound',
    model: null,
    variant: null,
    barcode: null,
    packageQuantity: null,
    packageUnit: null,
    shelfPriceUsd: 79.99,
    salePriceUsd: 79.99,
    regularPriceUsd: 99.99,
    retailer: 'Demo Outfitters',
    category: 'Apparel',
    subcategory: null,
    countryOfOrigin: null,
    currency: 'USD',
    confidence: 0.8,
    warnings: [],
    evidence: [{ field: 'salePriceUsd', observedText: 'SALE $79.99' }],
  };

  it('accepts a well-formed extraction', () => {
    const result = safeParse(visionExtractionSchema, valid);
    expect(result.ok).toBe(true);
  });

  it('accepts nulls everywhere they are allowed', () => {
    const allNull = {
      ...valid,
      productName: null,
      brand: null,
      shelfPriceUsd: null,
      salePriceUsd: null,
      regularPriceUsd: null,
      retailer: null,
      category: null,
      currency: 'UNKNOWN',
      confidence: 0,
    };
    expect(safeParse(visionExtractionSchema, allNull).ok).toBe(true);
  });

  it('rejects a missing field rather than defaulting it', () => {
    const { confidence: _omitted, ...incomplete } = valid;
    const result = safeParse(visionExtractionSchema, incomplete);
    expect(result.ok).toBe(false);
  });

  it('rejects a confidence outside 0..1', () => {
    expect(safeParse(visionExtractionSchema, { ...valid, confidence: 1.5 }).ok).toBe(false);
    expect(safeParse(visionExtractionSchema, { ...valid, confidence: -0.1 }).ok).toBe(false);
  });

  it('rejects an unrecognised currency', () => {
    expect(safeParse(visionExtractionSchema, { ...valid, currency: 'EUR' }).ok).toBe(false);
  });

  it('reports field paths so the confirmation form can show inline errors', () => {
    const result = safeParse(visionExtractionSchema, { ...valid, confidence: 'high' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors)).toContain('confidence');
  });
});

describe('receipt extraction validation', () => {
  it('accepts a receipt with unreadable lines left null', () => {
    const result = safeParse(receiptExtractionSchema, {
      retailer: 'Demo Outfitters',
      purchasedAt: null,
      currency: 'USD',
      subtotal: null,
      salesTax: null,
      total: 79.99,
      lines: [
        {
          description: 'CLASSIC QUILTED VEST',
          quantity: null,
          unitPriceUsd: null,
          discountUsd: null,
          lineTotalUsd: 79.99,
          confidence: 0.6,
        },
      ],
      confidence: 0.7,
      warnings: ['Bottom of receipt was cropped.'],
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a malformed line', () => {
    const result = safeParse(receiptExtractionSchema, {
      retailer: null,
      purchasedAt: null,
      currency: 'USD',
      subtotal: null,
      salesTax: null,
      total: null,
      lines: [{ description: 'x' }],
      confidence: 0.5,
      warnings: [],
    });
    expect(result.ok).toBe(false);
  });
});
