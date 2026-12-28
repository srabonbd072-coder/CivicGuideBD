import { useMemo, useState } from 'react';
import { ExternalLink, Play } from 'lucide-react';
import { useKnowledgeBase } from '../contexts/KnowledgeBaseContext';
import { useLanguage } from '../contexts/LanguageContext';
import { cn, getSafeHostname, getSafeUrl } from '../lib/utils';
import { KnowledgeBaseErrorBanner } from '../components/KnowledgeBaseErrorBanner';
import type { StructuredAssistantResponse } from '../shared/types';

type EntityKind =
  | 'service'
  | 'citizen'
  | 'document'
  | 'office'
  | 'rule'
  | 'step'
  | 'fee'
  | 'source';

interface GraphNode {
  id: string;
  label: string;
  sublabel: string;
  kind: EntityKind;
  x: number;
  y: number;
  details: Record<string, string>;
  url?: string;
}

interface GraphEdge {
  from: string;
  to: string;
  predicate: string;
}

const NODE_COLORS: Record<EntityKind, { fill: string; stroke: string; text: string }> = {
  service: { fill: '#006A4E', stroke: '#00543E', text: '#FFFFFF' },
  citizen: { fill: '#F1F5F9', stroke: '#475569', text: '#0F172A' },
  document: { fill: '#FFFFFF', stroke: '#006A4E', text: '#0F172A' },
  office: { fill: '#FFFFFF', stroke: '#334155', text: '#0F172A' },
  rule: { fill: '#ECFDF5', stroke: '#006A4E', text: '#064E3B' },
  step: { fill: '#FFFFFF', stroke: '#64748B', text: '#0F172A' },
  fee: { fill: '#FEF3C7', stroke: '#B45309', text: '#78350F' },
  source: { fill: '#F8FAFC', stroke: '#006A4E', text: '#006A4E' },
};

