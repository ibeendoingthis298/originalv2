import { read, write } from '../utils/revision';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck,
  Flag,
  Link2,
  ListChecks,
  Lock,
  Maximize2,
  Minimize2,
  PenLine,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { getPaperTypeMeta, RELATIONAL_SUBJECTS } from '../data/syllabus';
import {
  DocType,
  McqOption,
  MsSummaryRow,
  PdfAsset,
  TopicalQuestion,
  ViewerContext,
} from '../types/vault';
import {
  detectSubPartBoundsInQuestion,
  extractMarkSchemeQuestionPages,
  extractQuestionPageRangesFromQpBuffer,
  loadPdfBlobUrlFromIndexedDB,
  pdfjsLib,
  type QuestionPageSpan,
} from '../utils/pdfStore';
import { normalizeQuestionNumber } from '../utils/topicalPacket';
import {
  detectMcqOptionsInBand,
  extractRawPdfTokens,
  type DetectedMcqOptionPos,
  type RawPdfToken,
} from '../utils/mcqDetector';
import { McqAnswerOverlay } from './McqAnswerOverlay';

interface PdfViewerModalProps {
  owner: string;
  exam: boolean;
  viewerContext: ViewerContext | null;
  onClose: () => void;
  onToggleBookmark: (id: string) => void;
  isBookmarked: boolean;
  onToggleCompleted: (id: string) => void;
  isCompleted: boolean;
  isAttempted?: boolean;
  onMarkAttempted?: (id: string) => void;
  onReportIssue?: (resourceId: string, resourceType: 'QUESTION' | 'PAPER', label: string) => void;
  onNavigateQueue?: (direction: 'prev' | 'next') => void;
  hasPrevQueue?: boolean;
  hasNextQueue?: boolean;
  queuePositionLabel?: string;
}

interface PageMcqRegion {
  key: string;
  bottomY: number;
  topY: number;
  correctAnswer: McqOption | null;
  options?: DetectedMcqOptionPos[];
}

interface PageStructuredFocus {
  questionNumber: string;
  questionBottomY?: number;
  questionTopY?: number;
  subParts: Array<{
    label: string;
    bottomY: number;
    topY: number;
  }>;
}

interface DetectedMcqHotspot {
  id: string;
  regionKey: string;
  option: McqOption;
  correctAnswer: McqOption | null;
  left: number;
  top: number;
  width: number;
  height: number;
  layout: 'vertical' | 'horizontal' | 'grid';
}

function isTopicalRecord(record: ViewerContext['record']): record is TopicalQuestion {
  return 'questionId' in record;
}

function isStructuredQuestionContext(ctx: ViewerContext): boolean {
  const rec = ctx.record;
  if (isTopicalRecord(rec)) {
    if (
      rec.questionType === 'Structured' ||
      rec.questionType === 'Practical / Data' ||
      rec.questionType === 'Proof / Derivation'
    ) {
      return true;
    }
  }
  if (rec.subjectCode === '9709') return true;
  if (ctx.mcqPacketItems && ctx.mcqPacketItems.length > 0) {
    const hasMcq = ctx.mcqPacketItems.some(
      (item) =>
        item.subjectCode !== '9709' &&
        item.component.startsWith('1') &&
        item.questionType !== 'Structured'
    );
    return !hasMcq;
  }
  return !rec.component.startsWith('1') && rec.component !== 'Topical';
}

function isMcqPaperOne(ctx: ViewerContext): boolean {
  if (isStructuredQuestionContext(ctx)) return false;
  if (ctx.record.subjectCode === '9709') return false;
  if (ctx.mcqPacketItems && ctx.mcqPacketItems.length > 0) {
    return ctx.mcqPacketItems.some(
      (item) =>
        item.subjectCode !== '9709' &&
        item.component.startsWith('1') &&
        item.questionType !== 'Structured'
    );
  }
  if (ctx.record.component.startsWith('1')) return true;
  if (ctx.paper?.paperNum === 'Paper 1') return true;
  if (isTopicalRecord(ctx.record) && ctx.record.questionType === 'Multiple Choice') return true;
  return false;
}

function detectMcqHotspotsForPage(
  tokens: RawPdfToken[],
  regions: PageMcqRegion[],
  viewport: ReturnType<PDFPageProxy['getViewport']>
): DetectedMcqHotspot[] {
  if (regions.length === 0) return [];

  const hotspots: DetectedMcqHotspot[] = [];
  const seenHotspotPos = new Set<string>();

  const pushHotspot = (spot: DetectedMcqHotspot) => {
    const posKey = `${Math.round(spot.left / 6)}_${Math.round(spot.top / 6)}`;
    if (seenHotspotPos.has(posKey)) return;
    seenHotspotPos.add(posKey);
    hotspots.push(spot);
  };

  const toCircleRect = (
    opt: { x: number; y: number; width: number; height: number },
    maxDiameterPx?: number
  ) => {
    const fontH = opt.height > 0 && opt.height < 24 ? opt.height : 11;
    const glyphW = Math.min(Math.max(opt.width, 6), 9.5);
    const centerPdfX = opt.x + glyphW * 0.5;
    const centerPdfY = opt.y + fontH * 0.36;
    const [cx, cy] = viewport.convertToViewportPoint(centerPdfX, centerPdfY);
    const scaledCap = Math.round(23 * viewport.scale);
    const baseDiameter = Math.round(fontH * viewport.scale * 1.85);
    const cap = maxDiameterPx !== undefined ? Math.min(scaledCap, maxDiameterPx) : scaledCap;
    const diameter = Math.max(18, Math.min(cap, baseDiameter));
    return {
      left: cx - diameter / 2,
      top: cy - diameter / 2,
      width: diameter,
      height: diameter,
    };
  };

  for (const region of regions) {
    const detectedOptions =
      region.options && region.options.length === 4
        ? region.options
        : detectMcqOptionsInBand(tokens, region.bottomY, region.topY);

    if (detectedOptions.length !== 4) continue;

    const layout = detectedOptions[0].layout;
    let maxDiameterPx: number | undefined;
    if (layout === 'vertical') {
      const sortedY = [...detectedOptions].sort((a, b) => b.y - a.y);
      const minGapPt = Math.min(
        sortedY[0].y - sortedY[1].y,
        sortedY[1].y - sortedY[2].y,
        sortedY[2].y - sortedY[3].y
      );
      if (minGapPt > 0) {
        maxDiameterPx = Math.max(18, Math.floor(minGapPt * viewport.scale) - 3);
      }
    } else if (layout === 'horizontal') {
      const sortedX = [...detectedOptions].sort((a, b) => a.x - b.x);
      const minGapPt = Math.min(
        sortedX[1].x - sortedX[0].x,
        sortedX[2].x - sortedX[1].x,
        sortedX[3].x - sortedX[2].x
      );
      if (minGapPt > 0) {
        maxDiameterPx = Math.max(18, Math.floor(minGapPt * viewport.scale) - 4);
      }
    }

    for (const opt of detectedOptions) {
      const rect = toCircleRect(opt, maxDiameterPx);
      pushHotspot({
        id: `${region.key}__${opt.option}`,
        regionKey: region.key,
        option: opt.option,
        correctAnswer: region.correctAnswer,
        ...rect,
        layout: opt.layout,
      });
    }
  }

  return hotspots;
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNum: number;
  initialNear: boolean;
  inkKey: string;
  highlight: boolean;
  rotation: number;
  zoom: number;
  defaultWidth: number;
  defaultHeight: number;
  scrollRoot: HTMLDivElement | null;
  onVisibilityChange: (pageNum: number, ratio: number) => void;
  registerRef: (pageNum: number, el: HTMLDivElement | null) => void;
  continuousMode?: boolean;
  pageRegions?: PageMcqRegion[];
  selectedAnswers?: Record<string, McqOption>;
  onSelectHotspot?: (questionKey: string, option: McqOption) => void;
  structuredFocusList?: PageStructuredFocus[];
  dimSurroundingPaper?: boolean;
  highlightFocusColor?: 'indigo' | 'emerald';
  focusLabelPrefix?: string;
}

