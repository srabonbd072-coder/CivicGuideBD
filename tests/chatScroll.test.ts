import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CHAT_BOTTOM_THRESHOLD_PX,
  getChatScrollBehavior,
  getDistanceFromBottom,
  getNextPinState,
  getTargetChatScrollTop,
  isNearChatBottom,
  shouldAutoScrollChat,
} from '../src/lib/chatScroll';

test('getDistanceFromBottom computes accurate remaining scroll distance', () => {
  assert.equal(getDistanceFromBottom({ scrollTop: 400, scrollHeight: 1000, clientHeight: 600 }), 0);
  assert.equal(getDistanceFromBottom({ scrollTop: 250, scrollHeight: 1000, clientHeight: 600 }), 150);
  // Short content that fits inside container clamps to 0
  assert.equal(getDistanceFromBottom({ scrollTop: 0, scrollHeight: 400, clientHeight: 600 }), 0);
  // Overscroll / floating-point past bottom clamps to 0
  assert.equal(getDistanceFromBottom({ scrollTop: 450, scrollHeight: 1000, clientHeight: 600 }), 0);
});

test('isNearChatBottom respects threshold for pinned vs reading older messages', () => {
  assert.equal(isNearChatBottom({ scrollTop: 400, scrollHeight: 1000, clientHeight: 600 }), true);
  assert.equal(
    isNearChatBottom({
      scrollTop: 400 - CHAT_BOTTOM_THRESHOLD_PX,
      scrollHeight: 1000,
      clientHeight: 600,
    }),
    true
  );
  assert.equal(
    isNearChatBottom({
      scrollTop: 400 - CHAT_BOTTOM_THRESHOLD_PX - 1,
      scrollHeight: 1000,
      clientHeight: 600,
    }),
    false
  );
});

test('shouldAutoScrollChat never scrolls empty initial mount and respects user reading position', () => {
  // Empty initial mount must never scroll
  assert.equal(
    shouldAutoScrollChat({
      messageCount: 0,
      isLoading: false,
      isPinnedToBottom: true,
      forceScroll: false,
    }),
    false
  );
  // User is pinned at bottom -> auto-scroll when assistant responds
  assert.equal(
    shouldAutoScrollChat({
      messageCount: 2,
      isLoading: false,
      isPinnedToBottom: true,
      forceScroll: false,
    }),
    true
  );
  // User scrolled up to read older messages -> do not yank on passive update
  assert.equal(
    shouldAutoScrollChat({
      messageCount: 2,
      isLoading: false,
      isPinnedToBottom: false,
      forceScroll: false,
    }),
    false
  );
  // User explicitly sends a new message -> force scroll container to bottom
  assert.equal(
    shouldAutoScrollChat({
      messageCount: 3,
      isLoading: true,
      isPinnedToBottom: false,
      forceScroll: true,
    }),
    true
  );
});

test('getTargetChatScrollTop clamps to non-negative scroll range', () => {
  assert.equal(getTargetChatScrollTop({ scrollHeight: 1200, clientHeight: 500 }), 700);
  assert.equal(getTargetChatScrollTop({ scrollHeight: 400, clientHeight: 500 }), 0);
});

test('getChatScrollBehavior honors prefers-reduced-motion', () => {
  assert.equal(getChatScrollBehavior(true), 'auto');
  assert.equal(getChatScrollBehavior(false), 'smooth');
});

test('getNextPinState keeps pinned during downward auto-scroll and unpins only when user scrolls up', () => {
  // Mid-flight downward smooth scroll must stay pinned
  assert.equal(
    getNextPinState({
      metrics: { scrollTop: 1200, scrollHeight: 3600, clientHeight: 600 },
      previousScrollTop: 800,
      currentlyPinned: true,
    }),
    true
  );
  // Intentional upward scroll outside bottom threshold unpins
  assert.equal(
    getNextPinState({
      metrics: { scrollTop: 1100, scrollHeight: 3600, clientHeight: 600 },
      previousScrollTop: 1200,
      currentlyPinned: true,
    }),
    false
  );
  // Reaching near bottom re-pins
  assert.equal(
    getNextPinState({
      metrics: { scrollTop: 2950, scrollHeight: 3600, clientHeight: 600 },
      previousScrollTop: 2800,
      currentlyPinned: false,
    }),
    true
  );
  // Remaining unpinned while scrolling down far from bottom stays unpinned
  assert.equal(
    getNextPinState({
      metrics: { scrollTop: 1000, scrollHeight: 3600, clientHeight: 600 },
      previousScrollTop: 800,
      currentlyPinned: false,
    }),
    false
  );
});

test('AssistantPage avoids document-level scrolling APIs and enforces flex scroll containment', () => {
  const assistantSrc = fs.readFileSync('src/pages/AssistantPage.tsx', 'utf8');
  assert.equal(assistantSrc.includes('scrollIntoView'), false, 'scrollIntoView must not be used in AssistantPage');
  assert.equal(assistantSrc.includes('window.scrollTo'), false, 'window.scrollTo must not be used in AssistantPage');
  assert.equal(assistantSrc.includes('document.documentElement.scrollTop'), false);
  assert.equal(assistantSrc.includes('min-h-0'), true, 'flex column must include min-h-0');
  assert.equal(assistantSrc.includes('overscroll-contain'), true, 'chat container must isolate scroll chaining');
  assert.equal(assistantSrc.includes('100dvh'), true, 'chat card must constrain height with dynamic viewport units');
  assert.equal(assistantSrc.includes('text-base sm:text-sm'), true, 'mobile input font size must avoid iOS focus zoom');
  assert.equal(assistantSrc.includes('container.scrollTo('), true, 'auto-scroll must target container ref only');

  const indexHtml = fs.readFileSync('index.html', 'utf8');
  assert.equal(
    indexHtml.includes('interactive-widget=resizes-content'),
    true,
    'viewport meta should support mobile keyboard resizing'
  );
});