export function KnowledgeBasePage() {
  const { lang, t } = useLanguage();
  const {
    services,
    documents,
    offices,
    sources,
    rules,
    steps,
    isLoading,
    loadStatus,
    loadErrorKind,
    refresh,
  } = useKnowledgeBase();
  const [selectedServiceId, setSelectedServiceId] = useState<string>(
    services[0]?.id || 'birth-reg-correction'
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Live rule engine tester state
  const [testCorrectionType, setTestCorrectionType] = useState('name');
  const [testOwnRecord, setTestOwnRecord] = useState('true');
  const [testIsOnline, setTestIsOnline] = useState('true');
  const [testResult, setTestResult] = useState<StructuredAssistantResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const service = services.find((s) => s.id === selectedServiceId) || services[0];

  const { nodes, edges } = useMemo(() => {
    if (!service) return { nodes: [] as GraphNode[], edges: [] as GraphEdge[] };

    const office = offices.find((o) => o.id === service.office_id);
    const docs = documents.filter((d) => service.required_document_ids.includes(d.id)).slice(0, 3);
    const svcRules = rules.filter((r) => r.service_id === service.id).slice(0, 2);
    const svcSteps = steps.filter((s) => s.service_id === service.id).slice(0, 2);
    const src = sources.find((s) => service.source_ids.includes(s.id));

    const gNodes: GraphNode[] = [
      {
        id: 'center-service',
        label: lang === 'bn' ? service.short_title_bn : service.short_title_en,
        sublabel: t('সরকারি সেবা', 'Government Service'),
        kind: 'service',
        x: 480,
        y: 255,
        details: {
          ID: service.id,
          [t('শিরোনাম', 'Title')]: lang === 'bn' ? service.name_bn : service.name_en,
          [t('আবেদন পদ্ধতি', 'Method')]: service.application_method,
          [t('যাচাই তারিখ', 'Last Verified')]: service.last_verified,
          [t('অবস্থা', 'Status')]: service.verification_status,
        },
        url: service.official_url,
      },
      {
        id: 'node-citizen',
        label: t('নাগরিক (আবেদনকারী)', 'Citizen Applicant'),
        sublabel: t('সত্তা', 'Actor'),
        kind: 'citizen',
        x: 115,
        y: 205,
        details: {
          [t('ভূমিকা', 'Role')]: t('যোগ্য বাংলাদেশি নাগরিক বা বৈধ অভিভাবক', 'Eligible citizen or legal guardian'),
        },
      },
      {
        id: 'node-fee',
        label: t('ফি ও সময়সীমা', 'Fee & Time'),
        sublabel:
          service.fees.status === 'verified' ? t('যাচাইকৃত', 'Verified') : t('যাচাই সাপেক্ষ', 'Pending'),
        kind: 'fee',
        x: 115,
        y: 345,
        details: {
          [t('ফি তথ্য', 'Fee Info')]: lang === 'bn' ? service.fees.summary_bn : service.fees.summary_en,
          [t('সময়সীমা', 'Processing Time')]:
            lang === 'bn' ? service.processing_time.summary_bn : service.processing_time.summary_en,
        },
      },
    ];

    const gEdges: GraphEdge[] = [
      { from: 'node-citizen', to: 'center-service', predicate: 'applies_for' },
      { from: 'center-service', to: 'node-fee', predicate: 'has_fee' },
    ];

    if (office) {
      gNodes.push({
        id: `office-${office.id}`,
        label: (lang === 'bn' ? office.name_bn : office.name_en).slice(0, 22),
        sublabel: t('সরকারি অফিস', 'Office'),
        kind: 'office',
        x: 840,
        y: 195,
        details: {
          [t('নাম', 'Name')]: lang === 'bn' ? office.name_bn : office.name_en,
          [t('অধিক্ষেত্র', 'Jurisdiction')]: lang === 'bn' ? office.jurisdiction_bn : office.jurisdiction_en,
        },
        url: office.website_url,
      });
      gEdges.push({ from: 'center-service', to: `office-${office.id}`, predicate: 'handled_by' });
    }

    if (src) {
      gNodes.push({
        id: `src-${src.id}`,
        label: getSafeHostname(src.url, src.id),
        sublabel: t('অফিসিয়াল উৎস', 'Official Source'),
        kind: 'source',
        x: 840,
        y: 345,
        details: {
          [t('শিরোনাম', 'Title')]: lang === 'bn' ? src.title_bn : src.title_en,
          [t('কর্তৃপক্ষ', 'Authority')]: lang === 'bn' ? src.authority_bn : src.authority_en,
          [t('সর্বশেষ যাচাই', 'Last Verified')]: src.last_verified,
        },
        url: src.url,
      });
      gEdges.push({ from: 'center-service', to: `src-${src.id}`, predicate: 'references' });
    }

    // Top arc for supporting documents
    const docPositions = [
      { x: 265, y: 74 },
      { x: 480, y: 58 },
      { x: 695, y: 74 },
    ];
    docs.forEach((d, idx) => {
      const pos = docPositions[idx] || { x: 480, y: 58 };
      const nodeId = `doc-${d.id}`;
      gNodes.push({
        id: nodeId,
        label: (lang === 'bn' ? d.name_bn : d.name_en).slice(0, 22),
        sublabel: t('প্রয়োজনীয় নথি', 'Document'),
        kind: 'document',
        x: pos.x,
        y: pos.y,
        details: {
          [t('নথি', 'Document')]: lang === 'bn' ? d.name_bn : d.name_en,
          [t('বিবরণ', 'Description')]: lang === 'bn' ? d.description_bn : d.description_en,
          [t('বাধ্যতামূলক', 'Mandatory')]: d.mandatory ? t('হ্যাঁ', 'Yes') : t('প্রযোজ্য ক্ষেত্রে', 'Conditional'),
        },
      });
      gEdges.push({ from: 'center-service', to: nodeId, predicate: 'requires' });
    });

    // Bottom arc for rules and application step
    svcRules.forEach((r, idx) => {
      const rNode: GraphNode = {
        id: `rule-${r.id}`,
        label: r.code,
        sublabel: t('IF-THEN নিয়ম', 'Rule'),
        kind: 'rule',
        x: idx === 0 ? 285 : 675,
        y: 445,
        details: {
          [t('কোড', 'Code')]: r.code,
          [t('শর্ত', 'Condition')]: r.condition_expression,
          [t('ফলাফল', 'Outcome')]: lang === 'bn' ? r.outcome_bn : r.outcome_en,
        },
      };
      gNodes.push(rNode);
      gEdges.push({ from: 'center-service', to: rNode.id, predicate: 'follows_rule' });
    });

    svcSteps.slice(0, 1).forEach((st) => {
      const stNode: GraphNode = {
        id: `step-${st.id}`,
        label: lang === 'bn' ? `ধাপ ${st.step_number}: ${st.title_bn.slice(0, 16)}` : `Step ${st.step_number}`,
        sublabel: t('আবেদন প্রক্রিয়া', 'Process Step'),
        kind: 'step',
        x: 480,
        y: 462,
        details: {
          [t('ধাপ', 'Step')]: `${st.step_number}. ${lang === 'bn' ? st.title_bn : st.title_en}`,
          [t('বিবরণ', 'Description')]: lang === 'bn' ? st.description_bn : st.description_en,
        },
      };
      gNodes.push(stNode);
      gEdges.push({ from: 'center-service', to: stNode.id, predicate: 'accessed_via' });
    });

    return { nodes: gNodes, edges: gEdges };
  }, [service, offices, documents, rules, steps, sources, lang, t]);

  const activeNode = nodes.find((n) => n.id === selectedNodeId) || nodes[0] || null;
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const runInferenceTest = async () => {
    setTesting(true);
    setTestError(null);
    try {
      const res = await fetch('/api/reason', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: 'birth registration correction',
          serviceId: 'birth-reg-correction',
          language: lang,
          slots: {
            correction_type: testCorrectionType,
            is_own_record: testOwnRecord,
            is_online: testIsOnline,
            __force_resolve: 'true',
          },
        }),
      });
      if (!res.ok) {
        setTestResult(null);
        const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        if (res.status === 429) {
          setTestError(
            t(
              'অনেকবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
              'Too many requests. Please wait a moment and retry.'
            )
          );
        } else {
          setTestError(
            body.error ||
              t('যুক্তি পরীক্ষা সম্পন্ন করা যায়নি।', 'Inference check could not be completed.')
          );
        }
        return;
      }
      const data = (await res.json()) as { response?: StructuredAssistantResponse };
      setTestResult(data.response ?? null);
    } catch {
      setTestResult(null);
      setTestError(
        t(
          'সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি। পরে আবার চেষ্টা করুন।',
          'Unable to reach the server. Please try again later.'
        )
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      <div>
        <h1 className="text-3xl font-bold text-slate-900 mb-2">
          {t('জ্ঞানকোষ ও অনটোলজি এক্সপ্লোরার', 'Knowledge Base & Ontology Explorer')}
        </h1>
        <p className="text-slate-600 text-sm sm:text-base max-w-3xl">
          {t(
            'CivicGuide BD কীভাবে সেবা, কাগজপত্র, অফিস, নিয়ম ও অফিসিয়াল উৎসকে কাঠামোবদ্ধ সম্পর্কে সংযুক্ত রাখে তা ইন্টারেক্টিভ গ্রাফে দেখুন।',
            'Inspect how CivicGuide BD connects services, documents, offices, rules, and official sources as structured ontology triples.'
          )}
        </p>
      </div>

      {loadStatus === 'error' && (
        <KnowledgeBaseErrorBanner
          errorKind={loadErrorKind}
          onRetry={() => void refresh()}
          isRetrying={isLoading}
          compact
        />
      )}

      {/* Service selector */}
      <div className="flex flex-wrap gap-2">
        {services.map((svc) => (
          <button
            key={svc.id}
            type="button"
            onClick={() => {
              setSelectedServiceId(svc.id);
              setSelectedNodeId(null);
            }}
            className={cn(
              'px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0',
              selectedServiceId === svc.id
                ? 'bg-[#006A4E] text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            )}
          >
            {lang === 'bn' ? svc.short_title_bn : svc.short_title_en}
          </button>
        ))}
      </div>

      {/* Interactive Graph + Entity Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-4 overflow-x-auto bg-ontology-grid">
          <svg
            viewBox="0 0 960 520"
            className="w-full min-w-[740px] h-auto select-none"
            role="img"
            aria-label="CivicGuide BD Knowledge Graph"
          >
            <defs>
              <marker
                id="arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
              </marker>
            </defs>

            {/* Edges */}
            {edges.map((edge, idx) => {
              const from = nodeMap.get(edge.from);
              const to = nodeMap.get(edge.to);
              if (!from || !to) return null;
              const isHighlighted =
                selectedNodeId === edge.from || selectedNodeId === edge.to;
              const mx = (from.x + to.x) / 2;
              const my = (from.y + to.y) / 2;

              return (
                <g key={`${edge.from}-${edge.to}-${idx}`}>
                  <line
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    stroke={isHighlighted ? '#006A4E' : '#CBD5E1'}
                    strokeWidth={isHighlighted ? 2.2 : 1.4}
                    markerEnd="url(#arrow)"
                  />
                  <rect
                    x={mx - 36}
                    y={my - 9}
                    width="72"
                    height="18"
                    rx="4"
                    fill="#FFFFFF"
                    fillOpacity="0.92"
                  />
                  <text
                    x={mx}
                    y={my + 4}
                    textAnchor="middle"
                    fontSize="9"
                    fontFamily="IBM Plex Mono, monospace"
                    fill={isHighlighted ? '#006A4E' : '#64748B'}
                  >
                    {edge.predicate}
                  </text>
                </g>
              );
            })}

            {/* Nodes */}
            {nodes.map((node) => {
              const style = NODE_COLORS[node.kind];
              const isSelected = activeNode?.id === node.id;
              const w = node.kind === 'service' ? 168 : 154;
              const h = node.kind === 'service' ? 62 : 48;

              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x - w / 2}, ${node.y - h / 2})`}
                  onClick={() => setSelectedNodeId(node.id)}
                  className="cursor-pointer"
                >
                  <rect
                    width={w}
                    height={h}
                    rx="12"
                    fill={style.fill}
                    stroke={isSelected ? '#F42A41' : style.stroke}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                  />
                  <text
                    x={w / 2}
                    y={h / 2 - 4}
                    textAnchor="middle"
                    fontSize={node.kind === 'service' ? 13 : 11}
                    fontWeight="600"
                    fill={style.text}
                  >
                    {node.label}
                  </text>
                  <text
                    x={w / 2}
                    y={h / 2 + 12}
                    textAnchor="middle"
                    fontSize="9.5"
                    fill={node.kind === 'service' ? '#D1FAE5' : '#64748B'}
                  >
                    {node.sublabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Entity Inspector */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-6 flex flex-col">
          <p className="text-xs font-semibold text-slate-500 mb-1">
            {t('নির্বাচিত সত্তার বিবরণ', 'Entity Inspector')}
          </p>
          {activeNode ? (
            <>
              <h2 className="text-xl font-bold text-slate-900 mb-1">{activeNode.label}</h2>
              <p className="text-xs text-[#006A4E] font-medium mb-5">{activeNode.sublabel}</p>

              <dl className="space-y-3 text-sm flex-1">
                {Object.entries(activeNode.details).map(([k, v]) => (
                  <div key={k} className="pb-2.5 border-b border-slate-100 last:border-b-0">
                    <dt className="text-xs text-slate-500 mb-0.5">{k}</dt>
                    <dd className="text-slate-800 leading-relaxed break-words">{v}</dd>
                  </div>
                ))}
              </dl>

              {activeNode.url && (
                <a
                  href={getSafeUrl(activeNode.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-5 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#006A4E] text-white text-xs font-semibold hover:bg-[#00543E] transition-colors"
                >
                  <span>{t('অফিসিয়াল লিংক খুলুন', 'Open Official Source')}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </>
          ) : (
            <p className="text-sm text-slate-500">
              {t('যেকোনো নোডে ক্লিক করে তথ্য দেখুন।', 'Click any node to inspect its details.')}
            </p>
          )}
        </div>
      </div>

      {/* Live Deterministic Rule Engine Tester */}
      <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8">
        <div className="mb-6">
          <h2 className="text-xl font-bold text-slate-900 mb-1">
            {t('নিয়মভিত্তিক যুক্তি পরীক্ষক (IF-THEN Tester)', 'Interactive Rule-Based Inference Tester')}
          </h2>
          <p className="text-sm text-slate-600">
            {t(
              'জন্ম নিবন্ধন সংশোধনের জন্য তথ্য পরিবর্তন করে দেখুন কোন নিয়ম ও কাগজপত্র স্বয়ংক্রিয়ভাবে প্রযোজ্য হয়।',
              'Toggle applicant facts for Birth Registration Correction to inspect which IF-THEN rules fire live.'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 mb-6">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('নিবন্ধন কার?', 'Record Owner')}
            </label>
            <select
              value={testOwnRecord}
              onChange={(e) => setTestOwnRecord(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="true">{t('নিজের নিবন্ধন', 'Own record')}</option>
              <option value="false">{t('সন্তান / অন্যের', 'Child / dependent')}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('সংশোধনের ধরন', 'Correction Type')}
            </label>
            <select
              value={testCorrectionType}
              onChange={(e) => setTestCorrectionType(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="name">{t('নাম সংশোধন', 'Name')}</option>
              <option value="dob">{t('জন্ম তারিখ', 'Date of Birth')}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t('অনলাইন ১৭ ডিজিট?', 'Online 17-digit?')}
            </label>
            <select
              value={testIsOnline}
              onChange={(e) => setTestIsOnline(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="true">{t('হ্যাঁ, অনলাইন', 'Yes, online')}</option>
              <option value="false">{t('না, হাতে লেখা', 'No, handwritten')}</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => void runInferenceTest()}
              disabled={testing}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#006A4E] text-white text-sm font-semibold hover:bg-[#00543E] disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              <span>{testing ? t('চলছে...', 'Running...') : t('যুক্তি প্রয়োগ করুন', 'Run Inference')}</span>
            </button>
          </div>
        </div>

        {testError && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#F42A41]">
            {testError}
          </div>
        )}

        {testResult && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-5 space-y-3">
            <p className="text-xs font-semibold text-[#006A4E]">
              {t('প্রযোজ্য নিয়মাবলি ও ফলাফল:', 'Triggered Rules & Outcome:')}
            </p>
            <ul className="space-y-1.5 text-sm text-slate-800 list-disc pl-5">
              {testResult.eligibility_rules.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
            <p className="text-xs text-slate-600 pt-2 border-t border-slate-200">
              <strong>{t('পরবর্তী করণীয়:', 'Next action:')}</strong> {testResult.next_action}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
