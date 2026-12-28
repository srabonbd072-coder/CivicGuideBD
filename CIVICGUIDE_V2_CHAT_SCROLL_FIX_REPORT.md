# CivicGuide BD Version 2 — AI Chat Scroll & Layout Fix Report

**Date:** 2026-12-28  
**Scope:** Version 2 AI Assistant (`/assistant`) chat scrolling & container layout fix only. No Version 1 files, backend APIs, Gemini logic, or unrelated features were modified.

---

## 1. Root Cause Analysis

Before the fix, opening `/assistant` immediately scrolled the browser document downward to `window.scrollY = 375` (pushing the top of the chat card to `top: -286px` off-screen and revealing the footer below it), and every subsequent message send or response triggered additional document-level scrolling.

Three compounding causes were identified:

1. **Document-scrolling `scrollIntoView()` (`src/pages/AssistantPage.tsx`):**
   - `messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })` ran unconditionally inside `useEffect([messages, isLoading])` — including on initial mount when `messages` was empty.
   - `Element.scrollIntoView()` scrolls *all* scrollable ancestor containers, including the root document (`window`), whenever the target anchor lies below the viewport fold.
   - Because `html { scroll-behavior: smooth; }` is set in `src/index.css`, the page animated smoothly downward toward the bottom of the chat card and footer.
2. **Broken nested flex height chain (`src/pages/AssistantPage.tsx`):**
   - The inner `<section>` had `flex-1 flex flex-col min-w-0` without `min-h-0`, computing `min-height: auto` in Chromium.
   - The chat card used `min-h-[calc(100vh-140px)] max-h-[860px]` instead of a viewport-constrained dynamic height (`100dvh`), allowing the card plus header/padding to overflow standard and mobile viewports.
   - The messages container lacked `overscroll-contain` and `min-h-0`, allowing scroll events to chain into the outer document.
3. **Cross-route scroll persistence & mobile input zoom:**
   - Navigating from a scrolled Landing Page (`/`) prompt preview button to `/assistant?q=...` did not reset `window.scrollY` to `0`.
   - The chat `<input>` used `text-sm` (`14px`) on mobile, which causes iOS Safari to auto-zoom and shift the viewport on focus.
   - The `<meta name="viewport">` tag lacked `interactive-widget=resizes-content` for Chromium mobile virtual keyboard resizing.

---

## 2. Exact Files Changed

| File | Change |
| --- | --- |
| `src/lib/chatScroll.ts` *(new)* | Pure, decoupled scroll calculation helpers (`getDistanceFromBottom`, `isNearChatBottom`, `shouldAutoScrollChat`, `getTargetChatScrollTop`, `getNextPinState`, `getChatScrollBehavior`). |
| `src/pages/AssistantPage.tsx` | Removed `messagesEndRef` and `scrollIntoView`; added container-scoped `messagesContainerRef.scrollTo(...)` inside `requestAnimationFrame`; added directional `getNextPinState` tracking via `lastScrollTopRef` so downward smooth auto-scrolls never un-pin mid-animation while upward user scrolling disables auto-scroll; added empty-mount guard; added floating "Latest" (`সর্বশেষ বার্তা`) jump button when scrolled up; enforced `h-[calc(100dvh-88px)] sm:h-[calc(100dvh-104px)] min-h-[360px] max-h-[860px]`, `min-h-0`, `shrink-0`, and `overscroll-contain`; updated mobile input font size to `text-base sm:text-sm` with `min-w-0`. |
| `src/components/Layout.tsx` | Added a pathname-only `useEffect` calling `window.scrollTo({ top: 0, left: 0, behavior: 'instant' })` strictly when navigating to a different route (never on in-page chat state updates or query param cleanup). |
| `index.html` | Added `interactive-widget=resizes-content` to `<meta name="viewport">`. |
| `tests/chatScroll.test.ts` *(new)* | 7 unit and static regression tests covering pure scroll math, directional pinning, reduced-motion handling, and ensuring zero `scrollIntoView` / `window.scrollTo` usage in `AssistantPage.tsx`. |

---

## 3. Scroll Behavior Before vs. After

