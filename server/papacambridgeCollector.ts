import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  buildPaperId,
  buildQuestionId,
  computeSyllabusRelevance,
  getSessionLabel,
  inferQualificationForRecord,
  isPaperMcq,
  RELATIONAL_SUBJECTS,
  YEARS,
} from '../src/data/syllabus.ts';
import type {
  DocType,
  PdfAsset,
  PublicationStatus,
  QualificationCode,
  RelationalDbState,
  SessionCode,
  SubjectCode,
  SyllabusTopic,
  TopicalQuestion,
  YearlyPaper,
} from '../src/types/vault.ts';
import type { QuestionPageSpan } from '../src/utils/pdfQuestionParser.ts';
import {
  assertSafeExternalUrl,
  CATALOG_FILE,
  extractCandidatePdfLinksFromHtml,
  normalizePapaCambridgeHref,
  parseCambridgeFileName,
  PDF_DIR,
  readCatalogSync,
  resolveHtmlBaseUrl,
  resolvePdfPathSafe,
  safeFetchExternal,
  writeCatalogFileAtomic,
} from './archiveCore.ts';
import { indexMsRangesServer, indexQpQuestionsServer } from './pdfIndexer.ts';
import { stripPdfWatermarks } from './pdfWatermark.ts';

const PAPACAMBRIDGE_SUBJECT_ROOTS: Record<SubjectCode, string> = {
  '9700': 'https://pastpapers.papacambridge.com/papers/caie/as-and-a-level-biology-9700',
  '9701': 'https://pastpapers.papacambridge.com/papers/caie/as-and-a-level-chemistry-9701',
  '9702': 'https://pastpapers.papacambridge.com/papers/caie/as-and-a-level-physics-9702',
  '9709': 'https://pastpapers.papacambridge.com/papers/caie/as-and-a-level-mathematics-9709',
};

export interface DiscoveredPapaPdf {
  url: string;
  fileName: string;
  subjectCode: SubjectCode;
  year: number;
  sessionCode: SessionCode;
  component: string;
  docType: DocType;
  assetId: string;
  paperId: string;
}

export interface CollectorJobStatus {
  jobId: string | null;
  status: 'IDLE' | 'DISCOVERING' | 'DOWNLOADING' | 'PAUSED' | 'COMPLETED' | 'ERROR';
  phaseLabel: string;
  subjects: SubjectCode[];
  years: number[];
  sessions: SessionCode[];
  stripWatermarks: boolean;
  totalSessions: number;
  sessionsScanned: number;
  totalDiscovered: number;
  processedCount: number;
  downloadedCount: number;
  skippedExistingCount: number;
  filesCleanedCount: number;
  watermarksRemovedTotal: number;
  failedCount: number;
  questionsIndexedCount: number;
  completionPct: number;
  currentSubject: string;
  currentYear: string;
  currentSession: string;
  catalogUpdatedAt: string | null;
  logs: string[];
  errors: Array<{ url: string; reason: string }>;
}

const jobState: CollectorJobStatus = {
  jobId: null,
  status: 'IDLE',
  phaseLabel: 'Ready',
  subjects: ['9709', '9700', '9702', '9701'],
  years: [...YEARS],
  sessions: ['m', 's', 'w'],
  stripWatermarks: true,
  totalSessions: 0,
  sessionsScanned: 0,
  totalDiscovered: 0,
  processedCount: 0,
  downloadedCount: 0,
  skippedExistingCount: 0,
  filesCleanedCount: 0,
  watermarksRemovedTotal: 0,
  failedCount: 0,
  questionsIndexedCount: 0,
  completionPct: 0,
  currentSubject: '—',
  currentYear: '—',
  currentSession: '—',
  catalogUpdatedAt: null,
  logs: [],
  errors: [],
};

let pauseRequested = false;
let activeJobPromise: Promise<void> | null = null;

function pushJobLog(entry: string) {
  jobState.logs.unshift(`[${new Date().toLocaleTimeString()}] ${entry}`);
  if (jobState.logs.length > 80) {
    jobState.logs.length = 80;
  }
}

function pushJobError(url: string, reason: string) {
  jobState.errors.unshift({ url, reason });
  if (jobState.errors.length > 50) {
    jobState.errors.length = 50;
  }
}

export function getPapaCambridgeJobStatus(): CollectorJobStatus {
  return {
    ...jobState,
    logs: [...jobState.logs],
    errors: [...jobState.errors],
  };
}

export function getPublicCollectorSummary() {
  const active = jobState.status === 'DISCOVERING' || jobState.status === 'DOWNLOADING';
  return {
    active,
    status: jobState.status,
    phaseLabel: jobState.phaseLabel,
    sessionsScanned: jobState.sessionsScanned,
    totalSessions: jobState.totalSessions,
    totalDiscovered: jobState.totalDiscovered,
    processedCount: jobState.processedCount,
    downloadedCount: jobState.downloadedCount,
    skippedExistingCount: jobState.skippedExistingCount,
    filesCleanedCount: jobState.filesCleanedCount,
    watermarksRemovedTotal: jobState.watermarksRemovedTotal,
    questionsIndexedCount: jobState.questionsIndexedCount,
    failedCount: jobState.failedCount,
    completionPct: jobState.completionPct,
    currentSubject: jobState.currentSubject,
    currentYear: jobState.currentYear,
    currentSession: jobState.currentSession,
    catalogUpdatedAt: jobState.catalogUpdatedAt,
  };
}

