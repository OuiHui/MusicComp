import { MongoConfigError } from './mongodb.js';
import { MAX_PROJECT_BYTES } from './trackValidation.js';

function getCorsHeaders(request: Request): Record<string, string> {
  const allowedOrigin = process.env.ALLOWED_ORIGIN?.trim();
  if (!allowedOrigin) return {};
  const origin = request.headers.get('origin') ?? '';
  if (allowedOrigin === '*' || origin === allowedOrigin) {
    return {
      'Access-Control-Allow-Origin': allowedOrigin === '*' ? '*' : origin,
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    };
  }
  return {};
}

export function jsonResponse(request: Request, data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...getCorsHeaders(request),
    },
  });
}

export function optionsResponse(request: Request): Response {
  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(request),
  });
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text) throw new Error('Request body is empty.');
  if (text.length > MAX_PROJECT_BYTES) {
    throw new PayloadTooLargeError('Track payload exceeds maximum size (3.5 MB).');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Request body must be valid JSON.');
  }
}

export class PayloadTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

export function handleApiError(request: Request, err: unknown): Response {
  if (err instanceof MongoConfigError) {
    return jsonResponse(request, { error: err.message, code: 'MONGO_NOT_CONFIGURED' }, 503);
  }
  if (err instanceof PayloadTooLargeError) {
    return jsonResponse(request, { error: err.message, code: 'PAYLOAD_TOO_LARGE' }, 413);
  }
  console.error('[cadencelab-api]', err);
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  // Avoid leaking internal connection strings or hostnames
  const safeMessage = /mongodb(\+srv)?:\/\//i.test(message)
    ? 'Database connection error. Check your MongoDB Atlas network access and credentials.'
    : message;
  return jsonResponse(request, { error: safeMessage, code: 'SERVER_ERROR' }, 500);
}

export function extractTrackIdFromRequest(request: Request): string {
  const url = new URL(request.url);
  const queryId = url.searchParams.get('id');
  if (queryId) return queryId.trim();
  const segments = url.pathname.split('/').filter(Boolean);
  // Handles /api/tracks/:id and /api/tracks/:id/versions...
  const tracksIdx = segments.indexOf('tracks');
  if (tracksIdx >= 0 && segments[tracksIdx + 1]) {
    return decodeURIComponent(segments[tracksIdx + 1]).trim();
  }
  return decodeURIComponent(segments[segments.length - 1] ?? '').trim();
}

export function extractVersionParamsFromRequest(request: Request): { trackId: string; versionId: string } {
  const url = new URL(request.url);
  const trackId = extractTrackIdFromRequest(request);
  const queryVer = url.searchParams.get('versionId');
  if (queryVer) return { trackId, versionId: queryVer.trim() };
  const segments = url.pathname.split('/').filter(Boolean);
  const verIdx = segments.indexOf('versions');
  const versionId = verIdx >= 0 && segments[verIdx + 1] ? decodeURIComponent(segments[verIdx + 1]).trim() : '';
  return { trackId, versionId };
}
