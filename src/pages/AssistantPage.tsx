import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  GitBranch,
  MessageSquarePlus,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import {
  getChatScrollBehavior,
  getNextPinState,
  getTargetChatScrollTop,
  shouldAutoScrollChat,
} from '../lib/chatScroll';
import { cn, getSafeHostname, getSafeUrl, toBnDigits } from '../lib/utils';
import {
  buildPrivacyNotice,
  protectUserTextSafe,
  type PiiPrivacyNotice,
} from '../shared/piiGuard';
import { sanitizeErrorMessage } from '../shared/urlValidation';
import type { ChatMessage, StructuredAssistantResponse } from '../shared/types';
import { VerificationLabel } from '../components/VerificationNotice';

const SUGGESTED_PROMPTS = [
  {
    bn: 'জন্ম নিবন্ধনে নাম সংশোধন করতে চাই',
    en: 'I want to correct my name on my birth registration',
  },
  {
    bn: 'NID সংশোধনের জন্য কী কী কাগজ লাগে?',
    en: 'What documents are required for NID correction?',
  },
  {
    bn: 'নতুন পাসপোর্ট করতে কী করতে হবে?',
    en: 'What do I need to do for a new e-Passport?',
  },
  {
    bn: 'ট্রেড লাইসেন্স কোথায় করতে হয়?',
    en: 'Where do I apply for a trade license?',
  },
];

function formatStructuredPlainText(res: StructuredAssistantResponse, lang: 'bn' | 'en'): string {
  const lines: string[] = [];
  lines.push(res.summary);
  if (res.eligibility_rules.length > 0) {
    lines.push('');
    lines.push(lang === 'bn' ? 'যোগ্যতা ও নিয়ম:' : 'Eligibility & Rules:');
    res.eligibility_rules.forEach((r) => lines.push(`- ${r}`));
  }
  if (res.required_documents.length > 0) {
    lines.push('');
    lines.push(lang === 'bn' ? 'প্রয়োজনীয় কাগজপত্র:' : 'Required Documents:');
    res.required_documents.forEach((d) => lines.push(`- ${d.name}`));
  }
  if (res.application_steps.length > 0) {
    lines.push('');
    lines.push(lang === 'bn' ? 'আবেদন প্রক্রিয়া:' : 'Application Steps:');
    res.application_steps.forEach((s) => lines.push(`${s.step_number}. ${s.title} — ${s.description}`));
  }
  lines.push('');
  lines.push(`${lang === 'bn' ? 'ফি:' : 'Fees:'} ${res.fees_and_time.fees_text}`);
  lines.push(`${lang === 'bn' ? 'সময়সীমা:' : 'Processing Time:'} ${res.fees_and_time.processing_time_text}`);
  if (res.office_info) {
    lines.push(`${lang === 'bn' ? 'অফিস:' : 'Office:'} ${res.office_info.name}`);
  }
  lines.push(`${lang === 'bn' ? 'পরবর্তী করণীয়:' : 'Next Action:'} ${res.next_action}`);
  if (res.last_verified) {
    lines.push(`${lang === 'bn' ? 'সর্বশেষ যাচাই:' : 'Last Verified:'} ${res.last_verified}`);
  }
  if (res.freshness && (res.freshness.source_conflicts || res.freshness.status === 'stale' || res.freshness.status === 'aging')) {
    const notes = lang === 'bn' ? res.freshness.notes_bn : res.freshness.notes_en;
    if (notes.length > 0) {
      lines.push(`${lang === 'bn' ? 'তথ্য হালনাগাদ নোট:' : 'Freshness Note:'} ${notes.join(' ')}`);
    }
  }
  if (res.missing_information && res.missing_information.length > 0) {
    lines.push('');
    lines.push(lang === 'bn' ? 'অসম্পূর্ণ বা যাচাই সাপেক্ষ তথ্য:' : 'Missing or Pending Information:');
    res.missing_information.forEach((m) =>
      lines.push(`- ${lang === 'bn' ? m.message_bn : m.message_en}`)
    );
  }
  if (res.sources.length > 0) {
    lines.push('');
    lines.push(lang === 'bn' ? 'তথ্যসূত্র:' : 'Sources:');
    res.sources.forEach((s) => lines.push(`- ${s.title}: ${s.url}`));
  }
  return lines.join('\n');
}

