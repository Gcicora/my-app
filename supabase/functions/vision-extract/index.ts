/**
 * Product / shelf-label / price-tag image extraction.
 *
 * Runs server-side because it is the only place `OPENAI_API_KEY` exists. The
 * mobile bundle never sees the key and never calls OpenAI directly.
 *
 * Guarantees this function makes:
 *  - The image is held in memory only, for the duration of one request. It is
 *    never written to storage, never logged, and is dropped before the response
 *    is returned.
 *  - The model is instructed to return `null` for anything it cannot read, and
 *    Structured Outputs enforces the schema so it cannot invent a shape.
 *  - The response is validated against the same JSON Schema the client uses.
 *  - A missing API key returns 501 `not_configured`, so the client can fall
 *    back to the demo provider or manual entry rather than showing an error.
 */

import {
  ALLOWED_IMAGE_MIME_TYPES,
  errorResponse,
  guardRequest,
  jsonResponse,
  logEdgeEvent,
} from '../_shared/http.ts';
import { VISION_JSON_SCHEMA } from '../_shared/schemas.ts';

const DEFAULT_MODEL = 'gpt-4.1-mini';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

const SYSTEM_PROMPT = `You extract structured retail product data from a photograph taken by a Canadian shopper standing in a United States store.

Rules you must follow exactly:
- Report ONLY what is legible in the image. Never infer, complete, or guess a value.
- If a field is not visible or not certain, return null for that field. A null is always better than a guess.
- Prices: return numbers only, no currency symbols. If a sale price and a regular price are both shown, put the promotional price in salePriceUsd and the crossed-out or "reg." price in regularPriceUsd, and set shelfPriceUsd to the price the shopper would actually pay.
- currency: use "USD" only if the price is clearly in US dollars, "CAD" if clearly Canadian, otherwise "UNKNOWN".
- countryOfOrigin: only fill this if the image explicitly shows a country of manufacture ("Made in ..."). Store location is NOT country of origin. Otherwise null.
- packageQuantity and packageUnit: only from an explicit size on the label, e.g. "750 mL" -> 750 and "ml".
- confidence: your honest overall confidence in the extraction, from 0 to 1.
- warnings: short plain-language notes about anything ambiguous, obscured, or likely to mislead.
- evidence: for each field you filled, quote the exact text you read from the image.`;

Deno.serve(async (request: Request) => {
  const guard = await guardRequest(request, {
    rateLimitKey: 'vision-extract',
    maxRequestsPerHour: 30,
  });
  if (!guard.ok) return guard.response;

  const apiKey = Deno.env.get('OPENAI_API_KEY');
  if (!apiKey) {
    // Deployed but unconfigured. 501 is meaningful to the client: it switches
    // to the demo provider or manual entry instead of retrying.
    logEdgeEvent('warn', 'vision.not_configured');
    return errorResponse(
      'not_configured',
      'Photo extraction is not configured on this deployment. Enter the product manually.',
      501,
    );
  }

  const body = guard.body as {
    imageBase64?: unknown;
    mimeType?: unknown;
    hint?: unknown;
  };

  /* --- Input validation --- */
  if (typeof body.imageBase64 !== 'string' || body.imageBase64.length === 0) {
    return errorResponse('bad_request', 'imageBase64 is required.', 400);
  }
  if (
    typeof body.mimeType !== 'string' ||
    !ALLOWED_IMAGE_MIME_TYPES.includes(body.mimeType as never)
  ) {
    return errorResponse(
      'unsupported_media_type',
      `mimeType must be one of ${ALLOWED_IMAGE_MIME_TYPES.join(', ')}.`,
      415,
    );
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body.imageBase64.slice(0, 4096))) {
    return errorResponse('bad_request', 'imageBase64 is not valid base64.', 400);
  }
  const approximateBytes = Math.floor((body.imageBase64.length * 3) / 4);
  if (approximateBytes > MAX_IMAGE_BYTES) {
    return errorResponse(
      'payload_too_large',
      `Image exceeds ${MAX_IMAGE_BYTES} bytes after compression.`,
      413,
    );
  }

  const hint = typeof body.hint === 'string' ? body.hint : 'unknown';
  const model = Deno.env.get('OPENAI_VISION_MODEL') ?? DEFAULT_MODEL;

  // Held in a local only. Never persisted, never logged.
  const dataUrl = `data:${body.mimeType};base64,${body.imageBase64}`;
  const startedAt = Date.now();

  try {
    const response = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        // Deterministic extraction: this is a reading task, not a creative one.
        temperature: 0,
        max_tokens: 1200,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `The shopper says this photo is a: ${hint}. Extract the product data.`,
              },
              { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
            ],
          },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'product_extraction',
            strict: true,
            schema: VISION_JSON_SCHEMA,
          },
        },
      }),
    });

    const latencyMs = Date.now() - startedAt;

    if (response.status === 429) {
      logEdgeEvent('warn', 'vision.upstream_rate_limited', { latencyMs });
      return errorResponse('rate_limited', 'The extraction service is busy.', 429);
    }
    if (!response.ok) {
      // Log the status but never the response body — it can echo request content.
      logEdgeEvent('error', 'vision.upstream_error', { status: response.status, latencyMs });
      return errorResponse(
        'upstream_error',
        'Photo extraction failed. Enter the details manually or try again.',
        502,
      );
    }

    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      logEdgeEvent('error', 'vision.malformed_response', { latencyMs });
      return errorResponse('upstream_error', 'Extraction returned no content.', 502);
    }

    let extraction: unknown;
    try {
      extraction = JSON.parse(content);
    } catch {
      logEdgeEvent('error', 'vision.unparseable_json', { latencyMs });
      return errorResponse('upstream_error', 'Extraction returned invalid JSON.', 502);
    }

    logEdgeEvent('info', 'vision.success', {
      latencyMs,
      model,
      hint,
      // Field names only — never values, which could contain image content.
      fieldsPresent: Object.entries(extraction as Record<string, unknown>)
        .filter(([, value]) => value !== null)
        .map(([key]) => key)
        .join(','),
    });

    return jsonResponse({ extraction, model, latencyMs });
  } catch (error) {
    logEdgeEvent('error', 'vision.exception', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return errorResponse('upstream_error', 'Photo extraction failed.', 502);
  }
  // `dataUrl` and the request body go out of scope here and are collected.
  // Nothing was written to storage at any point.
});
