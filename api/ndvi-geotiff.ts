import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  generateNdviGeoTiff,
  isValidationError,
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

export default async function handler(req: VercelLikeRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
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

    if (
      body.format !== undefined &&
      body.format !== 'ndvi' &&
      body.format !== 's2' &&
      body.format !== 'diff'
    ) {
      throw new ValidationError('Invalid format parameter: must be ndvi, s2, or diff.');
    }
    const fmt: 'ndvi' | 's2' | 'diff' =
      body.format === 's2' || body.format === 'diff' ? body.format : 'ndvi';

    const { buffer, filename } = await generateNdviGeoTiff({
      polygon,
      bbox,
      startDate,
      endDate,
      maxCloud,
      baselineYear,
      format: fmt,
    });

    const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/tiff');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.end(buffer);
  } catch (err: unknown) {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (isValidationError(err)) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Invalid request parameters.',
        })
      );
      return;
    }
    console.error('[api/ndvi-geotiff] Internal error:', err);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: 'GeoTIFF export failed.' }));
  }
}