export function AssistantPage() {
  const { lang, t } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();

  // Transient in-memory conversation state only (no database or browser-storage persistence)
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [privacyNotice, setPrivacyNotice] = useState<PiiPrivacyNotice | null>(null);
  const [pendingSlots, setPendingSlots] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openTraceIds, setOpenTraceIds] = useState<Record<string, boolean>>({});
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const initialQueryHandled = useRef(false);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const isPinnedToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const forceScrollOnUpdateRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  // In-flight assistant request guards to ignore stale responses after New Chat or unmount
  const turnReqIdRef = useRef(0);
  const activeFetchAbortRef = useRef<AbortController | null>(null);
  const sendInFlightRef = useRef(false);

  const scrollMessagesToBottom = useCallback((behaviorOverride?: ScrollBehavior) => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior = behaviorOverride ?? getChatScrollBehavior(prefersReducedMotion);
    const targetTop = getTargetChatScrollTop({
      scrollHeight: container.scrollHeight,
      clientHeight: container.clientHeight,
    });
    container.scrollTo({
      top: targetTop,
      behavior,
    });
    isPinnedToBottomRef.current = true;
    setShowScrollToBottom(false);
  }, []);

  const handleMessagesScroll = useCallback(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const metrics = {
      scrollTop: container.scrollTop,
      scrollHeight: container.scrollHeight,
      clientHeight: container.clientHeight,
    };
    const nextPinned = getNextPinState({
      metrics,
      previousScrollTop: lastScrollTopRef.current,
      currentlyPinned: isPinnedToBottomRef.current,
    });
    lastScrollTopRef.current = metrics.scrollTop;
    isPinnedToBottomRef.current = nextPinned;
    setShowScrollToBottom((prev) => (prev === !nextPinned ? prev : !nextPinned));
  }, []);

  const cancelInFlightTurn = () => {
    turnReqIdRef.current += 1;
    if (activeFetchAbortRef.current) {
      activeFetchAbortRef.current.abort();
      activeFetchAbortRef.current = null;
    }
    sendInFlightRef.current = false;
    setIsLoading(false);
  };

  useEffect(() => {
    return () => {
      turnReqIdRef.current += 1;
      activeFetchAbortRef.current?.abort();
      activeFetchAbortRef.current = null;
      sendInFlightRef.current = false;
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const shouldScroll = shouldAutoScrollChat({
      messageCount: messages.length,
      isLoading,
      isPinnedToBottom: isPinnedToBottomRef.current,
      forceScroll: forceScrollOnUpdateRef.current,
    });
    forceScrollOnUpdateRef.current = false;
    if (!shouldScroll) return;

    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
    }
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      scrollMessagesToBottom();
    });
  }, [messages, isLoading, scrollMessagesToBottom]);

  const sendQuery = async (
    queryText: string,
    opts?: { slots?: Record<string, string>; serviceId?: string; skipUserBubble?: boolean }
  ) => {
    const trimmed = queryText.trim();
    if (!trimmed || sendInFlightRef.current) return;

    setErrorText(null);

    // Layer 1 client-side PII guard before display or network request
    const piiCheck = protectUserTextSafe(trimmed);
    const localNotice = buildPrivacyNotice(piiCheck);
    if (piiCheck.blocked) {
      setPrivacyNotice(localNotice);
      setErrorText(
        localNotice
          ? lang === 'bn'
            ? localNotice.message_bn
            : localNotice.message_en
          : t('বার্তাটি যাচাই করা যায়নি।', 'Message could not be screened.')
      );
      return;
    }

    const safeQuery = piiCheck.sanitizedText;
    setPrivacyNotice(localNotice);

    // Pin the conversation scroll area when the user actively submits a message
    isPinnedToBottomRef.current = true;
    forceScrollOnUpdateRef.current = true;

    if (!opts?.skipUserBubble) {
      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: safeQuery,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setInput('');
    }

    // Pin turn ID BEFORE awaiting fetch (prevents stale responses after New Chat)
    const turnId = ++turnReqIdRef.current;
    const controller = new AbortController();
    activeFetchAbortRef.current = controller;
    sendInFlightRef.current = true;
    setIsLoading(true);

    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          query: safeQuery,
          language: lang,
          slots: opts?.slots,
          serviceId: opts?.serviceId,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string; retryAfterSec?: number };
        if (res.status === 429) {
          const wait = errBody.retryAfterSec ?? 10;
          throw new Error(
            t(
              `অনেক দ্রুত অনুরোধ পাঠানো হয়েছে। ${toBnDigits(wait)} সেকেন্ড পর আবার চেষ্টা করুন।`,
              `Too many requests. Please retry in ${wait} seconds.`
            )
          );
        }
        throw new Error(errBody.error || `Request failed (${res.status})`);
      }
      const data = (await res.json()) as {
        response: StructuredAssistantResponse;
        privacyNotice?: PiiPrivacyNotice;
      };

      if (turnId !== turnReqIdRef.current) return;

      if (data.privacyNotice) {
        setPrivacyNotice(data.privacyNotice);
      }
      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: data.response.summary,
        createdAt: new Date().toISOString(),
        structured: data.response,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (turnId !== turnReqIdRef.current) return;
      setErrorText(
        sanitizeErrorMessage(err) ||
          t('উত্তর আনতে সমস্যা হয়েছে। আবার চেষ্টা করুন।', 'Failed to fetch response. Please retry.')
      );
    } finally {
      if (turnId === turnReqIdRef.current) {
        sendInFlightRef.current = false;
        activeFetchAbortRef.current = null;
        setIsLoading(false);
      }
    }
  };

  // Support launching directly from Landing Page / Service Details via ?q=...
  useEffect(() => {
    const qParam = searchParams.get('q');
    const svcParam = searchParams.get('service') || undefined;
    if (qParam && !initialQueryHandled.current) {
      initialQueryHandled.current = true;
      setSearchParams({}, { replace: true });
      void sendQuery(qParam, { serviceId: svcParam });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleFollowUpSubmit = (msg: ChatMessage) => {
    if (!msg.structured) return;
    // Find the preceding user message query text
    const idx = messages.findIndex((m) => m.id === msg.id);
    let baseQuery = msg.structured.detected_service_name_bn || msg.structured.detected_service_name_en || '';
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        baseQuery = messages[i].text;
        break;
      }
    }
    const summaryLabel = Object.entries(pendingSlots)
      .map(([, v]) => v)
      .join(', ');
    const answerSummary = msg.structured.follow_up_questions
      .map((fq) => {
        const chosenVal = pendingSlots[fq.slot];
        const opt = fq.options.find((o) => o.value === chosenVal);
        return opt ? `${lang === 'bn' ? opt.label_bn : opt.label_en}` : null;
      })
      .filter(Boolean)
      .join(' · ');

    if (answerSummary) {
      setMessages((prev) => [
        ...prev,
        {
          id: `u-followup-${Date.now()}`,
          role: 'user',
          text: answerSummary || summaryLabel,
          createdAt: new Date().toISOString(),
        },
      ]);
    }

    const mergedSlots = { ...pendingSlots, __force_resolve: 'true' };
    setPendingSlots({});
    void sendQuery(baseQuery, {
      slots: mergedSlots,
      serviceId: msg.structured.detected_service_id || undefined,
      skipUserBubble: true,
    });
  };

  const handleNewChat = () => {
    cancelInFlightTurn();
    setMessages([]);
    setInput('');
    setPendingSlots({});
    setOpenTraceIds({});
    setCopiedId(null);
    setErrorText(null);
    setPrivacyNotice(null);
    isPinnedToBottomRef.current = true;
    lastScrollTopRef.current = 0;
    forceScrollOnUpdateRef.current = false;
    setShowScrollToBottom(false);
    messagesContainerRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleCopy = async (msg: ChatMessage) => {
    const content = msg.structured ? formatStructuredPlainText(msg.structured, lang) : msg.text;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setErrorText(t('ক্লিপবোর্ডে কপি করা যায়নি।', 'Unable to copy to clipboard.'));
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-5">
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col h-[calc(100dvh-88px)] sm:h-[calc(100dvh-104px)] min-h-[360px] max-h-[860px]">
        {/* Main Chat Canvas (transient, in-memory only) */}
        <section className="flex-1 min-h-0 flex flex-col min-w-0">
          {/* Compact workspace bar */}
          <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-900 truncate">
                {t('CivicGuide BD AI সহায়ক', 'CivicGuide BD AI Assistant')}
              </h1>
              <p className="text-xs text-slate-500 truncate">
                {t(
                  'যাচাইকৃত জ্ঞানকোষ ও নিয়মভিত্তিক যুক্তি দ্বারা পরিচালিত',
                  'Powered by verified knowledge base & rule-based inference'
                )}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleNewChat}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#006A4E] text-white text-xs font-semibold hover:bg-[#00543E] transition-colors whitespace-nowrap"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>{t('নতুন আলোচনা', 'New Conversation')}</span>
              </button>
            </div>
          </div>

          {/* Independently scrollable messages area */}
          <div className="relative flex-1 min-h-0 flex flex-col">
            <div
              ref={messagesContainerRef}
              onScroll={handleMessagesScroll}
              data-testid="chat-messages-container"
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-6 bg-[#F8FAFC]"
            >
            {messages.length === 0 ? (
              <div className="max-w-2xl mx-auto py-8 sm:py-12">
                <h2 className="text-2xl font-bold text-slate-900 mb-2">
                  {t('কীভাবে আপনাকে সাহায্য করতে পারি?', 'How can I help you navigate?')}
                </h2>
                <p className="text-sm text-slate-600 mb-8 leading-relaxed">
                  {t(
                    'যেকোনো সরকারি সেবা সম্পর্কে বাংলায় বা ইংরেজিতে লিখুন। অনুমান না করে যাচাইকৃত সরকারি নিয়ম ও উৎসসহ আপনাকে ধাপে ধাপে জানানো হবে।',
                    'Ask about any Bangladesh government service in Bangla or English. Responses are grounded strictly in verified official records.'
                  )}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {SUGGESTED_PROMPTS.map((p) => {
                    const text = lang === 'bn' ? p.bn : p.en;
                    return (
                      <button
                        key={p.en}
                        type="button"
                        onClick={() => void sendQuery(text)}
                        className="text-left p-4 rounded-xl bg-white border border-slate-200 hover:border-[#006A4E]/50 hover:shadow-sm transition-all text-sm font-medium text-slate-800"
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-xl px-4 py-3 rounded-2xl rounded-tr-sm bg-[#006A4E] text-white text-sm leading-relaxed">
                        {msg.text}
                      </div>
                    </div>
                  );
                }

                const s = msg.structured;
                const traceOpen = !!openTraceIds[msg.id];

                if (!s) {
                  return (
                    <div key={msg.id} className="max-w-3xl bg-white rounded-2xl border border-slate-200 p-5 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                      {msg.text}
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="max-w-3xl space-y-3">
                    <div className="bg-white rounded-2xl rounded-tl-sm border border-slate-200 p-5 sm:p-6 space-y-5">
                      {/* 1. Summary & verification */}
                      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                        <div className="space-y-1.5 flex-1 min-w-[200px]">
                          <p className="text-xs font-medium text-slate-500">
                            {s.detected_service_name_bn
                              ? `${lang === 'bn' ? s.detected_service_name_bn : s.detected_service_name_en}`
                              : t('যাচাই ফলাফল', 'Verification Result')}
                            {' · '}
                            {s.generated_with === 'gemini_rag'
                              ? t('AI ও জ্ঞানকোষ (RAG)', 'AI + Knowledge Base')
                              : t('নিয়মভিত্তিক ইঞ্জিন', 'Rule Engine')}
                            {s.match_quality && (
                              <>
                                {' · '}
                                {s.match_quality.level === 'high'
                                  ? t('উচ্চ মিল', 'High match')
                                  : s.match_quality.level === 'moderate'
                                    ? t('মাঝারি মিল', 'Moderate match')
                                    : s.match_quality.level === 'ambiguous'
                                      ? t('স্পষ্টীকরণ প্রয়োজন', 'Needs clarification')
                                      : t('পর্যাপ্ত তথ্য নেই', 'Insufficient match')}
                              </>
                            )}
                          </p>
                          <p className="text-sm sm:text-base font-medium text-slate-900 leading-relaxed">
                            {s.summary}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleCopy(msg)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 shrink-0"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#006A4E]" />
                              <span>{t('কপি হয়েছে', 'Copied')}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>{t('কপি', 'Copy')}</span>
                            </>
                          )}
                        </button>
                      </div>

                      {/* Follow-Up Interactive Questions (Default Reasoning) */}
                      {s.status === 'needs_followup' && s.follow_up_questions.length > 0 && (
                        <div className="space-y-4">
                          {s.follow_up_questions.map((fq) => (
                            <div key={fq.slot} className="space-y-2">
                              <p className="text-sm font-semibold text-slate-900">
                                {lang === 'bn' ? fq.question_bn : fq.question_en}
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {fq.options.map((opt) => {
                                  const selected = pendingSlots[fq.slot] === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      onClick={() =>
                                        setPendingSlots((prev) => ({ ...prev, [fq.slot]: opt.value }))
                                      }
                                      className={cn(
                                        'px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors',
                                        selected
                                          ? 'bg-[#006A4E] text-white border-[#006A4E]'
                                          : 'bg-white text-slate-700 border-slate-300 hover:border-[#006A4E]'
                                      )}
                                    >
                                      {lang === 'bn' ? opt.label_bn : opt.label_en}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}

                          <div className="pt-2">
                            <button
                              type="button"
                              onClick={() => handleFollowUpSubmit(msg)}
                              disabled={isLoading}
                              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#006A4E] text-white text-xs font-semibold hover:bg-[#00543E] transition-colors disabled:opacity-60"
                            >
                              <span>{t('তথ্য অনুযায়ী নিয়ম দেখুন', 'Get Applicable Rules')}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Service Clarification Choices (Ambiguous / Broad Domain Query) */}
                      {s.status === 'needs_clarification' && s.ambiguous_candidates && s.ambiguous_candidates.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap gap-2">
                            {s.ambiguous_candidates.map((cand) => (
                              <button
                                key={cand.id}
                                type="button"
                                disabled={isLoading}
                                onClick={() => {
                                  const idx = messages.findIndex((m) => m.id === msg.id);
                                  let baseQuery = lang === 'bn' ? cand.name_bn : cand.name_en;
                                  for (let i = idx - 1; i >= 0; i--) {
                                    if (messages[i].role === 'user') {
                                      baseQuery = messages[i].text;
                                      break;
                                    }
                                  }
                                  void sendQuery(baseQuery, { serviceId: cand.id });
                                }}
                                className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-800 hover:border-[#006A4E] hover:text-[#006A4E] transition-colors disabled:opacity-60"
                              >
                                {lang === 'bn' ? cand.name_bn : cand.name_en}
                              </button>
                            ))}
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{s.next_action}</p>
                        </div>
                      )}

                      {/* Full 10-point Structured Answer */}
                      {s.status === 'resolved' && (
                        <div className="space-y-5 text-sm">
                          {s.caveat && (
                            <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900">
                              {s.caveat}
                            </div>
                          )}

                          {s.freshness && s.freshness.status === 'aging' && !s.freshness.source_conflicts && (
                            <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-2.5 text-xs text-slate-700">
                              {(lang === 'bn' ? s.freshness.notes_bn : s.freshness.notes_en).join(' ')}
                            </div>
                          )}

                          {/* 2. Eligibility Rules */}
                          <div>
                            <h3 className="text-xs font-semibold text-slate-500 mb-2">
                              {t('২. প্রযোজ্য যোগ্যতা ও নিয়মাবলি', '2. Applicable Eligibility Rules')}
                            </h3>
                            <ul className="space-y-1.5 text-slate-800 list-disc pl-5">
                              {s.eligibility_rules.map((r, i) => (
                                <li key={i} className="leading-relaxed">{r}</li>
                              ))}
                            </ul>
                          </div>

                          {/* 3. Required Documents */}
                          <div>
                            <h3 className="text-xs font-semibold text-slate-500 mb-2">
                              {t('৩. প্রয়োজনীয় কাগজপত্র', '3. Required Documents Checklist')}
                            </h3>
                            <ul className="space-y-1.5 text-slate-800">
                              {s.required_documents.map((docItem) => (
                                <li key={docItem.id} className="flex items-start gap-2">
                                  <span className="text-[#006A4E] font-bold">✓</span>
                                  <span>
                                    <span className="font-medium">{docItem.name}</span>
                                    <span className="text-xs text-slate-500 ml-1.5">
                                      ({docItem.mandatory ? t('বাধ্যতামূলক', 'Mandatory') : t('প্রযোজ্য ক্ষেত্রে', 'Optional')})
                                    </span>
                                    {docItem.notes && (
                                      <span className="block text-xs text-slate-500 mt-0.5">{docItem.notes}</span>
                                    )}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>

                          {/* 4. Steps */}
                          {s.application_steps.length > 0 && (
                            <div>
                              <h3 className="text-xs font-semibold text-slate-500 mb-2">
                                {t('৪. ধাপে ধাপে আবেদন প্রক্রিয়া', '4. Step-by-Step Application Process')}
                              </h3>
                              <ol className="space-y-2 text-slate-800">
                                {s.application_steps.map((st) => (
                                  <li key={st.step_number} className="flex gap-2.5">
                                    <span className="font-mono text-xs font-semibold text-[#006A4E] pt-0.5 shrink-0 tabular-nums">
                                      {lang === 'bn' ? toBnDigits(st.step_number) : st.step_number}.
                                    </span>
                                    <div>
                                      <span className="font-semibold">{st.title}: </span>
                                      <span className="text-slate-600">{st.description}</span>
                                    </div>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}

                          {/* 5. Fees & Processing Time */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100">
                            <div>
                              <h3 className="text-xs font-semibold text-slate-500 mb-1">
                                {t('৫. প্রযোজ্য ফি', '5. Applicable Fees')}
                              </h3>
                              <p className="text-xs text-slate-700 leading-relaxed mb-1">
                                {s.fees_and_time.fees_text}
                              </p>
                              <VerificationLabel status={s.fees_and_time.fees_status} />
                            </div>
                            <div>
                              <h3 className="text-xs font-semibold text-slate-500 mb-1">
                                {t('আনুমানিক সময়সীমা', 'Estimated Processing Time')}
                              </h3>
                              <p className="text-xs text-slate-700 leading-relaxed mb-1">
                                {s.fees_and_time.processing_time_text}
                              </p>
                              <VerificationLabel status={s.fees_and_time.processing_time_status} />
                            </div>
                          </div>

                          {/* 6. Office & 7. Official Links */}
                          <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {s.office_info && (
                              <div>
                                <h3 className="text-xs font-semibold text-slate-500 mb-1">
                                  {t('৬. সংশ্লিষ্ট অফিস', '6. Responsible Office')}
                                </h3>
                                <p className="text-xs font-semibold text-slate-900">{s.office_info.name}</p>
                                <p className="text-xs text-slate-600 mt-0.5">{s.office_info.jurisdiction}</p>
                                {s.office_info.helpline && (
                                  <p className="text-xs font-medium text-slate-800 mt-1 tabular-nums">
                                    {t('হেল্পলাইন:', 'Helpline:')} {s.office_info.helpline}
                                  </p>
                                )}
                              </div>
                            )}

                            <div>
                              <h3 className="text-xs font-semibold text-slate-500 mb-1">
                                {t('৭. অফিসিয়াল লিংকসমূহ', '7. Official Links')}
                              </h3>
                              <ul className="space-y-1">
                                {s.official_links.map((lk) => (
                                  <li key={lk.url}>
                                    <a
                                      href={getSafeUrl(lk.url)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#006A4E] hover:underline"
                                    >
                                      <span>{lk.label}</span>
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>

                          {/* 8. Sources & 9. Last Verified */}
                          <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                            <div>
                              <span className="font-semibold text-slate-500 mr-1.5">
                                {t('৮. উৎস:', '8. Sources:')}
                              </span>
                              {s.sources.map((src, i) => (
                                <span key={src.url}>
                                  {i > 0 && ' · '}
                                  <a
                                    href={getSafeUrl(src.url)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[#006A4E] hover:underline"
                                  >
                                    {getSafeHostname(src.url, src.title || 'source')}
                                  </a>
                                </span>
                              ))}
                            </div>
                            <VerificationLabel status={s.verification_status} date={s.last_verified} />
                          </div>

                          {/* Missing / Unverified Information Transparency */}
                          {s.missing_information && s.missing_information.length > 0 && (
                            <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-700 space-y-1">
                              <p className="font-semibold text-slate-800">
                                {t('অসম্পূর্ণ বা যাচাই সাপেক্ষ তথ্য', 'Pending or Missing Information')}
                              </p>
                              <ul className="list-disc pl-4 space-y-0.5">
                                {s.missing_information.map((item) => (
                                  <li key={item.field}>
                                    {lang === 'bn' ? item.message_bn : item.message_en}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {/* 10. Next Recommended Action */}
                          <div className="rounded-xl bg-[#006A4E]/[0.05] border border-[#006A4E]/15 p-4">
                            <h3 className="text-xs font-semibold text-[#006A4E] mb-1">
                              {t('১০. পরবর্তী করণীয়', '10. Recommended Next Action')}
                            </h3>
                            <p className="text-sm text-slate-800 leading-relaxed">{s.next_action}</p>
                          </div>
                        </div>
                      )}

                      {/* Related Services */}
                      {s.related_services.length > 0 && (
                        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-slate-500 font-medium">
                            {t('সম্পর্কিত সেবা:', 'Related:')}
                          </span>
                          {s.related_services.map((rel) => (
                            <Link
                              key={rel.id}
                              to={`/services/${rel.id}`}
                              className="text-[#006A4E] font-medium hover:underline"
                            >
                              {lang === 'bn' ? rel.name_bn : rel.name_en}
                            </Link>
                          ))}
                        </div>
                      )}

                      {/* Collapsible Reasoning Trace */}
                      <div className="pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenTraceIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                          }
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 transition-colors"
                        >
                          <GitBranch className="w-3.5 h-3.5 text-[#006A4E]" />
                          <span>{t('যুক্তি ও নিয়ম বিশ্লেষণ দেখুন', 'View Reasoning Trace')}</span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform ${traceOpen ? 'rotate-180' : ''}`}
                          />
                        </button>
                        {traceOpen && (
                          <div className="mt-3 space-y-2 rounded-xl bg-slate-50 border border-slate-200/70 p-3.5">
                            {s.reasoning_trace.map((item, i) => (
                              <div key={i} className="text-xs">
                                <span className="font-semibold text-slate-800">
                                  {lang === 'bn' ? item.label_bn : item.label_en}:{' '}
                                </span>
                                <span className="text-slate-600">
                                  {lang === 'bn' ? item.detail_bn : item.detail_en}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {isLoading && (
              <div className="max-w-xs bg-white rounded-2xl border border-slate-200 px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
                <span className="inline-block w-2 h-2 rounded-full bg-[#006A4E] animate-bounce" />
                <span>{t('যাচাইকৃত জ্ঞানকোষ অনুসন্ধান করা হচ্ছে...', 'Querying verified knowledge base...')}</span>
              </div>
            )}

            {errorText && (
              <div className="max-w-xl rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#F42A41]">
                {errorText}
              </div>
            )}

            </div>

            {showScrollToBottom && messages.length > 0 && (
              <button
                type="button"
                onClick={() => scrollMessagesToBottom()}
                aria-label={t('সর্বশেষ বার্তায় যান', 'Scroll to latest messages')}
                className="absolute bottom-4 right-4 z-10 inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-white border border-slate-200 shadow-md text-xs font-semibold text-slate-700 hover:border-[#006A4E] hover:text-[#006A4E] transition-colors"
              >
                <ArrowDown className="w-3.5 h-3.5" />
                <span>{t('সর্বশেষ বার্তা', 'Latest')}</span>
              </button>
            )}
          </div>

          {/* Privacy Warning & Input Bar */}
          <div className="shrink-0 border-t border-slate-200 bg-white">
            {privacyNotice && (
              <div className="mx-4 mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
                <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-700" />
                <span>{lang === 'bn' ? privacyNotice.message_bn : privacyNotice.message_en}</span>
              </div>
            )}
            <p className="px-4 pt-2.5 text-[11px] text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#006A4E] shrink-0" />
              <span>
                {t(
                  'এই কথোপকথনটি কোনো ডেটাবেজ বা ব্রাউজারে সংরক্ষিত হয় না; নতুন আলোচনা বা পেজ রিলোড করলে মুছে যায়। নিরাপত্তার স্বার্থে NID, জন্ম নিবন্ধন, পাসপোর্ট নম্বর, TIN, মোবাইল নম্বর বা OTP লিখবেন না।',
                  'Conversations are temporary and are not saved to any database or browser storage; starting a new chat or reloading clears them. Do not enter NID, birth registration, passport, TIN, phone numbers, or OTPs.'
                )}
              </span>
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuery(input);
              }}
              className="p-4 pt-2 flex items-center gap-2.5"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t(
                  'সরকারি সেবা সম্পর্কে বাংলায় প্রশ্ন লিখুন...',
                  'Ask a question about Bangladesh government services...'
                )}
                className="flex-1 min-w-0 px-4 py-3 rounded-xl border border-slate-300 bg-slate-50/60 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#006A4E]/30 focus:border-[#006A4E]"
              />
              <button
                type="submit"
                disabled={!input.trim() || isLoading}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#006A4E] text-white text-sm font-semibold hover:bg-[#00543E] transition-colors disabled:opacity-50 shrink-0"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">{t('পাঠান', 'Send')}</span>
              </button>
            </form>
          </div>
        </section>
      </div>
    </div>
  );
}