export function pausePapaCambridgeJob(): CollectorJobStatus {
  if (jobState.status === 'DISCOVERING' || jobState.status === 'DOWNLOADING') {
    pauseRequested = true;
    pushJobLog('Pause requested by admin; finishing active files safely...');
  }
  return getPapaCambridgeJobStatus();
}

function inferSessionFromSlug(slug: string): SessionCode | null {
  const lower = slug.toLowerCase();
  if (lower.includes('march') || lower.includes('feb')) return 'm';
  if (lower.includes('may') || lower.includes('june')) return 's';
  if (lower.includes('oct') || lower.includes('nov')) return 'w';
  return null;
}

function createBaselineCatalog(): RelationalDbState {
  const yearlyPapers: Record<string, YearlyPaper> = {};
  Object.values(RELATIONAL_SUBJECTS).forEach((subj) => {
    YEARS.forEach((year) => {
      (['m', 's', 'w'] as const).forEach((sessCode) => {
        subj.standardComponents.forEach((comp) => {
          if (!comp.sessions.includes(sessCode)) return;
          const paperId = buildPaperId(subj.code, year, sessCode, comp.component);
          yearlyPapers[paperId] = {
            paperId,
            subjectCode: subj.code,
            year,
            session: getSessionLabel(sessCode),
            sessionCode: sessCode,
            level: comp.level,
            component: comp.component,
            paperNum: comp.paperNum,
            componentTitle: comp.title,
            hasInsert: comp.hasInsert,
            qpAssetId: null,
            msAssetId: null,
            erAssetId: null,
            insertAssetId: null,
            verificationStatus: 'PENDING_VERIFICATION',
          };
        });
      });
    });
  });

  return {
    schemaVersion: '3.0.0-relational',
    yearlyPapers,
    pdfAssets: {},
    topicalQuestions: {},
  };
}

function loadOrInitializeCatalog(): RelationalDbState {
  const baseline = createBaselineCatalog();
  try {
    const parsed = readCatalogSync() as Partial<RelationalDbState> | null;
    if (!parsed) {
      return baseline;
    }
    return {
      schemaVersion: typeof parsed.schemaVersion === 'string' ? parsed.schemaVersion : baseline.schemaVersion,
      yearlyPapers: { ...baseline.yearlyPapers, ...(parsed.yearlyPapers || {}) },
      pdfAssets: { ...(parsed.pdfAssets || {}) },
      topicalQuestions: { ...(parsed.topicalQuestions || {}) },
    };
  } catch {
    return baseline;
  }
}

export async function discoverPapaCambridgePapers(options: {
  subjects?: SubjectCode[];
  years?: number[];
  sessions?: SessionCode[];
  includeExaminerReports?: boolean;
  onSessionProgress?: (scanned: number, total: number, foundCount: number) => void;
}): Promise<{
  sessionsScanned: number;
  sessionUrls: string[];
  discovered: DiscoveredPapaPdf[];
  errors: Array<{ url: string; reason: string }>;
}> {
  const subjects: SubjectCode[] =
    options.subjects && options.subjects.length > 0
      ? options.subjects
      : ['9709', '9700', '9702', '9701'];
  const years = new Set<number>(
    options.years && options.years.length > 0 ? options.years : YEARS
  );
  const sessions = new Set<SessionCode>(
    options.sessions && options.sessions.length > 0 ? options.sessions : ['m', 's', 'w']
  );

  const errors: Array<{ url: string; reason: string }> = [];
  const sessionUrlSet = new Set<string>();

  for (const subjCode of subjects) {
    const rootUrl = PAPACAMBRIDGE_SUBJECT_ROOTS[subjCode];
    if (!rootUrl) continue;

    try {
      const rootRes = await safeFetchExternal(rootUrl, {
        timeoutMs: 20000,
        maxBytes: 6 * 1024 * 1024,
        accept: 'text/html,application/xhtml+xml,*/*',
      });
      const html = rootRes.buffer.toString('utf8');
      const effectiveBase = resolveHtmlBaseUrl(html, rootRes.finalUrl);
      const hrefRegex = /href\s*=\s*["']([^"'#\s]+)["']/gi;
      let match: RegExpExecArray | null;

      while ((match = hrefRegex.exec(html)) !== null) {
        const rawHref = normalizePapaCambridgeHref(match[1].trim());
        if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) {
          continue;
        }
        try {
          const resolved = new URL(rawHref, effectiveBase);
          const resolvedStr = resolved.toString();
          if (!resolvedStr.includes('papacambridge.com/papers/caie/')) continue;
          if (!resolvedStr.includes(subjCode)) continue;

          const yearMatch = resolvedStr.match(/(201[89]|202[0-6])/);
          if (!yearMatch) continue;
          const yr = Number(yearMatch[1]);
          if (!years.has(yr)) continue;

          const sessCode = inferSessionFromSlug(resolvedStr);
          if (sessCode && !sessions.has(sessCode)) continue;

          sessionUrlSet.add(resolvedStr);
        } catch {
          // Ignore malformed link
        }
      }
    } catch (err) {
      errors.push({
        url: rootUrl,
        reason: err instanceof Error ? err.message : 'Failed to load subject page',
      });
    }
  }

  const sessionUrls = Array.from(sessionUrlSet).sort((a, b) => b.localeCompare(a));
  const discoveredByAssetId = new Map<string, DiscoveredPapaPdf>();
  let sessionsScanned = 0;

  let cursor = 0;
  const concurrency = 4;

  const scanWorker = async () => {
    while (cursor < sessionUrls.length) {
      if (pauseRequested) break;
      const idx = cursor++;
      const sessUrl = sessionUrls[idx];

      try {
        const pageRes = await safeFetchExternal(sessUrl, {
          timeoutMs: 20000,
          maxBytes: 6 * 1024 * 1024,
          accept: 'text/html,application/xhtml+xml,*/*',
        });
        const html = pageRes.buffer.toString('utf8');
        const pdfUrls = extractCandidatePdfLinksFromHtml(html, pageRes.finalUrl);

        for (const pdfUrl of pdfUrls) {
          try {
            const safeUrl = await assertSafeExternalUrl(pdfUrl);
            const normalizedUrl = safeUrl.toString();
            const fileName = decodeURIComponent(safeUrl.pathname.split('/').pop() || 'document.pdf');
            const parsed = parseCambridgeFileName(fileName);

            if (
              !parsed.subjectCode ||
              !parsed.year ||
              !parsed.sessionCode ||
              !parsed.component ||
              !parsed.docType
            ) {
              continue;
            }
            if (!subjects.includes(parsed.subjectCode)) continue;
            if (!years.has(parsed.year)) continue;
            if (!sessions.has(parsed.sessionCode)) continue;
            if (options.includeExaminerReports === false && parsed.docType === 'ER') continue;

            const paperId = buildPaperId(
              parsed.subjectCode,
              parsed.year,
              parsed.sessionCode,
              parsed.component
            );
            const assetId = `${paperId}_${parsed.docType}`;

            if (!discoveredByAssetId.has(assetId)) {
              discoveredByAssetId.set(assetId, {
                url: normalizedUrl,
                fileName,
                subjectCode: parsed.subjectCode,
                year: parsed.year,
                sessionCode: parsed.sessionCode,
                component: parsed.component,
                docType: parsed.docType,
                assetId,
                paperId,
              });
            }
          } catch {
            // Skip invalid/non-allowlisted candidate URLs
          }
        }
      } catch (err) {
        errors.push({
          url: sessUrl,
          reason: err instanceof Error ? err.message : 'Failed to scan session folder',
        });
      } finally {
        sessionsScanned++;
        options.onSessionProgress?.(sessionsScanned, sessionUrls.length, discoveredByAssetId.size);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, sessionUrls.length)) }, () =>
      scanWorker()
    )
  );

  const docOrder: Record<DocType, number> = { QP: 0, MS: 1, IN: 2, ER: 3, GT: 4 };
  const sessOrder: Record<SessionCode, number> = { w: 0, s: 1, m: 2 };

  const discovered = Array.from(discoveredByAssetId.values()).sort((a, b) => {
    if (b.year !== a.year) return b.year - a.year;
    if (sessOrder[a.sessionCode] !== sessOrder[b.sessionCode]) {
      return sessOrder[a.sessionCode] - sessOrder[b.sessionCode];
    }
    if (a.subjectCode !== b.subjectCode) return a.subjectCode.localeCompare(b.subjectCode);
    if (docOrder[a.docType] !== docOrder[b.docType]) return docOrder[a.docType] - docOrder[b.docType];
    return a.component.localeCompare(b.component);
  });

  return { sessionsScanned, sessionUrls, discovered, errors };
}

