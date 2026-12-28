export type KnowledgeLoadStatus = 'loading' | 'ready' | 'empty' | 'error';

export type KnowledgeLoadErrorKind =
  | 'network'
  | 'unavailable_503'
  | 'invalid_response'
  | 'permission_denied'
  | 'unknown';

export function classifyKnowledgeLoadError(
  error: unknown,
  httpStatus?: number
): KnowledgeLoadErrorKind {
  if (httpStatus === 503) return 'unavailable_503';
  if (httpStatus === 403 || httpStatus === 401) return 'permission_denied';

  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '').toLowerCase()
      : '';
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();

  if (
    code.includes('permission-denied') ||
    code.includes('unauthenticated') ||
    message.includes('permission')
  ) {
    return 'permission_denied';
  }
  if (
    code.includes('unavailable') ||
    code.includes('resource-exhausted') ||
    message.includes('503') ||
    message.includes('knowledge_base_unavailable') ||
    message.includes('temporarily unavailable')
  ) {
    return 'unavailable_503';
  }
  if (
    error instanceof SyntaxError ||
    message.includes('invalid json') ||
    message.includes('unexpected token') ||
    message.includes('unexpected payload') ||
    message.includes('invalid response') ||
    message.includes('malformed')
  ) {
    return 'invalid_response';
  }
  if (
    code.includes('network') ||
    code.includes('deadline-exceeded') ||
    message.includes('failed to fetch') ||
    message.includes('network') ||
    message.includes('offline') ||
    message.includes('timeout') ||
    message.includes('abort')
  ) {
    return 'network';
  }
  return 'unknown';
}
