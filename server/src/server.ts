import http from 'node:http';
import { URL } from 'node:url';
import { createVectorStore, type VectorStore } from './db/vectorStore.js';
import { MrPromptPipeline } from './pipeline.js';
import type { BehaviorEventInput, BuildPromptRequest } from './types.js';

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 256 * 1024) throw new Error('Request payload too large');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return (raw ? JSON.parse(raw) : {}) as T;
}

export function createHttpApp(store: VectorStore, pipeline: MrPromptPipeline): http.Server {
  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      sendJson(res, 204, {});
      return;
    }

    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const path = url.pathname;
      const userId = (url.searchParams.get('userId') || 'local-user').trim();

      if (req.method === 'GET' && path === '/health') {
        sendJson(res, 200, { ok: true, service: 'mr-prompt-server', vectorBackend: store.backend });
        return;
      }

      if (req.method === 'POST' && path === '/v1/prompt/build') {
        const body = await readJsonBody<BuildPromptRequest>(req);
        const result = await pipeline.buildPrompt(body);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && path === '/v1/events') {
        const body = await readJsonBody<BehaviorEventInput>(req);
        const profile = await pipeline.recordBehaviorEvent(body);
        sendJson(res, 200, { ok: true, profile });
        return;
      }

      if (req.method === 'GET' && path === '/v1/profile') {
        const profile = await store.getBehaviorProfile(userId);
        const memoryOptIn = await store.getMemoryConsent(userId);
        sendJson(res, 200, {
          ok: true,
          memoryOptIn,
          profile: profile ?? {
            userId,
            usualShortcuts: [],
            preferredTools: {},
            totalPrompts: 0,
            positiveRate: 0,
            updatedAt: new Date().toISOString()
          }
        });
        return;
      }

      if (req.method === 'GET' && path === '/v1/memory') {
        const memoryOptIn = await store.getMemoryConsent(userId);
        const memories = await store.listMemories(userId);
        sendJson(res, 200, { ok: true, memoryOptIn, memories });
        return;
      }

      if (req.method === 'PUT' && path === '/v1/memory/consent') {
        const body = await readJsonBody<{ userId?: string; optIn: boolean }>(req);
        const uid = (body.userId || userId).trim();
        await store.setMemoryConsent(uid, Boolean(body.optIn));
        sendJson(res, 200, { ok: true, memoryOptIn: Boolean(body.optIn) });
        return;
      }

      if (req.method === 'POST' && path === '/v1/memory') {
        const body = await readJsonBody<{ userId?: string; key: string; value: string }>(req);
        const uid = (body.userId || userId).trim();
        if (!body.key || !body.value) {
          sendJson(res, 400, { ok: false, error: 'Both key and value are required.' });
          return;
        }
        const saved = await store.upsertMemory(uid, body.key.trim(), body.value.trim(), 'explicit');
        if (!saved) {
          sendJson(res, 403, { ok: false, error: 'Enable Memory Opt-in first before saving preferences.' });
          return;
        }
        sendJson(res, 200, { ok: true, memory: saved });
        return;
      }

      if (req.method === 'DELETE' && path === '/v1/memory') {
        const memoryId = url.searchParams.get('id') || undefined;
        const deleted = await store.deleteMemory(userId, memoryId);
        sendJson(res, 200, { ok: true, deleted });
        return;
      }

      sendJson(res, 404, { ok: false, error: `Route not found: ${req.method} ${path}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { ok: false, error: message });
    }
  });
}

// Start standalone server when executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 8787);
  const store = await createVectorStore(process.env.DATABASE_URL);
  const pipeline = new MrPromptPipeline({ store });
  const server = createHttpApp(store, pipeline);

  server.listen(port, () => {
    console.log(`Mr Prompt server listening on http://localhost:${port} (vector store: ${store.backend})`);
  });
}
