import type { IncomingMessage, ServerResponse } from 'node:http';
import { hasGeeCredentials } from '../server/geeClient.js';
import { MODEL_INFO } from '../server/risk_model.js';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      ok: true,
      model: MODEL_INFO.kind,
      trained_on: MODEL_INFO.trained_on,
      geeConfigured: hasGeeCredentials(),
    })
  );
}
