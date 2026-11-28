import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { runDraftPredict } from './server/draftPredict.js';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, model: 'arslanbob-gbdt-v1' });
  });

  app.post('/api/draft-predict', async (req, res) => {
    try {
      const { polygon, bbox } = req.body ?? {};
      const result = await runDraftPredict({ polygon, bbox });
      res.json(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Prediction failed.';
      const status =
        msg.includes('exceeds 15,000 ha') ||
        msg.includes('exceeds 2,500 ha') ||
        msg.includes('Invalid') ||
        msg.includes('positive area')
          ? 400
          : 500;
      res.status(status).json({ error: msg });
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
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Deforestation Risk Workbench server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
