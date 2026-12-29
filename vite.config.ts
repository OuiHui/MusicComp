import { defineConfig, loadEnv, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const API_ENV_KEYS = ['MONGODB_URI', 'MONGODB_DB_NAME', 'ALLOWED_ORIGIN'] as const;

type WebRouteModule = Record<string, ((request: Request) => Promise<Response>) | undefined>;

function resolveApiModulePath(pathname: string): string | null {
  const normalized = pathname.replace(/\/+$/, '');
  if (normalized === '/api/tracks') return '/api/tracks.ts';
  if (/^\/api\/tracks\/[^/]+$/.test(normalized)) return '/api/tracks/[id].ts';
  if (/^\/api\/tracks\/[^/]+\/versions$/.test(normalized)) return '/api/tracks/[id]/versions.ts';
  if (/^\/api\/tracks\/[^/]+\/versions\/[^/]+$/.test(normalized)) return '/api/tracks/[id]/versions/[versionId].ts';
  return null;
}

function localTracksApiPlugin(mode: string): Plugin {
  return {
    name: 'cadencelab-local-tracks-api',
    configureServer(server) {
      const env = loadEnv(mode, process.cwd(), '');
      for (const key of API_ENV_KEYS) {
        if (!process.env[key] && env[key]) {
          process.env[key] = env[key];
        }
      }

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '/';
        const fullUrl = new URL(rawUrl, `http://${req.headers.host || 'localhost:5173'}`);
        if (!fullUrl.pathname.startsWith('/api/')) {
          return next();
        }

        const modulePath = resolveApiModulePath(fullUrl.pathname);
        if (!modulePath) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: `API route not found: ${fullUrl.pathname}`, code: 'API_NOT_FOUND' }));
          return;
        }

        try {
          const method = (req.method ?? 'GET').toUpperCase();
          const mod = (await server.ssrLoadModule(modulePath)) as WebRouteModule;
          const handler = mod[method];
          if (typeof handler !== 'function') {
            res.statusCode = 405;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: `Method ${method} not allowed.`, code: 'METHOD_NOT_ALLOWED' }));
            return;
          }

          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (value === undefined) continue;
            if (Array.isArray(value)) {
              for (const item of value) headers.append(key, item);
            } else {
              headers.set(key, value);
            }
          }

          const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
          let body: Buffer | undefined;
          if (hasBody) {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            if (chunks.length > 0) body = Buffer.concat(chunks);
          }

          const webRequest = new Request(fullUrl.toString(), {
            method,
            headers,
            ...(body ? { body } : {}),
          });

          const webResponse = await handler(webRequest);
          res.statusCode = webResponse.status;
          webResponse.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });
          const payload = Buffer.from(await webResponse.arrayBuffer());
          res.end(payload);
        } catch (err) {
          console.error('[vite-api]', err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Local API handler error.',
              code: 'SERVER_ERROR',
            })
          );
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [tailwindcss(), localTracksApiPlugin(mode)],
  server: {
    port: 5173,
    open: false,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
}));
