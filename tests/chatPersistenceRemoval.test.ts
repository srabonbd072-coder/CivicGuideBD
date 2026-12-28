import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createApiApp } from '../server.ts';
import {
  KnowledgeRepository,
  type KnowledgeCollectionAdapter,
} from '../src/server/knowledgeRepository.ts';
import {
  APPLICATION_STEPS,
  DOCUMENTS,
  ELIGIBILITY_RULES,
  GOVERNMENT_OFFICES,
  GOVERNMENT_SERVICES,
  OFFICIAL_SOURCES,
  SERVICE_FAQS,
} from '../src/shared/knowledgeBaseSeed.ts';
import type { KnowledgeCollectionName, RawDocumentRecord } from '../src/shared/knowledgeValidators.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(relPath), 'utf8');
}

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function makeSeedStore(): Record<KnowledgeCollectionName, RawDocumentRecord[]> {
  return {
    government_services: structuredClone(GOVERNMENT_SERVICES).map((d) => ({ docId: d.id, data: d })),
    documents: structuredClone(DOCUMENTS).map((d) => ({ docId: d.id, data: d })),
    government_offices: structuredClone(GOVERNMENT_OFFICES).map((d) => ({ docId: d.id, data: d })),
    official_sources: structuredClone(OFFICIAL_SOURCES).map((d) => ({ docId: d.id, data: d })),
    eligibility_rules: structuredClone(ELIGIBILITY_RULES).map((d) => ({ docId: d.id, data: d })),
    application_steps: structuredClone(APPLICATION_STEPS).map((d) => ({ docId: d.id, data: d })),
    faqs: structuredClone(SERVICE_FAQS).map((d) => ({ docId: d.id, data: d })),
  };
}

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${name}`);
    console.error(err);
  }
}

await runTest('CPR-01: AssistantPage has zero Firestore, auth, chatPersistence, or sidebar history references', () => {
  const assistantSrc = read('src/pages/AssistantPage.tsx');
  const forbidden = [
    'firebase/firestore',
    '../lib/firebase',
    'useAuth',
    'conversation_sessions',
    'citizen_questions',
    'chatPersistence',
    'deleteConversationSessionData',
    'loadStoredSession',
    'persistSessionAndMessage',
    'ensureParentSession',
    'handleDeleteSavedSession',
    'Recent History',
    'সাম্প্রতিক কথোপকথন',
    'Delete Saved Chat',
    'সংরক্ষিত আলোচনা মুছুন',
    'localStorage',
    'sessionStorage',
    'indexedDB',
    'document.cookie',
    'caches.',
  ];
  for (const token of forbidden) {
    assert.equal(assistantSrc.includes(token), false, `Unexpected token in AssistantPage.tsx: ${token}`);
  }
  // Preserved UX and safety features
  const required = [
    'handleNewChat',
    'New Conversation',
    'নতুন আলোচনা',
    'protectUserTextSafe',
    'needs_clarification',
    'needs_followup',
    'missing_information',
    'freshness',
    'reasoning_trace',
    'not saved to any database or browser storage',
    'কোনো ডেটাবেজ বা ব্রাউজারে সংরক্ষিত হয় না',
  ];
  for (const token of required) {
    assert.equal(assistantSrc.includes(token), true, `Missing required feature in AssistantPage.tsx: ${token}`);
  }
});

await runTest('CPR-02: No runtime file in src/ writes to conversation_sessions or citizen_questions', () => {
  const files = listSourceFiles(path.resolve('src'));
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    assert.equal(
      content.includes('conversation_sessions'),
      false,
      `Found conversation_sessions reference in runtime source: ${rel}`
    );
    if (rel === 'src/pages/AdminDashboardPage.tsx') {
      // Admin may only perform read-only getDocs on legacy citizen_questions
      assert.equal(
        /\b(setDoc|addDoc|updateDoc|deleteDoc)\b/.test(content),
        false,
        'AdminDashboardPage must not write citizen_questions directly'
      );
    } else {
      assert.equal(
        content.includes('citizen_questions'),
        false,
        `Found citizen_questions reference outside read-only Admin view: ${rel}`
      );
    }
    if (rel !== 'src/shared/chatPersistence.ts') {
      assert.equal(
        content.includes('chatPersistence'),
        false,
        `Runtime file still imports chatPersistence: ${rel}`
      );
    }
  }
});

await runTest('CPR-03: No hidden browser-storage fallback exists for chat history', () => {
  const files = listSourceFiles(path.resolve('src'));
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    assert.equal(content.includes('sessionStorage'), false, `Unexpected sessionStorage in ${rel}`);
    assert.equal(content.includes('indexedDB'), false, `Unexpected indexedDB in ${rel}`);
    assert.equal(content.includes('document.cookie'), false, `Unexpected document.cookie in ${rel}`);
    assert.equal(content.includes('caches.open'), false, `Unexpected Cache API write in ${rel}`);
    if (content.includes('localStorage')) {
      assert.equal(
        rel,
        'src/contexts/LanguageContext.tsx',
        `Unexpected localStorage outside LanguageContext: ${rel}`
      );
      assert.equal(content.includes('civicguide_lang'), true);
    }
  }
});

await runTest('CPR-04: server.ts & assistantService.ts keep store:false, zero DB writes, and zero chat-history endpoints', () => {
  const serverSrc = read('server.ts');
  const serviceSrc = read('src/server/assistantService.ts');
  assert.equal(serviceSrc.includes('store: false'), true);
  assert.equal(serverSrc.includes('conversation_sessions'), false);
  assert.equal(serverSrc.includes('citizen_questions'), false);
  assert.equal(serviceSrc.includes('conversation_sessions'), false);
  assert.equal(serviceSrc.includes('citizen_questions'), false);
  assert.equal(/setDoc|addDoc|updateDoc|deleteDoc|firebase\/firestore/.test(serverSrc), false);
  assert.equal(/setDoc|addDoc|updateDoc|deleteDoc|firebase\/firestore/.test(serviceSrc), false);
  assert.equal(/\/api\/(sessions|history|chats|conversations)/.test(serverSrc), false);
});

await runTest('CPR-05: /api/assistant performs read-only KB access, skips LLM on clarification, and preserves Stage 4B reasoning', async () => {
  const store = makeSeedStore();
  const readCollections: string[] = [];
  const adapter: KnowledgeCollectionAdapter = {
    async listCollection(name) {
      readCollections.push(name);
      return structuredClone(store[name] ?? []);
    },
  };
  const repo = new KnowledgeRepository({
    adapter,
    logger: { warn: () => {}, error: () => {} },
  });

  let geminiCalls = 0;
  let capturedStoreFlag: unknown = undefined;
  const mockGemini = {
    interactions: {
      create: async (args: Record<string, unknown>) => {
        geminiCalls += 1;
        capturedStoreFlag = args.store;
        return {
          output_text: JSON.stringify({
            summary: 'Check the official police clearance portal for application instructions.',
            next_action: 'Visit the official portal.',
          }),
        };
      },
    },
  };

  const app = createApiApp({
    repository: repo,
    geminiClientProvider: () => mockGemini as never,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Ambiguous query triggers clarification & skips Gemini
    const r1 = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'পাসপোর্ট নাকি জন্ম নিবন্ধন', language: 'bn' }),
    });
    assert.equal(r1.status, 200);
    const j1 = (await r1.json()) as { response: { status: string; ambiguous_candidates?: unknown[] } };
    assert.equal(j1.response.status, 'needs_clarification');
    assert.ok((j1.response.ambiguous_candidates?.length ?? 0) >= 2);
    assert.equal(geminiCalls, 0);

    // 2. Clear query resolves with read-only KB + store:false + PII masking intact
    const r2 = await fetch(`${baseUrl}/api/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'police clearance certificate phone 01712345678',
        language: 'en',
      }),
    });
    assert.equal(r2.status, 200);
    const j2 = (await r2.json()) as {
      response: { status: string; detected_service_id: string | null; generated_with?: string };
      privacyNotice?: { redacted: boolean };
    };
    assert.equal(j2.response.status, 'resolved');
    assert.equal(j2.response.detected_service_id, 'police-clearance');
    assert.equal(j2.response.generated_with, 'gemini_rag');
    assert.equal(j2.privacyNotice?.redacted, true);
    assert.equal(geminiCalls, 1);
    assert.equal(capturedStoreFlag, false);

    // Only the 7 Knowledge Base collections were read
    const uniqueReads = new Set(readCollections);
    assert.equal(uniqueReads.has('conversation_sessions'), false);
    assert.equal(uniqueReads.has('citizen_questions'), false);
    assert.equal(uniqueReads.has('government_services'), true);
    assert.equal(uniqueReads.has('official_sources'), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

await runTest('CPR-06: Admin Dashboard is read-only Repository Governance Console with zero citizen-question/audit logging', () => {
  const adminSrc = read('src/pages/AdminDashboardPage.tsx');
  assert.equal(adminSrc.includes('citizen_questions'), false);
  assert.equal(adminSrc.includes('knowledge_base_audit_logs'), false);
  assert.equal(adminSrc.includes('firebase/firestore'), false);
  assert.equal(adminSrc.includes('citizen-question logging'), true);
  const kbCtx = read('src/contexts/KnowledgeBaseContext.tsx');
  for (const col of [
    'government_services',
    'documents',
    'government_offices',
    'official_sources',
    'eligibility_rules',
    'application_steps',
    'faqs',
  ]) {
    assert.equal(kbCtx.includes(col), true, `KnowledgeBaseContext missing required collection: ${col}`);
  }
  assert.equal(kbCtx.includes('knowledge_base_audit_logs'), false);
});

console.log(`\nChat persistence removal tests: ${passed}/${passed + failed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