const PdfPageCanvas = memo(function PdfPageCanvas({
  pdfDoc,
  pageNum,
  initialNear,
  inkKey,
  highlight,
  rotation,
  zoom,
  defaultWidth,
  defaultHeight,
  scrollRoot,
  onVisibilityChange,
  registerRef,
  continuousMode = false,
  pageRegions,
  selectedAnswers,
  onSelectHotspot,
  structuredFocusList,
  dimSurroundingPaper = false,
  highlightFocusColor = 'indigo',
  focusLabelPrefix = 'Focus Area',
}: PdfPageCanvasProps) {
  const marker = useRef<[number, number] | null>(null);
  const [, redraw] = useState(0);
  const boxes = read<number[][]>(inkKey, []);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onVisibilityRef = useRef(onVisibilityChange);
  onVisibilityRef.current = onVisibilityChange;
  const registerRefLatest = useRef(registerRef);
  registerRefLatest.current = registerRef;

  const [isNearViewport, setIsNearViewport] = useState(initialNear);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number }>({
    width: defaultWidth,
    height: defaultHeight,
  });
  const [cachedTextTokens, setCachedTextTokens] = useState<{
    pdfDoc: PDFDocumentProxy;
    pageNum: number;
    tokens: RawPdfToken[];
  } | null>(null);
  const [renderedViewportState, setRenderedViewportState] = useState<{
    pdfDoc: PDFDocumentProxy;
    pageNum: number;
    viewport: ReturnType<PDFPageProxy['getViewport']>;
  } | null>(null);

  useEffect(() => {
    setBoxSize((prev) =>
      prev.width === defaultWidth && prev.height === defaultHeight
        ? prev
        : { width: defaultWidth, height: defaultHeight }
    );
  }, [defaultWidth, defaultHeight]);

  useEffect(() => {
    const el = wrapperRef.current;
    registerRefLatest.current(pageNum, el);
    return () => {
      registerRefLatest.current(pageNum, null);
    };
  }, [pageNum]);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsNearViewport(true);
            onVisibilityRef.current(pageNum, entry.intersectionRatio);
          } else {
            onVisibilityRef.current(pageNum, 0);
          }
        }
      },
      {
        root: scrollRoot,
        rootMargin: '450px 0px',
        threshold: [0, 0.15, 0.35, 0.55, 0.75],
      }
    );

    visibilityObserver.observe(el);
    return () => {
      visibilityObserver.disconnect();
    };
  }, [scrollRoot, pageNum]);

  useEffect(() => {
    if (!isNearViewport) return;

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    const scale = Math.max(0.5, zoom / 100) * 1.25;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    setRenderedViewportState(null);

    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled) return;

        const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
        const cssWidth = Math.round(viewport.width);
        const cssHeight = Math.round(viewport.height);
        setBoxSize((prev) =>
          prev.width === cssWidth && prev.height === cssHeight
            ? prev
            : { width: cssWidth, height: cssHeight }
        );

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        canvas.width = Math.round(cssWidth * dpr);
        canvas.height = Math.round(cssHeight * dpr);
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (!cancelled) {
          setRenderedViewportState({ pdfDoc, pageNum, viewport });
        }
      } catch (err) {
        const errName = err instanceof Error ? err.name : '';
        const errMsg = err instanceof Error ? err.message : '';
        if (
          cancelled ||
          errName === 'RenderingCancelledException' ||
          errMsg.toLowerCase().includes('rendering cancelled')
        ) {
          return;
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore already finished task
        }
      }
    };
  }, [pdfDoc, pageNum, rotation, zoom, isNearViewport]);

  const hasRegions = Boolean(pageRegions && pageRegions.length > 0);
  const allRegionsPrecomputed = Boolean(
    pageRegions &&
    pageRegions.length > 0 &&
    pageRegions.every((r) => r.options && r.options.length === 4)
  );

  useEffect(() => {
    if (!isNearViewport || !hasRegions || !onSelectHotspot || allRegionsPrecomputed) return;
    if (cachedTextTokens && cachedTextTokens.pdfDoc === pdfDoc && cachedTextTokens.pageNum === pageNum) {
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled) return;
        const textContent = await page.getTextContent();
        if (cancelled) return;
        const tokens = extractRawPdfTokens(
          textContent.items as Array<{
            str?: string;
            transform?: number[];
            width?: number;
            height?: number;
          }>
        );
        setCachedTextTokens({ pdfDoc, pageNum, tokens });
      } catch {
        // ignore text extraction issues
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isNearViewport,
    hasRegions,
    allRegionsPrecomputed,
    onSelectHotspot,
    pdfDoc,
    pageNum,
    cachedTextTokens,
  ]);

  const hotspots = useMemo(() => {
    if (
      !onSelectHotspot ||
      !pageRegions ||
      pageRegions.length === 0 ||
      !renderedViewportState ||
      renderedViewportState.pdfDoc !== pdfDoc ||
      renderedViewportState.pageNum !== pageNum
    ) {
      return [];
    }
    const tokens =
      cachedTextTokens && cachedTextTokens.pdfDoc === pdfDoc && cachedTextTokens.pageNum === pageNum
        ? cachedTextTokens.tokens
        : [];
    if (!allRegionsPrecomputed && tokens.length === 0) {
      return [];
    }
    return detectMcqHotspotsForPage(tokens, pageRegions, renderedViewportState.viewport);
  }, [
    onSelectHotspot,
    pageRegions,
    allRegionsPrecomputed,
    renderedViewportState,
    cachedTextTokens,
    pdfDoc,
    pageNum,
  ]);

  const structuredFocusOverlays = useMemo(() => {
    if (
      !structuredFocusList ||
      structuredFocusList.length === 0 ||
      !renderedViewportState ||
      renderedViewportState.pdfDoc !== pdfDoc ||
      renderedViewportState.pageNum !== pageNum
    ) {
      return [];
    }
    const vp = renderedViewportState.viewport;
    return structuredFocusList.map((focus) => {
      let questionRect: { top: number; height: number } | null = null;
      if (
        typeof focus.questionTopY === 'number' &&
        typeof focus.questionBottomY === 'number' &&
        focus.questionTopY > focus.questionBottomY
      ) {
        const [, pyTop] = vp.convertToViewportPoint(0, focus.questionTopY);
        const [, pyBottom] = vp.convertToViewportPoint(0, focus.questionBottomY);
        const clampedTop = Math.max(4, Math.min(vp.height - 20, pyTop));
        const clampedBottom = Math.min(vp.height - 4, Math.max(clampedTop + 20, pyBottom));
        questionRect = {
          top: clampedTop,
          height: clampedBottom - clampedTop,
        };
      }

      const subPartRects = focus.subParts
        .map((sp) => {
          const [, spTop] = vp.convertToViewportPoint(0, sp.topY);
          const [, spBottom] = vp.convertToViewportPoint(0, sp.bottomY);
          const clampedTop = Math.max(4, Math.min(vp.height - 16, spTop));
          const clampedBottom = Math.min(vp.height - 4, Math.max(clampedTop + 16, spBottom));
          return {
            label: sp.label,
            top: clampedTop,
            height: clampedBottom - clampedTop,
          };
        })
        .filter((r) => r.height > 10);

      return {
        questionNumber: focus.questionNumber,
        questionRect,
        subPartRects,
        pageHeight: vp.height,
      };
    });
  }, [structuredFocusList, renderedViewportState, pdfDoc, pageNum]);

  const primaryFocusQuestionRect =
    dimSurroundingPaper && structuredFocusOverlays.length > 0
      ? structuredFocusOverlays[0].questionRect
      : null;

  return (
    <div
      ref={wrapperRef}
      style={{ width: boxSize.width, minHeight: boxSize.height }}
      className={
        continuousMode
          ? 'relative flex items-center justify-center bg-white border-b border-slate-200 last:border-b-0 overflow-hidden shrink-0'
          : 'relative flex items-center justify-center bg-white rounded shadow-md overflow-hidden shrink-0'
      }
    >
      {boxes.map(([x, y, w, h], i) => (
        <button
          key={i}
          aria-label="Remove highlight"
          disabled={!highlight}
          className="absolute z-30 bg-yellow-300/40 disabled:pointer-events-none"
          style={{ left: x + '%', top: y + '%', width: w + '%', height: h + '%' }}
          onClick={() => {
            write(
              inkKey,
              boxes.filter((_, j) => i !== j)
            );
            redraw((i) => i + 1);
          }}
        />
      ))}
      {highlight && (
        <div
          className="absolute inset-0 z-20 touch-none cursor-crosshair"
          onPointerDown={(e) => {
            const el = e.currentTarget;
            el.setPointerCapture(e.pointerId);
            marker.current = [
              (100 * e.nativeEvent.offsetX) / el.clientWidth,
              (100 * e.nativeEvent.offsetY) / el.clientHeight,
            ];
          }}
          onPointerUp={(e) => {
            if (!marker.current) return;
            const [x, y] = marker.current;
            marker.current = null;
            const w = Math.max(
                0,
                Math.min(100, (100 * e.nativeEvent.offsetX) / e.currentTarget.clientWidth)
              ),
              h = Math.max(
                0,
                Math.min(100, (100 * e.nativeEvent.offsetY) / e.currentTarget.clientHeight)
              );
            write(inkKey, [
              ...boxes,
              [
                Math.min(x, w),
                Math.min(y, h),
                Math.max(1, Math.abs(x - w)),
                Math.max(1.5, Math.abs(y - h)),
              ],
            ]);
            redraw((i) => i + 1);
          }}
        />
      )}
      {isNearViewport ? (
        <div className="relative inline-block leading-none">
          <canvas
            ref={canvasRef}
            className={`block bg-white transition-opacity duration-150 ease-out motion-reduce:transition-none ${
              renderedViewportState?.pdfDoc === pdfDoc && renderedViewportState?.pageNum === pageNum
                ? 'opacity-100'
                : 'opacity-0'
            }`}
          />

          {/* Subtle translucent dim over non-target areas so only the question area stays the focus while keeping the whole paper visible */}
          {dimSurroundingPaper &&
            renderedViewportState?.pdfDoc === pdfDoc &&
            renderedViewportState?.pageNum === pageNum && (
              <>
                {primaryFocusQuestionRect ? (
                  <div className="pointer-events-none absolute inset-0 z-[5]">
                    {primaryFocusQuestionRect.top > 2 && (
                      <div
                        style={{ height: primaryFocusQuestionRect.top }}
                        className="absolute inset-x-0 top-0 bg-slate-900/[0.05]"
                      />
                    )}
                    <div
                      style={{
                        top: primaryFocusQuestionRect.top + primaryFocusQuestionRect.height,
                      }}
                      className="absolute inset-x-0 bottom-0 bg-slate-900/[0.05]"
                    />
                  </div>
                ) : (
                  <div className="pointer-events-none absolute inset-0 z-[5] bg-slate-900/[0.03]" />
                )}
              </>
            )}

          {/* Structured / Mark Scheme Question & Sub-part Outline Overlay */}
          {structuredFocusOverlays.length > 0 && (
            <div className="pointer-events-none absolute inset-0 z-[8]">
              {structuredFocusOverlays.map((ov, idx) => {
                const borderClass =
                  highlightFocusColor === 'emerald'
                    ? 'border-emerald-600 shadow-[0_0_0_1px_rgba(5,150,105,0.22)]'
                    : 'border-[#1E4E9C] shadow-[0_0_0_1px_rgba(30,78,156,0.22)]';
                const badgeClass =
                  highlightFocusColor === 'emerald'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#1A4380] text-white';

                return (
                  <div key={`${ov.questionNumber}-${idx}`}>
                    {ov.questionRect && (
                      <div
                        style={{
                          top: ov.questionRect.top,
                          height: ov.questionRect.height,
                        }}
                        className={`absolute inset-x-3 rounded border-2 ${borderClass}`}
                      >
                        <span
                          className={`absolute -top-3 right-2 px-2 py-0.5 rounded ${badgeClass} text-[10px] font-bold tracking-wide shadow-sm`}
                        >
                          Q{ov.questionNumber} · {focusLabelPrefix}
                        </span>
                      </div>
                    )}
                    {ov.subPartRects.map((sp) => (
                      <div
                        key={`${ov.questionNumber}-part-${sp.label}`}
                        style={{
                          top: sp.top,
                          height: sp.height,
                        }}
                        className="absolute inset-x-5 rounded border-2 border-dashed border-[#1D4B82] bg-[#1D4B82]/[0.07]"
                      >
                        <span className="absolute -top-2.5 left-2 px-2 py-0.5 rounded bg-[#0F2744] text-white text-[10px] font-bold tracking-wide shadow-sm">
                          Topic Part ({sp.label})
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {hotspots.length > 0 && onSelectHotspot && (
            <div className="pointer-events-none absolute inset-0 z-10">
              {hotspots.map((hotspot) => {
                const picked = selectedAnswers?.[hotspot.regionKey];
                const ans = hotspot.correctAnswer;
                const isPicked = picked === hotspot.option;
                const isGraded = Boolean(picked && ans);
                const isCorrect = isGraded && picked === ans;
                const isWrong = isGraded && picked !== ans;
                const isActualCorrectWhenWrong = isWrong && ans === hotspot.option;

                let boxClass = 'border border-slate-400/50 hover:border-[#1D4B82] hover:bg-[#1D4B82]/10';
                if (isPicked && isCorrect) {
                  boxClass =
                    'border-2 border-emerald-600 bg-emerald-500/20 ring-2 ring-emerald-500/25 shadow-sm';
                } else if (isPicked && isWrong) {
                  boxClass = 'border-2 border-rose-600 bg-rose-500/20 ring-2 ring-rose-500/25 shadow-sm';
                } else if (isPicked) {
                  boxClass =
                    'border-2 border-[#0F2744] bg-[#1D4B82]/15 ring-2 ring-[#1D4B82]/25 shadow-sm';
                } else if (isActualCorrectWhenWrong) {
                  boxClass = 'border-2 border-dashed border-emerald-600 bg-emerald-500/15';
                }

                return (
                  <button
                    key={hotspot.id}
                    type="button"
                    onClick={() => onSelectHotspot(hotspot.regionKey, hotspot.option)}
                    style={{
                      left: hotspot.left,
                      top: hotspot.top,
                      width: hotspot.width,
                      height: hotspot.height,
                    }}
                    title={
                      isCorrect
                        ? `Option ${hotspot.option} — Correct`
                        : isWrong
                          ? `Option ${hotspot.option} — Incorrect (Answer: ${ans})`
                          : isActualCorrectWhenWrong
                            ? `Correct Answer: ${hotspot.option}`
                            : `Select Option ${hotspot.option}`
                    }
                    className={`pointer-events-auto absolute rounded-full cursor-pointer transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4B82] ${boxClass}`}
                  >
                    {(isPicked || isActualCorrectWhenWrong) && (
                      <span
                        className={`absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full flex items-center justify-center text-white shadow-sm ${
                          isPicked && isCorrect
                            ? 'bg-emerald-600'
                            : isPicked && isWrong
                              ? 'bg-rose-600'
                              : isActualCorrectWhenWrong
                                ? 'bg-emerald-600'
                                : 'bg-[#0F2744]'
                        }`}
                      >
                        {isPicked && isWrong ? (
                          <X className="w-2.5 h-2.5 stroke-[3]" />
                        ) : (
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <span className="text-xs font-mono text-slate-400">Page {pageNum}</span>
      )}
    </div>
  );
});

interface PdfCanvasPaneProps {
  url: string | null;
  assetId?: string;
  docType?: DocType;
  targetPage: number;
  jumpNonce?: number;
  inkKey: string;
  highlight: boolean;
  rotation: number;
  zoom: number;
  paneTitle: string;
  onDownload: () => void;
  onPageChange?: (pageNum: number) => void;
  extraBottomSpace?: boolean;
  continuousMode?: boolean;
  mcqRegionsByPage?: Record<number, PageMcqRegion[]>;
  selectedAnswers?: Record<string, McqOption>;
  onSelectHotspot?: (questionKey: string, option: McqOption) => void;
  focusStructuredQuestion?: {
    questionNumber: string;
    subQuestion?: string;
  };
  msFocusQuestion?: {
    questionNumber: string;
  };
  msFocusMode?: 'question' | 'full';
  onMsSummaryLoaded?: (rows: MsSummaryRow[], mcqAnswer: McqOption | null) => void;
  packetStructuredFocusByPage?: Record<number, PageStructuredFocus[]>;
  highlightFocusColor?: 'indigo' | 'emerald';
  focusLabelPrefix?: string;
  topBanner?: ReactNode;
  headerExtra?: ReactNode;
}

function PdfCanvasPane({
  url,
  assetId,
  docType = 'QP',
  targetPage,
  jumpNonce = 0,
  inkKey,
  highlight,
  rotation,
  zoom,
  paneTitle,
  onDownload,
  onPageChange,
  extraBottomSpace = false,
  continuousMode = false,
  mcqRegionsByPage,
  selectedAnswers,
  onSelectHotspot,
  focusStructuredQuestion,
  msFocusQuestion,
  msFocusMode = 'question',
  onMsSummaryLoaded,
  packetStructuredFocusByPage,
  highlightFocusColor = 'indigo',
  focusLabelPrefix = 'Focus Area',
  topBanner,
  headerExtra,
}: PdfCanvasPaneProps) {
  const [scrollRootEl, setScrollRootEl] = useState<HTMLDivElement | null>(null);
  const pageContainerRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const visibleRatiosRef = useRef<Record<number, number>>({});
  const suppressVisibilityUntilRef = useRef(0);
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  const onMsSummaryLoadedRef = useRef(onMsSummaryLoaded);
  onMsSummaryLoadedRef.current = onMsSummaryLoaded;

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(targetPage || 1);
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const [baseSize, setBaseSize] = useState<{ width: number; height: number }>({
    width: 740,
    height: 1046,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [extractedFocusByPage, setExtractedFocusByPage] = useState<
    Record<number, PageStructuredFocus[]>
  >({});

  const focusQNum = focusStructuredQuestion?.questionNumber || '';
  const focusSubQ = focusStructuredQuestion?.subQuestion || '';
  const msFocusQNum = msFocusQuestion?.questionNumber || '';

  useEffect(() => {
    let cancelled = false;
    let activeTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    let activeDoc: PDFDocumentProxy | null = null;

    visibleRatiosRef.current = {};
    setLoading(true);
    setLoadError('');
    setPdfDoc(null);
    setNumPages(0);
    setExtractedFocusByPage({});

    (async () => {
      let tempIdbUrl: string | null = null;
      try {
        let res = url ? await fetch(url).catch(() => null) : null;
        if ((!res || !res.ok) && assetId && !assetId.startsWith('COMBINED_')) {
          tempIdbUrl = await loadPdfBlobUrlFromIndexedDB(assetId);
          if (tempIdbUrl) {
            res = await fetch(tempIdbUrl).catch(() => null);
          }
        }
        if (!res || !res.ok) {
          throw new Error(
            res ? `HTTP ${res.status} loading PDF` : 'PDF file not found in server or local storage'
          );
        }
        const arrayBuffer = await res.arrayBuffer();
        if (tempIdbUrl) {
          URL.revokeObjectURL(tempIdbUrl);
          tempIdbUrl = null;
        }
        if (cancelled) return;

        const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer.slice(0) });
        activeTask = loadingTask;
        const loadedDoc = await loadingTask.promise;
        if (cancelled) {
          void loadedDoc.cleanup();
          return;
        }

        const firstPage = await loadedDoc.getPage(1);
        if (cancelled) {
          void loadedDoc.cleanup();
          return;
        }
        const vp = firstPage.getViewport({ scale: 1.25 });
        setBaseSize({ width: Math.floor(vp.width), height: Math.floor(vp.height) });

        const initialPage = Math.min(Math.max(1, targetPage || 1), loadedDoc.numPages);
        activeDoc = loadedDoc;
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        currentPageRef.current = initialPage;
        setCurrentPage(initialPage);
        onPageChangeRef.current?.(initialPage);

        if (focusQNum) {
          try {
            const parsed = await extractQuestionPageRangesFromQpBuffer(arrayBuffer);
            if (!cancelled) {
              const normKey = normalizeQuestionNumber(focusQNum);
              const span = parsed.ranges[normKey];
              if (span) {
                const subBounds = focusSubQ
                  ? detectSubPartBoundsInQuestion(parsed.pageLinesByPage, span, focusSubQ)
                  : [];
                const byPage: Record<number, PageStructuredFocus[]> = {};
                const slices =
                  span.slices && span.slices.length > 0
                    ? span.slices
                    : Array.from({ length: Math.max(1, span.endPage - span.startPage + 1) }, (_, i) => ({
                        pageNum: span.startPage + i,
                        bottomY: 46,
                        topY: 786,
                      }));
                for (const sl of slices) {
                  byPage[sl.pageNum] = [
                    {
                      questionNumber: normKey,
                      questionBottomY: sl.bottomY,
                      questionTopY: sl.topY,
                      subParts: subBounds
                        .filter((sb) => sb.pageNum === sl.pageNum)
                        .map((sb) => ({
                          label: sb.label,
                          bottomY: sb.bottomY,
                          topY: sb.topY,
                        })),
                    },
                  ];
                }
                setExtractedFocusByPage(byPage);
              }
            }
          } catch {
            // ignore optional structured focus extraction errors
          }
        }
        if (docType === 'MS' && msFocusQNum && !continuousMode) {
          try {
            const parsedMs = await extractMarkSchemeQuestionPages(arrayBuffer);
            if (!cancelled) {
              const normKey = normalizeQuestionNumber(msFocusQNum);
              const span = parsedMs.ranges[normKey];
              const rows = parsedMs.detailsByQuestion[normKey] || [];
              const mcqAns = parsedMs.mcqAnswers[normKey] ?? null;
              const summaryRows: MsSummaryRow[] =
                rows.length > 0
                  ? rows
                  : mcqAns
                    ? [{ part: `Q${normKey}`, answer: `Correct Option: ${mcqAns}`, marks: '1' }]
                    : [];
              onMsSummaryLoadedRef.current?.(summaryRows, mcqAns);

              if (span) {
                const byPage: Record<number, PageStructuredFocus[]> = {};
                const slices =
                  span.slices && span.slices.length > 0
                    ? span.slices
                    : Array.from({ length: Math.max(1, span.endPage - span.startPage + 1) }, (_, i) => ({
                        pageNum: span.startPage + i,
                        bottomY: 46,
                        topY: 786,
                      }));
                for (const sl of slices) {
                  byPage[sl.pageNum] = [
                    {
                      questionNumber: normKey,
                      questionBottomY: sl.bottomY,
                      questionTopY: sl.topY,
                      subParts: [],
                    },
                  ];
                }
                setExtractedFocusByPage(byPage);
                if (span.startPage >= 1 && span.startPage <= loadedDoc.numPages && targetPage <= 1) {
                  currentPageRef.current = span.startPage;
                  setCurrentPage(span.startPage);
                  onPageChangeRef.current?.(span.startPage);
                  requestAnimationFrame(() => {
                    pageContainerRefs.current[span.startPage]?.scrollIntoView({
                      behavior: 'auto',
                      block: 'start',
                    });
                  });
                }
              }
            }
          } catch {
            // ignore optional MS focus extraction errors
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to render PDF in browser.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (activeTask) {
        void activeTask.destroy().catch(() => {});
      } else if (activeDoc) {
        void activeDoc.cleanup().catch(() => {});
      }
    };
  }, [url, assetId, docType, focusQNum, focusSubQ, msFocusQNum, continuousMode]);

  useEffect(() => {
    if (!pdfDoc || numPages === 0) return;
    const clamped = Math.min(Math.max(1, targetPage || 1), numPages);
    suppressVisibilityUntilRef.current = Date.now() + (jumpNonce > 0 ? 500 : 250);
    currentPageRef.current = clamped;
    setCurrentPage(clamped);
    onPageChangeRef.current?.(clamped);
    const raf = requestAnimationFrame(() => {
      const targetEl = pageContainerRefs.current[clamped];
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: jumpNonce > 0 ? 'smooth' : 'auto', block: 'start' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [pdfDoc, numPages, targetPage, jumpNonce]);

  const jumpToPage = (pageNum: number) => {
    const clamped = Math.min(Math.max(1, pageNum), Math.max(1, numPages));
    suppressVisibilityUntilRef.current = Date.now() + 500;
    currentPageRef.current = clamped;
    setCurrentPage(clamped);
    onPageChangeRef.current?.(clamped);
    const targetEl = pageContainerRefs.current[clamped];
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handlePageVisibility = useCallback((pageNum: number, ratio: number) => {
    visibleRatiosRef.current[pageNum] = ratio;
    if (Date.now() < suppressVisibilityUntilRef.current) return;

    let bestPage: number | null = null;
    let bestRatio = 0.14;
    for (const [pKey, r] of Object.entries(visibleRatiosRef.current)) {
      const pNum = Number(pKey);
      if (
        r > bestRatio + 0.01 ||
        (Math.abs(r - bestRatio) <= 0.01 && bestPage !== null && pNum < bestPage)
      ) {
        bestRatio = r;
        bestPage = pNum;
      }
    }

    if (bestPage !== null && bestPage !== currentPageRef.current) {
      currentPageRef.current = bestPage;
      setCurrentPage(bestPage);
      onPageChangeRef.current?.(bestPage);
    }
  }, []);

  const registerPageRef = useCallback((pNum: number, el: HTMLDivElement | null) => {
    pageContainerRefs.current[pNum] = el;
  }, []);

  const scaledDefaultWidth = Math.floor(baseSize.width * Math.max(0.5, zoom / 100));
  const scaledDefaultHeight = Math.floor(baseSize.height * Math.max(0.5, zoom / 100));

  return (
    <div
      className={`flex flex-col h-full ${continuousMode ? 'bg-white' : 'bg-[#ECF1F8] dark:bg-[#0E1726]'}`}
    >
      <div className="px-4 py-2 bg-white dark:bg-[#131F33] border-b border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-900 dark:text-slate-100">
        <div className="flex items-center gap-2 min-w-0">
          <FileCheck
            className={`w-3.5 h-3.5 shrink-0 ${
              docType === 'MS'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-[#1D4ED8] dark:text-[#60A5FA]'
            }`}
          />
          <span className="font-semibold truncate">{paneTitle}</span>
          <span className="px-2 py-0.5 rounded bg-[#EEF3FB] dark:bg-[#1D2F4C] text-[#1A4380] dark:text-[#93C5FD] font-mono tabular-nums text-[11px] font-semibold shrink-0">
            Page {currentPage}
            {numPages > 0 ? ` / ${numPages}` : ''}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {headerExtra}
          {numPages > 1 && (
            <div className="flex items-center bg-[#F1F5FA] dark:bg-[#1A2942] border border-slate-200 dark:border-slate-600/80 rounded-md overflow-hidden">
              <button
                type="button"
                onClick={() => jumpToPage(currentPage - 1)}
                disabled={currentPage <= 1}
                className="group p-1.5 text-slate-600 dark:text-slate-200 hover:text-[#1A4380] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#24395B] active:scale-95 disabled:opacity-35 disabled:pointer-events-none transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] cursor-pointer"
                title="Previous Page"
              >
                <ChevronLeft className="w-3.5 h-3.5 transition-transform duration-150 group-hover:-translate-x-0.5" />
              </button>
              <button
                type="button"
                onClick={() => jumpToPage(currentPage + 1)}
                disabled={currentPage >= numPages}
                className="group p-1.5 text-slate-600 dark:text-slate-200 hover:text-[#1A4380] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#24395B] active:scale-95 disabled:opacity-35 disabled:pointer-events-none border-l border-slate-200 dark:border-slate-600/80 transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] cursor-pointer"
                title="Next Page"
              >
                <ChevronRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onDownload}
            className="px-2.5 py-1 rounded bg-[#F1F5FA] dark:bg-[#1A2942] hover:bg-[#E2EAF6] dark:hover:bg-[#24395B] text-[#1A4380] dark:text-slate-100 border border-slate-200 dark:border-slate-600/80 active:scale-[0.98] flex items-center gap-1 font-semibold whitespace-nowrap transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Download PDF
          </button>
        </div>
      </div>

      {topBanner}

      <div
        data-scroll-pane={docType}
        ref={setScrollRootEl}
        className={`flex-1 overflow-auto ${
          continuousMode ? 'bg-white p-0' : 'bg-[#ECF1F8] dark:bg-[#0E1726] p-4 sm:p-6'
        } ${extraBottomSpace ? 'pb-28 sm:pb-32' : ''}`}
      >
        {loading && (
          <div className="h-full flex flex-col items-center justify-center text-slate-600 dark:text-slate-300 text-xs gap-2">
            <div className="w-6 h-6 rounded-full border-2 border-[#1A4380] dark:border-[#60A5FA] border-t-transparent animate-spin" />
            <span>Rendering verified PDF pages...</span>
          </div>
        )}

        {!loading && loadError && (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center max-w-md mx-auto">
            <AlertTriangle className="w-8 h-8 text-amber-500 mb-3" />
            <h4 className="text-sm font-bold text-slate-950 dark:text-white">
              Direct Browser Preview Unavailable
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
              {loadError}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onDownload}
                className="px-3.5 py-2 rounded-md bg-[#1A4380] hover:bg-[#2255A2] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Download PDF
              </button>
              {url && url.startsWith('http') && (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-md bg-white dark:bg-[#1A2942] border border-slate-300 dark:border-slate-600 hover:bg-slate-50 text-slate-900 dark:text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open Source Link
                </a>
              )}
            </div>
          </div>
        )}

        {!loading && !loadError && pdfDoc && numPages > 0 && (
          <div
            className={
              continuousMode
                ? 'flex flex-col items-center min-w-max gap-0 bg-white'
                : 'flex flex-col items-center min-w-max gap-4'
            }
          >
            {Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => {
              const focusList = packetStructuredFocusByPage?.[pageNum] || extractedFocusByPage[pageNum];
              const shouldShowFocus = docType === 'MS' ? msFocusMode === 'question' : true;
              const shouldDim =
                docType === 'MS'
                  ? msFocusMode === 'question' &&
                    Boolean(
                      msFocusQNum ||
                      (packetStructuredFocusByPage &&
                        Object.keys(packetStructuredFocusByPage).length > 0)
                    )
                  : Boolean(focusQNum) && !continuousMode;
              return (
                <PdfPageCanvas
                  key={pageNum}
                  pdfDoc={pdfDoc}
                  pageNum={pageNum}
                  initialNear={Math.abs(pageNum - (targetPage || 1)) <= 2}
                  inkKey={inkKey + ':' + pageNum}
                  highlight={highlight}
                  rotation={rotation}
                  zoom={zoom}
                  defaultWidth={scaledDefaultWidth}
                  defaultHeight={scaledDefaultHeight}
                  scrollRoot={scrollRootEl}
                  onVisibilityChange={handlePageVisibility}
                  registerRef={registerPageRef}
                  continuousMode={continuousMode}
                  pageRegions={mcqRegionsByPage?.[pageNum]}
                  selectedAnswers={selectedAnswers}
                  onSelectHotspot={onSelectHotspot}
                  structuredFocusList={shouldShowFocus ? focusList : undefined}
                  dimSurroundingPaper={shouldDim}
                  highlightFocusColor={highlightFocusColor}
                  focusLabelPrefix={focusLabelPrefix}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function PdfViewerModal({
  owner,
  exam,
  viewerContext,
  onClose,
  onToggleBookmark,
  isBookmarked,
  onToggleCompleted,
  isCompleted,
  isAttempted = false,
  onMarkAttempted,
  onReportIssue,
  onNavigateQueue,
  hasPrevQueue = false,
  hasNextQueue = false,
  queuePositionLabel,
}: PdfViewerModalProps) {
  const [renderedContext, setRenderedContext] = useState<ViewerContext | null>(viewerContext);
  const [isDialogVisible, setIsDialogVisible] = useState(Boolean(viewerContext));

  useEffect(() => {
    if (viewerContext) {
      setRenderedContext(viewerContext);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setIsDialogVisible(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    } else {
      setIsDialogVisible(false);
      const timer = window.setTimeout(() => {
        setRenderedContext(null);
      }, 180);
      return () => window.clearTimeout(timer);
    }
  }, [viewerContext]);

  const activeContext = viewerContext ?? renderedContext;

  const settings = 'syllabex:pdf:' + owner;
  const [zoom, setZoom] = useState(() => read(settings + ':zoom', 100));
  const [rotation, rotate] = useState(0);
  const [ratio, resize] = useState(() => read(settings + ':ratio', 50));
  const [synced, sync] = useState(false);
  const start = useRef([0, 0]);
  const ignore = useRef<Element | null>(null);
  const [highlight, highlighting] = useState(false);

  useEffect(() => {
    write(settings + ':zoom', zoom);
    write(settings + ':ratio', ratio);
  }, [zoom, ratio, settings]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [splitMarkScheme, setSplitMarkScheme] = useState(false);
  const [msAnswerRevealed, setMsAnswerRevealed] = useState(true);
  const [mobileSplitPane, setMobileSplitPane] = useState<'QP' | 'MS'>('QP');
  const [mcqOverlayOpen, setMcqOverlayOpen] = useState(true);
  const [currentQpPage, setCurrentQpPage] = useState(1);
  const [activeDocTab, setActiveDocTab] = useState<DocType>('QP');
  const [qpJumpState, setQpJumpState] = useState<{ page: number; nonce: number }>({
    page: 1,
    nonce: 0,
  });
  const [msJumpState, setMsJumpState] = useState<{ page: number; nonce: number }>({
    page: 1,
    nonce: 0,
  });
  const [syncPacketMs, setSyncPacketMs] = useState(true);
  const [msFocusMode, setMsFocusMode] = useState<'question' | 'full'>('question');
  const [showAnswerStrip, setShowAnswerStrip] = useState(true);
  const [singlePaperMsRows, setSinglePaperMsRows] = useState<MsSummaryRow[]>([]);
  const [singlePaperMcqAnswer, setSinglePaperMcqAnswer] = useState<McqOption | null>(null);

  const hasMsAsset = Boolean(
    activeContext?.msAsset &&
    activeContext.msAsset.sourceType !== 'UNAVAILABLE' &&
    (activeContext.msAsset.url || activeContext.msAsset.hasIndexedDbBlob)
  );
  const showSideBySideMs = Boolean(activeContext && splitMarkScheme && hasMsAsset);

  const [renderSplitMsPane, setRenderSplitMsPane] = useState(false);
  const [splitMsVisible, setSplitMsVisible] = useState(false);

  useEffect(() => {
    if (showSideBySideMs) {
      setRenderSplitMsPane(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setSplitMsVisible(true);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    } else {
      setSplitMsVisible(false);
      const timer = window.setTimeout(() => {
        setRenderSplitMsPane(false);
      }, 320);
      return () => window.clearTimeout(timer);
    }
  }, [showSideBySideMs]);

  const mcqStorageKey = activeContext
    ? `alv_mcq_ans_${activeContext.paper?.paperId || activeContext.record.paperId}`
    : '';

  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, McqOption>>({});
  const [yearlyMsKey, setYearlyMsKey] = useState<Record<string, McqOption>>({});
  const [yearlyQpRanges, setYearlyQpRanges] = useState<Record<string, QuestionPageSpan>>({});

  useEffect(() => {
    if (!mcqStorageKey) {
      setSelectedAnswers({});
      return;
    }
    try {
      const raw = localStorage.getItem(mcqStorageKey);
      setSelectedAnswers(raw ? (JSON.parse(raw) as Record<string, McqOption>) : {});
    } catch {
      setSelectedAnswers({});
    }
  }, [mcqStorageKey]);

  useEffect(() => {
    if (!activeContext) {
      setYearlyMsKey({});
      setYearlyQpRanges({});
      setSinglePaperMsRows([]);
      setSinglePaperMcqAnswer(null);
      setRenderSplitMsPane(false);
      setSplitMsVisible(false);
      return;
    }
    if (!viewerContext) return;
    const initType = viewerContext.initialDocType || 'QP';
    const initialQpPage =
      !viewerContext.topicObj && !exam
        ? read(settings + ':page:' + viewerContext.record.paperId, viewerContext.qpPage || 1)
        : viewerContext.qpPage || 1;
    const initialMsPage = viewerContext.msPage || 1;
    const isMcq = isMcqPaperOne(viewerContext);
    const shouldStartSplit = Boolean(viewerContext.openSplitMs) && initType === 'QP';
    setActiveDocTab(initType);
    // Spoiler-safe default: start centered on QP unless explicitly opened in Split MS mode
    setSplitMarkScheme(shouldStartSplit);
    setRenderSplitMsPane(shouldStartSplit);
    setSplitMsVisible(shouldStartSplit);
    setMcqOverlayOpen(initType === 'QP' && isMcq);
    setCurrentQpPage(initialQpPage);
    setQpJumpState({ page: initialQpPage, nonce: 0 });
    setMsJumpState({ page: initialMsPage, nonce: 0 });
    setSyncPacketMs(true);
    setMsFocusMode('question');
    setShowAnswerStrip(true);
    setSinglePaperMsRows([]);
    setSinglePaperMcqAnswer(null);
    setMobileSplitPane('QP');
    rotate(0);
  }, [viewerContext, activeContext]);

  const handleSelectMcqOption = useCallback(
    (key: string, option: McqOption) => {
      if (!mcqStorageKey) return;
      setSelectedAnswers((prev) => {
        const next = { ...prev };
        if (next[key] === option) {
          delete next[key];
        } else {
          next[key] = option;
        }
        try {
          localStorage.setItem(mcqStorageKey, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [mcqStorageKey]
  );

  const handleResetMcqAnswers = useCallback(() => {
    if (!mcqStorageKey) return;
    setSelectedAnswers({});
    try {
      localStorage.removeItem(mcqStorageKey);
    } catch {
      // ignore
    }
  }, [mcqStorageKey]);

  const handleYearlyDataLoaded = useCallback(
    (msKey: Record<string, McqOption>, qpRanges: Record<string, QuestionPageSpan>) => {
      setYearlyMsKey(msKey);
      setYearlyQpRanges(qpRanges);
    },
    []
  );

  const isStructuredMode = activeContext ? isStructuredQuestionContext(activeContext) : false;
  const isMcqP1 = !exam && activeContext ? isMcqPaperOne(activeContext) : false;

  const mcqRegionsByPage = useMemo<Record<number, PageMcqRegion[]>>(() => {
    if (!activeContext || !isMcqP1) return {};
    const byPage: Record<number, PageMcqRegion[]> = {};
    const pushRegion = (pageNum: number, region: PageMcqRegion) => {
      if (!byPage[pageNum]) byPage[pageNum] = [];
      byPage[pageNum].push(region);
    };

    const packetItems = activeContext.mcqPacketItems;
    if (packetItems && packetItems.length > 0) {
      for (const item of packetItems) {
        if (
          item.subjectCode === '9709' ||
          !item.component.startsWith('1') ||
          item.questionType === 'Structured'
        ) {
          continue;
        }
        if (item.qpPageRegions && item.qpPageRegions.length > 0) {
          for (const reg of item.qpPageRegions) {
            pushRegion(reg.pageNum, {
              key: item.questionId,
              bottomY: reg.bottomY,
              topY: reg.topY,
              correctAnswer: item.correctAnswer ?? null,
              options: reg.options,
            });
          }
        } else {
          const endPage = item.qpEndPage || item.qpStartPage;
          for (let p = item.qpStartPage; p <= endPage; p++) {
            pushRegion(p, {
              key: item.questionId,
              bottomY: 0,
              topY: 9999,
              correctAnswer: item.correctAnswer ?? null,
            });
          }
        }
      }
      return byPage;
    }

    for (const [qStr, span] of Object.entries(yearlyQpRanges)) {
      const ans = yearlyMsKey[qStr] ?? null;
      if (span.slices && span.slices.length > 0) {
        for (const s of span.slices) {
          pushRegion(s.pageNum, {
            key: qStr,
            bottomY: s.bottomY,
            topY: s.topY,
            correctAnswer: ans,
          });
        }
      } else {
        for (let p = span.startPage; p <= span.endPage; p++) {
          pushRegion(p, {
            key: qStr,
            bottomY: 0,
            topY: 9999,
            correctAnswer: ans,
          });
        }
      }
    }

    return byPage;
  }, [activeContext, isMcqP1, yearlyQpRanges, yearlyMsKey]);

  const packetStructuredFocusByPage = useMemo<Record<number, PageStructuredFocus[]>>(() => {
    if (!activeContext?.mcqPacketItems || activeContext.mcqPacketItems.length === 0) return {};
    const byPage: Record<number, PageStructuredFocus[]> = {};
    for (const item of activeContext.mcqPacketItems) {
      if (!item.qpPageRegions) continue;
      for (const reg of item.qpPageRegions) {
        if (reg.subPartRegions && reg.subPartRegions.length > 0) {
          if (!byPage[reg.pageNum]) byPage[reg.pageNum] = [];
          byPage[reg.pageNum].push({
            questionNumber: item.questionNumber,
            subParts: reg.subPartRegions,
          });
        }
      }
    }
    return byPage;
  }, [activeContext]);

  const handleMsSummaryLoaded = useCallback((rows: MsSummaryRow[], mcqAns: McqOption | null) => {
    setSinglePaperMsRows(rows);
    setSinglePaperMcqAnswer(mcqAns);
  }, []);

  const packetItems = activeContext?.mcqPacketItems || [];
  const isPacketContinuous = packetItems.length > 0;

  const activePacketIndex = useMemo(() => {
    if (!isPacketContinuous) return -1;
    const found = packetItems.findIndex((item) => {
      const endP = item.qpEndPage || item.qpStartPage;
      return currentQpPage >= item.qpStartPage && currentQpPage <= endP;
    });
    return found !== -1 ? found : 0;
  }, [isPacketContinuous, packetItems, currentQpPage]);

  const activePacketItem =
    activePacketIndex >= 0 && activePacketIndex < packetItems.length
      ? packetItems[activePacketIndex]
      : null;

  const packetMsFocusByPage = useMemo<Record<number, PageStructuredFocus[]>>(() => {
    if (!activePacketItem?.msPageRegions || activePacketItem.msPageRegions.length === 0) return {};
    const byPage: Record<number, PageStructuredFocus[]> = {};
    for (const reg of activePacketItem.msPageRegions) {
      if (!byPage[reg.pageNum]) byPage[reg.pageNum] = [];
      byPage[reg.pageNum].push({
        questionNumber: activePacketItem.questionNumber,
        questionBottomY: reg.bottomY,
        questionTopY: reg.topY,
        subParts: [],
      });
    }
    return byPage;
  }, [activePacketItem]);

  const jumpToPacketItem = useCallback(
    (index: number) => {
      if (index < 0 || index >= packetItems.length) return;
      const target = packetItems[index];
      setCurrentQpPage(target.qpStartPage);
      setQpJumpState((prev) => ({ page: target.qpStartPage, nonce: prev.nonce + 1 }));
      if (syncPacketMs && target.msStartPage) {
        setMsJumpState((prev) => ({ page: target.msStartPage!, nonce: prev.nonce + 1 }));
      }
    },
    [packetItems, syncPacketMs]
  );

  useEffect(() => {
    if (!isPacketContinuous || !syncPacketMs || !splitMarkScheme || !activePacketItem?.msStartPage) {
      return;
    }
    const targetMs = activePacketItem.msStartPage;
    setMsJumpState((prev) =>
      prev.page === targetMs ? prev : { page: targetMs, nonce: prev.nonce + 1 }
    );
  }, [
    isPacketContinuous,
    syncPacketMs,
    splitMarkScheme,
    activePacketItem?.questionId,
    activePacketItem?.msStartPage,
  ]);

  useEffect(() => {
    if (!viewerContext) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'm' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (!viewerContext.msAsset || viewerContext.msAsset.sourceType === 'UNAVAILABLE') return;
        e.preventDefault();
        setActiveDocTab('QP');
        setSplitMarkScheme((prev) => !prev);
      } else if (e.key === 'ArrowLeft' && isPacketContinuous && activePacketIndex > 0) {
        e.preventDefault();
        jumpToPacketItem(activePacketIndex - 1);
      } else if (
        e.key === 'ArrowRight' &&
        isPacketContinuous &&
        activePacketIndex >= 0 &&
        activePacketIndex < packetItems.length - 1
      ) {
        e.preventDefault();
        jumpToPacketItem(activePacketIndex + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    viewerContext,
    onClose,
    isPacketContinuous,
    activePacketIndex,
    packetItems.length,
    jumpToPacketItem,
  ]);

  const activeMsRows: MsSummaryRow[] = useMemo(() => {
    if (!activeContext) return [];
    if (isPacketContinuous && activePacketItem?.msSummaryRows) {
      return activePacketItem.msSummaryRows;
    }
    if (singlePaperMsRows.length > 0) return singlePaperMsRows;
    if (isMcqP1 && isTopicalRecord(activeContext.record)) {
      const qKey = normalizeQuestionNumber(activeContext.record.questionNumber);
      const ans = yearlyMsKey[qKey] ?? singlePaperMcqAnswer;
      if (ans) {
        return [{ part: `Q${qKey}`, answer: `Correct Option: ${ans}`, marks: '1' }];
      }
    }
    return [];
  }, [
    activeContext,
    isPacketContinuous,
    activePacketItem,
    singlePaperMsRows,
    isMcqP1,
    yearlyMsKey,
    singlePaperMcqAnswer,
  ]);

  if (!activeContext) return null;

  const {
    record,
    paper,
    qpAsset,
    msAsset,
    erAsset,
    gtAsset,
    insertAsset,
    qpPage = 1,
    msPage = 1,
    topicObj,
  } = activeContext;
  const subjectMeta = RELATIONAL_SUBJECTS[record.subjectCode] || RELATIONAL_SUBJECTS['9709'];
  const paperTypeMeta = getPaperTypeMeta(record.subjectCode, record.component);
  const recordId = isTopicalRecord(record) ? record.questionId : record.paperId;
  const effectivePubStatus = record.publicationStatus || paper?.publicationStatus || 'AUTHORISED';
  const isReferenceOnly = effectivePubStatus === 'REFERENCE_ONLY' || effectivePubStatus === 'RESTRICTED';

  const getAssetForType = (type: DocType): PdfAsset | null => {
    if (type === 'QP') return qpAsset;
    if (type === 'MS') return msAsset;
    if (type === 'ER') return erAsset;
    if (type === 'GT') return gtAsset ?? null;
    if (type === 'IN') return insertAsset;
    return null;
  };

  const getPageForType = (type: DocType): number => {
    if (type === 'QP') return qpJumpState.page || qpPage || 1;
    if (type === 'MS') return msJumpState.page || msPage || 1;
    return 1;
  };

  const handleVerifiedDownload = async (docType: DocType) => {
    const asset = getAssetForType(docType);
    if (!asset || asset.sourceType === 'UNAVAILABLE') return;
    let href = asset.url;
    let isTempBlob = false;
    if (!href && !asset.assetId.startsWith('COMBINED_')) {
      href = await loadPdfBlobUrlFromIndexedDB(asset.assetId);
      isTempBlob = Boolean(href);
    }
    if (!href) return;

    const a = document.createElement('a');
    a.href = href;
    a.download = asset.fileName || `${record.paperId}_${docType}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    if (isTempBlob) {
      const urlToRevoke = href;
      setTimeout(() => URL.revokeObjectURL(urlToRevoke), 10000);
    }
  };

  const activeSubPartHighlight =
    (isPacketContinuous ? activePacketItem?.subQuestion : undefined) ||
    (isTopicalRecord(record) ? record.subQuestion : '');

  const activeFocusQNum =
    (isPacketContinuous ? activePacketItem?.questionNumber : undefined) ||
    (isTopicalRecord(record) ? record.questionNumber : '');

  const isRowMatchingTopicSubPart = (partLabel: string): boolean => {
    if (!activeSubPartHighlight) return false;
    const cleanTarget = activeSubPartHighlight.toLowerCase().replace(/[()\s]+/g, '');
    const cleanPart = partLabel.toLowerCase().replace(/[()\s]+/g, '');
    if (!cleanTarget || !cleanPart) return false;
    const targets = cleanTarget.split(',').filter(Boolean);
    return targets.some(
      (t) => cleanPart === t || cleanPart.startsWith(t) || cleanPart.includes(`(${t})`)
    );
  };

  const renderMsSummaryBanner = () => {
    if (activeMsRows.length === 0) return null;
    return (
      <div className="bg-emerald-50/90 dark:bg-emerald-950/35 border-b border-emerald-200/80 dark:border-emerald-800/60 text-slate-900 dark:text-slate-100 text-xs">
        <div className="px-4 py-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpenCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span className="font-semibold text-emerald-950 dark:text-emerald-100 truncate">
              Official Answer Key{activeFocusQNum ? ` · Q${activeFocusQNum}` : ''}
            </span>
            <span className="text-[11px] text-emerald-700 dark:text-emerald-300 font-mono tabular-nums shrink-0">
              {activeMsRows.length} marking point{activeMsRows.length === 1 ? '' : 's'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowAnswerStrip((prev) => !prev)}
            className="px-2 py-0.5 rounded bg-white dark:bg-[#192A44] hover:bg-emerald-100/80 dark:hover:bg-[#22395B] border border-emerald-200 dark:border-emerald-700/70 text-emerald-900 dark:text-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-[0.98] transition-[background-color,color,transform] duration-150 cursor-pointer"
          >
            {showAnswerStrip ? (
              <>
                Hide Key <ChevronUp className="w-3 h-3" />
              </>
            ) : (
              <>
                Show Key <ChevronDown className="w-3 h-3" />
              </>
            )}
          </button>
        </div>

        {showAnswerStrip && (
          <div className="px-4 pb-2.5 max-h-40 overflow-y-auto space-y-1">
            {activeMsRows.map((row, idx) => {
              const isTopicSub = isRowMatchingTopicSubPart(row.part);
              return (
                <div
                  key={`${row.part}-${idx}`}
                  className={`px-2.5 py-1.5 rounded flex items-start justify-between gap-3 ${
                    isTopicSub
                      ? 'bg-[#EEF4FF] dark:bg-[#1C3357] border border-[#93C5FD] dark:border-[#3B82F6] text-slate-950 dark:text-white'
                      : 'bg-white dark:bg-[#131F33] border border-emerald-200/70 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className={`font-mono font-bold text-[11px] shrink-0 px-1.5 py-0.5 rounded ${
                        isTopicSub
                          ? 'bg-[#1A4380] dark:bg-[#2563EB] text-white'
                          : 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200'
                      }`}
                    >
                      {row.part || '—'}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs leading-snug break-words">{row.answer}</p>
                      {row.guidance && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug break-words">
                          Guidance: {row.guidance}
                        </p>
                      )}
                    </div>
                  </div>
                  {row.marks && (
                    <span className="font-mono font-bold text-[11px] text-emerald-700 dark:text-emerald-300 shrink-0 tabular-nums">
                      [{row.marks}]
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderDocumentPane = (docType: DocType, paneTitle: string) => {
    const asset = getAssetForType(docType);
    const pageNum = getPageForType(docType);
    const isAvailable = Boolean(
      asset && asset.sourceType !== 'UNAVAILABLE' && (asset.url || asset.hasIndexedDbBlob)
    );

    if (!isAvailable || !asset) {
      return (
        <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-[#F6F8FC] dark:bg-[#0F172A]">
          <div className="w-12 h-12 rounded-lg bg-amber-50 dark:bg-[#192841] border border-amber-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center mb-4">
            <AlertTriangle className="w-6 h-6 text-amber-500" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Pending Verification · No PDF Attached
          </p>
          <h3 className="text-base font-bold text-slate-950 dark:text-white mt-2">
            {paneTitle} Not Yet Uploaded
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 max-w-md leading-relaxed">
            Syllabex never displays placeholder or fabricated PDFs.
            {docType === 'QP' && qpPage ? ` Target index reference: Question Paper Page ${qpPage}.` : ''}
            {docType === 'MS' && msPage ? ` Target index reference: Mark Scheme Page ${msPage}.` : ''}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-3 font-mono tabular-nums">
            Expected asset: {record.paperId}_{docType.toLowerCase()}.pdf
          </p>
        </div>
      );
    }

    const enableDirectMcqHotspots = docType === 'QP' && isMcqP1;
    const focusStructuredQuestion =
      docType === 'QP' && isStructuredMode && !isPacketContinuous && isTopicalRecord(record)
        ? {
            questionNumber: record.questionNumber,
            subQuestion: record.subQuestion || undefined,
          }
        : undefined;

    const msFocusQuestion =
      docType === 'MS' && !isPacketContinuous && isTopicalRecord(record)
        ? { questionNumber: record.questionNumber }
        : undefined;

    const msHeaderToggle =
      docType === 'MS' && (Boolean(msFocusQuestion) || Object.keys(packetMsFocusByPage).length > 0) ? (
        <div className="flex items-center bg-[#F1F5FA] dark:bg-[#1A2942] border border-slate-200 dark:border-slate-600/80 rounded p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setMsFocusMode('question')}
            className={`px-2 py-0.5 rounded font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer ${
              msFocusMode === 'question'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-[#24395B]'
            }`}
          >
            This Q Only
          </button>
          <button
            type="button"
            onClick={() => setMsFocusMode('full')}
            className={`px-2 py-0.5 rounded font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.98] whitespace-nowrap cursor-pointer ${
              msFocusMode === 'full'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-[#24395B]'
            }`}
          >
            Full MS
          </button>
        </div>
      ) : null;

    return (
      <PdfCanvasPane
        url={asset.url}
        assetId={asset.assetId}
        docType={docType}
        targetPage={pageNum}
        jumpNonce={docType === 'QP' ? qpJumpState.nonce : docType === 'MS' ? msJumpState.nonce : 0}
        inkKey={settings + ':' + asset.assetId + ':' + rotation}
        highlight={highlight}
        rotation={rotation}
        zoom={zoom}
        paneTitle={paneTitle}
        onDownload={() => handleVerifiedDownload(docType)}
        onPageChange={
          docType === 'QP'
            ? (page) => {
                setCurrentQpPage(page);
                if (!exam && !activeContext.topicObj) write(settings + ':page:' + record.paperId, page);
              }
            : undefined
        }
        extraBottomSpace={enableDirectMcqHotspots && docType === 'QP'}
        continuousMode={isPacketContinuous}
        mcqRegionsByPage={enableDirectMcqHotspots ? mcqRegionsByPage : undefined}
        selectedAnswers={enableDirectMcqHotspots ? selectedAnswers : undefined}
        onSelectHotspot={enableDirectMcqHotspots ? handleSelectMcqOption : undefined}
        focusStructuredQuestion={focusStructuredQuestion}
        msFocusQuestion={msFocusQuestion}
        msFocusMode={msFocusMode}
        onMsSummaryLoaded={docType === 'MS' && !isPacketContinuous ? handleMsSummaryLoaded : undefined}
        packetStructuredFocusByPage={
          docType === 'QP' && isPacketContinuous
            ? packetStructuredFocusByPage
            : docType === 'MS' && isPacketContinuous
              ? packetMsFocusByPage
              : undefined
        }
        highlightFocusColor={docType === 'MS' ? 'emerald' : 'indigo'}
        focusLabelPrefix={docType === 'MS' ? 'Mark Scheme' : 'Focus Area'}
        topBanner={docType === 'MS' ? renderMsSummaryBanner() : undefined}
        headerExtra={msHeaderToggle}
      />
    );
  };

  const activeAsset = getAssetForType(showSideBySideMs ? 'QP' : activeDocTab);
  const canDownloadActive =
    !isReferenceOnly &&
    Boolean(activeAsset && activeAsset.url && activeAsset.sourceType !== 'UNAVAILABLE');
  const availableTabs: DocType[] = (() => {
    if (topicObj) return hasMsAsset ? ['QP', 'MS'] : ['QP'];
    const tabs: DocType[] = ['QP'];
    if (hasMsAsset) tabs.push('MS');
    if (paper?.hasInsert || insertAsset) tabs.push('IN');
    if (erAsset) tabs.push('ER');
    if (gtAsset) tabs.push('GT');
    return tabs;
  })();

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      className={`fixed inset-0 z-50 bg-slate-900/55 dark:bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 transition-opacity duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
        isDialogVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`bg-white dark:bg-[#162235] border border-slate-200 dark:border-slate-700/80 shadow-2xl flex flex-col overflow-hidden transition-[opacity,transform,width,height,max-width,border-radius] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
          isFullscreen ? 'w-full h-full rounded-none' : 'w-full max-w-7xl h-[92vh] rounded-lg'
        } ${isDialogVisible ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-[0.985] translate-y-2'}`}
      >
        <div className="px-4 py-3 bg-[#F6F9FD] dark:bg-[#131F33] border-b border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`px-2 py-0.5 rounded border text-xs font-mono font-bold tabular-nums shrink-0 ${subjectMeta.badgeClass}`}
            >
              {record.subjectCode}/{record.component}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-slate-950 dark:text-white truncate">
                  {topicObj ? topicObj.topicName : paper?.componentTitle || `Paper ${record.component}`}
                </h2>
                {isStructuredMode && isTopicalRecord(record) && record.subQuestion && (
                  <span className="text-[#1A4380] dark:text-[#60A5FA] text-[11px] font-semibold">
                    · Topic Part ({record.subQuestion}) Outlined
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-300 tabular-nums truncate">
                {record.year} {record.session}
                {record.component !== 'Topical' ? ` · ${paperTypeMeta.shortLabel}` : ''}
                {isTopicalRecord(record)
                  ? ` · Q${record.questionNumber}${record.subQuestion ? `(${record.subQuestion})` : ''} · QP p.${qpPage}${hasMsAsset ? ` · MS p.${msPage}` : ''}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {availableTabs.length > 1 && (
              <div className="flex items-center bg-[#E8EEF7] dark:bg-[#1C2C47] p-1 rounded-md text-xs font-semibold">
                {availableTabs.map((tab) => (
                  <button
                    key={tab}
                    onClick={() => {
                      setActiveDocTab(tab);
                      if (tab !== 'QP') {
                        setSplitMarkScheme(false);
                      }
                    }}
                    className={`px-2.5 py-1 rounded transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer ${
                      (showSideBySideMs ? 'QP' : activeDocTab) === tab
                        ? 'bg-[#1A4380] dark:bg-[#2563EB] text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-white/70 dark:hover:bg-[#24395B]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            )}

            {onNavigateQueue && (
              <div className="flex items-center bg-white dark:bg-[#1C2C47] border border-slate-200 dark:border-slate-600/80 rounded-md overflow-hidden">
                <button
                  type="button"
                  disabled={!hasPrevQueue}
                  onClick={() => onNavigateQueue('prev')}
                  className="px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#24395B] disabled:opacity-35 inline-flex items-center gap-0.5 cursor-pointer"
                  title="Previous question"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Prev</span>
                </button>
                {queuePositionLabel && (
                  <span className="px-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-300 border-x border-slate-200 dark:border-slate-600/80">
                    {queuePositionLabel}
                  </span>
                )}
                <button
                  type="button"
                  disabled={!hasNextQueue}
                  onClick={() => onNavigateQueue('next')}
                  className="px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#24395B] disabled:opacity-35 inline-flex items-center gap-0.5 cursor-pointer"
                  title="Next question"
                >
                  <span className="hidden sm:inline">Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {hasMsAsset && !isReferenceOnly && (
              <button
                type="button"
                onClick={() => {
                  setActiveDocTab('QP');
                  setSplitMarkScheme((prev) => !prev);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 border transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer ${
                  showSideBySideMs
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 dark:border-emerald-500 shadow-xs'
                    : 'bg-white dark:bg-[#1C2C47] text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-600 hover:bg-[#EDF3FC] dark:hover:bg-[#24395B] hover:border-indigo-500/50 dark:hover:border-indigo-400'
                }`}
                title="Toggle side-by-side Mark Scheme (Shortcut: M)"
              >
                <Columns className="w-3.5 h-3.5" />
                <span>{showSideBySideMs ? 'Split View: ON' : 'Split QP + MS'}</span>
                <kbd className="hidden md:inline-block px-1 rounded bg-slate-500/20 text-[10px] font-mono">
                  M
                </kbd>
              </button>
            )}

            {showSideBySideMs && !isReferenceOnly && (
              <button
                type="button"
                onClick={() => setMsAnswerRevealed((prev) => !prev)}
                className="px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 border bg-white dark:bg-[#1C2C47] text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-[#24395B] whitespace-nowrap shrink-0 cursor-pointer"
                title={
                  msAnswerRevealed
                    ? 'Hide Mark Scheme answers while attempting'
                    : 'Reveal Mark Scheme answers'
                }
              >
                {msAnswerRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{msAnswerRevealed ? 'Hide Answer' : 'Reveal Answer'}</span>
              </button>
            )}

            {isMcqP1 && !isReferenceOnly && (
              <button
                type="button"
                onClick={() => {
                  setActiveDocTab('QP');
                  setMcqOverlayOpen((prev) => !prev);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 border transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer ${
                  mcqOverlayOpen && activeDocTab === 'QP'
                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
                    : 'bg-white dark:bg-[#1C2C47] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-[#24395B]'
                }`}
                title="Toggle floating MCQ Answer Sheet"
              >
                <ListChecks className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {mcqOverlayOpen && activeDocTab === 'QP' ? 'MCQ Sheet: ON' : 'MCQ Sheet'}
                </span>
              </button>
            )}

            {!isReferenceOnly && (
              <div className="flex items-center bg-white dark:bg-[#1C2C47] border border-slate-200 dark:border-slate-600/80 rounded-md overflow-hidden">
                <button
                  onClick={() => setZoom((z) => Math.max(75, z - 15))}
                  className="p-1.5 text-slate-600 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#24395B] active:scale-95 transition-[color,background-color,transform] duration-150 cursor-pointer"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="px-2 text-xs font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                  {zoom}%
                </span>
                <button
                  onClick={() => setZoom((z) => Math.min(175, z + 15))}
                  className="p-1.5 text-slate-600 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#24395B] active:scale-95 transition-[color,background-color,transform] duration-150 cursor-pointer"
                  title="Zoom In"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setZoom(100)}
                  className="p-1.5 text-slate-500 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#24395B] active:scale-95 border-l border-slate-200 dark:border-slate-600/80 transition-[color,background-color,transform] duration-150 cursor-pointer"
                  title="Reset Zoom"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              onClick={() => onToggleBookmark(recordId)}
              className={`p-2 rounded-md border transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 cursor-pointer ${
                isBookmarked
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
                  : 'bg-white dark:bg-[#1C2C47] border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#24395B]'
              }`}
              title={isBookmarked ? 'Remove Bookmark' : 'Bookmark'}
            >
              <Bookmark className="w-4 h-4" fill={isBookmarked ? 'currentColor' : 'none'} />
            </button>

            {onMarkAttempted && (
              <button
                type="button"
                onClick={() => onMarkAttempted(recordId)}
                className={`p-2 rounded-md border transition-[background-color,border-color,color,transform] duration-150 active:scale-95 cursor-pointer ${
                  isAttempted && !isCompleted
                    ? 'bg-amber-500 hover:bg-amber-600 text-white border-amber-500'
                    : 'bg-white dark:bg-[#1C2C47] border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#24395B]'
                }`}
                title="Mark Attempted"
              >
                <PenLine className="w-4 h-4" />
              </button>
            )}

            <button
              onClick={() => onToggleCompleted(recordId)}
              className={`p-2 rounded-md border transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 cursor-pointer ${
                isCompleted
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                  : 'bg-white dark:bg-[#1C2C47] border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#24395B]'
              }`}
              title={isCompleted ? 'Completed' : 'Mark Completed'}
            >
              <CheckCircle2 className="w-4 h-4" />
            </button>

            {onReportIssue && (
              <button
                type="button"
                onClick={() =>
                  onReportIssue(
                    recordId,
                    isTopicalRecord(record) ? 'QUESTION' : 'PAPER',
                    `${record.subjectCode}/${record.component} ${record.session} ${record.year}${
                      isTopicalRecord(record) ? ` Q${record.questionNumber}` : ''
                    }`
                  )
                }
                className="p-2 rounded-md bg-white dark:bg-[#1C2C47] border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-[#24395B] transition cursor-pointer"
                title="Report an issue with this question or mark scheme"
              >
                <Flag className="w-4 h-4" />
              </button>
            )}

            {canDownloadActive ? (
              <button
                onClick={() => handleVerifiedDownload(showSideBySideMs ? 'QP' : activeDocTab)}
                className="px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-[background-color,transform] duration-150 active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Download</span>
              </button>
            ) : !isReferenceOnly ? (
              <span
                className="px-3 py-1.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-300 text-xs font-semibold cursor-not-allowed whitespace-nowrap shrink-0"
                title="No verified PDF attached yet"
              >
                PDF Pending
              </span>
            ) : null}

            <button
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="p-2 rounded-md bg-white dark:bg-[#1C2C47] border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#24395B] active:scale-95 transition-[background-color,border-color,color,transform] duration-150 cursor-pointer"
              title="Toggle Fullscreen"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              onClick={onClose}
              className="p-2 rounded-md bg-slate-200/80 dark:bg-[#1C2C47] hover:bg-slate-300 dark:hover:bg-[#24395B] text-slate-800 dark:text-slate-100 active:scale-95 transition-[background-color,color,transform] duration-150 cursor-pointer"
              title="Close Viewer (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Question / Mark Scheme Tab Switcher when Split View is active */}
        {showSideBySideMs && !isReferenceOnly && (
          <div className="lg:hidden px-4 py-1.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setMobileSplitPane('QP')}
              className={`flex-1 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                mobileSplitPane === 'QP'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}
            >
              Question Paper
            </button>
            <button
              type="button"
              onClick={() => setMobileSplitPane('MS')}
              className={`flex-1 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                mobileSplitPane === 'MS'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}
            >
              Mark Scheme
            </button>
          </div>
        )}

        {/* Synchronized Packet Question Navigator */}
        {!isReferenceOnly && isPacketContinuous && packetItems.length > 0 && (
          <div className="px-4 py-2 bg-[#EEF3FA] dark:bg-[#192841] border-b border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => jumpToPacketItem(activePacketIndex - 1)}
                disabled={activePacketIndex <= 0}
                className="group px-2.5 py-1 rounded bg-white dark:bg-[#131F33] border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223656] disabled:opacity-40 disabled:pointer-events-none font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev Q
              </button>

              <select
                value={activePacketIndex}
                onChange={(e) => jumpToPacketItem(Number(e.target.value))}
                aria-label="Select question in packet"
                className="px-2.5 py-1 rounded bg-white dark:bg-[#131F33] border border-slate-200 dark:border-slate-600 text-slate-950 dark:text-white font-semibold text-xs max-w-[260px] sm:max-w-sm truncate cursor-pointer"
              >
                {packetItems.map((item, idx) => (
                  <option key={item.questionId} value={idx}>
                    #{idx + 1} · Q{item.questionNumber}
                    {item.subQuestion ? `(${item.subQuestion})` : ''} · {item.year} {item.session} (
                    {item.subjectCode}/{item.component})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => jumpToPacketItem(activePacketIndex + 1)}
                disabled={activePacketIndex >= packetItems.length - 1}
                className="group px-2.5 py-1 rounded bg-white dark:bg-[#131F33] border border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#223656] disabled:opacity-40 disabled:pointer-events-none font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                Next Q <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <span className="hidden md:inline text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 ml-1">
                {activePacketIndex + 1} of {packetItems.length}
                {activePacketItem?.msStartPage
                  ? ` · QP p.${activePacketItem.qpStartPage} · MS p.${activePacketItem.msStartPage}`
                  : ''}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {hasMsAsset && (
                <>
                  <button
                    type="button"
                    onClick={() => setSyncPacketMs((prev) => !prev)}
                    className={`px-2.5 py-1 rounded border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                      syncPacketMs
                        ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
                        : 'bg-white dark:bg-[#131F33] border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                    }`}
                    title="Keep Mark Scheme synced to the active Question Paper item"
                  >
                    <Link2 className="w-3 h-3" />
                    Sync MS: {syncPacketMs ? 'ON' : 'OFF'}
                  </button>
                  {!showSideBySideMs && activeDocTab === 'QP' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSplitMarkScheme(true);
                        setMsAnswerRevealed(true);
                        if (activePacketItem?.msStartPage) {
                          setMsJumpState((prev) => ({
                            page: activePacketItem.msStartPage!,
                            nonce: prev.nonce + 1,
                          }));
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Eye className="w-3 h-3" /> Check Answer
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        <div className="flex items-center gap-3 px-3 py-1 text-xs flex-wrap">
          <button onClick={() => rotate((rotation + 90) % 360)}>Rotate ↻</button>
          {splitMsVisible && (
            <>
              <label className="hidden lg:block">
                Split{' '}
                <input
                  type="range"
                  min={30}
                  max={70}
                  value={ratio}
                  onChange={(e) => resize(+e.target.value)}
                />
              </label>
              <label>
                <input type="checkbox" checked={synced} onChange={(e) => sync(e.target.checked)} /> Sync
                scroll
              </label>
            </>
          )}
          {!exam && (
            <button onClick={() => highlighting(!highlight)}>
              {highlight ? 'Stop highlighting' : 'Highlight'}
            </button>
          )}
          {highlight && <span>Drag across a page to mark it. Tap a highlight to remove it.</span>}
        </div>
        <div
          className="relative flex-1 flex flex-col overflow-hidden"
          onTouchStart={(e) => {
            start.current = [e.touches[0].clientX, e.touches[0].clientY];
          }}
          onTouchEnd={(e) => {
            const dx = e.changedTouches[0].clientX - start.current[0],
              dy = e.changedTouches[0].clientY - start.current[1];
            if (!highlight && splitMsVisible && Math.abs(dx) > 85 && Math.abs(dx) > 2 * Math.abs(dy))
              setMobileSplitPane(dx < 0 ? 'MS' : 'QP');
          }}
          onScrollCapture={(e) => {
            const el = e.target as HTMLElement;
            if (!synced || !splitMsVisible || !el.dataset.scrollPane || el === ignore.current) return;
            const other = e.currentTarget.querySelector<HTMLElement>(
              el.dataset.scrollPane === 'QP' ? '[data-scroll-pane="MS"]' : '[data-scroll-pane="QP"]'
            );
            if (!other) return;
            ignore.current = other;
            other.scrollTop =
              ((other.scrollHeight - other.clientHeight) * el.scrollTop) /
              Math.max(1, el.scrollHeight - el.clientHeight);
            requestAnimationFrame(() => {
              ignore.current = null;
            });
          }}
        >
          {isReferenceOnly ? (
            <div className="flex-1 overflow-y-auto bg-slate-50 dark:bg-slate-950 p-6 sm:p-10 flex items-center justify-center">
              <div className="max-w-xl w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-5">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                      Reference Information Only
                    </p>
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {record.subjectCode}/{record.component} · {record.session} {record.year}
                      {isTopicalRecord(record) ? ` · Question ${record.questionNumber}` : ''}
                    </h3>
                  </div>
                </div>

                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Reproduced examination pages for this resource are currently restricted under Syllabex
                  publication rights governance. Verified syllabus indexing and document reference
                  details remain available below.
                </p>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Syllabus &amp; Paper</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                      {subjectMeta.name} ({record.subjectCode}) · Component {record.component}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Exam Series</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                      {record.session} {record.year}
                    </dd>
                  </div>
                  {isTopicalRecord(record) && (
                    <>
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">Source Page Reference</dt>
                        <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                          {record.sourceRef || `QP Page ${qpPage}`}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500 dark:text-slate-400">Mark Scheme Reference</dt>
                        <dd className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                          {record.msRef || (hasMsAsset ? `MS Page ${msPage}` : 'Not matched')}
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
              <div
                style={splitMsVisible ? { flexBasis: ratio + '%' } : undefined}
                className={`relative min-w-0 min-h-0 overflow-hidden transition-[flex-basis,width,height,border-color] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
                  splitMsVisible
                    ? `${
                        mobileSplitPane === 'QP' ? 'h-full grow lg:grow-0' : 'hidden lg:block'
                      } lg:h-full w-full lg:w-1/2 lg:basis-1/2 lg:border-r border-slate-200 dark:border-slate-700/80`
                    : 'h-full w-full lg:w-full lg:basis-full'
                }`}
              >
                {renderDocumentPane(
                  showSideBySideMs ? 'QP' : activeDocTab,
                  showSideBySideMs ? 'Question Paper (QP)' : `${activeDocTab} Document`
                )}

                {isMcqP1 && activeDocTab === 'QP' && (
                  <McqAnswerOverlay
                    viewerContext={activeContext}
                    currentQpPage={currentQpPage}
                    isOpen={mcqOverlayOpen}
                    onToggleOpen={() => setMcqOverlayOpen((prev) => !prev)}
                    onJumpToQpPage={(page) =>
                      setQpJumpState((prev) => ({ page, nonce: prev.nonce + 1 }))
                    }
                    selectedAnswers={selectedAnswers}
                    onSelectOption={handleSelectMcqOption}
                    onResetAnswers={handleResetMcqAnswers}
                    onYearlyDataLoaded={handleYearlyDataLoaded}
                  />
                )}
              </div>

              {renderSplitMsPane && (
                <div
                  style={splitMsVisible ? { flexBasis: 100 - ratio + '%' } : undefined}
                  aria-hidden={!splitMsVisible}
                  className={`relative min-w-0 min-h-0 overflow-hidden transition-[flex-basis,width,height,opacity] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
                    splitMsVisible
                      ? `${
                          mobileSplitPane === 'MS' ? 'h-full grow lg:grow-0' : 'hidden lg:block'
                        } lg:h-full w-full lg:w-1/2 lg:basis-1/2 opacity-100`
                      : 'h-0 lg:h-full w-full lg:w-0 lg:basis-0 opacity-0 pointer-events-none'
                  }`}
                >
                  <div
                    className={`relative h-full w-full transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
                      splitMsVisible
                        ? 'translate-x-0 translate-y-0'
                        : 'translate-y-4 lg:translate-y-0 lg:translate-x-10'
                    }`}
                  >
                    {renderDocumentPane('MS', 'Mark Scheme (MS)')}
                    {!msAnswerRevealed && (
                      <div className="absolute inset-0 z-20 bg-slate-900/90 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center">
                        <EyeOff className="w-8 h-8 text-slate-300 mb-3" />
                        <p className="text-sm font-semibold text-white">Mark Scheme Hidden</p>
                        <p className="text-xs text-slate-300 mt-1 max-w-xs">
                          Attempt the question independently first, then reveal the official mark scheme
                          when ready.
                        </p>
                        <button
                          type="button"
                          onClick={() => setMsAnswerRevealed(true)}
                          className="mt-4 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Reveal Mark Scheme
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
