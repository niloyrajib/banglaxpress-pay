import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dotenv from 'dotenv';
import publicApiRouter from './server/routes/publicApi.ts';
import checkoutApiRouter from './server/routes/checkoutApi.ts';
import dashboardApiRouter from './server/routes/dashboardApi.ts';
import adminApiRouter from './server/routes/adminApi.ts';
import openapiSpec from './docs/openapi.json' with { type: 'json' };
import { ensurePlatformProviders } from './src/db/users.ts';

dotenv.config();

export function createGatewayApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      service: 'BanglaXpress PAY',
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/docs/openapi.json', (_req, res) => {
    res.json(openapiSpec);
  });

  app.use('/api/v1', publicApiRouter);
  app.use('/api/checkout', checkoutApiRouter);
  app.use('/api/dashboard', dashboardApiRouter);
  app.use('/api/admin', adminApiRouter);

  return app;
}

async function startServer() {
  const app = createGatewayApp();
  const port = Number(process.env.PORT) || 3000;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));

  ensurePlatformProviders().catch((err) =>
    console.error('Initial provider seed skipped:', err)
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`BanglaXpress PAY server listening on http://0.0.0.0:${port}`);
  });
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  startServer().catch((err) => {
    console.error('Failed to start BanglaXpress PAY server:', err);
    process.exit(1);
  });
}
