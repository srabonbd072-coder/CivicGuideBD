import { handleAssistantRequest } from '../src/server/assistantService.ts';
import { createDefaultKnowledgeRepository } from '../src/server/knowledgeRepository.ts';
import {
  enforceServerlessRateLimit,
  readJsonBodySafe,
  sendJson,
  type VercelRequestLike,
  type VercelResponseLike,
} from './_utils.ts';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' });
    return;
  }
  if (!enforceServerlessRateLimit(req, res, 'assistant')) {
    return;
  }
  const parsedBody = await readJsonBodySafe(req);
  if (!parsedBody.ok) {
    sendJson(res, parsedBody.status, {
      error: parsedBody.error,
      code: parsedBody.code,
    });
    return;
  }
  const repository = createDefaultKnowledgeRepository();
  const result = await handleAssistantRequest(parsedBody.data, { repository });
  sendJson(res, result.status, result.body, { 'Cache-Control': 'no-store' });
}
