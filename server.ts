import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildHealthResult,
  handleAssistantRequest,
  handleKnowledgeBaseRequest,
  handleReasonRequest,
} from './src/server/assistantService.ts';
import { getGeminiClient } from './src/server/geminiClient.ts';
import {
  createDefaultKnowledgeRepository,
  type KnowledgeRepository,
} from './src/server/knowledgeRepository.ts';
import {
  createRateLimitMiddleware,
  getDefaultRateLimitConfig,
  InMemoryRateLimitStore,
  resolveTrustProxySetting,
  type RateLimitStore,
  type TieredRateLimitConfig,
  type TrustProxySetting,
} from './src/server/rateLimiter.ts';
import type { protectUserTextSafe } from './src/shared/piiGuard.ts';
import { logSafeEvent } from './src/shared/safeLogger.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface CreateApiAppOptions {
  repository: KnowledgeRepository;
  geminiClientProvider?: () => ReturnType<typeof getGeminiClient>;
  rateLimits?: Partial<TieredRateLimitConfig>;
  rateLimitStore?: RateLimitStore;
  trustProxy?: TrustProxySetting;
  piiDetector?: (text: string) => ReturnType<typeof protectUserTextSafe>;
}

export function createApiApp(options: CreateApiAppOptions) {
  const {
    repository,
    geminiClientProvider = getGeminiClient,
    rateLimits,
    rateLimitStore = new InMemoryRateLimitStore(),
    piiDetector,
  } = options;
  const trustProxy = resolveTrustProxySetting(options.trustProxy ?? process.env.TRUST_PROXY);
  const app = express();
  app.disable('x-powered-by');
  if (trustProxy !== false) {
    app.set('trust proxy', trustProxy);
  }

  const defaults = getDefaultRateLimitConfig();
  const limitConfig: TieredRateLimitConfig = {
    assistant: rateLimits?.assistant ?? defaults.assistant,
    reason: rateLimits?.reason ?? defaults.reason,
    knowledgeBase: rateLimits?.knowledgeBase ?? defaults.knowledgeBase,
    preParse: rateLimits?.preParse ?? defaults.preParse,
  };

  const kbRateLimit = createRateLimitMiddleware('kb', limitConfig.knowledgeBase, {
    trustProxy,
    store: rateLimitStore,
  });
  const reasonRateLimit = createRateLimitMiddleware('reason', limitConfig.reason, {
    trustProxy,
    store: rateLimitStore,
  });
  const assistantRateLimit = createRateLimitMiddleware('assistant', limitConfig.assistant, {
    trustProxy,
    store: rateLimitStore,
  });
  const fallbackApiRateLimit = createRateLimitMiddleware('api-fallback', limitConfig.preParse, {
    trustProxy,
    store: rateLimitStore,
  });
  const jsonParser = express.json({ limit: '64kb' });

  // Health check (intentionally exempt from rate limiting; never reveals secrets)
  app.get('/api/health', (_req, res) => {
    const result = buildHealthResult(geminiClientProvider);
    res.status(result.status).json(result.body);
  });

  // Repository-managed Knowledge Base snapshot endpoint
  app.get('/api/knowledge-base', kbRateLimit, async (_req, res) => {
    const result = await handleKnowledgeBaseRequest(repository);
    res.status(result.status).json(result.body);
  });

  // Deterministic rule-engine endpoint (rate limiter runs BEFORE JSON parsing)
  app.post('/api/reason', reasonRateLimit, jsonParser, async (req, res) => {
    const result = await handleReasonRequest(req.body, {
      repository,
      geminiClientProvider,
      piiDetector,
    });
    res.status(result.status).json(result.body);
  });

  // Grounded RAG AI Assistant endpoint (rate limiter runs BEFORE JSON parsing)
  app.post('/api/assistant', assistantRateLimit, jsonParser, async (req, res) => {
    const result = await handleAssistantRequest(req.body, {
      repository,
      geminiClientProvider,
      piiDetector,
    });
    res.status(result.status).json(result.body);
  });

  // Guard any unmatched /api/* route against unthrottled abuse
  app.all('/api/*', fallbackApiRateLimit, (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  // Safe Express error handler for malformed JSON payloads / body-parser errors (no stack traces)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const maybe = err as { status?: number; type?: string };
      if (err instanceof SyntaxError && (maybe.status === 400 || maybe.type === 'entity.parse.failed')) {
        res.status(400).json({ error: 'Malformed JSON request body.', code: 'INVALID_JSON' });
        return;
      }
      if (maybe?.type === 'entity.too.large' || maybe?.status === 413) {
        res.status(413).json({ error: 'Request payload is too large.', code: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      logSafeEvent('error', 'Server', 'UNHANDLED_EXPRESS_ERROR', err);
      res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
    }
  );

  return app;
}

async function start() {
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT) || 3000;
  const repository = createDefaultKnowledgeRepository();
  const app = createApiApp({ repository });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexPath = path.join(distPath, 'index.html');
    if (!fs.existsSync(indexPath)) {
      throw new Error('Production build missing: dist/index.html not found. Run "npm run build" first.');
    }
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(indexPath);
    });
  }

  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`CivicGuide BD server running on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    httpServer.close(() => {
      process.exit(0);
    });
    httpServer.closeAllConnections?.();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

function isExecutedDirectly(): boolean {
  if (typeof process.argv[1] !== 'string') return false;
  const entryPath = path.resolve(process.argv[1]);
  if (entryPath === __filename) return true;
  try {
    return fs.realpathSync(entryPath) === fs.realpathSync(__filename);
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  start().catch((err) => {
    logSafeEvent('error', 'Server', 'STARTUP_FAILED', err);
    process.exit(1);
  });
}