function ensureYearlyPaperAndLinkAsset(
  catalog: RelationalDbState,
  item: DiscoveredPapaPdf & { qualification?: QualificationCode; publicationStatus?: PublicationStatus },
  sha256: string
) {
  const existingPaper = catalog.yearlyPapers[item.paperId];
  const paperNum =
    item.component !== 'ER' && item.component !== 'GT' && item.component !== '00'
      ? item.component.charAt(0)
      : 'All';
  const variant =
    item.component !== 'ER' && item.component !== 'GT' && item.component !== '00'
      ? item.component.charAt(1) || '0'
      : '0';

  const inferredLevel: YearlyPaper['level'] =
    item.component === 'ER' || item.component === 'GT' || item.component === '00'
      ? 'AS & A2'
      : Number(paperNum) >= 3 && !(item.subjectCode === '9709' && (paperNum === '4' || paperNum === '5'))
      ? 'A2'
      : 'AS';

  const qualification =
    item.qualification ||
    existingPaper?.qualification ||
    inferQualificationForRecord(item.subjectCode, item.component);

  const basePaper: YearlyPaper = existingPaper || {
    paperId: item.paperId,
    qualification,
    subjectCode: item.subjectCode,
    year: item.year,
    session: getSessionLabel(item.sessionCode),
    sessionCode: item.sessionCode,
    level: inferredLevel,
    component: item.component,
    paperNum: paperNum === 'All' ? 'All' : `Paper ${paperNum}`,
    componentTitle:
      item.component === 'ER'
        ? 'Examiner Report'
        : item.component === 'GT'
        ? 'Grade Thresholds'
        : `Component ${item.component} (Variant ${variant})`,
    hasInsert: item.docType === 'IN',
    qpAssetId: null,
    msAssetId: null,
    erAssetId: null,
    gtAssetId: null,
    insertAssetId: null,
    verificationStatus: 'PENDING_VERIFICATION',
    publicationStatus: item.publicationStatus || 'AUTHORISED',
  };

  const assetRecord: PdfAsset = {
    assetId: item.assetId,
    paperId: item.paperId,
    assetType: item.docType,
    sourceType: item.url ? 'OFFICIAL_EXTERNAL_URL' : 'ADMIN_UPLOADED_BLOB',
    url: `/api/pdfs/${item.assetId}`,
    fileName: item.fileName,
    sha256,
    hasIndexedDbBlob: false,
    verifiedAt: new Date().toISOString(),
  };

  catalog.pdfAssets[item.assetId] = assetRecord;

  const updatedPaper: YearlyPaper = {
    ...basePaper,
    qualification,
    hasInsert: basePaper.hasInsert || item.docType === 'IN',
    qpAssetId: item.docType === 'QP' ? item.assetId : basePaper.qpAssetId,
    msAssetId: item.docType === 'MS' ? item.assetId : basePaper.msAssetId,
    erAssetId: item.docType === 'ER' ? item.assetId : basePaper.erAssetId,
    gtAssetId: item.docType === 'GT' ? item.assetId : basePaper.gtAssetId ?? null,
    insertAssetId: item.docType === 'IN' ? item.assetId : basePaper.insertAssetId,
    publicationStatus: item.publicationStatus || basePaper.publicationStatus || 'AUTHORISED',
  };

  const bothVerified =
    Boolean(updatedPaper.qpAssetId && catalog.pdfAssets[updatedPaper.qpAssetId]?.url) &&
    Boolean(updatedPaper.msAssetId && catalog.pdfAssets[updatedPaper.msAssetId]?.url);

  updatedPaper.verificationStatus = bothVerified ? 'VERIFIED' : 'PENDING_VERIFICATION';
  catalog.yearlyPapers[item.paperId] = updatedPaper;
}

