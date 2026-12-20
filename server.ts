import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import express from 'express';
import {
  generateNdviGeoTiff,
  isValidationError,
  runNdviAnalyze,
} from './server/ndviAnalyze.js';
import {
  parseNdviGeoTiffRequest,
  parseNdviRequest,
} from './server/ndviRequest.js';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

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
      const result = await runNdviAnalyze(parseNdviRequest(req.body));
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
      const { buffer, filename } = await generateNdviGeoTiff({
        ...parseNdviGeoTiffRequest(req.body),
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
