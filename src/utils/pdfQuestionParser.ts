import type { McqOption, SubjectCode, SyllabusTopic } from '../types/vault.ts';

export interface PdfLineItem {
  str: string;
  x: number;
  y: number;
}

export interface PdfLine {
  y: number;
  items: PdfLineItem[];
  text: string;
  minX: number;
}

export interface SubPartPageRegion {
  pageNum: number;
  label: string;
  bottomY: number;
  topY: number;
}

export interface QuestionPageSlice {
  pageNum: number;
  bottomY: number;
  topY: number;
}

export interface QuestionPageSpan {
  startPage: number;
  endPage: number;
  slices?: QuestionPageSlice[];
}

export interface DetectedQpQuestion {
  qNum: number;
  pageNum: number;
  y: number;
}

export interface ExtractedQuestionSuggestion {
  questionNumber: string;
  subQuestion?: string;
  qpPageNumber: number;
  qpEndPageNumber: number;
  suggestedTopicId: string;
  topicIds: string[];
  subtopic?: string;
  marks: number | null;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW_NEEDS_REVIEW';
  confidenceScore: number;
  needsReview: boolean;
  snippetPreview?: string;
}

export function extractMarksFromSnippet(text: string): number | null {
  if (!text) return null;
  const totalMatch = text.match(/\[\s*Total\s*[:.]?\s*(\d{1,2})\s*\]/i);
  if (totalMatch) {
    const val = Number(totalMatch[1]);
    if (val >= 1 && val <= 40) return val;
  }
  const bracketMatches = Array.from(text.matchAll(/\[\s*(\d{1,2})\s*\]/g));
  if (bracketMatches.length > 0) {
    let sum = 0;
    for (const m of bracketMatches) {
      const n = Number(m[1]);
      if (n >= 1 && n <= 20) sum += n;
    }
    if (sum >= 1 && sum <= 50) return sum;
  }
  return null;
}

export function groupPdfItemsIntoLines(
  items: Array<{ str?: string; transform?: number[] }>
): PdfLine[] {
  const rawItems: PdfLineItem[] = [];
  for (const it of items) {
    if (!('str' in it) || typeof it.str !== 'string') continue;
    const trimmed = it.str.trim();
    if (!trimmed) continue;
    const tr = Array.isArray(it.transform) ? it.transform : [1, 0, 0, 1, 0, 0];
    rawItems.push({
      str: trimmed,
      x: Number(tr[4] ?? 0),
      y: Number(tr[5] ?? 0),
    });
  }

  rawItems.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: PdfLine[] = [];
  for (const item of rawItems) {
    const existing = lines.find((ln) => Math.abs(ln.y - item.y) <= 4.5);
    if (existing) {
      existing.items.push(item);
    } else {
      lines.push({
        y: item.y,
        items: [item],
        text: '',
        minX: item.x,
      });
    }
  }

  for (const ln of lines) {
    ln.items.sort((a, b) => a.x - b.x);
    ln.minX = ln.items[0]?.x ?? 0;
    ln.text = ln.items.map((it) => it.str).join(' ');
  }

  return lines;
}

export function detectSubPartBoundsInQuestion(
  pageLinesMap: Map<number, PdfLine[]> | Record<number, PdfLine[]>,
  span: QuestionPageSpan | undefined,
  subQuestionStr: string
): SubPartPageRegion[] {
  const cleanSub = String(subQuestionStr || '').trim().toLowerCase();
  if (!cleanSub || !span) return [];

  const targetLetters = new Set<string>();
  const parts = cleanSub.split(/[\s,;]+/).filter(Boolean);
  for (const p of parts) {
    const rangeMatch = p.match(/^([a-h])-([a-h])$/);
    if (rangeMatch) {
      const startCode = rangeMatch[1].charCodeAt(0);
      const endCode = rangeMatch[2].charCodeAt(0);
      for (let c = Math.min(startCode, endCode); c <= Math.max(startCode, endCode); c++) {
        targetLetters.add(String.fromCharCode(c));
      }
    } else {
      const single = p.match(/^\(?([a-h])\)?$/);
      if (single) targetLetters.add(single[1]);
    }
  }
  if (targetLetters.size === 0) return [];

  const getLines = (pNum: number): PdfLine[] =>
    pageLinesMap instanceof Map ? pageLinesMap.get(pNum) || [] : pageLinesMap[pNum] || [];

  const slices: QuestionPageSlice[] =
    span.slices && span.slices.length > 0
      ? span.slices
      : Array.from(
          { length: Math.max(1, span.endPage - span.startPage + 1) },
          (_, i) => ({ pageNum: span.startPage + i, bottomY: 46, topY: 786 })
        );

  interface PartMarker {
    label: string;
    pageNum: number;
    y: number;
  }

  const markers: PartMarker[] = [];
  const seenLabels = new Set<string>();

  for (const sl of slices) {
    const lines = getLines(sl.pageNum).filter(
      (ln) => ln.y >= sl.bottomY - 6 && ln.y <= sl.topY + 6 && ln.y >= 46 && ln.y <= 786
    );
    for (const ln of lines) {
      const first = ln.items[0];
      if (!first || first.x > 128) continue;
      const m = first.str.match(/^\(([a-h])\)(?:\s|$)/);
      if (m) {
        const lbl = m[1].toLowerCase();
        if (!seenLabels.has(lbl)) {
          seenLabels.add(lbl);
          markers.push({ label: lbl, pageNum: sl.pageNum, y: ln.y });
        }
      }
    }
  }

  if (markers.length === 0) return [];

  const regions: SubPartPageRegion[] = [];
  for (let i = 0; i < markers.length; i++) {
    const curr = markers[i];
    if (!targetLetters.has(curr.label)) continue;
    const next = markers[i + 1];

    for (const sl of slices) {
      if (sl.pageNum < curr.pageNum) continue;
      if (next && sl.pageNum > next.pageNum) continue;

      const lines = getLines(sl.pageNum).filter(
        (ln) => ln.y >= sl.bottomY - 6 && ln.y <= sl.topY + 6 && ln.y >= 46 && ln.y <= 786
      );

      const bandTop =
        sl.pageNum === curr.pageNum
          ? Math.min(sl.topY, curr.y + 14)
          : sl.topY;

      let bandBottom: number;
      if (next && next.pageNum === sl.pageNum) {
        const linesInBand = lines.filter((ln) => ln.y <= bandTop && ln.y > next.y + 8);
        const lowestY =
          linesInBand.length > 0 ? Math.min(...linesInBand.map((l) => l.y)) : next.y + 10;
        bandBottom = Math.max(next.y + 8, Math.min(bandTop - 20, lowestY - 12));
      } else {
        const linesInBand = lines.filter((ln) => ln.y <= bandTop);
        const lowestY =
          linesInBand.length > 0 ? Math.min(...linesInBand.map((l) => l.y)) : sl.bottomY;
        bandBottom = Math.max(sl.bottomY, Math.min(bandTop - 20, lowestY - 12));
      }

      if (bandTop > bandBottom + 10) {
        regions.push({
          pageNum: sl.pageNum,
          label: curr.label,
          bottomY: Math.floor(bandBottom),
          topY: Math.ceil(bandTop),
        });
      }
    }
  }

  return regions;
}

