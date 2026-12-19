import { PDFDocument, PDFFont, StandardFonts, rgb } from 'pdf-lib';
import { McqOption, MsSummaryRow, RelationalDbState, TopicalPacketQuestionItem, TopicalQuestion } from '../types/vault';
import {
  detectSubPartBoundsInQuestion,
  extractMarkSchemeQuestionPages,
  extractQuestionPageRangesFromQpBuffer,
  loadPdfBlobUrlFromIndexedDB,
  type MsExtractedRow,
  type QuestionPageSlice,
  type QuestionPageSpan,
  type SubPartPageRegion,
} from './pdfStore';
import {
  detectMcqOptionsInBand,
  type DetectedMcqOptionPos,
  type RawPdfToken,
} from './mcqDetector';

export interface CombinedTopicalPacketResult {
  qpUrl: string | null;
  msUrl: string | null;
  qpFileName: string;
  msFileName: string;
  includedQuestionCount: number;
  skippedPendingCount: number;
  questionStartPages: Record<string, { qpStartPage: number; msStartPage: number }>;
  packetItems: TopicalPacketQuestionItem[];
  totalQpPages: number;
  totalMsPages: number;
}

interface LoadedAssetBundle {
  doc: PDFDocument;
  ranges: Record<string, QuestionPageSpan>;
  pageTokensByPage?: Record<number, RawPdfToken[]>;
  pageLinesByPage?: Parameters<typeof detectSubPartBoundsInQuestion>[0] & Record<number, unknown>;
  mcqAnswers?: Record<string, McqOption>;
  msDetailsByQuestion?: Record<string, MsExtractedRow[]>;
}

const parsedQpDataCache = new Map<
  string,
  {
    ranges: Record<string, QuestionPageSpan>;
    pageTokensByPage: Record<number, RawPdfToken[]>;
    pageLinesByPage: Parameters<typeof detectSubPartBoundsInQuestion>[0] & Record<number, unknown>;
  }
>();
const parsedMsDataCache = new Map<
  string,
  {
    ranges: Record<string, QuestionPageSpan>;
    mcqAnswers: Record<string, McqOption>;
    detailsByQuestion: Record<string, MsExtractedRow[]>;
  }
>();

function toWinAnsiSafe(text: string): string {
  return String(text || '')
    .replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014]/g, '-')
    .slice(0, 140);
}

function getFallbackPageRange(
  question: TopicalQuestion,
  allPaperQuestions: TopicalQuestion[],
  docType: 'QP' | 'MS',
  maxPages: number
): number[] {
  const startRaw = docType === 'QP' ? question.qpPageNumber : question.msPageNumber;
  const startPage = Math.min(Math.max(1, startRaw || 1), maxPages);

  const explicitEnd = docType === 'QP' ? question.qpEndPageNumber : question.msEndPageNumber;
  if (explicitEnd && explicitEnd >= startPage) {
    const clampedEnd = Math.min(explicitEnd, maxPages);
    const pages: number[] = [];
    for (let p = startPage; p <= clampedEnd; p++) pages.push(p);
    return pages;
  }

  const sortedByPage = [...allPaperQuestions].sort((a, b) => {
    const pa = docType === 'QP' ? a.qpPageNumber : a.msPageNumber;
    const pb = docType === 'QP' ? b.qpPageNumber : b.msPageNumber;
    return pa - pb;
  });

  const idx = sortedByPage.findIndex((q) => q.questionId === question.questionId);
  let endPage = startPage;
  if (idx !== -1 && idx + 1 < sortedByPage.length) {
    const nextStart =
      docType === 'QP'
        ? sortedByPage[idx + 1].qpPageNumber
        : sortedByPage[idx + 1].msPageNumber;
    if (nextStart > startPage) {
      endPage = Math.min(nextStart - 1, maxPages);
    }
  }

  const pages: number[] = [];
  for (let p = startPage; p <= endPage; p++) pages.push(p);
  return pages;
}

function expandRange(start: number, end: number, maxPages: number): number[] {
  const s = Math.min(Math.max(1, start), maxPages);
  const e = Math.min(Math.max(s, end), maxPages);
  const out: number[] = [];
  for (let p = s; p <= e; p++) out.push(p);
  return out;
}

