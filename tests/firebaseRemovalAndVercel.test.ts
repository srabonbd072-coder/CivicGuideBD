import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import healthHandler from '../api/health.ts';
import kbHandler from '../api/knowledge-base.ts';
import reasonHandler from '../api/reason.ts';
import assistantHandler from '../api/assistant.ts';
import { handleAssistantRequest } from '../src/server/assistantService.ts';
import {
  createDefaultKnowledgeRepository,
  RepositoryKnowledgeAdapter,
} from '../src/server/knowledgeRepository.ts';
import {
  KNOWLEDGE_COLLECTION_ALLOWED_KEYS,
  KNOWLEDGE_COLLECTIONS,
} from '../src/shared/knowledgeValidators.ts';

const ROOT = process.cwd();
let passed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

function makeMockReq(opts: {
  method: string;
  body?: unknown;
  headers?: Record<string, string>;
}): IncomingMessage & { body?: unknown } {
  return {
    method: opts.method,
    body: opts.body,
    headers: opts.headers ?? {},
    socket: { remoteAddress: '127.0.0.1' },
    on: () => {},
    destroy: () => {},
  } as unknown as IncomingMessage & { body?: unknown };
}

import type { VercelResponseLike } from '../api/_utils.ts';

function makeMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let jsonBody: unknown = undefined;

  const res: Record<string, unknown> = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      jsonBody = payload;
    },
    end(raw?: string) {
      if (raw) jsonBody = JSON.parse(raw);
    },
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    getBody() {
      return jsonBody as Record<string, unknown>;
    },
  };

  return res as unknown as VercelResponseLike & {
    getHeader: (name: string) => string | undefined;
    getBody: () => Record<string, unknown>;
    statusCode: number;
  };
}

await test('FR-01: All Firebase files, packages, and rules are completely removed', () => {
  const removedPaths = [
    'src/lib/firebase.ts',
    'src/contexts/AuthContext.tsx',
    'src/components/AdminCollectionEditors.tsx',
    'firebase-applet-config.json',
    'firebase-blueprint.json',
    'firebase.json',
    'firestore.rules',
    'firestore.rules.test.ts',
    'tests/firestore.rules.emulator.test.mjs',
    '.github/workflows/firestore-rules-ci.yml',
    'security_spec.md',
  ];
  for (const rel of removedPaths) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `${rel} must be deleted`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(pkg.dependencies?.firebase, undefined);
  assert.equal(pkg.dependencies?.['firebase-admin'], undefined);
  assert.equal(pkg.devDependencies?.['@firebase/eslint-plugin-security-rules'], undefined);
  assert.ok(pkg.dependencies?.['@google/genai'], '@google/genai must remain installed');

  const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.equal(/FIREBASE|VITE_FIREBASE/i.test(envExample), false);
  assert.ok(envExample.includes('GEMINI_API_KEY'));
});

await test('FR-02: Zero Firebase/Firestore imports remain in src/, api/, server.ts, eslint.config.js', () => {
  const banned = [
    'firebase/app',
    'firebase/auth',
    'firebase/firestore',
    'firebase-admin',
    'firestore.googleapis.com',
    'firebase-applet-config',
    'VITE_FIREBASE',
    'FIREBASE_PROJECT_ID',
    'FIREBASE_DATABASE_ID',
  ];

  const scanDirs = ['src', 'api'];
  const files: string[] = ['server.ts', 'eslint.config.js'];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|mjs|json)$/.test(entry.name)) files.push(full);
    }
  };
  for (const d of scanDirs) walk(path.join(ROOT, d));

  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const needle of banned) {
      assert.equal(text.includes(needle), false, `Found forbidden "${needle}" in ${f}`);
    }
  }
});

