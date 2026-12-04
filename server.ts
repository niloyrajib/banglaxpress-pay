import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dotenv from 'dotenv';
import { sql } from 'drizzle-orm';
import publicApiRouter, { callbackRouter } from './server/routes/publicApi.ts';
import checkoutApiRouter from './server/routes/checkoutApi.ts';
import dashboardApiRouter from './server/routes/dashboardApi.ts';
import adminApiRouter from './server/routes/adminApi.ts';
import openapiSpec from './docs/openapi.json' with { type: 'json' };
import { ensurePlatformProviders } from './src/db/users.ts';
import { db } from './src/db/index.ts';
import { GATEWAY_CONFIG } from './server/config/env.ts';
import { startAutomationScheduler } from './server/core/automationEngine.ts';

dotenv.config();

export function createGatewayApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers + strict origin-allowlist CORS (no wildcard '*' on authenticated endpoints)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/$/, '') : '';
    const isAllowedOrigin = origin !== '' && GATEWAY_CONFIG.allowedCorsOrigins.includes(origin);
    if (isAllowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Idempotency-Key, X-API-Key, X-Request-Id'
      );
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, X-Correlation-Id, X-Idempotent-Replay');
    }

    if (req.method === 'OPTIONS') {
      return isAllowedOrigin ? res.status(204).end() : res.status(403).end();
    }
    return next();
  });

  app.use(
    express.json({
      limit: '2mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({
      service: 'BanglaXpress PAY',
      status: 'ok',
      domains: GATEWAY_CONFIG.officialDomains,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health/ready', async (_req, res) => {
    try {
      const t0 = Date.now();
      await db.execute(sql`SELECT 1`);
      return res.json({
        service: 'BanglaXpress PAY',
        status: 'ready',
        database: 'connected',
        latencyMs: Date.now() - t0,
        encryptionKeyConfigured: Boolean(process.env.CREDENTIAL_ENCRYPTION_KEY),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      return res.status(503).json({
        service: 'BanglaXpress PAY',
        status: 'degraded',
        database: 'unreachable',
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.get('/api/docs/openapi.json', (_req, res) => {
    res.json(openapiSpec);
  });

  app.get('/api/downloads/woocommerce-plugin.zip', (_req, res) => {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const zipCandidates = [
      path.resolve(__dirname, 'public/downloads/banglaxpress-pay.zip'),
      path.resolve(__dirname, 'packages/woocommerce-banglaxpress-pay/dist/banglaxpress-pay.zip'),
    ];
    const found = zipCandidates.find((p) => fs.existsSync(p));
    if (!found) {
      return res.status(404).json({ error: 'WooCommerce plugin archive not found.' });
    }
    return res.download(found, 'banglaxpress-pay.zip');
  });

  // Mount callbacks & public REST API on both /api/v1 and /v1 (supports https://api.banglaxpress.store/v1/*)
  app.use('/api/v1/callbacks', callbackRouter);
  app.use('/v1/callbacks', callbackRouter);
  app.use('/api/v1', publicApiRouter);
  app.use('/v1', publicApiRouter);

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
  startAutomationScheduler(60_000);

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

if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  startServer();
}
