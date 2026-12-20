import type { ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';
import {
  isValidationError,
  runNdviAnalyze,
} from '../server/ndviAnalyze.js';
import {
  parseNdviRequest,
  readJsonBody,
  type JsonRequest,
} from '../server/ndviRequest.js';

function sendJson(
  req: JsonRequest,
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

export default async function handler(req: JsonRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(req, res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const result = await runNdviAnalyze(parseNdviRequest(body));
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
