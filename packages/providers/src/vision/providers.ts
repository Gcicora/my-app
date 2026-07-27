/**
 * Image-extraction providers.
 *
 * The client NEVER holds the OpenAI key and never calls OpenAI directly. It
 * posts the compressed image to our own Supabase Edge Function, which holds
 * `OPENAI_API_KEY`, calls the model with Structured Outputs, validates the
 * response and deletes the image.
 *
 * The demo provider returns clearly-labelled sample extractions so the photo
 * flow — including the confirmation screen, which is mandatory — is fully
 * exercisable with no credentials.
 */

import {
  type ProviderResult,
  type ReceiptExtraction,
  type VisionExtraction,
  approximate,
  meta,
  receiptExtractionSchema,
  retryable,
  safeParse,
  unsupported,
  visionExtractionSchema,
} from '@borderworth/shared';
import { LIMITS } from '@borderworth/config';
import type { VisionExtractionRequest, VisionProvider } from '../types';

/* ------------------------------------------------------------------ */
/* Edge-function-backed provider                                       */
/* ------------------------------------------------------------------ */

export interface EdgeVisionOptions {
  /** Base URL of the deployed Supabase functions, e.g. `${SUPABASE_URL}/functions/v1`. */
  readonly functionsBaseUrl: string;
  readonly fetchImpl?: typeof fetch;
  /** Supplies the Supabase anon key / user JWT. Public by design; never a secret. */
  readonly getAuthHeader?: () => Promise<Record<string, string>>;
  readonly timeoutMs?: number;
}