function applyQpQuestionsToCatalog(
  catalog: RelationalDbState,
  item: DiscoveredPapaPdf & { qualification?: QualificationCode; publicationStatus?: PublicationStatus },
  extractedQuestions: Awaited<ReturnType<typeof indexQpQuestionsServer>>,
  msRanges?: Record<string, QuestionPageSpan>,
  forceUpdateUnverified = false
): { addedOrUpdated: number; needsReviewCount: number } {
  if (extractedQuestions.length === 0) return { addedOrUpdated: 0, needsReviewCount: 0 };
  const sessionLabel = getSessionLabel(item.sessionCode);
  let addedOrUpdated = 0;
  let needsReviewCount = 0;
  const parentPaper = catalog.yearlyPapers[item.paperId];
  const qualification =
    item.qualification ||
    parentPaper?.qualification ||
    inferQualificationForRecord(item.subjectCode, item.component);

  for (const eq of extractedQuestions) {
    const normQNum = String(Number(eq.questionNumber));
    if (!normQNum || normQNum === 'NaN') continue;
    const subQ = eq.subQuestion || '';
    const qId = buildQuestionId(item.paperId, normQNum, subQ || undefined);

    const existing = catalog.topicalQuestions[qId];
    const msMatch = msRanges?.[normQNum] || msRanges?.[eq.questionNumber];
    const partSuffix = subQ ? ` (part ${subQ})` : '';
    const bothVerified = Boolean(parentPaper?.qpAssetId && parentPaper?.msAssetId);

    if (!existing || (existing.verificationStatus !== 'VERIFIED' && (forceUpdateUnverified || !existing))) {
      const msStart = msMatch ? msMatch.startPage : existing?.msPageNumber || 1;
      const msEnd = msMatch?.endPage ?? existing?.msEndPageNumber;
      const verificationStatus: TopicalQuestion['verificationStatus'] = eq.needsReview
        ? 'NEEDS_REVIEW'
        : bothVerified
        ? 'AWAITING_TOPIC_VERIFICATION'
        : 'PENDING_VERIFICATION';
      if (eq.needsReview) needsReviewCount++;

      const record: TopicalQuestion = {
        questionId: qId,
        qualification,
        subjectCode: item.subjectCode,
        topicId: eq.suggestedTopicId,
        topicIds: eq.topicIds && eq.topicIds.length > 0 ? eq.topicIds : [eq.suggestedTopicId],
        subtopic: eq.subtopic || existing?.subtopic,
        paperId: item.paperId,
        year: item.year,
        session: sessionLabel,
        sessionCode: item.sessionCode,
        component: item.component,
        questionNumber: normQNum,
        subQuestion: subQ,
        qpPageNumber: eq.qpPageNumber,
        qpEndPageNumber: eq.qpEndPageNumber,
        msPageNumber: msStart,
        msEndPageNumber: msEnd,
        msMatched: Boolean(msMatch) || Boolean(existing?.msMatched),
        marks: eq.marks ?? existing?.marks ?? null,
        confidenceScore: eq.confidenceScore,
        questionType: isPaperMcq(item.subjectCode, item.component) ? 'Multiple Choice' : 'Structured',
        verificationStatus,
        processingStatus: 'INDEXED',
        syllabusStatus: computeSyllabusRelevance(item.subjectCode, item.year),
        contentOrigin: 'AUTHENTIC_PAST_PAPER',
        publicationStatus: item.publicationStatus || parentPaper?.publicationStatus || 'AUTHORISED',
        sourceRef: `${item.fileName} · p.${eq.qpPageNumber}${
          eq.qpEndPageNumber > eq.qpPageNumber ? `–${eq.qpEndPageNumber}` : ''
        }`,
        msRef: msMatch
          ? `${item.subjectCode}_${item.sessionCode}${String(item.year).slice(-2)}_ms_${item.component}.pdf · p.${msStart}`
          : existing?.msRef,
        sourceNote: `${item.subjectCode}/${item.component} ${sessionLabel} ${item.year} Q${normQNum}${partSuffix} (Extracted from ${item.fileName} p.${eq.qpPageNumber})`,
      };
      catalog.topicalQuestions[qId] = record;
      addedOrUpdated++;
    }
  }

  return { addedOrUpdated, needsReviewCount };
}

