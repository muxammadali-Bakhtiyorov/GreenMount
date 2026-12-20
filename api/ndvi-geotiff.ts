import type { ServerResponse } from 'node:http';
import {
  generateNdviGeoTiff,
  isValidationError,
} from '../server/ndviAnalyze.js';
import {
  parseNdviGeoTiffRequest,
  readJsonBody,
  type JsonRequest,
} from '../server/ndviRequest.js';

export default async function handler(req: JsonRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  try {
    const body = await readJsonBody(req);
    const { buffer, filename } = await generateNdviGeoTiff({
      ...parseNdviGeoTiffRequest(body),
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
