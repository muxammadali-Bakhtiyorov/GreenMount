import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import express from 'express';
import { generateNdviGeoTiff, runNdviAnalyze } from './server/ndviAnalyze.js';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      pipeline: 'greenmount-2025-2030',
      model: 'logit_spline_2025_2030',
      regions: [
        'arslanbob',
        'baysun',
        'charvak',
        'chatkal_west',
        'nuratau',
        'tugai_amudarya',
      ],
    });
  });

  app.post('/api/ndvi-analyze', async (req, res) => {
    try {
      const { polygon, bbox, startDate, endDate, maxCloud, baselineYear } = req.body ?? {};
      const result = await runNdviAnalyze({
        polygon,
        bbox,
        startDate,
        endDate,
        maxCloud: typeof maxCloud === 'number' ? maxCloud : Number(maxCloud ?? 20),
        baselineYear: baselineYear ? Number(baselineYear) : null,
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
      const msg = err instanceof Error ? err.message : 'NDVI analysis failed.';
      const status =
        msg.includes('limit') || msg.includes('Invalid') || msg.includes('positive area')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/ndvi-geotiff', async (req, res) => {
    try {
      const { polygon, bbox, startDate, endDate, maxCloud, baselineYear, format } = req.body ?? {};
      const fmt = format === 's2' ? 's2' : format === 'diff' ? 'diff' : 'ndvi';
      const { buffer, filename } = await generateNdviGeoTiff({
        polygon,
        bbox,
        startDate,
        endDate,
        maxCloud: typeof maxCloud === 'number' ? maxCloud : Number(maxCloud ?? 20),
        baselineYear: baselineYear ? Number(baselineYear) : null,
        format: fmt,
      });
      res.setHeader('Content-Type', 'image/tiff');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'GeoTIFF export failed.';
      res.status(500).json({ error: msg });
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