function applyMsRangesToCatalog(
  catalog: RelationalDbState,
  paperId: string,
  msRanges: Record<string, QuestionPageSpan>
): number {
  const parentPaper = catalog.yearlyPapers[paperId];
  const bothVerified = Boolean(parentPaper?.qpAssetId && parentPaper?.msAssetId);
  const hasRanges = Object.keys(msRanges).length > 0;
  let matchedCount = 0;
  for (const [qId, q] of Object.entries(catalog.topicalQuestions)) {
    if (q.paperId === paperId) {
      const msMatch = hasRanges ? msRanges[q.questionNumber] : undefined;
      const nextStatus =
        bothVerified && q.verificationStatus === 'PENDING_VERIFICATION'
          ? 'AWAITING_TOPIC_VERIFICATION'
          : q.verificationStatus;
      if (msMatch || nextStatus !== q.verificationStatus) {
        if (msMatch) matchedCount++;
        catalog.topicalQuestions[qId] = {
          ...q,
          ...(msMatch
            ? {
                msPageNumber: msMatch.startPage,
                msEndPageNumber: msMatch.endPage,
                msMatched: true,
                msRef: `${q.subjectCode}_${q.sessionCode}${String(q.year).slice(-2)}_ms_${q.component}.pdf · p.${msMatch.startPage}`,
              }
            : {}),
          verificationStatus: nextStatus,
        };
      }
    }
  }
  return matchedCount;
}

export async function ingestUploadedPdfToCatalog(options: {
  pdfBuffer: Buffer;
  fileName: string;
  subjectCode: SubjectCode;
  year: number;
  sessionCode: SessionCode;
  component: string;
  docType: DocType;
  qualification?: QualificationCode;
  publicationStatus?: PublicationStatus;
  stripWatermarks?: boolean;
  overwriteDuplicate?: boolean;
  customTopics?: SyllabusTopic[];
}): Promise<{
  status: 'INDEXED' | 'DUPLICATE_SKIPPED';
  assetId: string;
  paperId: string;
  sha256: string;
  duplicateOfAssetId?: string;
  watermarksRemoved: number;
  questionsIndexed: number;
  needsReviewCount: number;
  msMatchedCount: number;
}> {
  const catalog = loadOrInitializeCatalog();
  const stripFlag = options.stripWatermarks !== false;
  const cleaned = stripFlag ? await stripPdfWatermarks(options.pdfBuffer) : null;
  const finalBuffer = cleaned ? cleaned.buffer : options.pdfBuffer;
  const sha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex');

  const paperId = buildPaperId(
    options.subjectCode,
    options.year,
    options.sessionCode,
    options.component
  );
  const assetId = `${paperId}_${options.docType}`;

  if (!options.overwriteDuplicate) {
    const dup = Object.values(catalog.pdfAssets).find(
      (a) => a.sha256 && a.sha256 === sha256 && a.assetId !== assetId
    );
    if (dup) {
      return {
        status: 'DUPLICATE_SKIPPED',
        assetId,
        paperId,
        sha256,
        duplicateOfAssetId: dup.assetId,
        watermarksRemoved: cleaned?.watermarksRemoved ?? 0,
        questionsIndexed: 0,
        needsReviewCount: 0,
        msMatchedCount: 0,
      };
    }
  }

  const targetPath = resolvePdfPathSafe(assetId);
  if (!targetPath) {
    throw new Error(`Invalid Cambridge assetId generated: ${assetId}`);
  }

  fs.mkdirSync(PDF_DIR, { recursive: true });
  const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, finalBuffer);
  fs.renameSync(tmpPath, targetPath);

  const descriptor: DiscoveredPapaPdf & {
    qualification?: QualificationCode;
    publicationStatus?: PublicationStatus;
  } = {
    url: '',
    fileName: options.fileName,
    subjectCode: options.subjectCode,
    year: options.year,
    sessionCode: options.sessionCode,
    component: options.component,
    docType: options.docType,
    assetId,
    paperId,
    qualification: options.qualification,
    publicationStatus: options.publicationStatus || 'AUTHORISED',
  };

  ensureYearlyPaperAndLinkAsset(catalog, descriptor, sha256);

  let questionsIndexed = 0;
  let needsReviewCount = 0;
  let msMatchedCount = 0;

  if (options.docType === 'QP') {
    let existingMsRanges: Record<string, QuestionPageSpan> | undefined;
    const msAssetId = catalog.yearlyPapers[paperId]?.msAssetId;
    if (msAssetId) {
      const msPath = resolvePdfPathSafe(msAssetId);
      if (msPath && fs.existsSync(msPath)) {
        existingMsRanges = await indexMsRangesServer(fs.readFileSync(msPath));
      }
    }
    const qs = await indexQpQuestionsServer(
      finalBuffer,
      options.subjectCode,
      options.component,
      options.customTopics
    );
    const applied = applyQpQuestionsToCatalog(catalog, descriptor, qs, existingMsRanges, true);
    questionsIndexed = applied.addedOrUpdated;
    needsReviewCount = applied.needsReviewCount;
  } else if (options.docType === 'MS') {
    const msRanges = await indexMsRangesServer(finalBuffer);
    msMatchedCount = applyMsRangesToCatalog(catalog, paperId, msRanges);
  }

  await writeCatalogFileAtomic({
    schemaVersion: catalog.schemaVersion,
    yearlyPapers: catalog.yearlyPapers,
    pdfAssets: catalog.pdfAssets,
    topicalQuestions: catalog.topicalQuestions,
    updatedAt: new Date().toISOString(),
  });

  return {
    status: 'INDEXED',
    assetId,
    paperId,
    sha256,
    watermarksRemoved: cleaned?.watermarksRemoved ?? 0,
    questionsIndexed,
    needsReviewCount,
    msMatchedCount,
  };
}

