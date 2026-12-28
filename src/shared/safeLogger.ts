import { sanitizeErrorMessage } from './urlValidation.ts';

export type LogLevel = 'warn' | 'error';

/**
 * Emits a structured, sanitized operational warning or error without logging
 * raw error objects, credentials, IP addresses, prompts, or citizen message content.
 */
export function logSafeEvent(
  level: LogLevel,
  scope: string,
  code: string,
  error?: unknown
): void {
  const detail = error !== undefined ? sanitizeErrorMessage(error) : undefined;
  const line = detail ? `[${scope}] ${code}: ${detail}` : `[${scope}] ${code}`;
  if (level === 'warn') {
    console.warn(line);
  } else {
    console.error(line);
  }
}
