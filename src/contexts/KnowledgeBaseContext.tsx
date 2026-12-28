import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  validateApplicationStep,
  validateCollection,
  validateDocumentItem,
  validateEligibilityRule,
  validateGovernmentOffice,
  validateGovernmentService,
  validateOfficialSource,
  validateServiceFAQ,
  type KnowledgeBaseLoadMeta,
  type KnowledgeDataSource,
} from '../shared/knowledgeValidators';
import type {
  ApplicationStep,
  DocumentItem,
  EligibilityRule,
  GovernmentOffice,
  GovernmentService,
  OfficialSource,
  ServiceFAQ,
} from '../shared/types';
import {
  classifyKnowledgeLoadError,
  type KnowledgeLoadErrorKind,
  type KnowledgeLoadStatus,
} from '../shared/clientLoadError';
import { logSafeEvent } from '../shared/safeLogger';
import { sanitizeErrorMessage } from '../shared/urlValidation';

export { classifyKnowledgeLoadError, type KnowledgeLoadErrorKind, type KnowledgeLoadStatus };

interface KnowledgeBaseApiPayload {
  services?: unknown;
  documents?: unknown;
  offices?: unknown;
  sources?: unknown;
  rules?: unknown;
  steps?: unknown;
  faqs?: unknown;
  meta?: Partial<KnowledgeBaseLoadMeta>;
}

interface KnowledgeBaseContextValue {
  services: GovernmentService[];
  documents: DocumentItem[];
  offices: GovernmentOffice[];
  sources: OfficialSource[];
  rules: EligibilityRule[];
  steps: ApplicationStep[];
  faqs: ServiceFAQ[];
  isLoading: boolean;
  loadStatus: KnowledgeLoadStatus;
  loadError: string | null;
  loadErrorKind: KnowledgeLoadErrorKind | null;
  dataSource: KnowledgeDataSource | null;
  fetchedAt: string | null;
  warning: string | null;
  skippedInvalidCount: number;
  refresh: () => Promise<void>;
}

const KnowledgeBaseContext = createContext<KnowledgeBaseContextValue | null>(null);

function toRawRecords(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item, idx) => {
    const docId =
      item && typeof item === 'object' && 'id' in item && typeof (item as { id: unknown }).id === 'string'
        ? (item as { id: string }).id
        : `index-${idx}`;
    return { docId, data: item };
  });
}

