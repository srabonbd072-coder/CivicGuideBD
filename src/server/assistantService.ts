import { getGeminiClient } from './geminiClient.ts';
import {
  KnowledgeBaseUnavailableError,
  type KnowledgeRepository,
} from './knowledgeRepository.ts';
import { verifyGeneratedNumericClaims } from './groundingGuard.ts';
import { evaluateRuleEngine } from './reasoningEngine.ts';
import { buildPrivacyNotice, protectUserTextSafe } from '../shared/piiGuard.ts';
import { logSafeEvent } from '../shared/safeLogger.ts';
import type { Language } from '../shared/types.ts';
import { verifyGeneratedTextUrls } from '../shared/urlAllowlist.ts';

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

export interface AssistantServiceDeps {
  repository: KnowledgeRepository;
  geminiClientProvider?: () => ReturnType<typeof getGeminiClient>;
  piiDetector?: (text: string) => ReturnType<typeof protectUserTextSafe>;
}

export function buildHealthResult(
  geminiClientProvider: () => ReturnType<typeof getGeminiClient> = getGeminiClient
): ApiResult {
  let geminiConfigured = false;
  try {
    geminiConfigured = geminiClientProvider() !== null;
  } catch {
    geminiConfigured = false;
  }
  return {
    status: 200,
    body: {
      ok: true,
      service: 'CivicGuide BD API',
      knowledgeBase: 'repository',
      firebaseRequired: false,
      geminiConfigured,
    },
  };
}

export function toKnowledgeBaseErrorResult(error: unknown): ApiResult {
  if (error instanceof KnowledgeBaseUnavailableError) {
    return {
      status: error.statusCode,
      body: {
        error: 'Authoritative Knowledge Base is currently unavailable.',
        code: error.code,
      },
    };
  }
  logSafeEvent('error', 'Server', 'KB_UNEXPECTED_ERROR', error);
  return {
    status: 503,
    body: {
      error: 'Authoritative Knowledge Base is currently unavailable.',
      code: 'KNOWLEDGE_BASE_UNAVAILABLE',
    },
  };
}

export async function handleKnowledgeBaseRequest(repository: KnowledgeRepository): Promise<ApiResult> {
  try {
    const snapshot = await repository.getSnapshot();
    return {
      status: 200,
      body: {
        services: snapshot.services,
        documents: snapshot.documents,
        offices: snapshot.offices,
        sources: snapshot.sources,
        rules: snapshot.rules,
        steps: snapshot.steps,
        faqs: snapshot.faqs,
        meta: snapshot.meta,
      },
    };
  } catch (error) {
    return toKnowledgeBaseErrorResult(error);
  }
}

export async function handleReasonRequest(
  payload: unknown,
  deps: AssistantServiceDeps
): Promise<ApiResult> {
  const { query, language, slots, serviceId } = (payload && typeof payload === 'object'
    ? payload
    : {}) as Record<string, unknown>;

  if (typeof query !== 'string' || query.trim().length < 1 || query.length > 1000) {
    return {
      status: 400,
      body: {
        error: 'Valid query string (1-1000 chars) is required.',
        code: 'INVALID_QUERY',
      },
    };
  }

  const piiResult = protectUserTextSafe(query.trim(), deps.piiDetector);
  if (piiResult.blocked) {
    return {
      status: 422,
      body: {
        error: 'Privacy screening failed; please retry without personal data.',
        code: piiResult.blockReason || 'PRIVACY_SCREENING_FAILED',
      },
    };
  }
  const safeQuery = piiResult.sanitizedText;
  const privacyNotice = buildPrivacyNotice(piiResult);

  try {
    const snapshot = await deps.repository.getSnapshot();
    const lang: Language = language === 'en' ? 'en' : 'bn';
    const result = evaluateRuleEngine(
      {
        query: safeQuery,
        language: lang,
        slots: slots && typeof slots === 'object' ? (slots as Record<string, string>) : undefined,
        serviceOverrideId: typeof serviceId === 'string' ? serviceId : undefined,
      },
      snapshot
    );
    return {
      status: 200,
      body: {
        response: result.response,
        meta: {
          dataSource: snapshot.meta.dataSource,
          fetchedAt: snapshot.meta.fetchedAt,
          skippedInvalidCount: snapshot.meta.skippedInvalidCount,
          ...(snapshot.meta.warning ? { warning: snapshot.meta.warning } : {}),
        },
        ...(privacyNotice ? { privacyNotice } : {}),
      },
    };
  } catch (error) {
    return toKnowledgeBaseErrorResult(error);
  }
}

