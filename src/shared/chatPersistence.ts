export interface ChatSessionDeletionStore {
  getSessionOwnerId(sessionId: string): Promise<string | null>;
  listMessageIds(sessionId: string): Promise<string[]>;
  deleteMessage(sessionId: string, messageId: string): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
}

export interface DeleteSessionResult {
  ok: boolean;
  deletedMessagesCount: number;
  failedMessagesCount: number;
  sessionDeleted: boolean;
  reason?:
    | 'UNAUTHENTICATED'
    | 'NOT_FOUND'
    | 'UNAUTHORIZED'
    | 'PARTIAL_FAILURE'
    | 'SESSION_DELETE_FAILED'
    | 'INVALID_SESSION_ID';
}

const VALID_SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

/**
 * Safely converts a Timestamp-like object, Date, ISO string, or epoch number
 * into an ISO string without fabricating `new Date()` when a value exists.
 */
export function toPersistedIsoTimestamp(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  }
  if (typeof value === 'object' && value !== null) {
    const maybe = value as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      try {
        const d = maybe.toDate();
        return Number.isNaN(d.getTime()) ? '' : d.toISOString();
      } catch {
        return '';
      }
    }
    if (typeof maybe.seconds === 'number' && Number.isFinite(maybe.seconds)) {
      return new Date(maybe.seconds * 1000).toISOString();
    }
  }
  return '';
}

/**
 * Deletes an authenticated user's saved conversation session and all of its
 * subcollection messages in a safe, ownership-checked order.
 *
 * Guarantees:
 * - Rejects unauthenticated callers and non-owners (unless caller is verified admin).
 * - Deletes subcollection messages first, then parent session doc.
 * - Reports partial failures accurately and never logs message text.
 */
export async function deleteConversationSessionData(
  store: ChatSessionDeletionStore,
  params: { sessionId: string; currentUid: string | null; isAdmin?: boolean }
): Promise<DeleteSessionResult> {
  const { sessionId, currentUid, isAdmin = false } = params;

  if (!currentUid) {
    return {
      ok: false,
      deletedMessagesCount: 0,
      failedMessagesCount: 0,
      sessionDeleted: false,
      reason: 'UNAUTHENTICATED',
    };
  }

  if (!VALID_SESSION_ID_REGEX.test(sessionId)) {
    return {
      ok: false,
      deletedMessagesCount: 0,
      failedMessagesCount: 0,
      sessionDeleted: false,
      reason: 'INVALID_SESSION_ID',
    };
  }

  const ownerId = await store.getSessionOwnerId(sessionId);
  if (ownerId === null) {
    return {
      ok: false,
      deletedMessagesCount: 0,
      failedMessagesCount: 0,
      sessionDeleted: false,
      reason: 'NOT_FOUND',
    };
  }

  if (ownerId !== currentUid && !isAdmin) {
    return {
      ok: false,
      deletedMessagesCount: 0,
      failedMessagesCount: 0,
      sessionDeleted: false,
      reason: 'UNAUTHORIZED',
    };
  }

  let deletedMessagesCount = 0;
  let failedMessagesCount = 0;

  let messageIds: string[] = [];
  try {
    messageIds = await store.listMessageIds(sessionId);
  } catch {
    return {
      ok: false,
      deletedMessagesCount: 0,
      failedMessagesCount: 0,
      sessionDeleted: false,
      reason: 'PARTIAL_FAILURE',
    };
  }

  for (const msgId of messageIds) {
    try {
      await store.deleteMessage(sessionId, msgId);
      deletedMessagesCount += 1;
    } catch {
      failedMessagesCount += 1;
    }
  }

  // Do not orphan undeleted messages behind a deleted parent if partial deletion occurred
  if (failedMessagesCount > 0) {
    return {
      ok: false,
      deletedMessagesCount,
      failedMessagesCount,
      sessionDeleted: false,
      reason: 'PARTIAL_FAILURE',
    };
  }

  try {
    await store.deleteSession(sessionId);
    return {
      ok: true,
      deletedMessagesCount,
      failedMessagesCount: 0,
      sessionDeleted: true,
    };
  } catch {
    return {
      ok: false,
      deletedMessagesCount,
      failedMessagesCount: 0,
      sessionDeleted: false,
      reason: 'SESSION_DELETE_FAILED',
    };
  }
}

export interface ChatTurnOwnershipInput {
  turnId: number;
  latestTurnId: number;
  originSessionId: string;
  activeSessionId: string;
  deletedSessionIds: ReadonlySet<string>;
}

export interface ChatTurnOwnershipResult {
  /** Safe to update the currently visible chat UI (messages, privacy banner, errors). */
  applyToUi: boolean;
  /** Safe to persist the response under `originSessionId` (never contaminates another session). */
  persistToOriginSession: boolean;
}

/**
 * Pure concurrency guard deciding whether an async assistant turn result may
 * mutate the active chat UI after potential new-chat, session-switch, or deletion events.
 */
export function evaluateChatTurnOwnership(
  input: ChatTurnOwnershipInput
): ChatTurnOwnershipResult {
  const isDeleted = input.deletedSessionIds.has(input.originSessionId);
  const isLatestTurn = input.turnId === input.latestTurnId;
  const isSameActiveSession = input.originSessionId === input.activeSessionId;
  const canApply = !isDeleted && isLatestTurn && isSameActiveSession;
  return {
    applyToUi: canApply,
    persistToOriginSession: canApply,
  };
}