await test('FR-03: All 7 repository JSON collections exist, validate cleanly (68 records), and have valid references', async () => {
  const repo = createDefaultKnowledgeRepository();
  const snap = await repo.getSnapshot();
  assert.equal(snap.meta.dataSource, 'repository');
  assert.equal(snap.meta.skippedInvalidCount, 0);
  assert.deepEqual(snap.meta.collectionCounts, {
    government_services: 6,
    documents: 14,
    government_offices: 6,
    official_sources: 7,
    eligibility_rules: 9,
    application_steps: 20,
    faqs: 6,
  });

  const total = KNOWLEDGE_COLLECTIONS.reduce(
    (sum, col) => sum + snap.meta.collectionCounts[col],
    0
  );
  assert.equal(total, 68);

  const officeIds = new Set(snap.offices.map((o) => o.id));
  const sourceIds = new Set(snap.sources.map((s) => s.id));
  const docIds = new Set(snap.documents.map((d) => d.id));
  const serviceIds = new Set(snap.services.map((s) => s.id));

  for (const svc of snap.services) {
    assert.ok(officeIds.has(svc.office_id), `Missing office_id ${svc.office_id}`);
    for (const sid of svc.source_ids) assert.ok(sourceIds.has(sid), `Missing source_id ${sid}`);
    for (const did of svc.required_document_ids) assert.ok(docIds.has(did), `Missing doc_id ${did}`);
  }
  for (const r of snap.rules) {
    assert.ok(serviceIds.has(r.service_id), `Rule ${r.id} missing service_id ${r.service_id}`);
    assert.ok(sourceIds.has(r.source_id), `Rule ${r.id} missing source_id ${r.source_id}`);
  }
  for (const st of snap.steps) {
    assert.ok(serviceIds.has(st.service_id), `Step ${st.id} missing service_id ${st.service_id}`);
  }

  for (const col of KNOWLEDGE_COLLECTIONS) {
    const raw = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'src/data/knowledge-base', `${col}.json`), 'utf8')
    ) as Array<Record<string, unknown>>;
    const allowed = KNOWLEDGE_COLLECTION_ALLOWED_KEYS[col];
    for (const rec of raw) {
      for (const k of Object.keys(rec)) {
        assert.ok(allowed.has(k), `${col}.json has disallowed key "${k}"`);
      }
    }
  }
});

await test('FR-04: RepositoryKnowledgeAdapter returns deep clones (no cross-request global mutation)', async () => {
  const adapter = new RepositoryKnowledgeAdapter();
  const a = await adapter.listCollection('government_services');
  (a[0].data as { description_en: string }).description_en = 'POISONED';
  const b = await adapter.listCollection('government_services');
  assert.notEqual((b[0].data as { description_en: string }).description_en, 'POISONED');
});

await test('FR-05: Vercel serverless /api/health, /api/knowledge-base, /api/reason, /api/assistant work without Firebase', async () => {
  // Health
  const hRes = makeMockRes();
  healthHandler(makeMockReq({ method: 'GET' }), hRes);
  assert.equal(hRes.statusCode, 200);
  assert.equal(hRes.getBody().ok, true);
  assert.equal(hRes.getBody().knowledgeBase, 'repository');
  assert.equal(hRes.getBody().firebaseRequired, false);

  const hPost = makeMockRes();
  healthHandler(makeMockReq({ method: 'POST' }), hPost);
  assert.equal(hPost.statusCode, 405);

  // Knowledge Base
  const kbRes = makeMockRes();
  await kbHandler(makeMockReq({ method: 'GET' }), kbRes);
  assert.equal(kbRes.statusCode, 200);
  assert.equal((kbRes.getBody().services as unknown[]).length, 6);
  assert.equal((kbRes.getBody().meta as { dataSource: string }).dataSource, 'repository');

  // Reason
  const rRes = makeMockRes();
  await reasonHandler(
    makeMockReq({
      method: 'POST',
      body: { query: 'new e-passport application', language: 'en', slots: { age_group: 'adult' } },
    }),
    rRes
  );
  assert.equal(rRes.statusCode, 200);
  assert.equal((rRes.getBody().response as { detected_service_id: string }).detected_service_id, 'new-passport');

  // Malformed JSON body
  const badRes = makeMockRes();
  await assistantHandler(makeMockReq({ method: 'POST', body: '{not-json' }), badRes);
  assert.equal(badRes.statusCode, 400);
  assert.equal(badRes.getBody().code, 'INVALID_JSON');

  // Assistant with synthetic PII redaction + mocked Gemini disabled fallback
  const aRes = makeMockRes();
  await assistantHandler(
    makeMockReq({
      method: 'POST',
      body: {
        query: 'My NID is 1234567890123 and I need nid spelling correction',
        language: 'en',
        slots: { correction_scope: 'spelling' },
      },
    }),
    aRes
  );
  assert.equal(aRes.statusCode, 200);
  assert.equal((aRes.getBody().privacyNotice as { redacted?: boolean })?.redacted, true);
  assert.equal(aRes.getHeader('x-content-type-options'), 'nosniff');
});

