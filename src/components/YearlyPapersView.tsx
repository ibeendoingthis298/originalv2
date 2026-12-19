import React, { useMemo, useState } from 'react';
import { Bookmark, Columns, FileText, Filter, Lock, RotateCcw } from 'lucide-react';
import {
  getComponentVariant,
  getPaperNumberFromComponent,
  QUALIFICATIONS,
  SESSIONS,
  YEARS,
} from '../data/syllabus';
import type {
  DocType,
  PdfAsset,
  QualificationCode,
  SessionCode,
  SubjectMeta,
  YearlyPaper,
} from '../types/vault';

interface YearlyPapersViewProps {
  onFilter: (s: string, q: QualificationCode | 'ALL') => void;
  subjects: SubjectMeta[];
  papers: YearlyPaper[];
  pdfAssets: Record<string, PdfAsset>;
  initialQualification?: QualificationCode | 'ALL';
  initialSubjectCode?: string;
  bookmarkedIds: Set<string>;
  onToggleBookmark: (paper: YearlyPaper) => void;
  onOpenPaper: (paper: YearlyPaper, docType: DocType, openSplitMs: boolean) => void;
}

export const YearlyPapersView: React.FC<YearlyPapersViewProps> = ({
  subjects,
  onFilter,
  papers,
  pdfAssets,
  initialQualification = 'ALL',
  initialSubjectCode = 'ALL',
  bookmarkedIds,
  onToggleBookmark,
  onOpenPaper,
}) => {
  const [qualificationFilter, setQualificationFilter] = useState<QualificationCode | 'ALL'>(
    initialQualification
  );
  const [subjectFilter, setSubjectFilter] = useState<string>(initialSubjectCode);
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [sessionFilter, setSessionFilter] = useState<SessionCode | 'ALL'>('ALL');
  const [paperNumFilter, setPaperNumFilter] = useState<string>('ALL');
  const [variantFilter, setVariantFilter] = useState<string>('ALL');
  const [docTypeFilter, setDocTypeFilter] = useState<DocType | 'ALL'>('ALL');
  React.useEffect(() => {
    setSubjectFilter(initialSubjectCode);
    setQualificationFilter(initialQualification);
  }, [initialSubjectCode, initialQualification]);
  const [visibleLimit, setVisibleLimit] = useState(40);

  const visibleSubjects = useMemo(() => {
    if (qualificationFilter === 'ALL') return subjects;
    return subjects.filter((s) => s.qualifications.includes(qualificationFilter));
  }, [subjects, qualificationFilter]);

  const hasAvailableAsset = (assetId: string | null | undefined): boolean => {
    if (!assetId) return false;
    const asset = pdfAssets[assetId];
    return Boolean(asset && asset.sourceType !== 'UNAVAILABLE' && (asset.url || asset.hasIndexedDbBlob));
  };

  const filteredPapers = useMemo(() => {
    return papers
      .filter((p) => {
        if (p.publicationStatus === 'RESTRICTED') return false;
        if (qualificationFilter !== 'ALL') {
          const subj = subjects.find((s) => s.code === p.subjectCode);
          if (subj && !subj.qualifications.includes(qualificationFilter)) return false;
          if (qualificationFilter === 'AS_LEVEL' && p.level === 'A2') return false;
        }
        if (subjectFilter !== 'ALL' && p.subjectCode !== subjectFilter) return false;
        if (yearFilter !== 'ALL' && String(p.year) !== yearFilter) return false;
        if (sessionFilter !== 'ALL' && p.sessionCode !== sessionFilter) return false;
        if (paperNumFilter !== 'ALL' && getPaperNumberFromComponent(p.component) !== paperNumFilter) {
          return false;
        }
        if (variantFilter !== 'ALL' && getComponentVariant(p.component) !== variantFilter) {
          return false;
        }
        if (docTypeFilter !== 'ALL') {
          if (docTypeFilter === 'QP' && !hasAvailableAsset(p.qpAssetId)) return false;
          if (docTypeFilter === 'MS' && !hasAvailableAsset(p.msAssetId)) return false;
          if (docTypeFilter === 'IN' && !hasAvailableAsset(p.insertAssetId)) return false;
          if (docTypeFilter === 'ER' && !hasAvailableAsset(p.erAssetId)) return false;
          if (docTypeFilter === 'GT' && !hasAvailableAsset(p.gtAssetId)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (b.year !== a.year) return b.year - a.year;
        if (a.subjectCode !== b.subjectCode) return a.subjectCode.localeCompare(b.subjectCode);
        if (a.sessionCode !== b.sessionCode) return b.sessionCode.localeCompare(a.sessionCode);
        return a.component.localeCompare(b.component);
      });
  }, [
    papers,
    subjects,
    qualificationFilter,
    subjectFilter,
    yearFilter,
    sessionFilter,
    paperNumFilter,
    variantFilter,
    docTypeFilter,
    pdfAssets,
  ]);

  const resetFilters = () => {
    onFilter('ALL', 'ALL');
    setQualificationFilter('ALL');
    setSubjectFilter('ALL');
    setYearFilter('ALL');
    setSessionFilter('ALL');
    setPaperNumFilter('ALL');
    setVariantFilter('ALL');
    setDocTypeFilter('ALL');
    setVisibleLimit(40);
  };

  const subjectByCode = useMemo(() => {
    const map: Record<string, SubjectMeta> = {};
    subjects.forEach((s) => {
      map[s.code] = s;
    });
    return map;
  }, [subjects]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Yearly Past Papers
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Organised by qualification, syllabus code, year (2018–2026), session, paper number, variant,
            and document type. Only verified available files are displayed.
          </p>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
          {filteredPapers.length.toLocaleString()} matching papers
        </div>
      </div>

      {/* Filter Bar */}
      <section
        aria-label="Filter yearly past papers"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <Filter className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>Filter Archive</span>
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
          <select
            aria-label="Filter by qualification"
            value={qualificationFilter}
            onChange={(e) => {
              onFilter('ALL', e.target.value as QualificationCode | 'ALL');
              setQualificationFilter(e.target.value as QualificationCode | 'ALL');
              setSubjectFilter('ALL');
            }}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Qualifications</option>
            {QUALIFICATIONS.map((q) => (
              <option key={q.code} value={q.code}>
                {q.shortLabel}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by subject"
            value={subjectFilter}
            onChange={(e) => {
              setSubjectFilter(e.target.value);
              onFilter(e.target.value, qualificationFilter);
            }}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Subjects</option>
            {visibleSubjects.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by year"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Years (2018–2026)</option>
            {YEARS.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by exam session"
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value as SessionCode | 'ALL')}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Sessions</option>
            {SESSIONS.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by paper number"
            value={paperNumFilter}
            onChange={(e) => setPaperNumFilter(e.target.value)}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Papers</option>
            {['1', '2', '3', '4', '5', '6'].map((num) => (
              <option key={num} value={num}>
                Paper {num}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by variant"
            value={variantFilter}
            onChange={(e) => setVariantFilter(e.target.value)}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Variants</option>
            <option value="1">Variant 1</option>
            <option value="2">Variant 2</option>
            <option value="3">Variant 3</option>
          </select>

          <select
            aria-label="Filter by document type"
            value={docTypeFilter}
            onChange={(e) => setDocTypeFilter(e.target.value as DocType | 'ALL')}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Document Types</option>
            <option value="QP">Question Paper (QP)</option>
            <option value="MS">Mark Scheme (MS)</option>
            <option value="IN">Insert (IN)</option>
            <option value="ER">Examiner Report (ER)</option>
            <option value="GT">Grade Thresholds (GT)</option>
          </select>
        </div>
      </section>

      {/* Results List */}
      {filteredPapers.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <FileText className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            No uploaded papers match these filters
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Syllabex never fabricates missing examination series. Try widening your filter criteria or
            check back as administrators upload additional authorised syllabuses.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {filteredPapers.slice(0, visibleLimit).map((paper) => {
            const subj = subjectByCode[paper.subjectCode];
            const hasQp = hasAvailableAsset(paper.qpAssetId);
            const hasMs = hasAvailableAsset(paper.msAssetId);
            const hasIn = hasAvailableAsset(paper.insertAssetId);
            const hasEr = hasAvailableAsset(paper.erAssetId);
            const hasGt = hasAvailableAsset(paper.gtAssetId);
            const isRefOnly = paper.publicationStatus === 'REFERENCE_ONLY';
            const isBookmarked = bookmarkedIds.has(paper.paperId);

            return (
              <div
                key={paper.paperId}
                className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                      {paper.subjectCode}/{paper.component}
                    </span>
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {subj?.name || paper.subjectCode} · {paper.session} {paper.year}
                    </span>
                    {isRefOnly && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                        <Lock className="w-3 h-3" /> Reference Only
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {paper.paperNum} · {paper.componentTitle} · Variant{' '}
                    {getComponentVariant(paper.component)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {hasQp && hasMs && !isRefOnly && (
                    <button
                      type="button"
                      onClick={() => onOpenPaper(paper, 'QP', true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition-colors cursor-pointer"
                    >
                      <Columns className="w-3.5 h-3.5" />
                      Split QP + MS
                    </button>
                  )}

                  {hasQp && (
                    <button
                      type="button"
                      onClick={() => onOpenPaper(paper, 'QP', false)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      QP
                    </button>
                  )}

                  {hasMs && (
                    <button
                      type="button"
                      onClick={() => onOpenPaper(paper, 'MS', false)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      MS
                    </button>
                  )}

                  {hasIn && (
                    <button
                      type="button"
                      onClick={() => onOpenPaper(paper, 'IN', false)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Insert
                    </button>
                  )}

                  {hasEr && (
                    <button
                      type="button"
                      onClick={() => onOpenPaper(paper, 'ER', false)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      ER
                    </button>
                  )}

                  {hasGt && (
                    <button
                      type="button"
                      onClick={() => onOpenPaper(paper, 'GT', false)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      GT
                    </button>
                  )}

                  {!hasQp && !hasMs && !hasIn && !hasEr && !hasGt && (
                    <span className="text-xs text-slate-400 px-2">File unavailable</span>
                  )}

                  <button
                    type="button"
                    onClick={() => onToggleBookmark(paper)}
                    aria-label={
                      isBookmarked
                        ? `Remove bookmark for ${paper.subjectCode} ${paper.component} ${paper.year}`
                        : `Bookmark ${paper.subjectCode} ${paper.component} ${paper.year}`
                    }
                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      isBookmarked
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filteredPapers.length > visibleLimit && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setVisibleLimit((v) => v + 40)}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Load more papers ({filteredPapers.length - visibleLimit} remaining)
          </button>
        </div>
      )}
    </div>
  );
};