export function detectQpQuestionsFromPages(
  pageLinesMap: Map<number, PdfLine[]>,
  totalPages: number
): {
  detected: DetectedQpQuestion[];
  lastContentPage: number;
  ranges: Record<string, QuestionPageSpan>;
} {
  const detected: DetectedQpQuestion[] = [];
  const seenNums = new Set<number>();
  const skippedPages = new Set<number>();
  let lastContentPage = totalPages;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const lines = pageLinesMap.get(pageNum) || [];
    const fullPageText = lines.map((l) => l.text).join(' ').toUpperCase();

    if (pageNum === 1) {
      skippedPages.add(pageNum);
      continue;
    }
    const isSparseNonQuestionPage =
      lines.length <= 15 &&
      !fullPageText.includes('RELEVANT TO') &&
      !/\b(WHICH|CALCULATE|EXPLAIN|STATE|DEFINE|COMPLETE|SHOW THAT)\b/.test(fullPageText);
    if (
      (fullPageText.includes('BLANK PAGE') && lines.length <= 12) ||
      (fullPageText.includes('ADDITIONAL PAGE') && lines.length <= 12) ||
      (isSparseNonQuestionPage &&
        (fullPageText.includes('LIST OF FORMULAE') ||
          fullPageText.includes('DATA BOOKLET') ||
          fullPageText.includes('PERIODIC TABLE OF ELEMENTS')))
    ) {
      skippedPages.add(pageNum);
      if (detected.length > 0 && pageNum <= lastContentPage) {
        lastContentPage = Math.min(lastContentPage, pageNum - 1);
      }
      continue;
    }

    lastContentPage = pageNum;

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (line.y > 786 || line.y < 40) continue;

      const firstItem = line.items[0];
      if (!firstItem) continue;
      if (firstItem.x > 105) continue;

      const standaloneMatch = firstItem.str.match(/^(\d{1,2})\.?$/);
      const inlineMatch = !standaloneMatch
        ? firstItem.str.match(/^(\d{1,2})\.?\s+([A-Za-z0-9([{"'].*)$/)
        : null;
      const matchNumStr = standaloneMatch?.[1] || inlineMatch?.[1];
      if (!matchNumStr) continue;

      const qNum = Number(matchNumStr);
      if (qNum < 1 || qNum > 40 || seenNums.has(qNum)) continue;

      const lastQ = detected.length > 0 ? detected[detected.length - 1].qNum : 0;
      const isValidNext =
        lastQ === 0 ? qNum >= 1 && qNum <= 5 : qNum > lastQ && qNum <= lastQ + 8;
      if (!isValidNext) continue;

      const sameLineRest = [
        inlineMatch?.[2] || '',
        ...line.items.slice(1).map((it) => it.str),
      ]
        .join(' ')
        .trim();
      const nextLineText = lines[li + 1]?.text.trim() || '';
      const next2LineText = lines[li + 2]?.text.trim() || '';
      const lookaheadText = lines
        .slice(li + 1, li + 5)
        .map((l) => l.text.trim())
        .join(' ');

      if (sameLineRest && /^\d+(?:\.\d+)?$/.test(sameLineRest)) continue;

      const hasBody =
        sameLineRest.length >= 2 || nextLineText.length >= 3 || next2LineText.length >= 4;
      const hasWords = /[a-zA-Z]{2,}/.test(`${sameLineRest} ${lookaheadText}`);
      if (!hasBody || !hasWords) continue;

      seenNums.add(qNum);
      detected.push({ qNum, pageNum, y: line.y });
    }
  }

  const ranges: Record<string, QuestionPageSpan> = {};
  for (let i = 0; i < detected.length; i++) {
    const curr = detected[i];
    const prev = i > 0 ? detected[i - 1] : null;
    const next = detected[i + 1];
    let endPage = Math.max(curr.pageNum, lastContentPage);
    if (next) {
      if (next.pageNum === curr.pageNum) {
        endPage = curr.pageNum;
      } else {
        const nextPageLines = pageLinesMap.get(next.pageNum) || [];
        const hasBodyAboveNext = nextPageLines.some(
          (ln) => ln.y <= 784 && ln.y > next.y + 16
        );
        endPage =
          hasBodyAboveNext || next.y < 660
            ? next.pageNum
            : Math.max(curr.pageNum, next.pageNum - 1);
      }
    }

    const slices: QuestionPageSlice[] = [];
    for (let p = curr.pageNum; p <= endPage; p++) {
      if (skippedPages.has(p)) continue;
      const pageLines = pageLinesMap.get(p) || [];
      const bodyLines = pageLines.filter((ln) => ln.y >= 46 && ln.y <= 786);
      if (p > curr.pageNum && bodyLines.length === 0) continue;

      let topY: number;
      if (p === curr.pageNum) {
        const desiredTop = Math.min(790, curr.y + 14);
        if (prev && prev.pageNum === p) {
          const prevLinesAbove = bodyLines.filter(
            (ln) => ln.y > curr.y + 6 && ln.y <= prev.y + 4
          );
          if (prevLinesAbove.length > 0) {
            const lowestPrevY = Math.min(...prevLinesAbove.map((ln) => ln.y));
            topY = Math.max(curr.y + 11, Math.min(lowestPrevY - 4, desiredTop));
          } else {
            topY = Math.max(curr.y + 11, Math.min(prev.y - 12, desiredTop));
          }
        } else {
          topY = desiredTop;
        }
      } else {
        const highestBodyY =
          bodyLines.length > 0 ? Math.max(...bodyLines.map((ln) => ln.y)) : 765;
        topY = Math.min(792, highestBodyY + 14);
      }

      const currLinesInSlice = bodyLines.filter(
        (ln) => ln.y <= topY && (!next || next.pageNum !== p || ln.y > next.y + 8)
      );
      const lowestCurrY =
        currLinesInSlice.length > 0 ? Math.min(...currLinesInSlice.map((ln) => ln.y)) : 52;
      const optionLetterSet = new Set<string>();
      for (const ln of currLinesInSlice) {
        for (const it of ln.items) {
          const trimmed = it.str.trim();
          const m = trimmed.match(/^([A-D])(?:\.)?(?:\s{2,}.*)?$/);
          if (m && it.x < 460) optionLetterSet.add(m[1]);
        }
      }
      const hasMcqOptionsInSlice =
        optionLetterSet.has('A') &&
        optionLetterSet.has('B') &&
        optionLetterSet.has('C') &&
        optionLetterSet.has('D');

      // Diagram-safe vertical bounds: preserve vector diagrams, graphs, tables, and
      // figure captions that appear below the last text line of a question before the
      // next question starts (or before the page footer).
      let bottomY: number;
      if (next && next.pageNum === p) {
        const nextBoundary = Math.max(42, next.y + 12);
        const textAnchored = hasMcqOptionsInSlice
          ? Math.min(lowestCurrY - 12, nextBoundary)
          : nextBoundary;
        bottomY = Math.max(nextBoundary, Math.min(topY - 24, textAnchored));
      } else {
        const footerBoundary = 42;
        const textAnchored = hasMcqOptionsInSlice
          ? Math.min(lowestCurrY - 14, Math.max(footerBoundary, lowestCurrY - 120))
          : footerBoundary;
        bottomY = Math.max(footerBoundary, Math.min(topY - 24, textAnchored));
      }

      const safeBottom = Math.max(20, Math.floor(bottomY));
      const safeTop = Math.max(safeBottom + 24, Math.ceil(topY));
      slices.push({ pageNum: p, bottomY: safeBottom, topY: safeTop });
    }

    const effectiveEnd =
      slices.length > 0 ? slices[slices.length - 1].pageNum : Math.max(curr.pageNum, endPage);

    ranges[String(curr.qNum)] = {
      startPage: curr.pageNum,
      endPage: effectiveEnd,
      slices,
    };
  }

  return { detected, lastContentPage, ranges };
}

export function extractMarkSchemeRangesFromPageLines(
  pageLinesMap: Map<number, PdfLine[]>,
  totalPages: number
): Record<string, QuestionPageSpan> {
  const perQuestionPages = new Map<number, { minPage: number; maxPage: number }>();
  const perQuestionPageY = new Map<number, Map<number, { minY: number; maxY: number }>>();
  const pageQuestionStarts = new Map<number, Array<{ qNum: number; y: number }>>();
  const pageBodyBounds = new Map<number, { minY: number; maxY: number }>();
  let inQuestionTable = false;
  let highestQuestionSeen = 0;
  let detectedAnswerColX: number | null = null;

  const recordQPagePos = (qNum: number, pageNum: number, y: number) => {
    const existing = perQuestionPages.get(qNum);
    if (!existing) {
      perQuestionPages.set(qNum, { minPage: pageNum, maxPage: pageNum });
    } else {
      existing.minPage = Math.min(existing.minPage, pageNum);
      existing.maxPage = Math.max(existing.maxPage, pageNum);
    }

    let qPageMap = perQuestionPageY.get(qNum);
    if (!qPageMap) {
      qPageMap = new Map();
      perQuestionPageY.set(qNum, qPageMap);
    }
    const prevBounds = qPageMap.get(pageNum);
    if (!prevBounds) {
      qPageMap.set(pageNum, { minY: y, maxY: y });
    } else {
      prevBounds.minY = Math.min(prevBounds.minY, y);
      prevBounds.maxY = Math.max(prevBounds.maxY, y);
    }

    const starts = pageQuestionStarts.get(pageNum) || [];
    starts.push({ qNum, y });
    pageQuestionStarts.set(pageNum, starts);
  };

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const lines = pageLinesMap.get(pageNum) || [];
    const pageTextUpper = lines.map((l) => l.text).join(' ').toUpperCase();
    if (pageTextUpper.includes('GENERIC MARKING PRINCIPLE') && !pageTextUpper.includes('ANSWER')) {
      continue;
    }

    if (
      /\bQUESTION\b/i.test(pageTextUpper) &&
      (/\bANSWER\b/i.test(pageTextUpper) || /\bMARKS\b/i.test(pageTextUpper))
    ) {
      inQuestionTable = true;
      for (const ln of lines) {
        if (/\bQUESTION\b/i.test(ln.text) && /\bANSWER\b/i.test(ln.text)) {
          const ansItem = ln.items.find((it) => /^ANSWER\b/i.test(it.str.trim()));
          if (ansItem && ansItem.x > 100 && ansItem.x < 350) {
            detectedAnswerColX = ansItem.x;
          }
          break;
        }
      }
    }

    if (!inQuestionTable && pageNum >= 2 && pageTextUpper.includes('QUESTION') && pageTextUpper.includes('KEY')) {
      inQuestionTable = true;
    }

    const questionColMaxX = detectedAnswerColX ? Math.min(118, Math.max(96, detectedAnswerColX - 8)) : 114;

    if (!inQuestionTable && pageNum <= 2) {
      const hasQ1 = lines.some(
        (ln) =>
          ln.y <= 760 &&
          ln.y >= 55 &&
          ln.minX < questionColMaxX &&
          /^1(?:\s*\([a-z0-9]+\))*$/i.test(ln.items[0]?.str || '')
      );
      if (!hasQ1) continue;
      inQuestionTable = true;
    }

    const bodyLines = lines.filter((ln) => ln.y <= 768 && ln.y >= 46);
    if (bodyLines.length > 0) {
      pageBodyBounds.set(pageNum, {
        minY: Math.min(...bodyLines.map((l) => l.y)),
        maxY: Math.max(...bodyLines.map((l) => l.y)),
      });
    }

    for (const line of lines) {
      if (line.y > 765 || line.y < 48) continue;

      const firstItem = line.items[0];
      if (!firstItem || firstItem.x > questionColMaxX) continue;

      const leftColText = line.items
        .filter((it) => it.x < questionColMaxX)
        .map((it) => it.str)
        .join('')
        .replace(/\s+/g, '');
      const cellMatch = leftColText.match(/^(\d{1,2})(?:\([a-z0-9]+\))*$/i);
      if (!cellMatch) continue;

      const qNum = Number(cellMatch[1]);
      if (qNum < 1 || qNum > 40) continue;

      if (highestQuestionSeen === 0) {
        if (qNum > 3) continue;
      } else {
        if (qNum < highestQuestionSeen || qNum > highestQuestionSeen + 3) continue;
      }

      const hasRightColumns = line.items.some((it) => it.x >= questionColMaxX);
      const isPureSubPart = /\([a-z0-9]+\)/i.test(leftColText);
      if (!hasRightColumns && !isPureSubPart) continue;

      if (qNum > highestQuestionSeen) {
        highestQuestionSeen = qNum;
      }

      recordQPagePos(qNum, pageNum, line.y);
    }

    if (pageTextUpper.includes('QUESTION') && pageTextUpper.includes('ANSWER')) {
      for (const line of lines) {
        if (line.y > 765 || line.y < 48) continue;
        for (let idx = 0; idx < line.items.length - 1; idx++) {
          const cell = line.items[idx];
          const nextCell = line.items[idx + 1];
          const numMatch = cell.str.match(/^(\d{1,2})$/);
          if (!numMatch) continue;
          if (!/^[A-D]$/.test(nextCell.str)) continue;
          const qNum = Number(numMatch[1]);
          if (qNum < 1 || qNum > 40) continue;
          recordQPagePos(qNum, pageNum, line.y);
        }
      }
    }
  }

  const sortedNums = Array.from(perQuestionPages.keys()).sort((a, b) => a - b);
  const ranges: Record<string, QuestionPageSpan> = {};

  for (let i = 0; i < sortedNums.length; i++) {
    const qNum = sortedNums[i];
    const span = perQuestionPages.get(qNum)!;
    const nextQ = sortedNums[i + 1];
    let endPage = span.maxPage;
    if (nextQ !== undefined) {
      const nextSpan = perQuestionPages.get(nextQ)!;
      if (nextSpan.minPage > span.maxPage + 1) {
        endPage = nextSpan.minPage - 1;
      }
    }

    const slices: QuestionPageSlice[] = [];
    const qPageMap = perQuestionPageY.get(qNum);
    for (let p = span.minPage; p <= Math.max(span.minPage, endPage); p++) {
      const startsOnPage = pageQuestionStarts.get(p) || [];
      let isMultiColPage = false;
      for (let a = 0; a < startsOnPage.length; a++) {
        for (let b = a + 1; b < startsOnPage.length; b++) {
          if (
            startsOnPage[a].qNum !== startsOnPage[b].qNum &&
            Math.abs(startsOnPage[a].y - startsOnPage[b].y) < 16
          ) {
            isMultiColPage = true;
            break;
          }
        }
        if (isMultiColPage) break;
      }
      if (isMultiColPage) continue;

      const qPosOnPage = qPageMap?.get(p);
      const bodyBounds = pageBodyBounds.get(p);
      const topY =
        p === span.minPage && qPosOnPage
          ? Math.min(782, qPosOnPage.maxY + 18)
          : bodyBounds
          ? Math.min(785, bodyBounds.maxY + 16)
          : 775;

      const lowerOtherStarts = startsOnPage
        .filter((s) => s.qNum !== qNum && s.qNum > qNum && s.y < topY - 8)
        .sort((a, b) => b.y - a.y);
      const nextRowStart = lowerOtherStarts[0];

      const bottomY = nextRowStart
        ? Math.min(topY - 20, nextRowStart.y + 14)
        : Math.max(42, Math.min(topY - 20, (bodyBounds?.minY ?? 52) - 36));

      const safeBottom = Math.max(20, Math.floor(bottomY));
      const safeTop = Math.max(safeBottom + 20, Math.ceil(topY));
      slices.push({ pageNum: p, bottomY: safeBottom, topY: safeTop });
    }

    ranges[String(qNum)] = {
      startPage: span.minPage,
      endPage: Math.max(span.minPage, endPage),
      slices: slices.length > 0 ? slices : undefined,
    };
  }

  return ranges;
}

export function extractMcqAnswerKeyFromPageLines(
  pageLinesMap: Map<number, PdfLine[]>,
  maxPages: number
): Record<string, McqOption> {
  const answers: Record<string, McqOption> = {};
  for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
    const lines = pageLinesMap.get(pageNum) || [];
    const pageUpper = lines.map((l) => l.text).join(' ').toUpperCase();

    const pagePairCount = lines.filter((line) =>
      line.items.some((cell, idx) => {
        const next = line.items[idx + 1];
        return (
          next &&
          /^\d{1,2}\.?$/.test(cell.str) &&
          /^[A-D]$/.test(next.str) &&
          next.x - cell.x > 5 &&
          next.x - cell.x < 340
        );
      })
    ).length;

    if (
      pageNum === 1 &&
      !(pageUpper.includes('QUESTION') && (pageUpper.includes('ANSWER') || pageUpper.includes('KEY'))) &&
      pagePairCount < 3
    ) {
      continue;
    }

    for (const line of lines) {
      if (line.y > 775 || line.y < 42) continue;

      for (let idx = 0; idx < line.items.length - 1; idx++) {
        const cell = line.items[idx];
        const nextCell = line.items[idx + 1];
        const qMatch = cell.str.match(/^(\d{1,2})\.?$/);
        const ansMatch = nextCell.str.match(/^([A-D])$/);
        if (qMatch && ansMatch && nextCell.x - cell.x > 5 && nextCell.x - cell.x < 340) {
          const qNum = Number(qMatch[1]);
          if (qNum >= 1 && qNum <= 40) {
            answers[String(qNum)] = ansMatch[1] as McqOption;
          }
        }
      }

      for (const item of line.items) {
        const combo = item.str.match(/^(\d{1,2})\s+([A-D])(?:\s+\d+)?$/);
        if (combo) {
          const qNum = Number(combo[1]);
          if (qNum >= 1 && qNum <= 40) {
            answers[String(qNum)] = combo[2] as McqOption;
          }
        }
      }
    }
  }
  return answers;
}

export const TOPIC_KEYWORD_PROFILES: Record<string, string[]> = {
  // 9700 BIOLOGY
  '9700-1': [
    'microscope', 'microscopy', 'magnification', 'resolution', 'eyepiece graticule',
    'stage micrometer', 'electron micrograph', 'organelle', 'golgi', 'endoplasmic reticulum',
    'lysosome', 'mitochondria', 'mitochondrion', 'chloroplast', 'centriole', 'plasmodesmata',
    'microvilli', 'prokaryote', 'prokaryotic', 'eukaryote', 'eukaryotic', 'virus', 'viruses',
    'capsid', 'peptidoglycan', 'tonoplast', 'nucleolus', 'nuclear envelope', '70s', '80s',
  ],
  '9700-2': [
    'biological molecule', 'benedict', 'biuret', 'emulsion test', 'iodine',
    'reducing sugar', 'non-reducing sugar', 'monosaccharide', 'disaccharide', 'polysaccharide',
    'glycosidic', 'alpha-glucose', 'beta-glucose', 'amylose', 'amylopectin', 'starch',
    'glycogen', 'cellulose', 'triglyceride', 'ester bond', 'fatty acid', 'amino acid',
    'peptide bond', 'polypeptide', 'primary structure', 'secondary structure',
    'tertiary structure', 'quaternary structure', 'disulfide', 'hydrogen bond',
    'collagen', 'globular protein', 'fibrous protein', 'hydrolysis', 'condensation',
    'latent heat', 'specific heat capacity', 'sucrose', 'maltose',
  ],
  '9700-3': [
    'enzyme', 'enzymes', 'active site', 'substrate', 'enzyme-substrate',
    'catalyse', 'catalyses', 'catalysed', 'catalyze', 'catalyst', 'activation energy',
    'lock and key', 'induced fit', 'inhibitor', 'inhibition', 'competitive inhibitor',
    'non-competitive', 'vmax', 'km', 'michaelis', 'affinity', 'immobilised', 'immobilized',
    'alginate', 'denature', 'denatured', 'denaturation', 'optimum temperature', 'optimum ph',
    'catalase', 'amylase', 'protease', 'lipase', 'trypsin', 'pepsin', 'sucrase', 'lactase',
    'urease', 'pectinase', 'initial rate', 'rate of reaction',
  ],
  '9700-4': [
    'cell surface membrane', 'plasma membrane', 'fluid mosaic', 'phospholipid bilayer',
    'phospholipid', 'cholesterol', 'glycolipid', 'glycoprotein', 'channel protein',
    'carrier protein', 'aquaporin', 'facilitated diffusion', 'simple diffusion',
    'osmosis', 'water potential', 'plasmolysis', 'plasmolysed', 'turgid', 'flaccid',
    'crenated', 'haemolysis', 'active transport', 'endocytosis', 'exocytosis',
    'pinocytosis', 'visking tubing', 'dialysis tubing', 'cell signalling',
  ],
  '9700-5': [
    'mitosis', 'mitotic', 'cell cycle', 'interphase', 'prophase', 'metaphase', 'anaphase',
    'telophase', 'cytokinesis', 'chromosome', 'chromatid', 'sister chromatid', 'centromere',
    'centrosome', 'spindle fibre', 'spindle', 'telomere', 'telomerase', 'stem cell',
    'cancer', 'tumour', 'tumor', 'mutagen', 'carcinogen', 'haploid', 'diploid', 'root tip',
  ],
  '9700-6': [
    'nucleic acid', 'dna', 'rna', 'mrna', 'trna', 'rrna', 'nucleotide', 'polynucleotide',
    'phosphodiester', 'purine', 'pyrimidine', 'adenine', 'guanine', 'cytosine', 'thymine',
    'uracil', 'complementary base', 'base pairing', 'semi-conservative', 'dna polymerase',
    'helicase', 'ligase', 'transcription', 'translation', 'rna polymerase', 'codon',
    'anticodon', 'triplet', 'intron', 'exon', 'gene mutation', 'frameshift',
  ],
  '9700-7': [
    'xylem', 'phloem', 'sieve tube', 'companion cell', 'vessel element', 'lignin',
    'transpiration', 'potometer', 'stomata', 'stoma', 'guard cell', 'xerophyte',
    'xerophytic', 'translocation', 'mass flow', 'hydrostatic pressure', 'assimilate',
    'apoplast', 'symplast', 'casparian strip', 'endodermis', 'root hair',
    'cohesion-tension', 'proton pump', 'cotransporter', 'vascular bundle', 'dicotyledonous',
  ],
  '9700-8': [
    'circulatory', 'mammalian', 'heart', 'atrium', 'atria', 'ventricle', 'aorta',
    'vena cava', 'pulmonary artery', 'pulmonary vein', 'artery', 'arteriole', 'vein',
    'venule', 'capillary', 'semilunar', 'atrioventricular', 'cardiac cycle', 'systole',
    'diastole', 'sinoatrial', 'purkyne', 'ecg', 'oxyhaemoglobin', 'bohr', 'haemoglobin',
    'carbonic anhydrase', 'chloride shift', 'tissue fluid', 'lymph', 'dissociation curve',
  ],
  '9700-9': [
    'gas exchange', 'alveolus', 'alveoli', 'alveolar', 'trachea', 'bronchus', 'bronchi',
    'bronchiole', 'goblet cell', 'ciliated', 'cartilage', 'smooth muscle', 'elastic fibre',
    'elastin', 'mucus', 'surfactant', 'squamous epithelium', 'spirometer', 'tidal volume',
    'vital capacity', 'emphysema', 'chronic bronchitis',
  ],
  '9700-10': [
    'infectious', 'pathogen', 'cholera', 'vibrio', 'malaria', 'plasmodium', 'anopheles',
    'tuberculosis', 'mycobacterium', 'hiv', 'aids', 'measles', 'morbillivirus',
    'antibiotic', 'penicillin', 'antibiotic resistance', 'mrsa', 'transmission',
  ],
  '9700-11': [
    'immunity', 'immune', 'phagocyte', 'neutrophil', 'macrophage', 'phagosome',
    'antigen', 'antibody', 'antibodies', 'immunoglobulin', 'b-lymphocyte', 't-lymphocyte',
    't-helper', 't-killer', 'plasma cell', 'memory cell', 'clonal selection',
    'active immunity', 'passive immunity', 'vaccination', 'vaccine', 'monoclonal',
    'hybridoma', 'myeloma', 'autoimmune',
  ],
  '9700-12': ['respiration', 'glycolysis', 'krebs', 'oxidative phosphorylation', 'atp synthase', 'chemiosmosis', 'nad', 'fad', 'pyruvate', 'anaerobic', 'lactate', 'respirometer', 'respiratory quotient'],
  '9700-13': ['photosynthesis', 'calvin cycle', 'light-dependent', 'thylakoid', 'stroma', 'rubisco', 'rubp', 'gp', 'tp', 'photolysis', 'photosystem', 'chlorophyll', 'absorption spectrum', 'action spectrum', 'c4 plant', 'limiting factor'],
  '9700-14': ['homeostasis', 'negative feedback', 'kidney', 'nephron', 'glomerulus', 'bowman', 'ultrafiltration', 'selective reabsorption', 'loop of henle', 'collecting duct', 'adh', 'osmoregulation', 'insulin', 'glucagon', 'islets of langerhans', 'biosensor', 'dipstick'],
  '9700-15': ['coordination', 'neurone', 'axon', 'synapse', 'synaptic', 'action potential', 'resting potential', 'depolarisation', 'repolarisation', 'myelin', 'saltatory', 'cholinergic', 'acetylcholine', 'sarcomere', 'actin', 'myosin', 'tropomyosin', 'troponin', 'auxin', 'gibberellin', 'abscisic acid'],
  '9700-16': ['inheritance', 'meiosis', 'crossing over', 'chiasmata', 'independent assortment', 'allele', 'alleles', 'genotype', 'phenotype', 'dominant', 'recessive', 'codominance', 'sex-linked', 'epistasis', 'chi-squared', 'linkage', 'autosomal', 'transcription factor', 'lac operon', 'cystic fibrosis', 'cftr', 'dihybrid', 'monohybrid', 'punnett'],
  '9700-17': ['selection', 'evolution', 'natural selection', 'stabilising', 'directional', 'disruptive', 'hardy-weinberg', 'genetic drift', 'founder effect', 'bottleneck', 'speciation', 'allopatric', 'sympatric', 'artificial selection'],
  '9700-18': ['biodiversity', 'classification', 'domain', 'kingdom', 'taxonomy', 'species', 'simpson', 'transect', 'quadrat', 'mark-release-recapture', 'conservation', 'endangered', 'iucn', 'cites', 'seed bank', 'botanic garden'],
  '9700-19': ['genetic technology', 'recombinant', 'restriction endonuclease', 'plasmid', 'pcr', 'polymerase chain reaction', 'gel electrophoresis', 'microarray', 'gene therapy', 'crispr', 'bioinformatics', 'insulin', 'golden rice', 'gm crop'],

  // 9701 CHEMISTRY
  '9701-1': ['atomic structure', 'ionisation energy', 'ionization energy', 'orbital', 'sub-shell', 'electronic configuration', 'isotope', 'proton', 'neutron', 'electron'],
  '9701-2': ['stoichiometry', 'mole', 'moles', 'avogadro', 'empirical formula', 'molecular formula', 'relative atomic mass', 'relative molecular mass', 'titration', 'percentage yield'],
  '9701-3': ['ionic bond', 'covalent', 'metallic bond', 'dative', 'co-ordinate', 'electronegativity', 'dipole', 'van der waals', 'id-id', 'pd-pd', 'hydrogen bonding', 'bond angle', 'vsepr', 'sigma', 'pi bond', 'hybridisation'],
  '9701-4': ['ideal gas', 'pv = nrt', 'pv=nrt', 'lattice', 'giant molecular', 'giant ionic', 'simple molecular', 'macromolecular', 'states of matter', 'vaporisation'],
  '9701-5': ['enthalpy change', 'hess', 'calorimetry', 'exothermic', 'endothermic', 'bond energy', 'enthalpy of combustion', 'enthalpy of formation', 'enthalpy of neutralisation'],
  '9701-6': ['oxidation', 'reduction', 'redox', 'oxidising agent', 'reducing agent', 'oxidation number', 'disproportionation'],
  '9701-7': ['equilibrium', 'equilibria', 'le chatelier', 'kc', 'kp', 'haber', 'contact process', 'bronsted-lowry', 'conjugate acid', 'conjugate base', 'ph'],
  '9701-8': ['rate of reaction', 'boltzmann', 'activation energy', 'catalyst', 'homogeneous', 'heterogeneous', 'collision theory', 'reaction kinetics'],
  '9701-9': ['periodicity', 'period 3', 'sodium', 'magnesium', 'aluminium', 'silicon', 'phosphorus', 'sulfur', 'oxide', 'chloride', 'melting point'],
  '9701-10': ['group 2', 'calcium', 'barium', 'strontium', 'magnesium', 'alkaline earth', 'carbonate', 'hydroxide', 'nitrate', 'sulfate'],
  '9701-11': ['group 17', 'halogen', 'halide', 'chlorine', 'bromine', 'iodine', 'silver nitrate', 'ammonia', 'bleach', 'disproportionation'],
  '9701-12': ['nitrogen', 'ammonia', 'ammonium', 'nitric', 'eutrophication', 'sulfur dioxide', 'acid rain', 'catalytic converter', 'pan'],
  '9701-13': ['homologous', 'functional group', 'isomer', 'isomerism', 'stereoisomer', 'optical', 'chiral', 'cis-trans', 'geometrical', 'structural isomer', 'free radical', 'electrophile', 'nucleophile'],
  '9701-14': ['alkane', 'alkene', 'cracking', 'addition', 'electrophilic addition', 'markovnikov', 'carbocation', 'bromine water', 'combustion'],
  '9701-15': ['halogenoalkane', 'haloalkane', 'nucleophilic substitution', 'sn1', 'sn2', 'elimination', 'cfc', 'chlorofluorocarbon'],
  '9701-16': ['alcohol', 'hydroxy', 'primary alcohol', 'secondary alcohol', 'tertiary alcohol', 'dichromate', 'manganate', 'dehydration', 'esterification', 'tri-iodomethane', 'iodoform'],
  '9701-17': ['aldehyde', 'ketone', 'carbonyl', '2,4-dnph', 'tollens', 'fehling', 'nucleophilic addition', 'nabh4', 'lialh4', 'hcn', 'hydroxynitrile'],
  '9701-18': ['carboxylic acid', 'ester', 'hydrolysis', 'acyl', 'ethanoic', 'sodium carbonate'],
  '9701-19': ['nitrile', 'amine', 'hydroxynitrile', 'cyanide'],
  '9701-20': ['polymer', 'polymerisation', 'addition polymer', 'poly(ethene)', 'poly(chloroethene)', 'pvc', 'monomer', 'repeat unit'],
  '9701-21': ['synthesis', 'reagent', 'synthetic route', 'multi-step'],
  '9701-22': ['infrared', 'ir spectrum', 'mass spectrum', 'molecular ion', 'm+1', 'fragment', 'wavenumber', 'trough', 'absorption'],
  '9701-23': ['born-haber', 'lattice energy', 'entropy', 'gibbs', 'feasibility', 'enthalpy of atomisation', 'electron affinity', 'hydration', 'solution'],
  '9701-24': ['electrode potential', 'standard hydrogen electrode', 'nernst', 'electrolysis', 'faraday', 'cell potential', 'e°'],
  '9701-25': ['buffer', 'ksp', 'solubility product', 'ka', 'pka', 'partition coefficient', 'titration curve', 'indicator', 'common ion'],
  '9701-26': ['rate equation', 'order of reaction', 'half-life', 'rate constant', 'rate-determining step', 'arrhenius'],
  '9701-27': ['thermal stability', 'polarising power', 'carbonate', 'nitrate', 'solubility', 'group 2'],
  '9701-28': ['transition element', 'transition metal', 'ligand', 'complex', 'octahedral', 'tetrahedral', 'square planar', 'bidentate', 'polydentate', 'd-orbital', 'ligand exchange', 'stability constant', 'colour', 'catalyst'],
  '9701-29': ['arene', 'benzene', 'phenol', 'acyl chloride', 'electrophilic substitution', 'friedel-crafts', 'nitration', 'bromination', 'delocalised'],
  '9701-30': ['amino acid', 'zwitterion', 'isoelectric', 'peptide', 'protein', 'dna', 'electrophoresis'],
  '9701-31': ['condensation polymer', 'polyamide', 'polyester', 'nylon', 'terylene', 'kevlar', 'biodegradable', 'hydrolysis'],
  '9701-32': ['multi-step', 'synthetic route', 'organic synthesis'],
  '9701-33': ['nmr', 'proton nmr', '13c nmr', 'chemical shift', 'splitting', 'tms', 'chromatography', 'rf value', 'retention time', 'glc', 'tlc'],

  // 9702 PHYSICS
  '9702-1': ['unit', 'si unit', 'base unit', 'homogeneity', 'scalar', 'vector', 'uncertainty', 'precision', 'accuracy', 'systematic error', 'random error', 'vernier', 'micrometer'],
  '9702-2': ['kinematics', 'displacement', 'velocity', 'acceleration', 'projectile', 'free fall', 'velocity-time', 'displacement-time', 'uniformly accelerated'],
  '9702-3': ['newton', 'momentum', 'impulse', 'conservation of momentum', 'elastic collision', 'inelastic', 'terminal velocity', 'drag', 'air resistance', 'resultant force'],
  '9702-4': ['moment', 'torque', 'couple', 'centre of gravity', 'equilibrium', 'density', 'pressure', 'upthrust', 'archimedes', 'hydrostatic'],
  '9702-5': ['work done', 'kinetic energy', 'potential energy', 'efficiency', 'power', 'conservation of energy'],
  '9702-6': ['hooke', 'spring constant', 'elastic', 'plastic', 'strain', 'stress', 'young modulus', 'tensile', 'elastic potential energy', 'ductile', 'brittle'],
  '9702-7': ['transverse', 'longitudinal', 'wavelength', 'frequency', 'amplitude', 'wave speed', 'intensity', 'doppler', 'electromagnetic spectrum', 'polarisation', 'polarised'],
  '9702-8': ['superposition', 'stationary wave', 'standing wave', 'node', 'antinode', 'diffraction', 'grating', 'interference', 'two-source', 'double slit', 'phase difference', 'path difference', 'coherent'],
  '9702-9': ['electric current', 'charge', 'coulomb', 'potential difference', 'ohm', 'resistance', 'resistivity', 'i-v characteristic', 'filament', 'thermistor', 'ldr', 'drift velocity'],
  '9702-10': ['kirchhoff', 'e.m.f', 'emf', 'internal resistance', 'potential divider', 'potentiometer', 'wheatstone', 'series', 'parallel'],
  '9702-11': ['alpha', 'beta', 'gamma', 'decay', 'nuclide', 'nucleon', 'hadron', 'lepton', 'quark', 'meson', 'baryon', 'neutrino', 'antineutrino', 'fundamental particle', 'rutherford'],
  '9702-12': ['circular motion', 'radian', 'angular velocity', 'centripetal'],
  '9702-13': ['gravitational', 'kepler', 'geostationary', 'orbital', 'escape velocity', 'gravitational potential'],
  '9702-14': ['temperature', 'thermodynamic', 'kelvin', 'specific heat capacity', 'latent heat', 'thermal equilibrium', 'thermometer'],
  '9702-15': ['ideal gas', 'boltzmann', 'boyle', 'charles', 'kinetic theory', 'root-mean-square', 'molar gas constant'],
  '9702-16': ['first law of thermodynamics', 'internal energy', 'work done by gas', 'isothermal', 'adiabatic'],
  '9702-17': ['simple harmonic', 'shm', 'oscillation', 'pendulum', 'resonance', 'damping', 'natural frequency'],
  '9702-18': ['electric field', 'coulomb law', 'electric potential', 'equipotential', 'radial field'],
  '9702-19': ['capacitor', 'capacitance', 'dielectric', 'time constant', 'discharge', 'farad'],
  '9702-20': ['magnetic field', 'magnetic flux', 'faraday', 'lenz', 'fleming', 'solenoid', 'hall voltage', 'tesla', 'electromagnetic induction'],
  '9702-21': ['alternating current', 'r.m.s', 'rms', 'rectification', 'bridge rectifier', 'smoothing', 'transformer'],
  '9702-22': ['photon', 'planck', 'photoelectric', 'work function', 'threshold frequency', 'stopping potential', 'de broglie', 'emission spectrum', 'energy level'],
  '9702-23': ['mass defect', 'binding energy', 'nuclear fission', 'nuclear fusion', 'half-life', 'decay constant', 'activity', 'becquerel'],
  '9702-24': ['x-ray', 'attenuation', 'ultrasound', 'piezoelectric', 'acoustic impedance', 'ct scan', 'pet scan', 'tracer', 'annihilation'],
  '9702-25': ['luminosity', 'radiant flux', 'standard candle', 'wien', 'stefan-boltzmann', 'hubble', 'redshift', 'doppler', 'big bang'],

  // 9709 MATHEMATICS
  '9709-1.1': ['quadratic', 'discriminant', 'completing the square', 'roots', 'inequality'],
  '9709-1.2': ['function', 'domain', 'range', 'inverse', 'composite', 'fg(x)', 'one-one', 'translation', 'stretch', 'reflection'],
  '9709-1.3': ['gradient', 'perpendicular', 'midpoint', 'circle', 'tangent', 'normal', 'chord', 'coordinate'],
  '9709-1.4': ['radian', 'arc length', 'sector', 'segment', 'circular measure'],
  '9709-1.5': ['sin', 'cos', 'tan', 'trigonometric', 'identity', 'amplitude', 'period'],
  '9709-1.6': ['binomial', 'coefficient', 'arithmetic progression', 'geometric progression', 'sum to infinity', 'series'],
  '9709-1.7': ['differentiate', 'derivative', 'stationary point', 'maximum', 'minimum', 'increasing', 'decreasing', 'rate of change', 'dy/dx'],
  '9709-1.8': ['integrate', 'integral', 'area', 'volume of revolution', 'definite integral', 'improper integral'],
  '9709-2.1': ['modulus', 'polynomial', 'remainder theorem', 'factor theorem'],
  '9709-2.2': ['logarithm', 'ln', 'exponential', 'e^x'],
  '9709-2.3': ['sec', 'cosec', 'cot', 'compound angle', 'double angle'],
  '9709-2.4': ['chain rule', 'product rule', 'quotient rule', 'parametric', 'implicit'],
  '9709-2.5': ['integration by', 'trapezium rule'],
  '9709-2.6': ['iterative', 'iteration', 'sign change', 'root'],
  '9709-3.1': ['partial fraction', 'binomial expansion', 'modulus'],
  '9709-3.2': ['logarithm', 'ln', 'exponential'],
  '9709-3.3': ['sec', 'cosec', 'cot', 'r sin', 'r cos', 'harmonic', 'compound angle'],
  '9709-3.4': ['parametric', 'implicit', 'product rule', 'quotient rule'],
  '9709-3.5': ['integration by parts', 'substitution', 'partial fractions'],
  '9709-3.6': ['iterative', 'trapezium rule', 'sign change'],
  '9709-3.7': ['vector', 'position vector', 'scalar product', 'dot product', 'skew', 'intersect'],
  '9709-3.8': ['differential equation', 'separating variables', 'dy/dx'],
  '9709-3.9': ['complex number', 'argand', 'modulus', 'argument', 'conjugate', 'locus'],
  '9709-4.1': ['equilibrium', 'friction', 'tension', 'pulley', 'lamina', 'coplanar', 'resolve'],
  '9709-4.2': ['velocity-time', 'displacement', 'acceleration', 'kinematics', 'particle moves'],
  '9709-4.3': ['newton', 'momentum', 'connected particles', 'inclined plane', 'smooth pulley'],
  '9709-4.4': ['work done', 'kinetic energy', 'potential energy', 'power', 'driving force', 'resistance'],
  '9709-5.1': ['stem-and-leaf', 'box-and-whisker', 'histogram', 'cumulative frequency', 'mean', 'standard deviation', 'variance', 'interquartile'],
  '9709-5.2': ['permutation', 'combination', 'arrangements', 'selections'],
  '9709-5.3': ['probability', 'conditional', 'independent', 'mutually exclusive', 'tree diagram'],
  '9709-5.4': ['binomial distribution', 'geometric distribution', 'discrete random variable', 'expectation', 'e(x)'],
  '9709-5.5': ['normal distribution', 'standard normal', 'continuity correction', 'z ='],
  '9709-6.1': ['poisson', 'lambda', 'e^-'],
  '9709-6.2': ['linear combination', 'var(', 'independent random variables'],
  '9709-6.3': ['probability density function', 'pdf', 'continuous random variable', 'median'],
  '9709-6.4': ['confidence interval', 'unbiased estimate', 'central limit theorem', 'sample mean'],
  '9709-6.5': ['hypothesis test', 'null hypothesis', 'alternative hypothesis', 'significance level', 'type i', 'type ii', 'critical region'],

  // O LEVEL & IGCSE MATHEMATICS (4024 / 0580)
  '4024-1': ['standard form', 'significant figures', 'upper bound', 'lower bound', 'percentage', 'compound interest', 'ratio', 'surd', 'indices', 'prime factor', 'hcf', 'lcm'],
  '4024-2': ['factorise', 'quadratic', 'simultaneous', 'inequality', 'sequence', 'nth term', 'gradient', 'straight line', 'function', 'inverse', 'composite', 'algebraic fraction'],
  '4024-3': ['bearing', 'angle', 'polygon', 'circle theorem', 'cyclic quadrilateral', 'tangent', 'similar', 'congruent', 'symmetry', 'locus', 'prism', 'cylinder', 'cone', 'sphere', 'arc length', 'sector'],
  '4024-4': ['trigonometry', 'sine rule', 'cosine rule', 'pythagoras', 'elevation', 'depression', 'vector', 'matrix', 'matrices', 'determinant', 'transformation', 'enlargement', 'rotation', 'reflection', 'translation'],
  '4024-5': ['probability', 'tree diagram', 'venn diagram', 'histogram', 'cumulative frequency', 'median', 'interquartile', 'mean', 'mode', 'scatter diagram', 'frequency density'],
  '0580-1': ['standard form', 'significant figures', 'upper bound', 'lower bound', 'percentage', 'compound interest', 'ratio', 'surd', 'indices', 'prime factor'],
  '0580-2': ['factorise', 'quadratic', 'simultaneous', 'inequality', 'sequence', 'nth term', 'function', 'inverse', 'composite', 'differentiate', 'turning point', 'gradient'],
  '0580-3': ['bearing', 'angle', 'polygon', 'circle theorem', 'cyclic quadrilateral', 'similar', 'congruent', 'prism', 'cylinder', 'cone', 'sphere', 'sector'],
  '0580-4': ['sine rule', 'cosine rule', 'pythagoras', 'vector', 'transformation', 'enlargement', 'rotation', 'reflection', 'translation'],
  '0580-5': ['probability', 'tree diagram', 'venn diagram', 'histogram', 'cumulative frequency', 'median', 'interquartile', 'mean', 'frequency density'],

  // O LEVEL & IGCSE PHYSICS (5054 / 0625)
  '5054-1': ['velocity', 'acceleration', 'momentum', 'moment', 'pivot', 'density', 'pressure', 'hooke', 'kinetic energy', 'potential energy', 'power', 'efficiency', 'resultant force'],
  '5054-2': ['conduction', 'convection', 'radiation', 'specific heat capacity', 'latent heat', 'evaporation', 'brownian', 'boyle', 'thermal expansion', 'kelvin'],
  '5054-3': ['wavelength', 'frequency', 'amplitude', 'refraction', 'snell', 'total internal reflection', 'converging lens', 'focal length', 'diffraction', 'ultrasound', 'electromagnetic'],
  '5054-4': ['current', 'voltage', 'resistance', 'ohm', 'potential divider', 'thermistor', 'ldr', 'magnetic field', 'solenoid', 'transformer', 'electromagnetic induction', 'dc motor'],
  '5054-5': ['alpha', 'beta', 'gamma', 'half-life', 'isotope', 'nuclear fission', 'nuclear fusion', 'redshift', 'hubble', 'planet', 'orbit', 'solar system', 'galaxy'],
  '0625-1': ['velocity', 'acceleration', 'momentum', 'moment', 'pivot', 'density', 'pressure', 'hooke', 'kinetic energy', 'potential energy', 'power', 'efficiency'],
  '0625-2': ['conduction', 'convection', 'radiation', 'specific heat capacity', 'evaporation', 'brownian', 'thermal expansion', 'kelvin'],
  '0625-3': ['wavelength', 'frequency', 'refraction', 'snell', 'total internal reflection', 'converging lens', 'focal length', 'diffraction', 'ultrasound'],
  '0625-4': ['current', 'voltage', 'resistance', 'ohm', 'potential divider', 'thermistor', 'ldr', 'magnetic field', 'transformer', 'electromagnetic induction'],
  '0625-5': ['alpha', 'beta', 'gamma', 'half-life', 'isotope', 'nuclear fission', 'nuclear fusion', 'redshift', 'hubble', 'orbit', 'galaxy'],

  // O LEVEL & IGCSE CHEMISTRY (5070 / 0620)
  '5070-1': ['diffusion', 'chromatography', 'distillation', 'isotope', 'ionic bond', 'covalent', 'metallic', 'diamond', 'graphite', 'mole', 'empirical formula', 'stoichiometry', 'titration'],
  '5070-2': ['electrolysis', 'anode', 'cathode', 'electrolyte', 'exothermic', 'endothermic', 'enthalpy', 'rate of reaction', 'catalyst', 'reversible', 'haber', 'contact process', 'redox'],
  '5070-3': ['acid', 'alkali', 'neutralisation', 'salt', 'periodic table', 'group i', 'group vii', 'halogen', 'transition metal', 'reactivity series', 'blast furnace', 'rusting', 'alloy'],
  '5070-4': ['alkane', 'alkene', 'cracking', 'alcohol', 'fermentation', 'carboxylic acid', 'ester', 'polymer', 'nylon', 'polyester', 'greenhouse gas', 'acid rain', 'potable water'],
  '0620-1': ['diffusion', 'chromatography', 'distillation', 'isotope', 'ionic bond', 'covalent', 'diamond', 'graphite', 'mole', 'empirical formula', 'stoichiometry'],
  '0620-2': ['electrolysis', 'anode', 'cathode', 'exothermic', 'endothermic', 'rate of reaction', 'catalyst', 'reversible', 'haber', 'contact process', 'redox'],
  '0620-3': ['acid', 'alkali', 'neutralisation', 'salt', 'periodic table', 'halogen', 'transition metal', 'reactivity series', 'blast furnace', 'alloy'],
  '0620-4': ['alkane', 'alkene', 'cracking', 'alcohol', 'fermentation', 'carboxylic acid', 'ester', 'polymer', 'nylon', 'greenhouse gas', 'acid rain'],

  // O LEVEL & IGCSE BIOLOGY (5090 / 0610)
  '5090-1': ['cell', 'organelle', 'magnification', 'osmosis', 'diffusion', 'active transport', 'enzyme', 'active site', 'denature', 'benedict', 'biuret', 'iodine'],
  '5090-2': ['photosynthesis', 'chlorophyll', 'stoma', 'xylem', 'phloem', 'transpiration', 'digestion', 'villi', 'peristalsis', 'heart', 'artery', 'vein', 'capillary', 'alveoli', 'respiration'],
  '5090-3': ['neurone', 'reflex', 'synapse', 'eye', 'insulin', 'adrenaline', 'kidney', 'nephron', 'homeostasis', 'auxin', 'pathogen', 'antibody', 'vaccine'],
  '5090-4': ['mitosis', 'meiosis', 'allele', 'genotype', 'phenotype', 'punnett', 'natural selection', 'food web', 'carbon cycle', 'nitrogen cycle', 'eutrophication', 'plasmid', 'fermenter'],
  '0610-1': ['cell', 'magnification', 'osmosis', 'diffusion', 'active transport', 'enzyme', 'active site', 'denature', 'benedict', 'biuret', 'classification'],
  '0610-2': ['photosynthesis', 'chlorophyll', 'xylem', 'phloem', 'transpiration', 'digestion', 'villi', 'heart', 'artery', 'vein', 'alveoli', 'respiration'],
  '0610-3': ['neurone', 'reflex', 'synapse', 'eye', 'insulin', 'adrenaline', 'kidney', 'nephron', 'homeostasis', 'auxin', 'antibody', 'vaccine'],
  '0610-4': ['mitosis', 'meiosis', 'allele', 'genotype', 'phenotype', 'punnett', 'natural selection', 'food web', 'carbon cycle', 'eutrophication', 'plasmid'],

  // O LEVEL & IGCSE COMPUTER SCIENCE (2210 / 0478)
  '2210-1': ['binary', 'hexadecimal', 'two\'s complement', 'ascii', 'unicode', 'compression', 'lossy', 'lossless', 'packet switching', 'parity', 'checksum', 'encryption', 'symmetric', 'asymmetric'],
  '2210-2': ['fetch-decode-execute', 'von neumann', 'cpu', 'register', 'ram', 'rom', 'ssd', 'operating system', 'interrupt', 'compiler', 'interpreter', 'firewall', 'malware', 'phishing', 'ddos', 'ai', 'sensor'],
  '2210-3': ['pseudocode', 'flowchart', 'algorithm', 'trace table', 'bubble sort', 'linear search', 'validation', 'verification', 'array', 'procedure', 'function', 'file handling'],
  '2210-4': ['sql', 'select', 'primary key', 'database', 'logic gate', 'truth table', 'boolean', 'nand', 'nor', 'xor'],
  '0478-1': ['binary', 'hexadecimal', 'two\'s complement', 'ascii', 'unicode', 'compression', 'lossy', 'lossless', 'packet switching', 'parity', 'checksum', 'encryption'],
  '0478-2': ['fetch-decode-execute', 'von neumann', 'cpu', 'register', 'ram', 'rom', 'operating system', 'interrupt', 'compiler', 'interpreter', 'firewall', 'malware', 'phishing', 'sensor'],
  '0478-3': ['pseudocode', 'flowchart', 'algorithm', 'trace table', 'bubble sort', 'linear search', 'validation', 'verification', 'array', 'procedure', 'function'],
  '0478-4': ['sql', 'select', 'primary key', 'database', 'logic gate', 'truth table', 'boolean', 'nand', 'nor', 'xor'],
};

function filterTopicsForComponent(
  topics: SyllabusTopic[],
  subjectCode: SubjectCode,
  component?: string
): SyllabusTopic[] {
  const cleanComp = String(component || '').trim();
  if (!cleanComp) return topics;
  const paperDigit = cleanComp.charAt(0);

  if (subjectCode === '9709') {
    const prefix = `${paperDigit}.`;
    const scoped = topics.filter((t) => t.objectiveCode.startsWith(prefix));
    return scoped.length > 0 ? scoped : topics;
  }

  if (['9700', '9701', '9702'].includes(subjectCode)) {
    const isAsPaper = ['1', '2', '3'].includes(paperDigit);
    const isA2TheoryPaper = paperDigit === '4';
    const asMaxObj = subjectCode === '9701' ? 22 : 11;
    if (isAsPaper) {
      const scoped = topics.filter((t) => {
        const num = Number(t.objectiveCode);
        return !Number.isNaN(num) && num <= asMaxObj;
      });
      return scoped.length > 0 ? scoped : topics;
    }
    if (isA2TheoryPaper) {
      const scopedA2 = topics.filter((t) => {
        const num = Number(t.objectiveCode);
        return !Number.isNaN(num) && num > asMaxObj;
      });
      return scopedA2.length > 0 ? scopedA2 : topics;
    }
  }

  return topics;
}

interface QuestionTextBreakdown {
  fullText: string;
  stemText: string;
  parts: Array<{ label: string; text: string }>;
}

function buildQuestionTextSnippets(
  detected: DetectedQpQuestion[],
  pageLinesMap: Map<number, PdfLine[]>,
  lastContentPage: number
): Map<number, QuestionTextBreakdown> {
  const snippets = new Map<number, QuestionTextBreakdown>();

  for (let i = 0; i < detected.length; i++) {
    const curr = detected[i];
    const next = detected[i + 1];
    const endPage = next
      ? next.pageNum === curr.pageNum
        ? curr.pageNum
        : next.y >= 690
        ? Math.max(curr.pageNum, next.pageNum - 1)
        : next.pageNum
      : Math.max(curr.pageNum, lastContentPage);

    const allLines: PdfLine[] = [];
    for (let p = curr.pageNum; p <= endPage; p++) {
      const lines = pageLinesMap.get(p) || [];
      for (const ln of lines) {
        if (ln.y > 782 || ln.y < 42) continue;
        if (p === curr.pageNum && ln.y > curr.y + 6) continue;
        if (next && p === next.pageNum && ln.y <= next.y + 6) continue;
        allLines.push(ln);
      }
    }

    const stemLines: string[] = [];
    const parts: Array<{ label: string; lines: string[] }> = [];
    let currentPart: { label: string; lines: string[] } | null = null;
    const seenParts = new Set<string>();

    for (const ln of allLines) {
      const first = ln.items[0];
      const partMatch =
        first && first.x <= 128 ? first.str.match(/^\(([a-h])\)(?:\s|$)/) : null;
      if (partMatch) {
        const lbl = partMatch[1].toLowerCase();
        if (!seenParts.has(lbl)) {
          seenParts.add(lbl);
          currentPart = { label: lbl, lines: [ln.text] };
          parts.push(currentPart);
          continue;
        }
      }
      if (currentPart) {
        currentPart.lines.push(ln.text);
      } else {
        stemLines.push(ln.text);
      }
    }

    snippets.set(curr.qNum, {
      fullText: allLines.map((l) => l.text).join(' '),
      stemText: stemLines.join(' '),
      parts: parts.map((p) => ({ label: p.label, text: p.lines.join(' ') })),
    });
  }

  return snippets;
}

const GENERIC_BASE_STOPWORDS = new Set([
  'level', 'topics', 'pure', 'mathematics', 'introduction', 'chemistry', 'physics', 'biology',
  'cell', 'cells', 'transport', 'structure', 'structures', 'molecules', 'control', 'matter',
  'energy', 'waves', 'fields', 'acid', 'acids', 'forces', 'motion', 'reactions', 'reaction',
  'compounds', 'elements', 'equations', 'functions', 'data', 'analysis', 'communication',
  'practical', 'skills', 'planning', 'evaluation',
]);

function scoreSnippetAgainstTopicKeywords(
  rawSnippet: string,
  topicKeywords: Array<{ topicId: string; baseTokens: string[]; profilePhrases: string[] }>
): {
  bestTopic: string;
  bestScore: number;
  secondBestScore: number;
  ranked: Array<{ topicId: string; score: number }>;
} {
  const lowerSnippet = ` ${rawSnippet.toLowerCase()} `;
  const scored: Array<{ topicId: string; score: number }> = [];

  for (const tk of topicKeywords) {
    let score = 0;
    for (const phrase of tk.profilePhrases) {
      if (phrase.includes(' ')) {
        if (lowerSnippet.includes(phrase)) score += 3.5;
      } else {
        const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(lowerSnippet)) {
          score += 2.5;
        }
      }
    }
    for (const tok of tk.baseTokens) {
      const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(lowerSnippet)) {
        score += 1;
      }
    }
    if (
      tk.topicId === '9700-3' &&
      /\benzymes?\b/i.test(lowerSnippet) &&
      /\b(active site|substrates?|inhibitors?|inhibition|denatur\w*|vmax|michaelis|catalase|amylase|lipase|protease|initial rate|rate of reaction|affinity|immobilis\w*|immobiliz\w*)\b/i.test(
        lowerSnippet
      )
    ) {
      score += 6;
    }

    scored.push({ topicId: tk.topicId, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const bestTopic = scored[0]?.topicId || topicKeywords[0]?.topicId || '';
  const bestScore = scored[0]?.score ?? 0;
  const secondBestScore = scored[1]?.score ?? 0;

  return { bestTopic, bestScore, secondBestScore, ranked: scored };
}

function computeCalibratedConfidence(
  bestScore: number,
  secondBestScore: number
): { confidence: 'HIGH' | 'MEDIUM' | 'LOW_NEEDS_REVIEW'; confidenceScore: number; needsReview: boolean } {
  if (bestScore <= 0.5) {
    return { confidence: 'LOW_NEEDS_REVIEW', confidenceScore: 0.2, needsReview: true };
  }
  const margin = Math.max(0, bestScore - secondBestScore);
  const raw = Math.min(0.98, 0.35 + bestScore * 0.08 + margin * 0.06);
  const confidenceScore = Math.round(raw * 100) / 100;
  if (bestScore >= 4 && margin >= 1.5) {
    return { confidence: 'HIGH', confidenceScore: Math.max(0.78, confidenceScore), needsReview: false };
  }
  if (bestScore >= 2) {
    return {
      confidence: 'MEDIUM',
      confidenceScore: Math.min(0.77, Math.max(0.5, confidenceScore)),
      needsReview: confidenceScore < 0.6,
    };
  }
  return { confidence: 'LOW_NEEDS_REVIEW', confidenceScore: Math.min(0.49, confidenceScore), needsReview: true };
}

export function extractExtractedQuestionsFromPageLines(
  pageLinesMap: Map<number, PdfLine[]>,
  totalPages: number,
  syllabusCode: SubjectCode,
  topicsForSubject: SyllabusTopic[],
  component?: string
): {
  fullText: string;
  extractedQuestions: ExtractedQuestionSuggestion[];
} {
  const headerPages = Math.min(totalPages, 2);
  let combinedHeaderText = '';
  for (let p = 1; p <= headerPages; p++) {
    const lines = pageLinesMap.get(p) || [];
    combinedHeaderText += ' ' + lines.map((l) => l.text).join(' ');
  }

  const { detected, lastContentPage, ranges } = detectQpQuestionsFromPages(
    pageLinesMap,
    totalPages
  );
  const questionBreakdowns = buildQuestionTextSnippets(detected, pageLinesMap, lastContentPage);

  const eligibleTopics = filterTopicsForComponent(
    topicsForSubject,
    syllabusCode,
    component
  );
  const topicById = new Map(eligibleTopics.map((t) => [t.topicId, t]));

  const topicKeywords = eligibleTopics.map((t) => {
    const baseTokens = t.topicName
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !GENERIC_BASE_STOPWORDS.has(w));
    const subtopicTokens = (t.subtopics || [])
      .join(' ')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !GENERIC_BASE_STOPWORDS.has(w));
    const profilePhrases = TOPIC_KEYWORD_PROFILES[t.topicId] || [];
    return {
      topicId: t.topicId,
      baseTokens: Array.from(new Set([...baseTokens, ...subtopicTokens])),
      profilePhrases,
    };
  });

  const isScienceMcq =
    ['9700', '9701', '9702', '0610', '0620', '0625', '5090', '5070', '5054'].includes(syllabusCode) &&
    (String(component || '').startsWith('1') || String(component || '').startsWith('2'));

  const pickBestSubtopic = (topicId: string, text: string): string | undefined => {
    const t = topicById.get(topicId);
    if (!t?.subtopics || t.subtopics.length === 0) return undefined;
    const lower = text.toLowerCase();
    let bestSub: string | undefined;
    let bestHits = 0;
    for (const sub of t.subtopics) {
      const words = sub
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4);
      let hits = 0;
      for (const w of words) {
        if (lower.includes(w)) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestSub = sub;
      }
    }
    return bestSub;
  };

  const scoredQuestions: Array<{
    questionNumber: string;
    subQuestion: string;
    qpPageNumber: number;
    qpEndPageNumber: number;
    topicId: string;
    topicIds: string[];
    subtopic?: string;
    marks: number | null;
    score: number;
    secondScore: number;
    snippetPreview: string;
  }> = [];

  const orderedNums = Object.keys(ranges).sort((a, b) => Number(a) - Number(b));
  for (const qNum of orderedNums) {
    const { startPage, endPage } = ranges[qNum];
    const breakdown = questionBreakdowns.get(Number(qNum));
    const fullSnippet = breakdown?.fullText || '';
    const wholeScored = scoreSnippetAgainstTopicKeywords(fullSnippet, topicKeywords);
    const fallbackTopic = eligibleTopics[0]?.topicId || `${syllabusCode}-1`;
    const parsedMarks = extractMarksFromSnippet(fullSnippet);
    const snippetPreview = fullSnippet.replace(/\s+/g, ' ').trim().slice(0, 220);

    // Collect secondary strong topic tags (multi-topic concept support)
    const primaryTopic = wholeScored.bestTopic || fallbackTopic;
    const secondaryTags = wholeScored.ranked
      .filter(
        (r) =>
          r.topicId !== primaryTopic &&
          r.score >= 3.5 &&
          r.score >= wholeScored.bestScore * 0.55
      )
      .slice(0, 2)
      .map((r) => r.topicId);
    const multiTopicIds = Array.from(new Set([primaryTopic, ...secondaryTags]));

    if (!isScienceMcq && breakdown && breakdown.parts.length >= 2) {
      const partWinners = new Map<string, { labels: string[]; text: string }>();
      for (const part of breakdown.parts) {
        const partScored = scoreSnippetAgainstTopicKeywords(part.text, topicKeywords);
        const combinedScored =
          partScored.bestScore >= 3.5
            ? partScored
            : scoreSnippetAgainstTopicKeywords(`${breakdown.stemText} ${part.text}`, topicKeywords);

        if (
          combinedScored.bestTopic &&
          combinedScored.bestScore >= 3.5 &&
          combinedScored.bestScore >= combinedScored.secondBestScore + 1.5
        ) {
          const entry = partWinners.get(combinedScored.bestTopic) || { labels: [], text: '' };
          entry.labels.push(part.label);
          entry.text = `${entry.text} ${part.text}`.trim();
          partWinners.set(combinedScored.bestTopic, entry);
        }
      }

      if (partWinners.size >= 2) {
        const allWinnerTopicIds = Array.from(partWinners.keys());
        partWinners.forEach(({ labels, text }, topicId) => {
          const allPartsMatched = labels.length === breakdown.parts.length;
          const partMarks = extractMarksFromSnippet(text) ?? parsedMarks;
          scoredQuestions.push({
            questionNumber: qNum,
            subQuestion: allPartsMatched ? '' : labels.join(', '),
            qpPageNumber: startPage,
            qpEndPageNumber: endPage,
            topicId,
            topicIds: Array.from(new Set([topicId, ...allWinnerTopicIds])).slice(0, 4),
            subtopic: pickBestSubtopic(topicId, text || fullSnippet),
            marks: partMarks,
            score: 5,
            secondScore: 2,
            snippetPreview: (text || fullSnippet).replace(/\s+/g, ' ').trim().slice(0, 220),
          });
        });
        continue;
      }
    }

    scoredQuestions.push({
      questionNumber: qNum,
      subQuestion: '',
      qpPageNumber: startPage,
      qpEndPageNumber: endPage,
      topicId: primaryTopic,
      topicIds: multiTopicIds,
      subtopic: pickBestSubtopic(primaryTopic, fullSnippet),
      marks: parsedMarks ?? (isScienceMcq ? 1 : null),
      score: wholeScored.bestScore,
      secondScore: wholeScored.secondBestScore,
      snippetPreview,
    });
  }

  if (isScienceMcq && scoredQuestions.length >= 3) {
    for (let i = 0; i < scoredQuestions.length; i++) {
      if (scoredQuestions[i].score === 0) {
        let prevMatch: string | null = null;
        for (let p = i - 1; p >= 0; p--) {
          if (scoredQuestions[p].score > 0) {
            prevMatch = scoredQuestions[p].topicId;
            break;
          }
        }
        let nextMatch: string | null = null;
        for (let n = i + 1; n < scoredQuestions.length; n++) {
          if (scoredQuestions[n].score > 0) {
            nextMatch = scoredQuestions[n].topicId;
            break;
          }
        }
        if (prevMatch && nextMatch && prevMatch === nextMatch) {
          scoredQuestions[i].topicId = prevMatch;
          scoredQuestions[i].topicIds = [prevMatch];
          scoredQuestions[i].score = 1.5;
        } else if (prevMatch) {
          scoredQuestions[i].topicId = prevMatch;
          scoredQuestions[i].topicIds = [prevMatch];
        } else if (nextMatch) {
          scoredQuestions[i].topicId = nextMatch;
          scoredQuestions[i].topicIds = [nextMatch];
        }
      }
    }

    for (let i = 1; i < scoredQuestions.length - 1; i++) {
      const prev = scoredQuestions[i - 1];
      const curr = scoredQuestions[i];
      const next = scoredQuestions[i + 1];
      if (
        prev.topicId === next.topicId &&
        curr.topicId !== prev.topicId &&
        curr.score <= 3
      ) {
        curr.topicId = prev.topicId;
        curr.topicIds = Array.from(new Set([prev.topicId, ...curr.topicIds])).slice(0, 3);
      }
    }
  }

  const extractedQuestions: ExtractedQuestionSuggestion[] = scoredQuestions.map((sq) => {
    const cal = computeCalibratedConfidence(sq.score, sq.secondScore);
    return {
      questionNumber: sq.questionNumber,
      subQuestion: sq.subQuestion || undefined,
      qpPageNumber: sq.qpPageNumber,
      qpEndPageNumber: sq.qpEndPageNumber,
      suggestedTopicId: sq.topicId,
      topicIds: sq.topicIds.length > 0 ? sq.topicIds : [sq.topicId],
      subtopic: sq.subtopic,
      marks: sq.marks,
      confidence: cal.confidence,
      confidenceScore: cal.confidenceScore,
      needsReview: cal.needsReview,
      snippetPreview: sq.snippetPreview || undefined,
    };
  });

  return { fullText: combinedHeaderText, extractedQuestions };
}

