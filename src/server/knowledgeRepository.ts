import { getRawRepositoryCollections } from '../shared/knowledgeBaseData.ts';
import {
  KNOWLEDGE_COLLECTIONS,
  validateApplicationStep,
  validateCollection,
  validateDocumentItem,
  validateEligibilityRule,
  validateGovernmentOffice,
  validateGovernmentService,
  validateOfficialSource,
  validateServiceFAQ,
  type InvalidRecordInfo,
  type KnowledgeBaseSnapshot,
  type KnowledgeCollectionName,
  type RawDocumentRecord,
} from '../shared/knowledgeValidators.ts';
import { sanitizeErrorMessage } from '../shared/urlValidation.ts';

export interface KnowledgeCollectionAdapter {
  listCollection(collectionName: KnowledgeCollectionName): Promise<RawDocumentRecord[]>;
}

export class KnowledgeBaseUnavailableError extends Error {
  public readonly statusCode = 503;
  public readonly code = 'KNOWLEDGE_BASE_UNAVAILABLE';
  public readonly causeDetail: string;

  constructor(message: string, causeDetail?: string) {
    super(message);
    this.name = 'KnowledgeBaseUnavailableError';
    this.causeDetail = causeDetail ?? message;
  }
}

/**
 * Stateless adapter backed by version-controlled JSON files under `src/data/knowledge-base/`.
 * Returns deep-cloned records per read so serverless invocations never share mutable global state.
 */
export class RepositoryKnowledgeAdapter implements KnowledgeCollectionAdapter {
  private readonly collectionsOverride?: Partial<
    Record<KnowledgeCollectionName, readonly unknown[]>
  >;

  constructor(
    collectionsOverride?: Partial<Record<KnowledgeCollectionName, readonly unknown[]>>
  ) {
    this.collectionsOverride = collectionsOverride;
  }

  async listCollection(collectionName: KnowledgeCollectionName): Promise<RawDocumentRecord[]> {
    const sourceCollections = this.collectionsOverride ?? getRawRepositoryCollections();
    const list = sourceCollections[collectionName] ?? [];
    if (!Array.isArray(list)) {
      throw new KnowledgeBaseUnavailableError(
        `Repository collection "${collectionName}" is malformed (expected array).`,
        'Non-array repository collection'
      );
    }

    return list.map((item, idx) => {
      const cloned = structuredClone(item);
      const docId =
        cloned && typeof cloned === 'object' && 'id' in cloned && typeof (cloned as { id: unknown }).id === 'string'
          ? (cloned as { id: string }).id
          : `index-${idx}`;
      return { docId, data: cloned };
    });
  }
}

export interface KnowledgeRepositoryOptions {
  adapter: KnowledgeCollectionAdapter;
  logger?: Pick<Console, 'warn' | 'error'>;
}

export class KnowledgeRepository {
  private readonly adapter: KnowledgeCollectionAdapter;
  private readonly logger: Pick<Console, 'warn' | 'error'>;

  constructor(options: KnowledgeRepositoryOptions) {
    this.adapter = options.adapter;
    this.logger = options.logger ?? console;
  }

  private buildValidatedSnapshot(
    rawByCollection: Record<KnowledgeCollectionName, RawDocumentRecord[]>
  ): KnowledgeBaseSnapshot {
    const svcRes = validateCollection(
      'government_services',
      rawByCollection.government_services,
      validateGovernmentService
    );
    const docRes = validateCollection(
      'documents',
      rawByCollection.documents,
      validateDocumentItem
    );
    const offRes = validateCollection(
      'government_offices',
      rawByCollection.government_offices,
      validateGovernmentOffice
    );
    const srcRes = validateCollection(
      'official_sources',
      rawByCollection.official_sources,
      validateOfficialSource
    );
    const ruleRes = validateCollection(
      'eligibility_rules',
      rawByCollection.eligibility_rules,
      validateEligibilityRule
    );
    const stepRes = validateCollection(
      'application_steps',
      rawByCollection.application_steps,
      validateApplicationStep
    );
    const faqRes = validateCollection(
      'faqs',
      rawByCollection.faqs,
      validateServiceFAQ
    );

    const invalidDocuments: InvalidRecordInfo[] = [
      ...svcRes.invalid,
      ...docRes.invalid,
      ...offRes.invalid,
      ...srcRes.invalid,
      ...ruleRes.invalid,
      ...stepRes.invalid,
      ...faqRes.invalid,
    ];

    if (invalidDocuments.length > 0) {
      this.logger.warn(
        `[KnowledgeRepository] Skipped ${invalidDocuments.length} malformed/incomplete record(s):`,
        invalidDocuments.map((d) => `${d.collection}/${d.docId}: ${d.reason}`).join('; ')
      );
    }

    let dataSource: KnowledgeBaseSnapshot['meta']['dataSource'] = 'repository';
    let warning: string | undefined;

    if (svcRes.valid.length === 0) {
      if (svcRes.invalid.length > 0) {
        dataSource = 'repository_invalid';
        warning = `Repository contains ${svcRes.invalid.length} government_services record(s), all of which failed schema validation.`;
      } else {
        dataSource = 'repository_empty';
        warning = 'Repository contains no government_services records.';
      }
    }

    return {
      services: svcRes.valid,
      documents: docRes.valid,
      offices: offRes.valid,
      sources: srcRes.valid,
      rules: ruleRes.valid,
      steps: stepRes.valid,
      faqs: faqRes.valid,
      meta: {
        dataSource,
        fetchedAt: new Date().toISOString(),
        skippedInvalidCount: invalidDocuments.length,
        invalidDocuments,
        collectionCounts: {
          government_services: svcRes.valid.length,
          documents: docRes.valid.length,
          government_offices: offRes.valid.length,
          official_sources: srcRes.valid.length,
          eligibility_rules: ruleRes.valid.length,
          application_steps: stepRes.valid.length,
          faqs: faqRes.valid.length,
        },
        ...(warning ? { warning } : {}),
      },
    };
  }

  public async getSnapshot(): Promise<KnowledgeBaseSnapshot> {
    try {
      const results = await Promise.all(
        KNOWLEDGE_COLLECTIONS.map(async (name) => ({
          name,
          docs: await this.adapter.listCollection(name),
        }))
      );

      const rawByCollection = {} as Record<KnowledgeCollectionName, RawDocumentRecord[]>;
      for (const { name, docs } of results) {
        rawByCollection[name] = docs;
      }

      return this.buildValidatedSnapshot(rawByCollection);
    } catch (error) {
      const detail = sanitizeErrorMessage(error);
      this.logger.error(`[KnowledgeRepository] Repository read failed: ${detail}`);

      if (error instanceof KnowledgeBaseUnavailableError) {
        throw new KnowledgeBaseUnavailableError(
          sanitizeErrorMessage(error.message),
          detail
        );
      }
      throw new KnowledgeBaseUnavailableError(
        'Authoritative Knowledge Base is currently unavailable.',
        detail
      );
    }
  }
}

export function createDefaultKnowledgeRepository(): KnowledgeRepository {
  return new KnowledgeRepository({
    adapter: new RepositoryKnowledgeAdapter(),
  });
}
