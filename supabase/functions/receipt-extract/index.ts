/**
 * Receipt OCR extraction.
 *
 * Same security posture as `vision-extract`: the OpenAI key stays server-side,
 * the image is never persisted or logged, and the response is schema-enforced.
 *
 * The client MUST show a confirmation screen before any extracted line is
 * accepted — see `apps/mobile/src/app/scan/receipt-confirm.tsx`. Receipt OCR is
 * unreliable enough on crumpled thermal paper that auto-accepting would corrupt
 * the trip basket, so every line arrives with `is_confirmed = false`.
 */

import {
  ALLOWED_IMAGE_MIME_TYPES,
  errorResponse,
  guardRequest,
  jsonResponse,
  logEdgeEvent,
} from '../_shared/http.ts';
import { RECEIPT_JSON_SCHEMA } from '../_shared/schemas.ts';

const DEFAULT_MODEL = 'gpt-4.1-mini';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

const SYSTEM_PROMPT = `You transcribe a retail receipt photographed by a Canadian shopper in a United States store.

Rules you must follow exactly:
- Transcribe ONLY what is legible. Never infer a value, never compute a missing total, never balance the arithmetic for the shopper.
- Any field you cannot read must be null. Partially legible lines should still be returned with the unreadable fields null and a lower confidence.
- Prices are numbers only, no currency symbols.
- purchasedAt must be an ISO 8601 timestamp if a date is legible, otherwise null.
- Discounts appear as negative adjustments on the receipt; report them as POSITIVE numbers in discountUsd.
- Per-line confidence reflects how clearly that specific line was readable.
- warnings: note anything obscured, cropped, folded, or faded.`;

Deno.serve(async (request: Request) => {
  const guard = await guardRequest(request, {
    rateLimitKey: 'receipt-extract',
    maxRequestsPerHour: 30,
  });
  if (!guard.ok) return guard.response;

  const apiKey = Deno.env.get('OPENAI_API_KEY');
  if (!apiKey) {
    logEdgeEvent('warn', 'receipt.not_configured');
    return errorResponse(
      'not_configured',
      'Receipt scanning is not configured on this deployment. Enter receipt details manually.',
      501,
    );
  }

  const body = guard.body as { imageBase64?: unknown; mimeType?: unknown };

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
  const approximateBytes = Math.floor((body.imageBase64.length * 3) / 4);
  if (approximateBytes > MAX_IMAGE_BYTES) {
    return errorResponse('payload_too_large', 'Image is too large.', 413);
  }

  const model = Deno.env.get('OPENAI_VISION_MODEL') ?? DEFAULT_MODEL;
  const dataUrl = `data:${body.mimeType};base64,${body.imageBase64}`;
  const startedAt = Date.now();

  try {
    const response = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 2000,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Transcribe this receipt.' },
              { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
            ],
          },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'receipt_extraction',
            strict: true,
            schema: RECEIPT_JSON_SCHEMA,
          },
        },
      }),
    });

    const latencyMs = Date.now() - startedAt;

    if (response.status === 429) {
      return errorResponse('rate_limited', 'The extraction service is busy.', 429);
    }
    if (!response.ok) {
      logEdgeEvent('error', 'receipt.upstream_error', { status: response.status, latencyMs });
      return errorResponse('upstream_error', 'Receipt scanning failed.', 502);
    }

    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      return errorResponse('upstream_error', 'Extraction returned no content.', 502);
    }

    let extraction: unknown;
    try {
      extraction = JSON.parse(content);
    } catch {
      return errorResponse('upstream_error', 'Extraction returned invalid JSON.', 502);
    }

    const lineCount = Array.isArray((extraction as { lines?: unknown[] }).lines)
      ? (extraction as { lines: unknown[] }).lines.length
      : 0;
    logEdgeEvent('info', 'receipt.success', { latencyMs, model, lineCount });

    return jsonResponse({ extraction, model, latencyMs, requiresConfirmation: true });
  } catch (error) {
    logEdgeEvent('error', 'receipt.exception', {
      message: error instanceof Error ? error.message : 'unknown',
    });
    return errorResponse('upstream_error', 'Receipt scanning failed.', 502);
  }
});
