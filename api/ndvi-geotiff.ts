import type { IncomingMessage, ServerResponse } from 'node:http';
import { generateNdviGeoTiff } from '../server/ndviAnalyze.js';

interface VercelLikeRequest extends IncomingMessage {
  body?: unknown;
}

async function readJsonBody(req: VercelLikeRequest): Promise<Record<string, unknown>> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return (req.body ? JSON.parse(req.body) : {}) as Record<string, unknown>;
    }
    if (typeof req.body === 'object' && req.body !== null) {
      return req.body as Record<string, unknown>;
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    totalBytes += buf.length;
    if (totalBytes > 1024 * 1024) {
      throw new Error('Invalid request payload: exceeds 1MB limit.');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Invalid JSON payload.');
  }
  return parsed as Record<string, unknown>;
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  try {
    const body = await readJsonBody(req);
    const polygon = body.polygon as [number, number][] | undefined;
    const bbox = body.bbox as [number, number, number, number];
    const startDate = typeof body.startDate === 'string' ? body.startDate : undefined;
    const endDate = typeof body.endDate === 'string' ? body.endDate : undefined;
    const maxCloud = typeof body.maxCloud === 'number' ? body.maxCloud : Number(body.maxCloud ?? 20);
    const baselineYear = body.baselineYear ? Number(body.baselineYear) : null;
    const fmt = body.format === 's2' ? 's2' : body.format === 'diff' ? 'diff' : 'ndvi';

    const { buffer, filename } = await generateNdviGeoTiff({
      polygon,
      bbox,
      startDate,
      endDate,
      maxCloud,
      baselineYear,
      format: fmt,
    });

    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/tiff');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.end(buffer);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'GeoTIFF export failed.';
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: msg }));
  }
}
