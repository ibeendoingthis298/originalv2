import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ListChecks,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { McqOption, TopicalQuestion, ViewerContext } from '../types/vault';
import {
  extractMcqAnswerKeyFromUrl,
  extractQuestionPageRangesFromQpBuffer,
  type QuestionPageSpan,
} from '../utils/pdfStore';

const MCQ_OPTIONS: McqOption[] = ['A', 'B', 'C', 'D'];
const OVERLAY_SIZE_STORAGE_KEY = 'alv_mcq_overlay_size_v1';

const MIN_WIDTH = 290;
const MAX_WIDTH = 720;
const MIN_HEIGHT = 210;
const MAX_HEIGHT = 720;

const SIZE_PRESETS = {
  S: { width: 320, height: 260, title: 'Compact size' },
  M: { width: 400, height: 370, title: 'Medium size' },
  L: { width: 520, height: 500, title: 'Large size' },
} as const;

type SizePresetKey = keyof typeof SIZE_PRESETS;

interface OverlaySize {
  width: number;
  height: number;
}

const msAnswerKeyCache = new Map<string, Record<string, McqOption>>();
const qpPageRangeCache = new Map<string, Record<string, QuestionPageSpan>>();

interface McqQuestionRow {
  key: string;
  title: string;
  subtitle?: string;
  qpPage?: number;
  correctAnswer: McqOption | null;
}

interface McqAnswerOverlayProps {
  viewerContext: ViewerContext;
  currentQpPage: number;
  isOpen: boolean;
  onToggleOpen: () => void;
  onJumpToQpPage: (page: number) => void;
  selectedAnswers?: Record<string, McqOption>;
  onSelectOption?: (key: string, option: McqOption) => void;
  onResetAnswers?: () => void;
  onYearlyDataLoaded?: (
    msKey: Record<string, McqOption>,
    qpRanges: Record<string, QuestionPageSpan>
  ) => void;
}

function isTopicalRecord(record: ViewerContext['record']): record is TopicalQuestion {
  return 'questionId' in record;
}

function clampOverlaySize(width: number, height: number, el?: HTMLElement | null): OverlaySize {
  const parentRect = el?.parentElement?.getBoundingClientRect();
  const maxW = parentRect
    ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, parentRect.width - 24))
    : MAX_WIDTH;
  const maxH = parentRect
    ? Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, parentRect.height - 24))
    : MAX_HEIGHT;

  return {
    width: Math.round(Math.min(maxW, Math.max(MIN_WIDTH, width))),
    height: Math.round(Math.min(maxH, Math.max(MIN_HEIGHT, height))),
  };
}

function loadSavedOverlaySize(): OverlaySize {
  try {
    const raw = localStorage.getItem(OVERLAY_SIZE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<OverlaySize>;
      if (typeof parsed.width === 'number' && typeof parsed.height === 'number') {
        return clampOverlaySize(parsed.width, parsed.height);
      }
    }
  } catch {
    // ignore invalid storage
  }
  return { width: SIZE_PRESETS.M.width, height: SIZE_PRESETS.M.height };
}

