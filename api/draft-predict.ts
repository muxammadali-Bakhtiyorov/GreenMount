import type { IncomingMessage, ServerResponse } from 'node:http';
import { runDraftPredict } from '../server/draftPredict.js';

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

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

export default async function handler(req: VercelLikeRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const polygon = body.polygon as [number, number][] | undefined;
    const bbox = body.bbox as [number, number, number, number];
    const result = await runDraftPredict({ polygon, bbox });
    sendJson(res, 200, result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Prediction failed.';
    const isClientError =
      msg.includes('exceeds 15,000 ha') ||
      msg.includes('exceeds 2,500 ha') ||
      msg.includes('Invalid') ||
      msg.includes('positive area');
    sendJson(res, isClientError ? 400 : 500, { error: msg });
  }
}
