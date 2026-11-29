import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import { runNdviAnalyze } from '../server/ndviAnalyze.js';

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

function sendJson(
  req: VercelLikeRequest,
  res: ServerResponse,
  statusCode: number,
  payload: unknown
): void {
  const jsonStr = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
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
    const maxCloud = typeof body.maxCloud === 'number' ? body.maxCloud : Number(body.maxCloud ?? 20);
    const baselineYear = body.baselineYear ? Number(body.baselineYear) : null;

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
    const msg = err instanceof Error ? err.message : 'NDVI analysis failed.';
    const isClientError =
      msg.includes('limit') ||
      msg.includes('Invalid') ||
      msg.includes('positive area');
    sendJson(req, res, isClientError ? 400 : 500, { error: msg });
  }
}
