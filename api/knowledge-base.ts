import { handleKnowledgeBaseRequest } from '../src/server/assistantService.ts';
import { createDefaultKnowledgeRepository } from '../src/server/knowledgeRepository.ts';
import {
  enforceServerlessRateLimit,
  sendJson,
  type VercelRequestLike,
  type VercelResponseLike,
} from './_utils.ts';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' });
    return;
  }
  if (!enforceServerlessRateLimit(req, res, 'knowledgeBase')) {
    return;
  }
  const repository = createDefaultKnowledgeRepository();
  const result = await handleKnowledgeBaseRequest(repository);
  sendJson(res, result.status, result.body, {
    'Cache-Control': result.status === 200 ? 'public, max-age=60, s-maxage=300' : 'no-store',
  });
}