export interface MsExtractedRow {
  part: string;
  answer: string;
  marks: string;
  guidance?: string;
}

export function extractMsQuestionDetailsFromPageLines(
  pageLinesMap: Map<number, PdfLine[]> | Record<number, PdfLine[]>,
  ranges: Record<string, QuestionPageSpan>,
  mcqAnswers?: Record<string, McqOption>
): Record<string, MsExtractedRow[]> {
  const details: Record<string, MsExtractedRow[]> = {};
  const getLines = (pNum: number): PdfLine[] =>
    pageLinesMap instanceof Map ? pageLinesMap.get(pNum) || [] : pageLinesMap[pNum] || [];

  // Pre-scan table column headers across pages
  let marksColX = 490;
  let guidanceColX: number | null = 550;
  let questionColMaxX = 116;

  const pageKeys =
    pageLinesMap instanceof Map
      ? Array.from(pageLinesMap.keys()).sort((a, b) => a - b)
      : Object.keys(pageLinesMap)
          .map(Number)
          .sort((a, b) => a - b);

  for (const p of pageKeys) {
    const lines = getLines(p);
    for (const ln of lines) {
      if (/\bQUESTION\b/i.test(ln.text) && /\bANSWER\b/i.test(ln.text)) {
        const ansItem = ln.items.find((it) => /^ANSWER\b/i.test(it.str.trim()));
        const marksItem = ln.items.find((it) => /^MARKS?\b/i.test(it.str.trim()));
        const guidItem = ln.items.find((it) => /^GUIDANCE\b/i.test(it.str.trim()));
        if (ansItem && ansItem.x > 100) {
          questionColMaxX = Math.min(118, Math.max(96, ansItem.x - 8));
        }
        if (marksItem && marksItem.x > 300) {
          marksColX = marksItem.x - 16;
          guidanceColX = guidItem
            ? Math.min(guidItem.x - 12, marksItem.x + 42)
            : marksItem.x + 42;
        }
        break;
      }
    }
    if (guidanceColX !== null && marksColX !== 490) break;
  }

  for (const [qNum, span] of Object.entries(ranges)) {
    const mcqOpt = mcqAnswers?.[qNum];
    if (mcqOpt) {
      details[qNum] = [
        {
          part: `Q${qNum}`,
          answer: `Correct Option: ${mcqOpt}`,
          marks: '1',
        },
      ];
      continue;
    }

    const slices =
      span.slices && span.slices.length > 0
        ? span.slices
        : Array.from(
            { length: Math.max(1, span.endPage - span.startPage + 1) },
            (_, idx) => ({ pageNum: span.startPage + idx, bottomY: 42, topY: 760 })
          );

    const rows: MsExtractedRow[] = [];
    let currentRow: MsExtractedRow | null = null;

    const cleanMsText = (val: string) =>
      val
        .replace(/[\uE000-\uF8FF]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const flushRow = () => {
      if (currentRow && (currentRow.part || currentRow.answer || currentRow.marks)) {
        const cleanAns = cleanMsText(currentRow.answer);
        const cleanMarks = cleanMsText(currentRow.marks);
        const cleanGuid = currentRow.guidance ? cleanMsText(currentRow.guidance) : '';
        if (cleanAns || cleanMarks || cleanGuid) {
          rows.push({
            part: currentRow.part || `Q${qNum}`,
            answer: cleanAns || cleanGuid || 'See Mark Scheme PDF',
            marks: cleanMarks,
            guidance: cleanGuid && cleanAns ? cleanGuid : undefined,
          });
        }
      }
      currentRow = null;
    };

    for (const sl of slices) {
      const lines = getLines(sl.pageNum)
        .filter((ln) => ln.y >= sl.bottomY - 4 && ln.y <= sl.topY + 4 && ln.y >= 46 && ln.y <= 760)
        .sort((a, b) => b.y - a.y);

      for (const ln of lines) {
        const upperTxt = ln.text.toUpperCase();
        if (
          (upperTxt.includes('QUESTION') && upperTxt.includes('ANSWER') && upperTxt.includes('MARKS')) ||
          upperTxt.includes('CAMBRIDGE INTERNATIONAL') ||
          upperTxt.includes('UCLES') ||
          upperTxt.includes('PUBLISHED') ||
          /^PAGE \d+ OF \d+$/.test(upperTxt.trim())
        ) {
          continue;
        }

        const leftText = ln.items
          .filter((it) => it.x < questionColMaxX)
          .map((it) => it.str)
          .join('')
          .replace(/\s+/g, '');

        const ansText = ln.items
          .filter((it) => it.x >= questionColMaxX && it.x < marksColX)
          .map((it) => it.str)
          .join(' ')
          .trim();

        const marksText = ln.items
          .filter(
            (it) =>
              it.x >= marksColX &&
              (guidanceColX === null || it.x < guidanceColX)
          )
          .map((it) => it.str)
          .join(' ')
          .trim();

        const guidText =
          guidanceColX !== null
            ? ln.items
                .filter((it) => it.x >= guidanceColX!)
                .map((it) => it.str)
                .join(' ')
                .trim()
            : '';

        const isNewPart = new RegExp(`^${qNum}(?:\\([a-z0-9]+\\))*$`, 'i').test(leftText);

        if (isNewPart) {
          flushRow();
          currentRow = {
            part: leftText,
            answer: ansText,
            marks: marksText,
            guidance: guidText,
          };
        } else {
          if (!currentRow) {
            currentRow = {
              part: `Q${qNum}`,
              answer: ansText,
              marks: marksText,
              guidance: guidText,
            };
          } else {
            if (ansText) {
              currentRow.answer = currentRow.answer ? `${currentRow.answer} ${ansText}` : ansText;
            }
            if (marksText) {
              currentRow.marks = currentRow.marks ? `${currentRow.marks} · ${marksText}` : marksText;
            }
            if (guidText) {
              currentRow.guidance = currentRow.guidance
                ? `${currentRow.guidance} ${guidText}`
                : guidText;
            }
          }
        }
      }
    }

    flushRow();
    if (rows.length > 0) {
      details[qNum] = rows.slice(0, 12);
    }
  }

  return details;
}