export async function reprocessPaperInCatalog(
  paperId: string,
  customTopics?: SyllabusTopic[]
): Promise<{
  paperId: string;
  questionsIndexed: number;
  needsReviewCount: number;
  msMatchedCount: number;
}> {
  const catalog = loadOrInitializeCatalog();
  const paper = catalog.yearlyPapers[paperId];
  if (!paper) {
    throw new Error(`Paper ${paperId} not found in catalog.`);
  }

  let msRanges: Record<string, QuestionPageSpan> = {};
  if (paper.msAssetId) {
    const msPath = resolvePdfPathSafe(paper.msAssetId);
    if (msPath && fs.existsSync(msPath)) {
      msRanges = await indexMsRangesServer(fs.readFileSync(msPath));
    }
  }

  let questionsIndexed = 0;
  let needsReviewCount = 0;
  let msMatchedCount = 0;

  if (paper.qpAssetId) {
    const qpPath = resolvePdfPathSafe(paper.qpAssetId);
    if (qpPath && fs.existsSync(qpPath)) {
      const qpBuf = fs.readFileSync(qpPath);
      const qs = await indexQpQuestionsServer(qpBuf, paper.subjectCode, paper.component, customTopics);
      const fileName =
        catalog.pdfAssets[paper.qpAssetId]?.fileName || `${paper.qpAssetId}.pdf`;
      const applied = applyQpQuestionsToCatalog(
        catalog,
        {
          url: '',
          fileName,
          subjectCode: paper.subjectCode,
          year: paper.year,
          sessionCode: paper.sessionCode,
          component: paper.component,
          docType: 'QP',
          assetId: paper.qpAssetId,
          paperId,
          qualification: paper.qualification,
          publicationStatus: paper.publicationStatus,
        },
        qs,
        msRanges,
        true
      );
      questionsIndexed = applied.addedOrUpdated;
      needsReviewCount = applied.needsReviewCount;
    }
  }

  if (Object.keys(msRanges).length > 0) {
    msMatchedCount = applyMsRangesToCatalog(catalog, paperId, msRanges);
  }

  await writeCatalogFileAtomic({
    schemaVersion: catalog.schemaVersion,
    yearlyPapers: catalog.yearlyPapers,
    pdfAssets: catalog.pdfAssets,
    topicalQuestions: catalog.topicalQuestions,
    updatedAt: new Date().toISOString(),
  });

  return { paperId, questionsIndexed, needsReviewCount, msMatchedCount };
}