export function KnowledgeBaseProvider({ children }: { children: ReactNode }) {
  const [services, setServices] = useState<GovernmentService[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [offices, setOffices] = useState<GovernmentOffice[]>([]);
  const [sources, setSources] = useState<OfficialSource[]>([]);
  const [rules, setRules] = useState<EligibilityRule[]>([]);
  const [steps, setSteps] = useState<ApplicationStep[]>([]);
  const [faqs, setFaqs] = useState<ServiceFAQ[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadStatus, setLoadStatus] = useState<KnowledgeLoadStatus>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorKind, setLoadErrorKind] = useState<KnowledgeLoadErrorKind | null>(null);
  const [dataSource, setDataSource] = useState<KnowledgeDataSource | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [skippedInvalidCount, setSkippedInvalidCount] = useState(0);
  const requestIdRef = useRef(0);

  const loadKnowledgeBase = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    setLoadStatus('loading');
    setLoadError(null);
    setLoadErrorKind(null);

    try {
      const response = await fetch('/api/knowledge-base', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
        const message = body.error || `Knowledge Base API returned HTTP ${response.status}.`;
        const kind = classifyKnowledgeLoadError(
          Object.assign(new Error(message), { code: body.code }),
          response.status
        );
        if (requestId !== requestIdRef.current) return;
        logSafeEvent('error', 'KnowledgeBaseContext', `LOAD_FAILED:${kind}`, message);
        setServices([]);
        setDocuments([]);
        setOffices([]);
        setSources([]);
        setRules([]);
        setSteps([]);
        setFaqs([]);
        setDataSource(null);
        setFetchedAt(null);
        setWarning(null);
        setSkippedInvalidCount(0);
        setLoadStatus('error');
        setLoadError(sanitizeErrorMessage(message));
        setLoadErrorKind(kind);
        return;
      }

      const payload = (await response.json()) as KnowledgeBaseApiPayload;
      if (
        !payload ||
        typeof payload !== 'object' ||
        !Array.isArray(payload.services) ||
        !Array.isArray(payload.documents) ||
        !Array.isArray(payload.offices) ||
        !Array.isArray(payload.sources) ||
        !Array.isArray(payload.rules) ||
        !Array.isArray(payload.steps) ||
        !Array.isArray(payload.faqs)
      ) {
        throw new Error('Malformed Knowledge Base API response payload.');
      }

      const svcRes = validateCollection(
        'government_services',
        toRawRecords(payload.services),
        validateGovernmentService
      );
      const docRes = validateCollection(
        'documents',
        toRawRecords(payload.documents),
        validateDocumentItem
      );
      const offRes = validateCollection(
        'government_offices',
        toRawRecords(payload.offices),
        validateGovernmentOffice
      );
      const srcRes = validateCollection(
        'official_sources',
        toRawRecords(payload.sources),
        validateOfficialSource
      );
      const ruleRes = validateCollection(
        'eligibility_rules',
        toRawRecords(payload.rules),
        validateEligibilityRule
      );
      const stepRes = validateCollection(
        'application_steps',
        toRawRecords(payload.steps),
        validateApplicationStep
      );
      const faqRes = validateCollection('faqs', toRawRecords(payload.faqs), validateServiceFAQ);

      const clientInvalidCount =
        svcRes.invalid.length +
        docRes.invalid.length +
        offRes.invalid.length +
        srcRes.invalid.length +
        ruleRes.invalid.length +
        stepRes.invalid.length +
        faqRes.invalid.length;

      const serverSkippedCount =
        typeof payload.meta?.skippedInvalidCount === 'number' &&
        Number.isFinite(payload.meta.skippedInvalidCount)
          ? payload.meta.skippedInvalidCount
          : 0;

      if (requestId !== requestIdRef.current) return;

      const effectiveSource: KnowledgeDataSource =
        payload.meta?.dataSource === 'repository' ||
        payload.meta?.dataSource === 'repository_empty' ||
        payload.meta?.dataSource === 'repository_invalid'
          ? payload.meta.dataSource
          : svcRes.valid.length > 0
            ? 'repository'
            : 'repository_empty';

      setServices(svcRes.valid);
      setDocuments(docRes.valid);
      setOffices(offRes.valid);
      setSources(srcRes.valid);
      setRules(ruleRes.valid);
      setSteps(stepRes.valid);
      setFaqs(faqRes.valid);
      setDataSource(effectiveSource);
      setFetchedAt(typeof payload.meta?.fetchedAt === 'string' ? payload.meta.fetchedAt : null);
      setWarning(typeof payload.meta?.warning === 'string' ? payload.meta.warning : null);
      setSkippedInvalidCount(Math.max(serverSkippedCount, clientInvalidCount));
      setLoadStatus(svcRes.valid.length > 0 ? 'ready' : 'empty');
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      const msg = sanitizeErrorMessage(error);
      const kind = classifyKnowledgeLoadError(error);
      logSafeEvent('error', 'KnowledgeBaseContext', `LOAD_FAILED:${kind}`, msg);
      setServices([]);
      setDocuments([]);
      setOffices([]);
      setSources([]);
      setRules([]);
      setSteps([]);
      setFaqs([]);
      setDataSource(null);
      setFetchedAt(null);
      setWarning(null);
      setSkippedInvalidCount(0);
      setLoadStatus('error');
      setLoadError(msg);
      setLoadErrorKind(kind);
    } finally {
      if (requestId === requestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadKnowledgeBase();
  }, [loadKnowledgeBase]);

  return (
    <KnowledgeBaseContext.Provider
      value={{
        services,
        documents,
        offices,
        sources,
        rules,
        steps,
        faqs,
        isLoading,
        loadStatus,
        loadError,
        loadErrorKind,
        dataSource,
        fetchedAt,
        warning,
        skippedInvalidCount,
        refresh: loadKnowledgeBase,
      }}
    >
      {children}
    </KnowledgeBaseContext.Provider>
  );
}

export function useKnowledgeBase() {
  const ctx = useContext(KnowledgeBaseContext);
  if (!ctx) throw new Error('useKnowledgeBase must be used within KnowledgeBaseProvider');
  return ctx;
}