export function normalizeQuestionNumber(qNum: string | number): string {
  return String(qNum ?? '')
    .replace(/^Q/i, '')
    .replace(/^0+(?=\d)/, '')
    .trim();
}

export function dedupeTopicalQuestions(questions: TopicalQuestion[]): TopicalQuestion[] {
  const dedupedMap = new Map<string, TopicalQuestion>();
  for (const q of questions) {
    const qNumKey = normalizeQuestionNumber(q.questionNumber);
    const subKey = String(q.subQuestion || '').trim().toLowerCase();
    const key = `${q.paperId}__Q${qNumKey}${subKey ? `__${subKey}` : ''}`;
    const existing = dedupedMap.get(key);
    if (!existing) {
      dedupedMap.set(key, q);
    } else {
      const existingRank =
        (existing.verificationStatus === 'VERIFIED' ? 4 : 0) +
        (existing.msMatched ? 2 : 0) +
        (existing.qpPageNumber > 1 ? 1 : 0);
      const candidateRank =
        (q.verificationStatus === 'VERIFIED' ? 4 : 0) +
        (q.msMatched ? 2 : 0) +
        (q.qpPageNumber > 1 ? 1 : 0);
      if (candidateRank > existingRank) {
        dedupedMap.set(key, q);
      }
    }
  }

  return Array.from(dedupedMap.values()).sort((a, b) => {
    if (b.year !== a.year) return b.year - a.year;
    if (a.sessionCode !== b.sessionCode) return a.sessionCode.localeCompare(b.sessionCode);
    if (a.component !== b.component) return a.component.localeCompare(b.component);
    return (
      Number(normalizeQuestionNumber(a.questionNumber)) -
      Number(normalizeQuestionNumber(b.questionNumber))
    );
  });
}