export async function startPapaCambridgeCollectionJob(options: {
  subjects?: SubjectCode[];
  years?: number[];
  sessions?: SessionCode[];
  stripWatermarks?: boolean;
  extractQuestions?: boolean;
  overwriteExisting?: boolean;
}): Promise<CollectorJobStatus> {
  if (activeJobPromise && (jobState.status === 'DISCOVERING' || jobState.status === 'DOWNLOADING')) {
    return getPapaCambridgeJobStatus();
  }

  const subjects: SubjectCode[] =
    options.subjects && options.subjects.length > 0
      ? options.subjects
      : ['9709', '9700', '9702', '9701'];
  const years: number[] =
    options.years && options.years.length > 0 ? options.years : [...YEARS];
  const sessions: SessionCode[] =
    options.sessions && options.sessions.length > 0 ? options.sessions : ['m', 's', 'w'];
  const stripWatermarks = options.stripWatermarks !== false;
  const extractQuestions = options.extractQuestions !== false;
  const overwriteExisting = options.overwriteExisting === true;

  pauseRequested = false;
  jobState.jobId = `PC_JOB_${Date.now()}`;
  jobState.status = 'DISCOVERING';
  jobState.phaseLabel = 'Crawling PapaCambridge 2018–2026 subject folders...';
  jobState.subjects = subjects;
  jobState.years = years;
  jobState.sessions = sessions;
  jobState.stripWatermarks = stripWatermarks;
  jobState.totalSessions = 0;
  jobState.sessionsScanned = 0;
  jobState.totalDiscovered = 0;
  jobState.processedCount = 0;
  jobState.downloadedCount = 0;
  jobState.skippedExistingCount = 0;
  jobState.filesCleanedCount = 0;
  jobState.watermarksRemovedTotal = 0;
  jobState.failedCount = 0;
  jobState.questionsIndexedCount = 0;
  jobState.completionPct = 0;
  jobState.currentSubject = subjects.map((s) => `${RELATIONAL_SUBJECTS[s]?.name || s} (${s})`).join(', ');
  jobState.currentYear = `${Math.min(...years)}–${Math.max(...years)}`;
  jobState.currentSession = sessions.map((s) => getSessionLabel(s)).join(', ');
  jobState.logs = [];
  jobState.errors = [];

  pushJobLog(
    `Started PapaCambridge auto-collector (${subjects.join(', ')} · ${Math.min(...years)}–${Math.max(...years)} · watermark removal ${stripWatermarks ? 'ON' : 'OFF'})`
  );

  activeJobPromise = (async () => {
    try {
      const discovery = await discoverPapaCambridgePapers({
        subjects,
        years,
        sessions,
        onSessionProgress: (scanned, total, foundCount) => {
          jobState.sessionsScanned = scanned;
          jobState.totalSessions = total;
          jobState.totalDiscovered = foundCount;
          jobState.phaseLabel = `Scanning session pages (${scanned}/${total}) · Found ${foundCount} PDFs`;
        },
      });

      for (const err of discovery.errors) {
        pushJobError(err.url, err.reason);
      }

      const items = discovery.discovered;
      jobState.totalDiscovered = items.length;
      pushJobLog(
        `Discovery finished: ${discovery.sessionsScanned} session page(s) scanned, ${items.length} Cambridge PDF(s) queued.`
      );

      if (pauseRequested) {
        jobState.status = 'PAUSED';
        jobState.phaseLabel = 'Paused after discovery';
        return;
      }

      if (items.length === 0) {
        jobState.status = 'COMPLETED';
        jobState.completionPct = 100;
        jobState.phaseLabel = 'No matching papers found on PapaCambridge for selection';
        return;
      }

      jobState.status = 'DOWNLOADING';
      jobState.phaseLabel = 'Downloading & removing PapaCambridge watermarks...';

      const catalog = loadOrInitializeCatalog();
      const msRangesCache = new Map<string, Record<string, QuestionPageSpan>>();
      let dirtyCount = 0;
      let cursor = 0;
      const concurrency = 4;

      const flushCatalog = async () => {
        const snapshot = {
          schemaVersion: catalog.schemaVersion,
          yearlyPapers: catalog.yearlyPapers,
          pdfAssets: catalog.pdfAssets,
          topicalQuestions: catalog.topicalQuestions,
          updatedAt: new Date().toISOString(),
        };
        await writeCatalogFileAtomic(snapshot);
        jobState.catalogUpdatedAt = snapshot.updatedAt;
        dirtyCount = 0;
      };

      const worker = async () => {
        while (cursor < items.length) {
          if (pauseRequested) break;
          const idx = cursor++;
          const item = items[idx];
          const targetPath = resolvePdfPathSafe(item.assetId);
          if (!targetPath) {
            jobState.processedCount++;
            continue;
          }

          jobState.currentSubject = `${RELATIONAL_SUBJECTS[item.subjectCode]?.name || item.subjectCode} (${item.subjectCode})`;
          jobState.currentYear = String(item.year);
          jobState.currentSession = getSessionLabel(item.sessionCode);

          try {
            const existsOnDisk = fs.existsSync(targetPath);
            if (existsOnDisk && !overwriteExisting) {
              let existingBuf: Buffer = fs.readFileSync(targetPath);
              if (
                stripWatermarks &&
                (existingBuf.includes('PapaCambridge') || existingBuf.includes('FormXob.pcm'))
              ) {
                const cleaned = await stripPdfWatermarks(existingBuf);
                if (cleaned.modified) {
                  const tmpCleanPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
                  fs.writeFileSync(tmpCleanPath, cleaned.buffer);
                  fs.renameSync(tmpCleanPath, targetPath);
                  existingBuf = cleaned.buffer;
                  jobState.filesCleanedCount++;
                  jobState.watermarksRemovedTotal += cleaned.watermarksRemoved;
                  pushJobLog(`Cleaned watermark from existing ${item.fileName} (${cleaned.watermarksRemoved} layers)`);
                }
              }

              const sha256 = crypto.createHash('sha256').update(existingBuf).digest('hex');
              ensureYearlyPaperAndLinkAsset(catalog, item, sha256);

              if (extractQuestions && item.docType === 'QP') {
                const alreadyHasTopical = Object.values(catalog.topicalQuestions).some(
                  (q) => q.paperId === item.paperId
                );
                if (!alreadyHasTopical) {
                  const qs = await indexQpQuestionsServer(
                    existingBuf,
                    item.subjectCode,
                    item.component
                  );
                  const res = applyQpQuestionsToCatalog(
                    catalog,
                    item,
                    qs,
                    msRangesCache.get(item.paperId)
                  );
                  jobState.questionsIndexedCount += res.addedOrUpdated;
                }
              } else if (extractQuestions && item.docType === 'MS') {
                const msRanges = await indexMsRangesServer(existingBuf);
                if (Object.keys(msRanges).length > 0) {
                  msRangesCache.set(item.paperId, msRanges);
                  applyMsRangesToCatalog(catalog, item.paperId, msRanges);
                }
              }

              jobState.skippedExistingCount++;
              dirtyCount++;
            } else {
              let fetchedBuffer: Buffer | null = null;
              let lastErr: unknown = null;

              for (let attempt = 1; attempt <= 2; attempt++) {
                try {
                  const res = await safeFetchExternal(item.url, {
                    timeoutMs: 30000,
                    maxBytes: 35 * 1024 * 1024,
                    accept: 'application/pdf,*/*',
                  });
                  if (
                    res.buffer.length < 5 ||
                    res.buffer.subarray(0, 5).toString('ascii') !== '%PDF-'
                  ) {
                    throw new Error('Remote URL did not return a valid PDF binary.');
                  }
                  fetchedBuffer = res.buffer;
                  break;
                } catch (attemptErr) {
                  lastErr = attemptErr;
                  if (attempt < 2) {
                    await new Promise((r) => setTimeout(r, 500));
                  }
                }
              }

              if (!fetchedBuffer) {
                throw lastErr instanceof Error ? lastErr : new Error('Download failed');
              }

              let finalBuffer = fetchedBuffer;
              let watermarksRemoved = 0;
              if (stripWatermarks) {
                const cleaned = await stripPdfWatermarks(fetchedBuffer);
                finalBuffer = cleaned.buffer;
                watermarksRemoved = cleaned.watermarksRemoved;
                if (cleaned.modified) {
                  jobState.filesCleanedCount++;
                  jobState.watermarksRemovedTotal += watermarksRemoved;
                }
              }

              const sha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex');
              const tmpPdf = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
              fs.writeFileSync(tmpPdf, finalBuffer);
              fs.renameSync(tmpPdf, targetPath);

              ensureYearlyPaperAndLinkAsset(catalog, item, sha256);

              if (extractQuestions && item.docType === 'QP') {
                const qs = await indexQpQuestionsServer(
                  finalBuffer,
                  item.subjectCode,
                  item.component
                );
                const res = applyQpQuestionsToCatalog(
                  catalog,
                  item,
                  qs,
                  msRangesCache.get(item.paperId)
                );
                jobState.questionsIndexedCount += res.addedOrUpdated;
              } else if (extractQuestions && item.docType === 'MS') {
                const msRanges = await indexMsRangesServer(finalBuffer);
                if (Object.keys(msRanges).length > 0) {
                  msRangesCache.set(item.paperId, msRanges);
                  applyMsRangesToCatalog(catalog, item.paperId, msRanges);
                }
              }

              jobState.downloadedCount++;
              dirtyCount++;
              pushJobLog(
                `Imported ${item.fileName}${
                  watermarksRemoved > 0 ? ` (${watermarksRemoved} watermark layer(s) stripped)` : ''
                }`
              );
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Download error';
            jobState.failedCount++;
            pushJobError(item.url, `${item.fileName}: ${msg}`);
            pushJobLog(`Failed ${item.fileName}: ${msg}`);
          } finally {
            jobState.processedCount++;
            jobState.completionPct = Math.round((jobState.processedCount / items.length) * 100);
            jobState.phaseLabel = `Processed ${jobState.processedCount}/${items.length} PDFs (${jobState.filesCleanedCount} watermark-cleaned)`;
            if (dirtyCount >= 10) {
              dirtyCount = 0;
              await flushCatalog();
            }
          }
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => worker())
      );

      await flushCatalog();

      if (pauseRequested) {
        jobState.status = 'PAUSED';
        jobState.phaseLabel = `Paused at ${jobState.processedCount}/${items.length} PDFs`;
        pushJobLog(`Paused cleanly after ${jobState.processedCount}/${items.length} PDFs.`);
      } else {
        jobState.status = 'COMPLETED';
        jobState.completionPct = 100;
        jobState.phaseLabel = `Completed ${items.length} papers (${jobState.filesCleanedCount} cleaned of watermarks)`;
        pushJobLog(
          `Completed! Downloaded: ${jobState.downloadedCount}, Existing: ${jobState.skippedExistingCount}, Watermark-cleaned: ${jobState.filesCleanedCount}, Failed: ${jobState.failedCount}`
        );
      }
    } catch (err) {
      jobState.status = 'ERROR';
      const msg = err instanceof Error ? err.message : 'Unexpected collector error';
      jobState.phaseLabel = msg;
      pushJobError('papacambridge', msg);
      pushJobLog(`Error: ${msg}`);
    } finally {
      activeJobPromise = null;
    }
  })();

  return getPapaCambridgeJobStatus();
}

export async function cleanAllStoredPdfsOnDisk(): Promise<{
  scanned: number;
  scannedFiles: number;
  cleanedFiles: number;
  watermarksRemoved: number;
  watermarksRemovedTotal: number;
}> {
  const files = fs.existsSync(PDF_DIR)
    ? fs.readdirSync(PDF_DIR).filter((f) => f.toLowerCase().endsWith('.pdf'))
    : [];

  let cleanedFiles = 0;
  let watermarksRemoved = 0;

  for (const fileName of files) {
    const assetId = fileName.replace(/\.pdf$/i, '');
    const fullPath = resolvePdfPathSafe(assetId);
    if (!fullPath) continue;
    const raw = fs.readFileSync(fullPath);
    if (!raw.includes('PapaCambridge') && !raw.includes('FormXob.pcm') && !raw.includes('gceguide')) {
      continue;
    }
    const res = await stripPdfWatermarks(raw);
    if (res.modified) {
      const tmp = `${fullPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, res.buffer);
      fs.renameSync(tmp, fullPath);
      cleanedFiles++;
      watermarksRemoved += res.watermarksRemoved;
    }
  }

  return {
    scanned: files.length,
    scannedFiles: files.length,
    cleanedFiles,
    watermarksRemoved,
    watermarksRemovedTotal: watermarksRemoved,
  };
}

let bootAutoStartAttempted = false;

export function ensureAutoCollectionStartedOnBoot(): void {
  if (bootAutoStartAttempted) return;
  bootAutoStartAttempted = true;
  if (activeJobPromise || jobState.status === 'DISCOVERING' || jobState.status === 'DOWNLOADING') {
    return;
  }

  // Never trigger multi-GB background scraping during production Cloud Run startup
  if (process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE)) {
    return;
  }

  try {
    const existingCatalog = readCatalogSync();
    const assetCount = existingCatalog?.pdfAssets
      ? Object.keys(existingCatalog.pdfAssets as Record<string, unknown>).length
      : 0;
    if (assetCount >= 2800) {
      return;
    }

    const existingPdfCount = fs.existsSync(PDF_DIR)
      ? fs.readdirSync(PDF_DIR).filter((f) => f.toLowerCase().endsWith('.pdf')).length
      : 0;
    if (existingPdfCount >= 2800 && fs.existsSync(CATALOG_FILE)) {
      return;
    }
  } catch {
    // Proceed with startup sync
  }

  void startPapaCambridgeCollectionJob({
    subjects: ['9709', '9700', '9702', '9701'],
    years: [...YEARS],
    sessions: ['m', 's', 'w'],
    stripWatermarks: true,
    extractQuestions: true,
    overwriteExisting: false,
  });
}
