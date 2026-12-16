import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import express from 'express';
import {
  generateNdviGeoTiff,
  isValidationError,
  runNdviAnalyze,
  ValidationError,
} from './server/ndviAnalyze.js';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function parseOptionalNumber(raw: unknown, defaultVal: number | null, field: string): number | null {
  if (raw === undefined || raw === null || raw === '') return defaultVal;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new ValidationError(`Invalid ${field} parameter.`);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (IS_PROD && !process.env.ALLOW_EMBEDDING) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");
    } else {
      res.setHeader(
        'Content-Security-Policy',
        "frame-ancestors 'self' https://aistudio.google.com https://*.googleusercontent.com"
      );
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err instanceof SyntaxError && 'body' in err) {
        res.status(400).json({ error: 'Invalid JSON payload.' });
        return;
      }
      if (err instanceof Error && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
        res.status(413).json({ error: 'Invalid request payload: exceeds 1MB limit.' });
        return;
      }
      next(err);
    }
  );

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      pipeline: 'greenmount-2025-2030',
      model: 'phase5_2025_v3_biome_stratified',
      modelFeatures: 15,
      regions: [
        'arslanbob',
        'baysun',
        'charvak',
        'chatkal_west',
        'nuratau',
        'tugai_amudarya',
      ],
      trainingStrata: [
        'aralkum_saxaul',
        'arslanbob',
        'baysun',
        'charvak',
        'chatkal_west',
        'kyzylkum_saxaul',
        'nuratau',
        'tugai_amudarya',
        'tugai_syrdarya',
        'tugai_zarafshan',
        'zaamin',
      ],
    });
  });

  app.post('/api/ndvi-analyze', async (req, res) => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw new ValidationError('Invalid JSON payload.');
      }
      const { polygon, bbox, startDate, endDate, maxCloud, baselineYear } = req.body as Record<
        string,
        unknown
      >;
      const parsedCloud = parseOptionalNumber(maxCloud, 20, 'maxCloud') ?? 20;
      const parsedBaseline = parseOptionalNumber(baselineYear, null, 'baselineYear');
      const result = await runNdviAnalyze({
        polygon: polygon as [number, number][] | undefined,
        bbox: bbox as [number, number, number, number],
        startDate: startDate as string | undefined,
        endDate: endDate as string | undefined,
        maxCloud: parsedCloud,
        baselineYear: parsedBaseline,
      });
      const jsonStr = JSON.stringify(result);
      const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
      if (jsonStr.length > 32 * 1024 && acceptEncoding.includes('gzip')) {
        const gz = gzipSync(Buffer.from(jsonStr, 'utf8'));
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Encoding', 'gzip');
        res.send(gz);
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.send(jsonStr);
    } catch (err: unknown) {
      if (isValidationError(err)) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid request parameters.',
        });
        return;
      }
      console.error('[ndvi-analyze] Internal error:', err);
      res.status(500).json({ error: 'NDVI analysis failed.' });
    }
  });

  app.post('/api/ndvi-geotiff', async (req, res) => {
    try {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        throw new ValidationError('Invalid JSON payload.');
      }
      const { polygon, bbox, startDate, endDate, maxCloud, baselineYear, format } =
        req.body as Record<string, unknown>;
      if (
        format !== undefined &&
        format !== 'ndvi' &&
        format !== 's2' &&
        format !== 'diff'
      ) {
        throw new ValidationError('Invalid format parameter: must be ndvi, s2, or diff.');
      }
      const fmt: 'ndvi' | 's2' | 'diff' =
        format === 's2' || format === 'diff' ? format : 'ndvi';
      const parsedCloud = parseOptionalNumber(maxCloud, 20, 'maxCloud') ?? 20;
      const parsedBaseline = parseOptionalNumber(baselineYear, null, 'baselineYear');

      const { buffer, filename } = await generateNdviGeoTiff({
        polygon: polygon as [number, number][] | undefined,
        bbox: bbox as [number, number, number, number],
        startDate: startDate as string | undefined,
        endDate: endDate as string | undefined,
        maxCloud: parsedCloud,
        baselineYear: parsedBaseline,
        format: fmt,
      });
      const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Type', 'image/tiff');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.send(buffer);
    } catch (err: unknown) {
      if (isValidationError(err)) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid request parameters.',
        });
        return;
      }
      console.error('[ndvi-geotiff] Internal error:', err);
      res.status(500).json({ error: 'GeoTIFF export failed.' });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
        fallthrough: false,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
      })
    );
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GreenMount server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