export async function buildCombinedTopicalPacket({
  questions,
  dbState,
  packetTitle,
  fileSlug,
  sortOrder = 'newest',
  maxQuestions,
}: {
  questions: TopicalQuestion[];
  dbState: RelationalDbState;
  packetTitle: string;
  fileSlug: string;
  sortOrder?: 'newest' | 'oldest';
  maxQuestions?: number;
}): Promise<CombinedTopicalPacketResult> {
  // Strictly deduplicate questions by normalized (paperId, questionNumber, subQuestion)
  let ordered = dedupeTopicalQuestions(questions);
  if (sortOrder === 'oldest') {
    ordered = [...ordered].sort((a, b) => {
      if (a.year !== b.year) return a.year - b.year;
      if (a.sessionCode !== b.sessionCode) return a.sessionCode.localeCompare(b.sessionCode);
      if (a.component !== b.component) return a.component.localeCompare(b.component);
      return (
        Number(normalizeQuestionNumber(a.questionNumber)) -
        Number(normalizeQuestionNumber(b.questionNumber))
      );
    });
  }
  if (maxQuestions && maxQuestions > 0 && ordered.length > maxQuestions) {
    ordered = ordered.slice(0, maxQuestions);
  }

  const allTopicalByPaper = new Map<string, TopicalQuestion[]>();
  Object.values(dbState.topicalQuestions).forEach((q) => {
    const list = allTopicalByPaper.get(q.paperId) || [];
    list.push(q);
    allTopicalByPaper.set(q.paperId, list);
  });

  const loadedPdfCache = new Map<string, LoadedAssetBundle | null>();
  const loadAssetBundle = async (
    assetId: string | null | undefined,
    docType: 'QP' | 'MS'
  ): Promise<LoadedAssetBundle | null> => {
    if (!assetId) return null;
    if (loadedPdfCache.has(assetId)) return loadedPdfCache.get(assetId) || null;
    const asset = dbState.pdfAssets[assetId];
    let tempBlobUrl: string | null = null;
    let resolvedUrl = asset && asset.sourceType !== 'UNAVAILABLE' ? asset.url : null;
    if (!resolvedUrl) {
      tempBlobUrl = await loadPdfBlobUrlFromIndexedDB(assetId);
      resolvedUrl = tempBlobUrl;
    }
    if (!resolvedUrl) {
      loadedPdfCache.set(assetId, null);
      return null;
    }

    try {
      let res = await fetch(resolvedUrl).catch(() => null);
      if (!res || !res.ok) {
        const freshUrl = await loadPdfBlobUrlFromIndexedDB(assetId);
        if (freshUrl) {
          if (tempBlobUrl) URL.revokeObjectURL(tempBlobUrl);
          tempBlobUrl = freshUrl;
          resolvedUrl = freshUrl;
          res = await fetch(resolvedUrl).catch(() => null);
        }
      }
      if (!res || !res.ok) {
        console.warn(`[A-LevelVault Packet] Failed to fetch PDF asset ${assetId} from ${resolvedUrl}`);
        loadedPdfCache.set(assetId, null);
        return null;
      }
      const buf = await res.arrayBuffer();
      if (tempBlobUrl) {
        URL.revokeObjectURL(tempBlobUrl);
        tempBlobUrl = null;
      }
      const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
      const cacheKey = `v6:${assetId}:${asset?.sha256 || resolvedUrl}`;

      let ranges: Record<string, QuestionPageSpan> = {};
      let pageTokensByPage: Record<number, RawPdfToken[]> | undefined;
      let pageLinesByPage: LoadedAssetBundle['pageLinesByPage'];
      let mcqAnswers: Record<string, McqOption> | undefined;
      let msDetailsByQuestion: Record<string, MsExtractedRow[]> | undefined;

      if (docType === 'MS') {
        const cachedMs = parsedMsDataCache.get(cacheKey);
        if (cachedMs) {
          ranges = cachedMs.ranges;
          mcqAnswers = cachedMs.mcqAnswers;
          msDetailsByQuestion = cachedMs.detailsByQuestion;
        } else {
          try {
            const parsedMs = await extractMarkSchemeQuestionPages(buf);
            ranges = parsedMs.ranges;
            mcqAnswers = parsedMs.mcqAnswers;
            msDetailsByQuestion = parsedMs.detailsByQuestion;
            if (Object.keys(ranges).length > 0 || Object.keys(mcqAnswers).length > 0) {
              parsedMsDataCache.set(cacheKey, {
                ranges,
                mcqAnswers,
                detailsByQuestion: msDetailsByQuestion,
              });
            }
          } catch {
            ranges = {};
            mcqAnswers = {};
            msDetailsByQuestion = {};
          }
        }
      } else {
        const cachedQp = parsedQpDataCache.get(cacheKey);
        if (cachedQp) {
          ranges = cachedQp.ranges;
          pageTokensByPage = cachedQp.pageTokensByPage;
          pageLinesByPage = cachedQp.pageLinesByPage;
        } else {
          try {
            const parsedQp = await extractQuestionPageRangesFromQpBuffer(buf);
            ranges = parsedQp.ranges;
            pageTokensByPage = parsedQp.pageTokensByPage;
            pageLinesByPage = parsedQp.pageLinesByPage as LoadedAssetBundle['pageLinesByPage'];
            if (Object.keys(ranges).length > 0 || Object.keys(pageTokensByPage).length > 0) {
              parsedQpDataCache.set(cacheKey, {
                ranges,
                pageTokensByPage,
                pageLinesByPage: pageLinesByPage!,
              });
            }
          } catch {
            ranges = {};
            pageTokensByPage = {};
            pageLinesByPage = {};
          }
        }
      }

      const bundle: LoadedAssetBundle = {
        doc,
        ranges,
        pageTokensByPage,
        pageLinesByPage,
        mcqAnswers,
        msDetailsByQuestion,
      };
      loadedPdfCache.set(assetId, bundle);
      return bundle;
    } catch {
      loadedPdfCache.set(assetId, null);
      return null;
    }
  };

  const combinedQp = await PDFDocument.create();
  const combinedMs = await PDFDocument.create();
  const qpFont = await combinedQp.embedFont(StandardFonts.HelveticaBold);
  const msFont = await combinedMs.embedFont(StandardFonts.HelveticaBold);

  const questionStartPages: Record<string, { qpStartPage: number; msStartPage: number }> = {};
  const packetItems: TopicalPacketQuestionItem[] = [];
  let includedQuestionCount = 0;
  let skippedPendingCount = 0;

  type PlacedRegion = {
    pageNum: number;
    bottomY: number;
    topY: number;
    options?: DetectedMcqOptionPos[];
    subPartRegions?: Array<{ label: string; bottomY: number; topY: number }>;
  };

  const createContinuousPacker = (targetDoc: PDFDocument, font: PDFFont) => {
    const MAX_PAGE_HEIGHT = 842;
    const TOP_MARGIN = 12;
    const BOTTOM_MARGIN = 12;
    const HEADER_HEIGHT = 15;
    const QUESTION_GAP = 10;

    interface RelativeOptionPos {
      option: McqOption;
      relX: number;
      relY: number;
      width: number;
      height: number;
      layout: 'vertical' | 'horizontal' | 'grid';
    }

    interface RelativeSubPartPos {
      label: string;
      relBottomY: number;
      relTopY: number;
    }

    interface BufferedSlice {
      embedded: Awaited<ReturnType<PDFDocument['embedPage']>>;
      width: number;
      sliceHeight: number;
      bannerText: string;
      bannerColor: ReturnType<typeof rgb>;
      outRegion: PlacedRegion;
      relativeOptions?: RelativeOptionPos[];
      relativeSubParts?: RelativeSubPartPos[];
    }

    let pendingItems: BufferedSlice[] = [];
    let pendingWidth = 0;
    let pendingContentHeight = 0;

    const flush = async () => {
      if (pendingItems.length === 0) return;

      const pageWidth = pendingWidth || 595;
      const pageHeight = Math.max(
        100,
        Math.ceil(TOP_MARGIN + pendingContentHeight + BOTTOM_MARGIN)
      );
      const page = targetDoc.addPage([pageWidth, pageHeight]);
      page.drawRectangle({
        x: 0,
        y: 0,
        width: pageWidth,
        height: pageHeight,
        color: rgb(1, 1, 1),
      });
      const pageNum = targetDoc.getPageCount();
      let cursorY = pageHeight - TOP_MARGIN;

      for (let i = 0; i < pendingItems.length; i++) {
        const item = pendingItems[i];
        if (i > 0) {
          page.drawLine({
            start: { x: 28, y: cursorY + 4 },
            end: { x: pageWidth - 28, y: cursorY + 4 },
            thickness: 0.6,
            color: rgb(0.86, 0.88, 0.91),
          });
        }

        page.drawText(toWinAnsiSafe(item.bannerText), {
          x: 28,
          y: cursorY - 10,
          size: 8.5,
          font,
          color: item.bannerColor,
        });

        const drawBottomY = cursorY - HEADER_HEIGHT - item.sliceHeight;
        page.drawPage(item.embedded, { x: 0, y: drawBottomY });

        item.outRegion.pageNum = pageNum;
        item.outRegion.bottomY = drawBottomY;
        item.outRegion.topY = drawBottomY + item.sliceHeight;
        if (item.relativeOptions && item.relativeOptions.length > 0) {
          item.outRegion.options = item.relativeOptions.map((opt) => ({
            option: opt.option,
            x: opt.relX,
            y: drawBottomY + opt.relY,
            width: opt.width,
            height: opt.height,
            layout: opt.layout,
          }));
        }
        if (item.relativeSubParts && item.relativeSubParts.length > 0) {
          item.outRegion.subPartRegions = item.relativeSubParts.map((sp) => ({
            label: sp.label,
            bottomY: drawBottomY + sp.relBottomY,
            topY: drawBottomY + sp.relTopY,
          }));
        }

        cursorY = drawBottomY - QUESTION_GAP;
      }

      pendingItems = [];
      pendingWidth = 0;
      pendingContentHeight = 0;
    };

    const append = async ({
      srcDoc,
      srcPageNum,
      slice,
      bannerText,
      bannerColor,
      srcPageTokens,
      srcSubParts,
      detectMcq = true,
    }: {
      srcDoc: PDFDocument;
      srcPageNum: number;
      slice?: QuestionPageSlice;
      bannerText: string;
      bannerColor: ReturnType<typeof rgb>;
      srcPageTokens?: RawPdfToken[];
      srcSubParts?: SubPartPageRegion[];
      detectMcq?: boolean;
    }): Promise<PlacedRegion> => {
      const srcPage = srcDoc.getPage(srcPageNum - 1);
      const box = srcPage.getCropBox();
      const rotation = ((srcPage.getRotation().angle % 360) + 360) % 360;

      if (slice && rotation === 0) {
        const clipBottom = Math.max(box.y, slice.bottomY);
        const clipTop = Math.min(box.y + box.height, slice.topY);
        const sliceHeight = clipTop - clipBottom;

        if (sliceHeight >= 20) {
          try {
            const embedded = await targetDoc.embedPage(srcPage, {
              left: box.x,
              bottom: clipBottom,
              right: box.x + box.width,
              top: clipTop,
            });

            const detectedOpts =
              detectMcq && srcPageTokens && srcPageTokens.length > 0
                ? detectMcqOptionsInBand(srcPageTokens, clipBottom, clipTop)
                : [];
            const relativeOptions: RelativeOptionPos[] | undefined =
              detectedOpts.length === 4
                ? detectedOpts.map((opt) => ({
                    option: opt.option,
                    relX: opt.x - box.x,
                    relY: opt.y - clipBottom,
                    width: opt.width,
                    height: opt.height,
                    layout: opt.layout,
                  }))
                : undefined;

            const relativeSubParts: RelativeSubPartPos[] | undefined =
              srcSubParts && srcSubParts.length > 0
                ? srcSubParts
                    .filter((sp) => sp.pageNum === srcPageNum)
                    .map((sp) => ({
                      label: sp.label,
                      relBottomY: Math.max(0, sp.bottomY - clipBottom),
                      relTopY: Math.min(sliceHeight, sp.topY - clipBottom),
                    }))
                    .filter((sp) => sp.relTopY > sp.relBottomY + 8)
                : undefined;

            const itemHeight = HEADER_HEIGHT + sliceHeight;
            const additionalHeight =
              pendingItems.length > 0 ? QUESTION_GAP + itemHeight : itemHeight;

            if (
              pendingItems.length > 0 &&
              (Math.abs(pendingWidth - box.width) > 2 ||
                TOP_MARGIN + pendingContentHeight + additionalHeight + BOTTOM_MARGIN >
                  MAX_PAGE_HEIGHT)
            ) {
              await flush();
            }

            const outRegion: PlacedRegion = {
              pageNum: targetDoc.getPageCount() + 1,
              bottomY: 0,
              topY: sliceHeight,
            };
            const addedHeight =
              pendingItems.length > 0 ? QUESTION_GAP + itemHeight : itemHeight;
            pendingWidth = box.width;
            pendingContentHeight += addedHeight;
            pendingItems.push({
              embedded,
              width: box.width,
              sliceHeight,
              bannerText,
              bannerColor,
              outRegion,
              relativeOptions,
              relativeSubParts,
            });
            return outRegion;
          } catch {
            // Fall back to full-page copy below if embedPage throws on unusual streams
          }
        }
      }

      await flush();
      const [copied] = await targetDoc.copyPages(srcDoc, [srcPageNum - 1]);
      const { height } = copied.getSize();
      copied.drawText(toWinAnsiSafe(bannerText), {
        x: 28,
        y: height - 18,
        size: 8.5,
        font,
        color: bannerColor,
      });
      targetDoc.addPage(copied);
      const fallbackOpts =
        detectMcq && srcPageTokens && srcPageTokens.length > 0
          ? detectMcqOptionsInBand(srcPageTokens, 0, height)
          : [];
      const fallbackSubParts =
        srcSubParts && srcSubParts.length > 0
          ? srcSubParts
              .filter((sp) => sp.pageNum === srcPageNum)
              .map((sp) => ({ label: sp.label, bottomY: sp.bottomY, topY: sp.topY }))
          : undefined;
      return {
        pageNum: targetDoc.getPageCount(),
        bottomY: 0,
        topY: height,
        options: fallbackOpts.length === 4 ? fallbackOpts : undefined,
        subPartRegions: fallbackSubParts && fallbackSubParts.length > 0 ? fallbackSubParts : undefined,
      };
    };

    return { append, flush };
  };

  const qpPacker = createContinuousPacker(combinedQp, qpFont);
  const msPacker = createContinuousPacker(combinedMs, msFont);

  interface DraftPacketItem {
    packetIndex: number;
    question: TopicalQuestion;
    qNumKey: string;
    placedQpRegions: PlacedRegion[];
    placedMsRegions: PlacedRegion[];
    correctAnswer: McqOption | null;
    msSummaryRows?: MsSummaryRow[];
  }

  const draftItems: DraftPacketItem[] = [];

  for (const q of ordered) {
    const parentPaper = dbState.yearlyPapers[q.paperId];
    const qpAssetId =
      parentPaper?.qpAssetId || (dbState.pdfAssets[`${q.paperId}_QP`] ? `${q.paperId}_QP` : null);
    const msAssetId =
      parentPaper?.msAssetId || (dbState.pdfAssets[`${q.paperId}_MS`] ? `${q.paperId}_MS` : null);
    const qpBundle = await loadAssetBundle(qpAssetId, 'QP');
    const msBundle = await loadAssetBundle(msAssetId, 'MS');

    if (!qpBundle && !msBundle) {
      skippedPendingCount++;
      continue;
    }

    includedQuestionCount++;
    const packetIdx = includedQuestionCount;
    const paperQuestions = allTopicalByPaper.get(q.paperId) || [q];
    const qNumKey = normalizeQuestionNumber(q.questionNumber);
    const placedQpRegions: PlacedRegion[] = [];
    const placedMsRegions: PlacedRegion[] = [];

    const isMcqItem =
      q.subjectCode !== '9709' &&
      q.component.startsWith('1') &&
      q.questionType === 'Multiple Choice';

    if (qpBundle && qpBundle.doc.getPageCount() > 0) {
      const totalSrcQpPages = qpBundle.doc.getPageCount();
      const parsedRange = qpBundle.ranges[qNumKey];
      const qpSlices: Array<{ pageNum: number; slice?: QuestionPageSlice }> =
        parsedRange?.slices && parsedRange.slices.length > 0
          ? parsedRange.slices
              .filter((s) => s.pageNum >= 1 && s.pageNum <= totalSrcQpPages)
              .map((s) => ({ pageNum: s.pageNum, slice: s }))
          : (parsedRange
              ? expandRange(parsedRange.startPage, parsedRange.endPage, totalSrcQpPages)
              : getFallbackPageRange(q, paperQuestions, 'QP', totalSrcQpPages)
            ).map((pageNum) => ({ pageNum }));

      const subPartRegionsForQ =
        !isMcqItem && q.subQuestion && qpBundle.pageLinesByPage
          ? detectSubPartBoundsInQuestion(qpBundle.pageLinesByPage, parsedRange, q.subQuestion)
          : [];

      const partSuffix = q.subQuestion ? ` [Topic part: (${q.subQuestion})]` : '';

      for (let idx = 0; idx < qpSlices.length; idx++) {
        const entry = qpSlices[idx];
        const placed = await qpPacker.append({
          srcDoc: qpBundle.doc,
          srcPageNum: entry.pageNum,
          slice: entry.slice,
          bannerText: `#${packetIdx} · ${q.subjectCode}/${q.component} ${q.session} ${q.year} · Q${qNumKey}${partSuffix} (${packetTitle})${idx > 0 ? ' cont.' : ''}`,
          bannerColor: rgb(0.26, 0.31, 0.78),
          srcPageTokens: isMcqItem ? qpBundle.pageTokensByPage?.[entry.pageNum] : undefined,
          srcSubParts: subPartRegionsForQ,
          detectMcq: isMcqItem,
        });
        placedQpRegions.push(placed);
      }
    }

    if (msBundle && msBundle.doc.getPageCount() > 0) {
      const totalSrcMsPages = msBundle.doc.getPageCount();
      const parsedMsRange = msBundle.ranges[qNumKey];
      const msSlices: Array<{ pageNum: number; slice?: QuestionPageSlice }> =
        parsedMsRange?.slices && parsedMsRange.slices.length > 0
          ? parsedMsRange.slices
              .filter((s) => s.pageNum >= 1 && s.pageNum <= totalSrcMsPages)
              .map((s) => ({ pageNum: s.pageNum, slice: s }))
          : (parsedMsRange
              ? expandRange(parsedMsRange.startPage, parsedMsRange.endPage, totalSrcMsPages)
              : getFallbackPageRange(q, paperQuestions, 'MS', totalSrcMsPages)
            ).map((pageNum) => ({ pageNum }));

      for (let idx = 0; idx < msSlices.length; idx++) {
        const entry = msSlices[idx];
        const qpRefPage = placedQpRegions[0]?.pageNum ?? 1;
        const placedMs = await msPacker.append({
          srcDoc: msBundle.doc,
          srcPageNum: entry.pageNum,
          slice: entry.slice,
          bannerText: `MARK SCHEME #${packetIdx} · ${q.subjectCode}/${q.component} ${q.session} ${q.year} · Answers Q${qNumKey} (QP p.${qpRefPage})${idx > 0 ? ' cont.' : ''}`,
          bannerColor: rgb(0.05, 0.48, 0.34),
          detectMcq: false,
        });
        placedMsRegions.push(placedMs);
      }
    }

    const extractedRows = msBundle?.msDetailsByQuestion?.[qNumKey];
    const mcqAns = isMcqItem ? (msBundle?.mcqAnswers?.[qNumKey] ?? null) : null;
    const summaryRows: MsSummaryRow[] | undefined =
      extractedRows && extractedRows.length > 0
        ? extractedRows
        : mcqAns
          ? [{ part: `Q${qNumKey}`, answer: `Correct Option: ${mcqAns}`, marks: '1' }]
          : undefined;

    draftItems.push({
      packetIndex: packetIdx,
      question: q,
      qNumKey,
      placedQpRegions,
      placedMsRegions,
      correctAnswer: mcqAns,
      msSummaryRows: summaryRows,
    });
  }

  await qpPacker.flush();
  await msPacker.flush();

  for (const draft of draftItems) {
    const qpStartPage =
      draft.placedQpRegions.length > 0
        ? Math.min(...draft.placedQpRegions.map((r) => r.pageNum))
        : 1;
    const qpEndPage =
      draft.placedQpRegions.length > 0
        ? Math.max(...draft.placedQpRegions.map((r) => r.pageNum))
        : qpStartPage;
    const msStartPage =
      draft.placedMsRegions.length > 0
        ? Math.min(...draft.placedMsRegions.map((r) => r.pageNum))
        : 1;
    const msEndPage =
      draft.placedMsRegions.length > 0
        ? Math.max(...draft.placedMsRegions.map((r) => r.pageNum))
        : msStartPage;

    questionStartPages[draft.question.questionId] = { qpStartPage, msStartPage };
    packetItems.push({
      packetIndex: draft.packetIndex,
      questionId: draft.question.questionId,
      paperId: draft.question.paperId,
      subjectCode: draft.question.subjectCode,
      year: draft.question.year,
      session: draft.question.session,
      component: draft.question.component,
      questionNumber: draft.qNumKey,
      subQuestion: draft.question.subQuestion || undefined,
      questionType: draft.question.questionType,
      qpStartPage,
      qpEndPage,
      msStartPage,
      msEndPage,
      qpPageRegions:
        draft.placedQpRegions.length > 0
          ? draft.placedQpRegions.map((r) => ({
              pageNum: r.pageNum,
              bottomY: r.bottomY,
              topY: r.topY,
              options: r.options,
              subPartRegions: r.subPartRegions,
            }))
          : undefined,
      msPageRegions:
        draft.placedMsRegions.length > 0
          ? draft.placedMsRegions.map((r) => ({
              pageNum: r.pageNum,
              bottomY: r.bottomY,
              topY: r.topY,
            }))
          : undefined,
      msSummaryRows: draft.msSummaryRows,
      correctAnswer: draft.correctAnswer,
    });
  }

  let qpUrl: string | null = null;
  let msUrl: string | null = null;

  if (combinedQp.getPageCount() > 0) {
    const qpBytes = await combinedQp.save();
    qpUrl = URL.createObjectURL(new Blob([new Uint8Array(qpBytes)], { type: 'application/pdf' }));
  }
  if (combinedMs.getPageCount() > 0) {
    const msBytes = await combinedMs.save();
    msUrl = URL.createObjectURL(new Blob([new Uint8Array(msBytes)], { type: 'application/pdf' }));
  }

  const safeSlug = fileSlug.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Topical_Packet';

  return {
    qpUrl,
    msUrl,
    qpFileName: `${safeSlug}_Topical_QP.pdf`,
    msFileName: `${safeSlug}_Topical_MS.pdf`,
    includedQuestionCount,
    skippedPendingCount,
    questionStartPages,
    packetItems,
    totalQpPages: combinedQp.getPageCount(),
    totalMsPages: combinedMs.getPageCount(),
  };
}
