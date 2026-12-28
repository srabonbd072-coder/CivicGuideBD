import { buildHealthResult } from '../src/server/assistantService.ts';
import { sendJson, type VercelRequestLike, type VercelResponseLike } from './_utils.ts';

export default function handler(req: VercelRequestLike, res: VercelResponseLike): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendJson(res, 405, { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' });
    return;
  }
  const result = buildHealthResult();
  sendJson(res, result.status, result.body, { 'Cache-Control': 'no-store' });
}
