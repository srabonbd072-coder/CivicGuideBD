export interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export const CHAT_BOTTOM_THRESHOLD_PX = 96;

/**
 * Computes how many pixels separate the bottom of the visible viewport
 * from the bottom of the scrollable chat container.
 */
export function getDistanceFromBottom(metrics: ScrollMetrics): number {
  const maxScrollTop = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
  return Math.max(0, maxScrollTop - metrics.scrollTop);
}

/**
 * Returns true when the user is at or near the bottom of the chat container.
 */
export function isNearChatBottom(
  metrics: ScrollMetrics,
  thresholdPx: number = CHAT_BOTTOM_THRESHOLD_PX
): boolean {
  return getDistanceFromBottom(metrics) <= thresholdPx;
}

/**
 * Determines whether the chat container should auto-scroll after a message
 * or loading-state update. Never triggers on an empty initial view.
 */
export function shouldAutoScrollChat(params: {
  messageCount: number;
  isLoading: boolean;
  isPinnedToBottom: boolean;
  forceScroll: boolean;
}): boolean {
  if (params.messageCount === 0 && !params.isLoading) {
    return false;
  }
  return params.forceScroll || params.isPinnedToBottom;
}

/**
 * Returns the target scrollTop value inside the chat message container
 * (clamped to valid non-negative bounds).
 */
export function getTargetChatScrollTop(metrics: Pick<ScrollMetrics, 'scrollHeight' | 'clientHeight'>): number {
  return Math.max(0, metrics.scrollHeight - metrics.clientHeight);
}

/**
 * Returns the next pinned-to-bottom state on scroll events.
 * Scrolling near the bottom always re-pins; only intentional upward scrolling
 * un-pins so mid-flight downward programmatic smooth scrolls never flip state.
 */
export function getNextPinState(params: {
  metrics: ScrollMetrics;
  previousScrollTop: number;
  currentlyPinned: boolean;
  thresholdPx?: number;
}): boolean {
  if (isNearChatBottom(params.metrics, params.thresholdPx)) {
    return true;
  }
  const scrolledUp = params.metrics.scrollTop < params.previousScrollTop - 1;
  if (scrolledUp) {
    return false;
  }
  return params.currentlyPinned;
}

/**
 * Returns the appropriate scroll behavior honoring reduced-motion preference.
 */
export function getChatScrollBehavior(prefersReducedMotion: boolean): ScrollBehavior {
  return prefersReducedMotion ? 'auto' : 'smooth';
}