| Scenario | Before | After |
| --- | --- | --- |
| Initial load of `/assistant` (`1440×900`) | `window.scrollY` jumped to `375px`; chat card top clipped at `-286px` | `window.scrollY = 0`; entire chat card visible (`top: 85px`, `bottom: 881px`, `inputBottom: 864px`) |
| Navigating from scrolled Landing Page (`scrollY = 700`) via prompt preview | Retained stale scrolled offset; further shifted by `scrollIntoView` | Lands at `window.scrollY = 0`; auto-scrolls only inner message container (`distFromBottom: 0`) |
| Focusing input / Enter-to-send | Risk of document scroll & mobile `<16px` zoom jump | `window.scrollY = 0`; `16px` mobile font prevents iOS zoom jump |
| Sending multiple messages with long responses | Document scrolled downward toward footer | `window.scrollY = 0`; inner container independently scrolls (`scrollHeight: 3024px`, `clientHeight: 626px`, `scrollTop: 2398px`, `distFromBottom: 0`) |
| User scrolls up to read older messages | Next update yanked the user back down and could scroll page | Container stays at user's reading position; floating "সর্বশেষ বার্তা" button appears inside the chat pane |
| Clicking "সর্বশেষ বার্তা" (Latest) | N/A | Scrolls only the message container to `distFromBottom: 0`; `window.scrollY` remains `0` |
| Scrolling past top/bottom inside chat | Could chain scroll to document footer | Isolated by `overscroll-contain`; normal page scrolling remains intact outside the chat pane |
| `section` computed `min-height` | `auto` (broke flex shrinking) | `0px` |
| Mobile viewport (`390×844`) | Unconstrained `100vh` card overflowed under mobile browser bars | Fits cleanly inside `100dvh` (`cardBottom: 833px`, `inputBottom: 816px`, no horizontal overflow) |
| Simulated mobile keyboard (`390×500`) | Input pushed below visible viewport | Card shrinks cleanly (`cardHeight: 412px`, `inputBottom: 472px <= 500px`, `window.scrollY = 0`, no horizontal overflow) |

---

## 4. Tests Performed & Results

### Automated Checks (all run after the final code edit)
- `npx --yes tsx --test tests/chatScroll.test.ts`: **7/7 passed**
- `npx --yes tsx tests/chatPersistenceRemoval.test.ts`: **6/6 passed**
- `compile_applet` (`vite build`): **PASS**
- `lint_applet` (`tsc --noEmit`): **PASS** (0 errors)
- Static scan for `scrollIntoView` under `src/`: **None found (`NO_SCROLLINTOVIEW_IN_SRC`)**

### Live Headless Chromium Verification (`playwright-cli`)
Verified against the restarted local dev server (`http://localhost:3000`):
- **Desktop (`1440×900`) — Scrolled Landing Page → Prompt Preview → `/assistant`:**  
  `windowScrollY: 0`, `msgs: { scrollTop: 885, scrollHeight: 1511, clientHeight: 626, distFromBottom: 0 }`, `latestBtnVisible: false`, `inputBottom: 864`.
- **Desktop (`1440×900`) — 2nd long message via Enter-to-send:**  
  `windowScrollY: 0`, `msgs: { scrollTop: 2398, scrollHeight: 3024, clientHeight: 626, distFromBottom: 0 }`, `latestBtnVisible: false`. *(Note: `/api/assistant` was mocked with long 8-rule/8-document/6-step structured responses in Playwright so scroll overflow could be tested deterministically without relying on live API quota.)*
- **Desktop (`1440×900`) — Manual upward scroll inside chat container (`scrollTop = 100`):**  
  `windowScrollY: 0`, `latestBtnVisible: true`.
- **Desktop (`1440×900`, Round 1 check) — Clicking "সর্বশেষ বার্তা" button:**  
  `afterLatestClickWindowScrollY: 0`, `msgsDistFromBottom: 0`, `latestBtnVisible: false`.
- **Mobile (`390×844`):**  
  `windowScrollY: 0`, `cardBottom: 833`, `inputBottom: 816`, `inputFontSize: "16px"`, `horizontalOverflow: false`.
- **Simulated mobile keyboard (`390×500`):**  
  `windowScrollY: 0`, `cardHeight: 412`, `cardBottom: 489`, `inputBottom: 472`, `inputVisibleInViewport: true`, `horizontalOverflow: false`.
- **Console output:** **0 errors, 0 warnings**.

*(Note: During Round 1 browser verification, we caught and fixed a subtle mid-animation bug where downward programmatic smooth scroll events triggered `isPinnedToBottomRef = false` and briefly flashed the "Latest" button before reaching the bottom. Switching to directional `getNextPinState` in Round 2 eliminated this issue completely.)*

---

## 5. Remaining Mobile / Browser Limitations

- **Physical iOS Safari virtual keyboard:** iOS Safari does not currently honor `interactive-widget=resizes-content` the same way Android Chrome does. Physical device testing on iOS Safari (with keyboard open and predictive bar active) could not be performed in headless Chromium. The `16px` mobile input font size (`text-base sm:text-sm`) prevents auto-zoom jumps, and `100dvh` handles dynamic toolbar resizing.
- **No physical Android/iOS touch-momentum testing:** `overscroll-contain` prevents scroll chaining in modern Chromium, Firefox, and Safari 16+, though legacy WebKit/Safari versions prior to 16 may still exhibit rubber-band overscroll chaining on the document edge.
- **Streaming responses:** CivicGuide BD's `/api/assistant` currently returns complete structured JSON responses rather than SSE token streams. If streaming is added in the future, reusing `shouldAutoScrollChat` + `getNextPinState` with throttled `requestAnimationFrame` container-only `scrollTo` will preserve this fix.