await test('FR-06: Assistant enforces store:false, numeric grounding rejection, and URL allowlist rejection with mocked Gemini', async () => {
  const repo = createDefaultKnowledgeRepository();
  let capturedStoreFlag: unknown = undefined;

  // Hallucinated fee on pending service must be rejected
  const hallucinatedFeeResult = await handleAssistantRequest(
    {
      query: 'NID spelling correction fee',
      language: 'en',
      slots: { correction_scope: 'spelling' },
    },
    {
      repository: repo,
      geminiClientProvider: () =>
        ({
          interactions: {
            create: async (params: { store?: boolean }) => {
              capturedStoreFlag = params.store;
              return {
                output_text: JSON.stringify({
                  summary: 'The official fee is 999 taka and takes 5 days.',
                  next_action: 'Visit https://services.nidw.gov.bd/nid-pub/',
                }),
              };
            },
          },
        }) as unknown as ReturnType<typeof import('../src/server/geminiClient.ts').getGeminiClient>,
    }
  );
  assert.equal(capturedStoreFlag, false, 'Gemini interactions MUST set store: false');
  assert.equal(hallucinatedFeeResult.status, 200);
  assert.equal(
    (hallucinatedFeeResult.body.response as { generated_with: string }).generated_with,
    'rule_engine'
  );
  assert.ok(String(hallucinatedFeeResult.body.warning).includes('fee or timeline'));

  // Untrusted URL must be rejected
  const badUrlResult = await handleAssistantRequest(
    {
      query: 'NID spelling correction',
      language: 'en',
      slots: { correction_scope: 'spelling' },
    },
    {
      repository: repo,
      geminiClientProvider: () =>
        ({
          interactions: {
            create: async () => ({
              output_text: JSON.stringify({
                summary: 'Apply online via the official portal.',
                next_action: 'Open https://evil-phishing.example.com/nid',
              }),
            }),
          },
        }) as unknown as ReturnType<typeof import('../src/server/geminiClient.ts').getGeminiClient>,
    }
  );
  assert.equal(
    (badUrlResult.body.response as { generated_with: string }).generated_with,
    'rule_engine'
  );
  assert.ok(String(badUrlResult.body.warning).includes('Unverified link'));
});

await test('FR-07: Admin console exposes no write endpoints, no auth bypass, and vercel.json excludes /api/* from SPA rewrite', () => {
  const adminSrc = fs.readFileSync(path.join(ROOT, 'src/pages/AdminDashboardPage.tsx'), 'utf8');
  assert.equal(/method:\s*['"](POST|PUT|PATCH|DELETE)['"]/.test(adminSrc), false);
  assert.equal(/fetch\s*\(/.test(adminSrc), false);

  const vercelConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')) as {
    rewrites?: Array<{ source: string; destination: string }>;
    outputDirectory?: string;
  };
  assert.equal(vercelConfig.outputDirectory, 'dist');
  assert.ok(vercelConfig.rewrites?.some((r) => r.source.includes('(?!api/)')));
});

console.log(`\nFirebase removal & Vercel migration tests: ${passed}/${passed} passed, 0 failed.`);