export async function handleAssistantRequest(
  payload: unknown,
  deps: AssistantServiceDeps
): Promise<ApiResult> {
  const { query, language, slots, serviceId } = (payload && typeof payload === 'object'
    ? payload
    : {}) as Record<string, unknown>;

  if (typeof query !== 'string' || query.trim().length < 2 || query.length > 1000) {
    return {
      status: 400,
      body: {
        error: 'Valid query string (2-1000 chars) is required.',
        code: 'INVALID_QUERY',
      },
    };
  }

  // Layered pre-LLM PII screening (fail-closed if screening fails unexpectedly)
  const piiResult = protectUserTextSafe(query.trim(), deps.piiDetector);
  const privacyNotice = buildPrivacyNotice(piiResult);
  if (piiResult.blocked) {
    logSafeEvent('warn', 'AssistantAPI', `PII_GUARD_BLOCKED:${piiResult.blockReason ?? 'UNKNOWN'}`);
    return {
      status: 422,
      body: {
        error: privacyNotice?.message_en || 'Message could not be screened for personal data.',
        code: piiResult.blockReason || 'PRIVACY_SCREENING_FAILED',
        ...(privacyNotice ? { privacyNotice } : {}),
      },
    };
  }
  const safeQuery = piiResult.sanitizedText;
  if (piiResult.redacted) {
    logSafeEvent('warn', 'AssistantAPI', `PII_REDACTED:${piiResult.categories.join(',')}`);
  }

  let snapshot;
  try {
    snapshot = await deps.repository.getSnapshot();
  } catch (error) {
    return toKnowledgeBaseErrorResult(error);
  }

  const lang: Language = language === 'en' ? 'en' : 'bn';
  const evalResult = evaluateRuleEngine(
    {
      query: safeQuery,
      language: lang,
      slots: slots && typeof slots === 'object' ? (slots as Record<string, string>) : undefined,
      serviceOverrideId: typeof serviceId === 'string' ? serviceId : undefined,
    },
    snapshot
  );

  const responseMeta = {
    dataSource: snapshot.meta.dataSource,
    fetchedAt: snapshot.meta.fetchedAt,
    skippedInvalidCount: snapshot.meta.skippedInvalidCount,
    ...(snapshot.meta.warning ? { warning: snapshot.meta.warning } : {}),
  };

  // When default reasoning requires follow-up answers or service clarification first,
  // return the structured questions directly without inventing premature rules.
  if (
    evalResult.response.status === 'needs_followup' ||
    evalResult.response.status === 'needs_clarification'
  ) {
    return {
      status: 200,
      body: {
        response: evalResult.response,
        meta: responseMeta,
        ...(privacyNotice ? { privacyNotice } : {}),
      },
    };
  }

  // If no verified service matched, do NOT fabricate rules via LLM. Return strict unverified notice.
  if (evalResult.response.status === 'unverified') {
    return {
      status: 200,
      body: {
        response: evalResult.response,
        meta: responseMeta,
        ...(privacyNotice ? { privacyNotice } : {}),
      },
    };
  }

  const geminiClientProvider = deps.geminiClientProvider ?? getGeminiClient;
  const ai = geminiClientProvider();
  if (!ai) {
    return {
      status: 200,
      body: {
        response: evalResult.response,
        meta: responseMeta,
        ...(privacyNotice ? { privacyNotice } : {}),
      },
    };
  }

  try {
    const targetLangLabel = lang === 'bn' ? 'Bangla (বাংলা)' : 'English';
    const systemInstruction = `You are CivicGuide BD, a source-grounded government service navigator for Bangladesh.
STRICT RULES:
1. Answer ONLY using facts inside the provided VERIFIED_KNOWLEDGE_BASE JSON.
2. NEVER invent fees, taka amounts, processing day counts, eligibility rules, legal conditions, or URLs not present in the JSON.
3. If fee or processing time status is "pending" or "unknown", explicitly say it is subject to verification ("যাচাই সাপেক্ষ" or "এই তথ্যটি যাচাই করা যায়নি").
4. If freshness.source_conflicts is true or freshness.status is "stale", briefly caution the citizen to confirm the latest rule directly on the official portal.
5. Respect missing_information entries: omit unsupported details rather than guessing.
6. Respond naturally in ${targetLangLabel}. Keep prose clear, empathetic, and concise for citizens.
7. Return ONLY valid JSON matching the requested schema.`;

    const prompt = `User question: ${safeQuery}

VERIFIED_KNOWLEDGE_BASE:
${evalResult.knowledgeContextText}

Craft a concise citizen-friendly summary and next_action strictly grounded in VERIFIED_KNOWLEDGE_BASE.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: systemInstruction,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: {
              type: 'string',
              description: 'Citizen-friendly 1-2 sentence summary grounded strictly in the provided knowledge base.',
            },
            next_action: {
              type: 'string',
              description: 'Concrete next recommended step for the citizen referencing official URL if present.',
            },
          },
          required: ['summary', 'next_action'],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (rawText) {
      const parsed = JSON.parse(rawText) as { summary?: string; next_action?: string };
      const candidateSummary =
        parsed.summary && typeof parsed.summary === 'string' ? parsed.summary : '';
      const candidateNextAction =
        parsed.next_action && typeof parsed.next_action === 'string' ? parsed.next_action : '';

      // Post-generation URL allowlist gate (strictly against THIS matched service snapshot; zero SSRF)
      const snapshotAllowedUrls = [
        ...evalResult.response.sources.map((s) => s.url),
        ...evalResult.response.official_links.map((l) => l.url),
        ...(evalResult.response.office_info?.website_url
          ? [evalResult.response.office_info.website_url]
          : []),
      ];
      const urlCheck = verifyGeneratedTextUrls(
        [candidateSummary, candidateNextAction],
        snapshotAllowedUrls
      );

      if (!urlCheck.ok) {
        logSafeEvent(
          'warn',
          'AssistantAPI',
          `URL_ALLOWLIST_REJECTED:count=${urlCheck.rejected.length}`
        );
        return {
          status: 200,
          body: {
            response: evalResult.response,
            meta: responseMeta,
            warning:
              'Unverified link detected in AI wording; showing verified rule-engine results directly.',
            ...(privacyNotice ? { privacyNotice } : {}),
          },
        };
      }

      // Post-generation numeric-claim grounding gate (prevents hallucinated fees/days when pending/unknown)
      const numericCheck = verifyGeneratedNumericClaims(
        [candidateSummary, candidateNextAction],
        {
          knowledgeContextText: evalResult.knowledgeContextText,
          feesStatus: evalResult.response.fees_and_time.fees_status,
          processingTimeStatus: evalResult.response.fees_and_time.processing_time_status,
        }
      );
      if (!numericCheck.ok) {
        logSafeEvent(
          'warn',
          'AssistantAPI',
          `NUMERIC_GROUNDING_REJECTED:count=${numericCheck.violations.length}`
        );
        return {
          status: 200,
          body: {
            response: evalResult.response,
            meta: responseMeta,
            warning:
              'Unverified fee or timeline figure detected in AI wording; showing verified rule-engine results directly.',
            ...(privacyNotice ? { privacyNotice } : {}),
          },
        };
      }

      if (candidateSummary) {
        evalResult.response.summary = candidateSummary;
      }
      if (candidateNextAction) {
        evalResult.response.next_action = candidateNextAction;
      }
      evalResult.response.generated_with = 'gemini_rag';
      evalResult.response.reasoning_trace.push({
        type: 'grounding',
        label_bn: 'AI ভাষা প্রক্রিয়াকরণ (RAG)',
        label_en: 'AI Grounded Synthesis (RAG)',
        detail_bn: 'যাচাইকৃত জ্ঞানকোষ থেকে প্রাপ্ত তথ্যের ভিত্তিতে বাংলা সারাংশ ও পরবর্তী করণীয় তৈরি করা হয়েছে।',
        detail_en: 'Synthesized citizen-friendly summary strictly from retrieved Knowledge Base facts.',
      });
    }

    return {
      status: 200,
      body: {
        response: evalResult.response,
        meta: responseMeta,
        ...(privacyNotice ? { privacyNotice } : {}),
      },
    };
  } catch (error) {
    logSafeEvent('error', 'AssistantAPI', 'GEMINI_RAG_FAILED', error);
    return {
      status: 200,
      body: {
        response: evalResult.response,
        meta: responseMeta,
        warning: 'AI phrasing service temporarily unavailable; showing verified rule-engine results directly.',
        ...(privacyNotice ? { privacyNotice } : {}),
      },
    };
  }
}