export function createEdgeVisionProvider(options: EdgeVisionOptions): VisionProvider {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const id = 'edge-vision';

  async function call<T>(
    path: string,
    request: VisionExtractionRequest,
    parse: (raw: unknown) => ProviderResult<T>,
  ): Promise<ProviderResult<T>> {
    if (typeof fetchImpl !== 'function') {
      return retryable({ code: 'vision.error.noNetworkLayer' }, meta(id));
    }

    /* Client-side guards mirrored on the server. */
    if (!LIMITS.allowedImageMimeTypes.includes(request.mimeType as never)) {
      return unsupported(
        { code: 'vision.error.unsupportedMimeType', params: { mimeType: request.mimeType } },
        meta(id),
      );
    }
    // base64 inflates by ~4/3; check the decoded size.
    const approximateBytes = Math.floor((request.imageBase64.length * 3) / 4);
    if (approximateBytes > LIMITS.maxImageBytes) {
      return unsupported(
        {
          code: 'vision.error.imageTooLarge',
          params: { bytes: approximateBytes, maxBytes: LIMITS.maxImageBytes },
        },
        meta(id),
      );
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    request.signal?.addEventListener('abort', () => controller.abort(), { once: true });

    try {
      const response = await fetchImpl(`${options.functionsBaseUrl}/${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(options.getAuthHeader ? await options.getAuthHeader() : {}),
        },
        signal: controller.signal,
        body: JSON.stringify({
          imageBase64: request.imageBase64,
          mimeType: request.mimeType,
          hint: request.hint,
        }),
      });

      if (response.status === 501) {
        // The function is deployed but OPENAI_API_KEY is unset.
        return unsupported({ code: 'vision.notConfigured' }, meta(id));
      }
      if (response.status === 429) {
        return retryable({ code: 'vision.error.rateLimited' }, meta(id), 60_000);
      }
      if (response.status === 413) {
        return unsupported({ code: 'vision.error.imageTooLarge' }, meta(id));
      }
      if (!response.ok) {
        return retryable(
          { code: 'vision.error.httpStatus', params: { status: response.status } },
          meta(id),
          5_000,
        );
      }

      return parse(await response.json());
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      return retryable(
        {
          code: aborted ? 'vision.error.timeout' : 'vision.error.network',
          params: { message: error instanceof Error ? error.message : 'unknown' },
        },
        meta(id),
        aborted ? 2_000 : 5_000,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    id,

    extractProduct(request) {
      return call<VisionExtraction>('vision-extract', request, (raw) => {
        const body = raw as { extraction?: unknown };
        const parsed = safeParse(visionExtractionSchema, body.extraction);
        if (!parsed.ok) {
          return retryable(
            {
              code: 'vision.error.malformedResponse',
              params: { fields: Object.keys(parsed.errors).join(', ') },
            },
            meta(id),
          );
        }
        // Always `approximate`: a vision extraction is a proposal the user must
        // confirm on the review screen, never a fact.
        return approximate(
          parsed.value,
          parsed.value.confidence,
          [{ code: 'vision.warning.confirmFields' }],
          meta(id),
        );
      });
    },

    extractReceipt(request) {
      return call<ReceiptExtraction>('receipt-extract', request, (raw) => {
        const body = raw as { extraction?: unknown };
        const parsed = safeParse(receiptExtractionSchema, body.extraction);
        if (!parsed.ok) {
          return retryable(
            {
              code: 'vision.error.malformedResponse',
              params: { fields: Object.keys(parsed.errors).join(', ') },
            },
            meta(id),
          );
        }
        return approximate(
          parsed.value,
          parsed.value.confidence,
          [{ code: 'vision.warning.confirmReceipt' }],
          meta(id),
        );
      });
    },
  };
}

/* ------------------------------------------------------------------ */
/* Demo provider                                                       */
/* ------------------------------------------------------------------ */

/**
 * Returns a fixed, plausible extraction with several fields deliberately null,
 * so the confirmation screen has real work to do and the "never invent a value"
 * behaviour is visible in the demo.
 */
export function createDemoVisionProvider(delayMs = 900): VisionProvider {
  const id = 'demo-vision';

  const sampleProduct: VisionExtraction = {
    productName: 'Classic Quilted Vest',
    brand: 'Northbound',
    model: 'NB-QV-100',
    variant: 'Navy, Medium',
    barcode: null,
    packageQuantity: null,
    packageUnit: null,
    shelfPriceUsd: 99.99,
    salePriceUsd: 79.99,
    regularPriceUsd: 99.99,
    retailer: 'Demo Outfitters',
    category: 'Apparel',
    subcategory: 'Outerwear',
    // Left null on purpose: a shelf label almost never states origin, and this
    // is what drives the unknown-origin MAYBE path in the demo.
    countryOfOrigin: null,
    currency: 'USD',
    confidence: 0.78,
    warnings: ['Country of manufacture was not visible on the label.'],
    evidence: [
      { field: 'salePriceUsd', observedText: 'SALE $79.99' },
      { field: 'regularPriceUsd', observedText: 'Reg. $99.99' },
      { field: 'productName', observedText: 'CLASSIC QUILTED VEST' },
      { field: 'brand', observedText: 'NORTHBOUND' },
    ],
  };

  const sampleReceipt: ReceiptExtraction = {
    retailer: 'Demo Outfitters',
    purchasedAt: '2026-07-25T14:32:00.000Z',
    currency: 'USD',
    subtotal: 79.99,
    salesTax: 0,
    total: 79.99,
    lines: [
      {
        description: 'CLASSIC QUILTED VEST NVY M',
        quantity: 1,
        unitPriceUsd: 99.99,
        discountUsd: 20,
        lineTotalUsd: 79.99,
        confidence: 0.82,
      },
    ],
    confidence: 0.8,
    warnings: ['Sales tax line read as $0.00 — Vermont exempts clothing.'],
  };

  return {
    id,

    async extractProduct() {
      await sleep(delayMs);
      return approximate(
        sampleProduct,
        sampleProduct.confidence,
        [{ code: 'vision.warning.demoExtraction' }, { code: 'vision.warning.confirmFields' }],
        meta(id, { isDemoData: true }),
      );
    },

    async extractReceipt() {
      await sleep(delayMs);
      return approximate(
        sampleReceipt,
        sampleReceipt.confidence,
        [{ code: 'vision.warning.demoExtraction' }, { code: 'vision.warning.confirmReceipt' }],
        meta(id, { isDemoData: true }),
      );
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------------------------------------------ */
/* Unavailable provider                                                */
/* ------------------------------------------------------------------ */

/** Used when photo extraction is switched off entirely. Never silently fails. */
export function createUnavailableVisionProvider(): VisionProvider {
  const result = () =>
    Promise.resolve(unsupported({ code: 'vision.notConfigured' }, meta('unavailable')));
  return {
    id: 'unavailable',
    extractProduct: result as VisionProvider['extractProduct'],
    extractReceipt: result as VisionProvider['extractReceipt'],
  };
}
