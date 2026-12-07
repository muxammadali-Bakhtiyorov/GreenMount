import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import {
  isValidationError,
  runNdviAnalyze,
  ValidationError,
} from '../server/ndviAnalyze.js';

interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
}

const MAX_BODY_BYTES = 1024 * 1024;

async function readJsonBody(req: VercelLikeRequest): Promise<Record<string, unknown>> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        throw new ValidationError('Invalid request payload: exceeds 1MB limit.');
      }
      let parsed: unknown;
      try {
        parsed = req.body.trim() ? JSON.parse(req.body) : {};
      } catch {
        throw new ValidationError('Invalid JSON payload.');
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new ValidationError('Invalid JSON payload.');
      }
      return parsed as Record<string, unknown>;
    }
    if (typeof req.body === 'object' && req.body !== null && !Array.isArray(req.body)) {
      return req.body as Record<string, unknown>;
    }
    throw new ValidationError('Invalid JSON payload.');
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new ValidationError('Invalid request payload: exceeds 1MB limit.');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError('Invalid JSON payload.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ValidationError('Invalid JSON payload.');
  }
  return parsed as Record<string, unknown>;
}

function parseOptionalNumber(raw: unknown, defaultVal: number | null, field: string): number | null {
  if (raw === undefined || raw === null || raw === '') return defaultVal;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new ValidationError(`Invalid ${field} parameter.`);
}

function sendJson(
  req: VercelLikeRequest,
  res: ServerResponse,
  statusCode: number,
  payload: unknown
): void {
  const jsonStr = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
  if (jsonStr.length > 32 * 1024 && acceptEncoding.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.end(gzipSync(Buffer.from(jsonStr, 'utf8')));
    return;
  }
  res.end(jsonStr);
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(req, res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const polygon = body.polygon as [number, number][] | undefined;
    const bbox = body.bbox as [number, number, number, number];
    const startDate = typeof body.startDate === 'string' ? body.startDate : undefined;
    const endDate = typeof body.endDate === 'string' ? body.endDate : undefined;
    const maxCloud = parseOptionalNumber(body.maxCloud, 20, 'maxCloud') ?? 20;
    const baselineYear = parseOptionalNumber(body.baselineYear, null, 'baselineYear');

    const result = await runNdviAnalyze({
      polygon,
      bbox,
      startDate,
      endDate,
      maxCloud,
      baselineYear,
    });
    sendJson(req, res, 200, result);
  } catch (err: unknown) {
    if (isValidationError(err)) {
      sendJson(req, res, 400, {
        error: err instanceof Error ? err.message : 'Invalid request parameters.',
      });
      return;
    }
    console.error('[api/ndvi-analyze] Internal error:', err);
    sendJson(req, res, 500, { error: 'NDVI analysis failed.' });
  }
}