export function McqAnswerOverlay({
  viewerContext,
  currentQpPage,
  isOpen,
  onToggleOpen,
  onJumpToQpPage,
  selectedAnswers: controlledAnswers,
  onSelectOption: controlledSelectOption,
  onResetAnswers: controlledResetAnswers,
  onYearlyDataLoaded,
}: McqAnswerOverlayProps) {
  const { record, paper, qpAsset, msAsset, mcqPacketItems } = viewerContext;
  const storageKey = `alv_mcq_ans_${paper?.paperId || record.paperId}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const onYearlyDataLoadedRef = useRef(onYearlyDataLoaded);
  onYearlyDataLoadedRef.current = onYearlyDataLoaded;

  const [overlaySize, setOverlaySize] = useState<OverlaySize>(loadSavedOverlaySize);
  const [isResizing, setIsResizing] = useState(false);

  const [internalSelectedAnswers, setInternalSelectedAnswers] = useState<Record<string, McqOption>>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as Record<string, McqOption>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    if (controlledAnswers !== undefined) return;
    try {
      const raw = localStorage.getItem(storageKey);
      setInternalSelectedAnswers(raw ? (JSON.parse(raw) as Record<string, McqOption>) : {});
    } catch {
      setInternalSelectedAnswers({});
    }
  }, [storageKey, controlledAnswers]);

  const selectedAnswers = controlledAnswers ?? internalSelectedAnswers;

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const [filterMode, setFilterMode] = useState<'ALL' | 'PAGE'>('ALL');
  useEffect(() => {
    setFilterMode('ALL');
  }, [storageKey]);
  const [yearlyMsKey, setYearlyMsKey] = useState<Record<string, McqOption>>({});
  const [yearlyQpRanges, setYearlyQpRanges] = useState<Record<string, QuestionPageSpan>>({});
  const [loadingKey, setLoadingKey] = useState(false);

  const isCombinedPacket = Boolean(mcqPacketItems && mcqPacketItems.length > 0);
  const msUrl = msAsset?.url && msAsset.sourceType !== 'UNAVAILABLE' ? msAsset.url : '';
  const qpUrl = qpAsset?.url && qpAsset.sourceType !== 'UNAVAILABLE' ? qpAsset.url : '';

  useEffect(() => {
    if (isCombinedPacket) {
      setYearlyMsKey({});
      setYearlyQpRanges({});
      setLoadingKey(false);
      onYearlyDataLoadedRef.current?.({}, {});
      return;
    }

    const cachedMs = msUrl ? msAnswerKeyCache.get(msUrl) : undefined;
    const cachedQp = qpUrl ? qpPageRangeCache.get(qpUrl) : undefined;

    if ((!msUrl || cachedMs) && (!qpUrl || cachedQp)) {
      const msRes = cachedMs || {};
      const qpRes = cachedQp || {};
      setYearlyMsKey(msRes);
      setYearlyQpRanges(qpRes);
      setLoadingKey(false);
      onYearlyDataLoadedRef.current?.(msRes, qpRes);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoadingKey(true);
      try {
        const [parsedMs, parsedQpRanges] = await Promise.all([
          msUrl
            ? cachedMs
              ? Promise.resolve(cachedMs)
              : extractMcqAnswerKeyFromUrl(msUrl).then((res) => {
                  if (Object.keys(res).length > 0) msAnswerKeyCache.set(msUrl, res);
                  return res;
                })
            : Promise.resolve({} as Record<string, McqOption>),
          qpUrl
            ? cachedQp
              ? Promise.resolve(cachedQp)
              : fetch(qpUrl)
                  .then((r) => (r.ok ? r.arrayBuffer() : null))
                  .then((buf) => (buf ? extractQuestionPageRangesFromQpBuffer(buf) : null))
                  .then((res) => {
                    const ranges = res?.ranges || {};
                    if (Object.keys(ranges).length > 0) qpPageRangeCache.set(qpUrl, ranges);
                    return ranges;
                  })
                  .catch(() => ({} as Record<string, QuestionPageSpan>))
            : Promise.resolve({} as Record<string, QuestionPageSpan>),
        ]);

        if (!cancelled) {
          setYearlyMsKey(parsedMs);
          setYearlyQpRanges(parsedQpRanges);
          onYearlyDataLoadedRef.current?.(parsedMs, parsedQpRanges);
        }
      } finally {
        if (!cancelled) setLoadingKey(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isCombinedPacket, msUrl, qpUrl]);

  const rows: McqQuestionRow[] = useMemo(() => {
    if (mcqPacketItems && mcqPacketItems.length > 0) {
      return mcqPacketItems.map((item) => ({
        key: item.questionId,
        title: `#${item.packetIndex} · Q${item.questionNumber}`,
        subtitle: `${item.subjectCode}/${item.component} ${item.session} ${item.year}`,
        qpPage: item.qpStartPage,
        correctAnswer: item.correctAnswer ?? null,
      }));
    }

    const totalNums = Math.max(40, ...Object.keys(yearlyMsKey).map((k) => Number(k) || 0));
    const list: McqQuestionRow[] = [];
    for (let q = 1; q <= totalNums; q++) {
      const qStr = String(q);
      list.push({
        key: qStr,
        title: `Q${q}`,
        qpPage: yearlyQpRanges[qStr]?.startPage,
        correctAnswer: yearlyMsKey[qStr] ?? null,
      });
    }
    return list;
  }, [mcqPacketItems, yearlyMsKey, yearlyQpRanges]);

  const hasAnyPageMapping = useMemo(() => rows.some((r) => Boolean(r.qpPage)), [rows]);

  const pageVisibleKeys = useMemo(() => {
    const keys = new Set<string>();
    if (mcqPacketItems && mcqPacketItems.length > 0) {
      mcqPacketItems.forEach((item) => {
        const endPage = item.qpEndPage || item.qpStartPage;
        if (currentQpPage >= item.qpStartPage && currentQpPage <= endPage) {
          keys.add(item.questionId);
        }
      });
      return keys;
    }
    Object.entries(yearlyQpRanges).forEach(([qStr, span]) => {
      if (currentQpPage >= span.startPage && currentQpPage <= span.endPage) {
        keys.add(qStr);
      }
    });
    return keys;
  }, [mcqPacketItems, yearlyQpRanges, currentQpPage]);

  const displayedRows = useMemo(() => {
    if (filterMode === 'PAGE' && hasAnyPageMapping) {
      return rows.filter((r) => pageVisibleKeys.has(r.key));
    }
    return rows;
  }, [filterMode, hasAnyPageMapping, pageVisibleKeys, rows]);

  const handleSelectOption = (key: string, option: McqOption) => {
    if (controlledSelectOption) {
      controlledSelectOption(key, option);
      return;
    }
    setInternalSelectedAnswers((prev) => {
      const next = { ...prev };
      if (next[key] === option) {
        delete next[key];
      } else {
        next[key] = option;
      }
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const handleReset = () => {
    if (controlledResetAnswers) {
      controlledResetAnswers();
      return;
    }
    setInternalSelectedAnswers({});
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  };

  const applyPresetSize = (preset: SizePresetKey) => {
    const target = SIZE_PRESETS[preset];
    const clamped = clampOverlaySize(target.width, target.height, containerRef.current);
    setOverlaySize(clamped);
    try {
      localStorage.setItem(OVERLAY_SIZE_STORAGE_KEY, JSON.stringify(clamped));
    } catch {
      // ignore
    }
  };

  const startResize = (edge: 'nw' | 'n' | 'w', e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();

    dragCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = overlaySize.width;
    const startHeight = overlaySize.height;
    setIsResizing(true);

    const onMove = (moveEvent: PointerEvent) => {
      const dx = edge === 'n' ? 0 : startX - moveEvent.clientX;
      const dy = edge === 'w' ? 0 : startY - moveEvent.clientY;
      setOverlaySize(clampOverlaySize(startWidth + dx, startHeight + dy, containerRef.current));
    };

    const cleanup = () => {
      setIsResizing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      dragCleanupRef.current = null;
    };

    const onEnd = () => {
      cleanup();
      setOverlaySize((latest) => {
        try {
          localStorage.setItem(OVERLAY_SIZE_STORAGE_KEY, JSON.stringify(latest));
        } catch {
          // ignore
        }
        return latest;
      });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    dragCleanupRef.current = cleanup;
  };

  const stats = useMemo(() => {
    let answered = 0;
    let gradableAnswered = 0;
    let correct = 0;
    let hasAnyKey = false;

    for (const row of rows) {
      if (row.correctAnswer) hasAnyKey = true;
      const picked = selectedAnswers[row.key];
      if (picked) {
        answered++;
        if (row.correctAnswer) {
          gradableAnswered++;
          if (picked === row.correctAnswer) correct++;
        }
      }
    }

    const pct = gradableAnswered > 0 ? Math.round((correct / gradableAnswered) * 100) : 0;
    return { answered, gradableAnswered, correct, pct, hasAnyKey };
  }, [rows, selectedAnswers]);

  const activePreset = (Object.keys(SIZE_PRESETS) as SizePresetKey[]).find(
    (k) =>
      Math.abs(overlaySize.width - SIZE_PRESETS[k].width) <= 8 &&
      Math.abs(overlaySize.height - SIZE_PRESETS[k].height) <= 8
  );

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={onToggleOpen}
        className="absolute bottom-4 right-5 z-20 px-4 py-2 rounded-lg bg-[#1A4380] hover:bg-[#2255A2] dark:bg-[#2563EB] dark:hover:bg-[#3B82F6] text-white text-xs font-semibold shadow-lg flex items-center gap-2 border border-[#2C62B3] dark:border-[#60A5FA] transition-[background-color,transform,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] cursor-pointer"
      >
        <ListChecks className="w-4 h-4" />
        <span>MCQ Sheet</span>
        <span className="font-mono tabular-nums text-[11px] opacity-85">
          {stats.gradableAnswered > 0
            ? `${stats.correct}/${stats.gradableAnswered} · ${rows.length} Qs`
            : `${stats.answered}/${rows.length} Qs`}
        </span>
      </button>
    );
  }

  return (
    <>
      {isResizing && <div className="fixed inset-0 z-30 cursor-nwse-resize select-none" />}
      <div
        ref={containerRef}
        style={{
          width: overlaySize.width,
          height: overlaySize.height,
          maxWidth: 'calc(100% - 1.5rem)',
          maxHeight: 'calc(100% - 1.5rem)',
        }}
        className={`absolute bottom-3 right-3 sm:bottom-4 sm:right-4 z-20 flex flex-col rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#162235] shadow-2xl overflow-hidden animate-modal-sheet-reveal ${
          isResizing ? 'select-none ring-2 ring-[#2563EB]/60' : ''
        }`}
      >
        {/* Top-left corner & edge resize handles */}
        <div
          onPointerDown={(e) => startResize('nw', e)}
          className="absolute top-0 left-0 w-5 h-5 z-30 cursor-nwse-resize flex items-start justify-start p-1 text-slate-300 hover:text-white"
          title="Drag corner to resize overlay"
        >
          <span className="block w-2.5 h-2.5 border-t-2 border-l-2 border-current rounded-tl-sm" />
        </div>
        <div
          onPointerDown={(e) => startResize('n', e)}
          className="absolute top-0 left-5 right-5 h-1.5 z-20 cursor-ns-resize"
          title="Drag top edge to resize height"
        />
        <div
          onPointerDown={(e) => startResize('w', e)}
          className="absolute left-0 top-5 bottom-4 w-1.5 z-20 cursor-ew-resize"
          title="Drag left edge to resize width"
        />

        <div className="pl-5 pr-3 py-2.5 bg-[#1A4380] dark:bg-[#192E4F] text-white flex flex-wrap items-center justify-between gap-2 border-b border-[#2557A3] dark:border-slate-700">
          <div className="flex items-center gap-2 min-w-0">
            <ListChecks className="w-4 h-4 text-sky-200 shrink-0" />
            <span className="text-xs font-semibold truncate">Paper 1 MCQ</span>
            <span className="font-mono tabular-nums text-[11px] text-blue-100 shrink-0">
              {stats.gradableAnswered > 0
                ? `${stats.correct}/${stats.gradableAnswered} (${stats.pct}%) · ${rows.length} Qs`
                : `${stats.answered}/${rows.length} Qs`}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <div className="hidden sm:flex items-center bg-[#143568] dark:bg-[#12223C] border border-[#2C5FB0] dark:border-slate-600 rounded p-0.5 text-[10px] font-semibold">
              {(['S', 'M', 'L'] as SizePresetKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPresetSize(key)}
                  title={SIZE_PRESETS[key].title}
                  className={`px-1.5 py-0.5 rounded transition-colors ${
                    activePreset === key
                      ? 'bg-[#2563EB] text-white'
                      : 'text-blue-100 hover:text-white'
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>

            {hasAnyPageMapping && (
              <div className="flex items-center bg-[#143568] dark:bg-[#12223C] border border-[#2C5FB0] dark:border-slate-600 rounded p-0.5 text-[10px] font-semibold">
                <button
                  type="button"
                  onClick={() => setFilterMode('PAGE')}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    filterMode === 'PAGE'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-blue-100 hover:text-white'
                  }`}
                >
                  Page {currentQpPage}
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('ALL')}
                  className={`px-2 py-0.5 rounded transition-colors ${
                    filterMode === 'ALL'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-blue-100 hover:text-white'
                  }`}
                >
                  All
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleReset}
              disabled={stats.answered === 0}
              className="p-1.5 rounded text-blue-100 hover:text-white hover:bg-[#2255A2] disabled:opacity-35 transition-colors"
              title="Reset Selected Answers"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleOpen}
              className="p-1.5 rounded text-blue-100 hover:text-white hover:bg-[#2255A2] transition-colors"
              title="Minimize Overlay"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!loadingKey && !stats.hasAnyKey && (
          <div className="px-3.5 py-2 bg-amber-50/70 dark:bg-[#122035] border-b border-amber-200/70 dark:border-slate-700 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>Mark Scheme not attached yet — attach MS PDF in Admin to auto-check.</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain p-2.5 space-y-1.5 bg-[#F8FAFD] dark:bg-[#111C2E]">
          {loadingKey ? (
            <div className="py-10 flex flex-col items-center justify-center text-slate-500 dark:text-slate-300 text-xs gap-2">
              <div className="w-5 h-5 rounded-full border-2 border-[#1A4380] dark:border-[#60A5FA] border-t-transparent animate-spin" />
              <span>Loading Mark Scheme answers...</span>
            </div>
          ) : displayedRows.length === 0 ? (
            <div className="py-8 px-4 flex flex-col items-center justify-center text-center text-slate-500 dark:text-slate-300 text-xs gap-2">
              <span>No questions found on Page {currentQpPage}.</span>
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className="px-3 py-1 rounded bg-[#1A4380] dark:bg-[#2563EB] text-white font-semibold transition-colors"
              >
                Show All Questions
              </button>
            </div>
          ) : (
            displayedRows.map((row) => {
              const picked = selectedAnswers[row.key];
              const ans = row.correctAnswer;
              const isGraded = Boolean(picked && ans);
              const isCorrect = isGraded && picked === ans;
              const isWrong = isGraded && picked !== ans;
              const isOnCurrentPage = pageVisibleKeys.has(row.key);
              const isFocusedTopical =
                isTopicalRecord(record) && !isCombinedPacket && row.key === record.questionNumber;

              return (
                <div
                  key={row.key}
                  className={`rounded-md border px-2.5 py-2 flex items-center justify-between gap-2 transition-colors ${
                    isCorrect
                      ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700/70'
                      : isWrong
                      ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-300 dark:border-rose-700/70'
                      : isFocusedTopical || (filterMode === 'ALL' && isOnCurrentPage)
                      ? 'bg-[#EEF4FF] dark:bg-[#1C3254] border-[#93C5FD] dark:border-[#3B82F6]'
                      : 'bg-white dark:bg-[#162235] border-slate-200 dark:border-slate-700/80'
                  }`}
                >
                  <div className="min-w-0 flex flex-col">
                    <button
                      type="button"
                      disabled={!row.qpPage}
                      onClick={() => row.qpPage && onJumpToQpPage(row.qpPage)}
                      className={`font-mono font-semibold text-xs text-left truncate ${
                        row.qpPage
                          ? 'text-slate-900 dark:text-slate-100 hover:underline cursor-pointer'
                          : 'text-slate-900 dark:text-slate-100 cursor-default'
                      }`}
                      title={row.qpPage ? `Jump to Page ${row.qpPage}` : undefined}
                    >
                      {row.title}
                    </button>
                    {row.subtitle && (
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {row.subtitle}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="flex items-center gap-1">
                      {MCQ_OPTIONS.map((opt) => {
                        const isPicked = picked === opt;
                        const isActualCorrectWhenWrong = isWrong && ans === opt;

                        let btnStyle =
                          'bg-[#F1F5FA] dark:bg-[#1E2E48] border-slate-200 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:border-[#2563EB]';
                        if (isPicked && isCorrect) {
                          btnStyle = 'bg-emerald-600 border-emerald-600 text-white';
                        } else if (isPicked && isWrong) {
                          btnStyle = 'bg-rose-600 border-rose-600 text-white';
                        } else if (isPicked) {
                          btnStyle = 'bg-[#1A4380] dark:bg-[#2563EB] border-[#1A4380] dark:border-[#3B82F6] text-white';
                        } else if (isActualCorrectWhenWrong) {
                          btnStyle =
                            'bg-emerald-500/15 border-emerald-600 text-emerald-700 dark:text-emerald-300';
                        }

                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => handleSelectOption(row.key, opt)}
                            className={`w-7 h-7 rounded border text-xs font-bold transition-colors flex items-center justify-center ${btnStyle}`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>

                    <div className="w-12 sm:w-14 flex items-center justify-end text-[11px] font-bold">
                      {isCorrect && (
                        <span
                          className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400"
                          title="Correct"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </span>
                      )}
                      {isWrong && (
                        <span
                          className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400"
                          title={`Incorrect — Mark Scheme: ${ans}`}
                        >
                          <XCircle className="w-4 h-4 shrink-0" />
                          <span>{ans}</span>
                        </span>
                      )}
                      {picked && !ans && (
                        <span className="text-slate-400 text-[10px]">Saved</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
