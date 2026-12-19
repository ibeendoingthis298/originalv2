import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  CheckCircle2,
  Columns,
  FileDown,
  Filter,
  Flag,
  Layers,
  Loader2,
  Lock,
  RotateCcw,
} from 'lucide-react';
import {
  getComponentVariant,
  getPaperNumberFromComponent,
  QUALIFICATIONS,
  SESSIONS,
  YEARS,
} from '../data/syllabus';
import type {
  ContentOrigin,
  QualificationCode,
  QuestionAttemptRecord,
  QuestionType,
  SessionCode,
  SubjectMeta,
  SyllabusRelevanceStatus,
  SyllabusTopic,
  TopicalQuestion,
  YearlyPaper,
} from '../types/vault';

interface TopicalPapersViewProps {
  onTest: (ids: string[]) => void;
  onFilter: (s: string, t: string) => void;
  subjects: SubjectMeta[];
  topics: SyllabusTopic[];
  papersById: Record<string, YearlyPaper>;
  questions: TopicalQuestion[];
  initialQualification?: QualificationCode | 'ALL';
  initialSubjectCode?: string;
  initialTopicId?: string;
  bookmarkedIds: Set<string>;
  attempts: Record<string, QuestionAttemptRecord>;
  packetBusy: boolean;
  onToggleBookmark: (q: TopicalQuestion) => void;
  onToggleCompleted: (q: TopicalQuestion) => void;
  onOpenQuestion: (q: TopicalQuestion, queue: TopicalQuestion[], index: number) => void;
  onBuildTopicPacket: (questions: TopicalQuestion[], topicTitle: string, slug: string) => void;
  onReportQuestion: (q: TopicalQuestion) => void;
}

export const TopicalPapersView: React.FC<TopicalPapersViewProps> = ({
  subjects,
  onTest,
  onFilter,
  topics,
  papersById,
  questions,
  initialQualification = 'ALL',
  initialSubjectCode = '9709',
  initialTopicId = 'ALL',
  bookmarkedIds,
  attempts,
  packetBusy,
  onToggleBookmark,
  onToggleCompleted,
  onOpenQuestion,
  onBuildTopicPacket,
  onReportQuestion,
}) => {
  const [qualificationFilter, setQualificationFilter] = useState<QualificationCode | 'ALL'>(
    initialQualification
  );
  const [subjectCode, setSubjectCode] = useState<string>(initialSubjectCode || '9709');
  const [topicId, setTopicId] = useState<string>(initialTopicId || 'ALL');
  const [subtopicFilter, setSubtopicFilter] = useState<string>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [sessionFilter, setSessionFilter] = useState<SessionCode | 'ALL'>('ALL');
  const [paperNumFilter, setPaperNumFilter] = useState<string>('ALL');
  const [variantFilter, setVariantFilter] = useState<string>('ALL');
  const [questionTypeFilter, setQuestionTypeFilter] = useState<QuestionType | 'ALL'>('ALL');
  const [syllabusFilter, setSyllabusFilter] = useState<SyllabusRelevanceStatus | 'ALL'>('ALL');
  const [originFilter, setOriginFilter] = useState<ContentOrigin | 'ALL'>('ALL');
  const [difficulty, diff] = useState(''),
    [state, change] = useState(''),
    [marks, mark] = useState(''),
    [extra, add] = useState<string[]>([]);
  React.useEffect(() => {
    setSubjectCode(initialSubjectCode || '9709');
    setTopicId(initialTopicId || 'ALL');
  }, [initialSubjectCode, initialTopicId]);
  React.useEffect(() => {
    add([]);
  }, [subjectCode]);
  const [visibleLimit, setVisibleLimit] = useState(40);

  const visibleSubjects = useMemo(() => {
    if (qualificationFilter === 'ALL') return subjects;
    return subjects.filter((s) => s.qualifications.includes(qualificationFilter));
  }, [subjects, qualificationFilter]);

  const subjectTopics = useMemo(
    () => topics.filter((t) => t.subjectCode === subjectCode),
    [topics, subjectCode]
  );

  const topicMap = useMemo(() => {
    const map: Record<string, SyllabusTopic> = {};
    topics.forEach((t) => {
      map[t.topicId] = t;
    });
    return map;
  }, [topics]);

  const activeTopic = topicId !== 'ALL' ? topicMap[topicId] : null;
  const availableSubtopics = useMemo(() => {
    if (!activeTopic) return [];
    const fromSyllabus = activeTopic.subtopics || [];
    const fromQuestions = new Set<string>(fromSyllabus);
    questions.forEach((q) => {
      if (q.subjectCode === subjectCode && q.subtopic) {
        const qTopics = q.topicIds && q.topicIds.length > 0 ? q.topicIds : [q.topicId];
        if (qTopics.includes(activeTopic.topicId)) {
          fromQuestions.add(q.subtopic);
        }
      }
    });
    return Array.from(fromQuestions);
  }, [activeTopic, questions, subjectCode]);

  const topicCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    questions.forEach((q) => {
      if (q.subjectCode !== subjectCode || q.publicationStatus === 'RESTRICTED') return;
      const qTopics = q.topicIds && q.topicIds.length > 0 ? q.topicIds : [q.topicId];
      qTopics.forEach((tid) => {
        counts[tid] = (counts[tid] || 0) + 1;
      });
    });
    return counts;
  }, [questions, subjectCode]);

  const filteredQuestions = useMemo(() => {
    return questions
      .filter((q) => {
        if (q.publicationStatus === 'RESTRICTED') return false;
        if (q.subjectCode !== subjectCode) return false;
        if ((difficulty && q.difficulty !== difficulty) || (marks && q.marks !== Number(marks)))
          return false;
        const a = attempts[q.questionId];
        if (
          (state === 'Bookmarked' && !bookmarkedIds.has(q.questionId)) ||
          (state === 'Unattempted' && a) ||
          (state === 'Attempted' && !a) ||
          (state === 'Incorrect' && a?.isCorrect !== false)
        )
          return false;
        if (topicId !== 'ALL' || extra.length) {
          const qTopics = q.topicIds && q.topicIds.length > 0 ? q.topicIds : [q.topicId];
          if (!qTopics.some((t) => t === topicId || extra.includes(t))) return false;
        }
        if (subtopicFilter !== 'ALL' && (q.subtopic || '') !== subtopicFilter) return false;
        if (yearFilter !== 'ALL' && String(q.year) !== yearFilter) return false;
        if (sessionFilter !== 'ALL' && q.sessionCode !== sessionFilter) return false;
        if (paperNumFilter !== 'ALL' && getPaperNumberFromComponent(q.component) !== paperNumFilter) {
          return false;
        }
        if (variantFilter !== 'ALL' && getComponentVariant(q.component) !== variantFilter) {
          return false;
        }
        if (questionTypeFilter !== 'ALL' && q.questionType !== questionTypeFilter) return false;
        if (syllabusFilter !== 'ALL' && (q.syllabusStatus || 'CURRENT') !== syllabusFilter) {
          return false;
        }
        if (originFilter !== 'ALL' && (q.contentOrigin || 'AUTHENTIC_PAST_PAPER') !== originFilter) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (b.year !== a.year) return b.year - a.year;
        if (a.sessionCode !== b.sessionCode) return b.sessionCode.localeCompare(a.sessionCode);
        if (a.component !== b.component) return a.component.localeCompare(b.component);
        return (
          (parseInt(a.questionNumber.replace(/\D/g, ''), 10) || 0) -
          (parseInt(b.questionNumber.replace(/\D/g, ''), 10) || 0)
        );
      });
  }, [
    questions,
    subjectCode,
    topicId,
    subtopicFilter,
    yearFilter,
    sessionFilter,
    paperNumFilter,
    variantFilter,
    questionTypeFilter,
    syllabusFilter,
    originFilter,
    difficulty,
    marks,
    state,
    extra,
    attempts,
    bookmarkedIds,
  ]);

  const authorisedPacketCandidates = useMemo(
    () =>
      filteredQuestions.filter(
        (q) =>
          q.publicationStatus !== 'REFERENCE_ONLY' &&
          q.publicationStatus !== 'RESTRICTED' &&
          Boolean(papersById[q.paperId]?.qpAssetId)
      ),
    [filteredQuestions, papersById]
  );

  const resetFilters = () => {
    diff('');
    mark('');
    change('');
    add([]);
    setTopicId('ALL');
    onFilter(subjectCode, 'ALL');
    setSubtopicFilter('ALL');
    setYearFilter('ALL');
    setSessionFilter('ALL');
    setPaperNumFilter('ALL');
    setVariantFilter('ALL');
    setQuestionTypeFilter('ALL');
    setSyllabusFilter('ALL');
    setOriginFilter('ALL');
    setVisibleLimit(40);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Topical Past Papers
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Instant retrieval from our preprocessed question index with preserved diagrams, multi-topic
            syllabus tags, exact page references, and matched mark schemes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {filteredQuestions.length.toLocaleString()} indexed questions
          </span>
          {authorisedPacketCandidates.length > 0 && (
            <button
              type="button"
              disabled={packetBusy}
              onClick={() =>
                onBuildTopicPacket(
                  authorisedPacketCandidates.slice(0, 25),
                  activeTopic ? activeTopic.topicName : `${subjectCode} Topical Set`,
                  `${subjectCode}_${activeTopic ? activeTopic.objectiveCode : 'all'}`
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {packetBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              {packetBusy
                ? 'Building packet...'
                : `Open Combined Packet (${Math.min(25, authorisedPacketCandidates.length)})`}
            </button>
          )}
        </div>
      </div>

      <details className="study panel">
        <summary className="cursor-pointer">
          More filters · difficulty, marks, progress and multiple topics
        </summary>
        <div className="line">
          <select aria-label="Difficulty" value={difficulty} onChange={(e) => diff(e.target.value)}>
            <option value="">Any difficulty</option>
            {['Easy', 'Medium', 'Hard'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <input
            type="number"
            placeholder="Exact marks"
            min={1}
            value={marks}
            onChange={(e) => mark(e.target.value)}
          />
          <select aria-label="Question status" value={state} onChange={(e) => change(e.target.value)}>
            <option value="">All statuses</option>
            {['Attempted', 'Unattempted', 'Incorrect', 'Bookmarked'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        {subjectTopics.map((t) => (
          <button
            key={t.topicId}
            aria-pressed={extra.includes(t.topicId) || topicId === t.topicId}
            onClick={() =>
              add(
                extra.includes(t.topicId) ? extra.filter((x) => x !== t.topicId) : [...extra, t.topicId]
              )
            }
          >
            {t.topicName}
          </button>
        ))}
      </details>
      <div className="study">
        <button
          disabled={!authorisedPacketCandidates.length}
          onClick={() => onTest(authorisedPacketCandidates.map((q) => q.questionId))}
        >
          Build test from results ({authorisedPacketCandidates.length})
        </button>
      </div>
      {/* Filters */}
      <section
        aria-label="Filter topical questions"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <Filter className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>Query Pre-Indexed Questions</span>
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset filters
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <select
            aria-label="Filter by qualification"
            value={qualificationFilter}
            onChange={(e) => {
              const nextQ = e.target.value as QualificationCode | 'ALL';
              setQualificationFilter(nextQ);
              const eligible =
                nextQ === 'ALL' ? subjects : subjects.filter((s) => s.qualifications.includes(nextQ));
              if (eligible.length > 0 && !eligible.some((s) => s.code === subjectCode)) {
                setSubjectCode(eligible[0].code);
                onFilter(eligible[0].code, 'ALL');
                setTopicId('ALL');
                setSubtopicFilter('ALL');
              }
            }}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Qualifications</option>
            {QUALIFICATIONS.map((q) => (
              <option key={q.code} value={q.code}>
                {q.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Select subject"
            value={subjectCode}
            onChange={(e) => {
              setSubjectCode(e.target.value);
              onFilter(e.target.value, 'ALL');
              setTopicId('ALL');
              setSubtopicFilter('ALL');
              setVisibleLimit(40);
            }}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            {visibleSubjects.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by syllabus topic"
            value={topicId}
            onChange={(e) => {
              setTopicId(e.target.value);
              onFilter(subjectCode, e.target.value);
              setSubtopicFilter('ALL');
              setVisibleLimit(40);
            }}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Syllabus Topics</option>
            {subjectTopics.map((t) => (
              <option key={t.topicId} value={t.topicId}>
                {t.topicName} ({topicCounts[t.topicId] || 0})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by subtopic"
            value={subtopicFilter}
            disabled={availableSubtopics.length === 0}
            onChange={(e) => setSubtopicFilter(e.target.value)}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 disabled:opacity-50"
          >
            <option value="ALL">
              {availableSubtopics.length > 0 ? 'All Subtopics' : 'Select topic for subtopics'}
            </option>
            {availableSubtopics.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <select
            aria-label="Filter by year"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Years</option>
            {YEARS.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by session"
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value as SessionCode | 'ALL')}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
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
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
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
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Variants</option>
            <option value="1">Variant 1</option>
            <option value="2">Variant 2</option>
            <option value="3">Variant 3</option>
          </select>

          <select
            aria-label="Filter by question type"
            value={questionTypeFilter}
            onChange={(e) => setQuestionTypeFilter(e.target.value as QuestionType | 'ALL')}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All Types</option>
            <option value="Multiple Choice">Multiple Choice</option>
            <option value="Structured">Structured</option>
            <option value="Practical / Data">Practical / Data</option>
          </select>

          <select
            aria-label="Filter by syllabus relevance"
            value={syllabusFilter}
            onChange={(e) => setSyllabusFilter(e.target.value as SyllabusRelevanceStatus | 'ALL')}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">Current &amp; Legacy</option>
            <option value="CURRENT">Current Only</option>
            <option value="LEGACY_SYLLABUS">Legacy Only</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5">
              <span>Origin:</span>
              <select
                aria-label="Filter by content origin"
                value={originFilter}
                onChange={(e) => setOriginFilter(e.target.value as ContentOrigin | 'ALL')}
                className="bg-transparent font-medium text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="ALL">All Sources</option>
                <option value="AUTHENTIC_PAST_PAPER">Authentic Past Papers</option>
                <option value="ORIGINAL_PRACTICE">Original Practice Questions</option>
              </select>
            </label>
          </div>
          <span>
            Zero runtime AI re-scanning · authentic exam papers are clearly distinguished from original
            practice items.
          </span>
        </div>
      </section>

      {/* Question Index List */}
      {filteredQuestions.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <Layers className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            No indexed questions match your selection
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Syllabex never invents fictional past-paper questions. Adjust your filters or select another
            syllabus with uploaded papers.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {filteredQuestions.slice(0, visibleLimit).map((q, idx) => {
            const qTopics = (q.topicIds && q.topicIds.length > 0 ? q.topicIds : [q.topicId])
              .map((tid) => topicMap[tid]?.topicName || tid)
              .filter(Boolean);
            const attempt = attempts[q.questionId];
            const isCompleted = attempt?.status === 'COMPLETED';
            const isAttempted = Boolean(attempt);
            const isBookmarked = bookmarkedIds.has(q.questionId);
            const isLegacy = q.syllabusStatus === 'LEGACY_SYLLABUS';
            const isRefOnly = q.publicationStatus === 'REFERENCE_ONLY';
            const isOriginal = q.contentOrigin === 'ORIGINAL_PRACTICE';

            return (
              <div
                key={q.questionId}
                className="px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                    <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                      {q.subjectCode}/{q.component}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {q.session} {q.year} · Question {q.questionNumber}
                      {q.subQuestion ? ` (${q.subQuestion})` : ''}
                    </span>
                    {typeof q.marks === 'number' && (
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        · [{q.marks} {q.marks === 1 ? 'mark' : 'marks'}]
                      </span>
                    )}
                    {isCompleted ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" /> Completed
                      </span>
                    ) : isAttempted ? (
                      <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                        · Attempted
                      </span>
                    ) : null}
                  </div>

                  <p className="text-xs text-slate-700 dark:text-slate-300 truncate">
                    {qTopics.join(' · ')}
                    {q.subtopic ? ` — ${q.subtopic}` : ''}
                  </p>

                  <p className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>{q.questionType}</span>
                    <span>· QP p.{q.qpPageNumber}</span>
                    <span>· {q.msMatched ? `MS p.${q.msPageNumber}` : 'Mark scheme unverified'}</span>
                    <span>· {isOriginal ? 'Original Practice Question' : 'Authentic Past Paper'}</span>
                    {isLegacy && (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                        · <AlertCircle className="w-3 h-3" /> Legacy Syllabus
                      </span>
                    )}
                    {isRefOnly && (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                        · <Lock className="w-3 h-3" /> Reference Only
                      </span>
                    )}
                    {q.verificationStatus === 'NEEDS_REVIEW' && (
                      <span className="text-amber-700 dark:text-amber-400">· Pending topic review</span>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenQuestion(q, filteredQuestions, idx)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Columns className="w-3.5 h-3.5" />
                    {isRefOnly ? 'View Reference' : 'Study Split View'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleCompleted(q)}
                    aria-label={
                      isCompleted
                        ? `Unmark Q${q.questionNumber} as completed`
                        : `Mark Q${q.questionNumber} as completed`
                    }
                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      isCompleted
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleBookmark(q)}
                    aria-label={
                      isBookmarked
                        ? `Remove bookmark for Q${q.questionNumber}`
                        : `Bookmark Q${q.questionNumber}`
                    }
                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      isBookmarked
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-400'
                        : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => onReportQuestion(q)}
                    aria-label={`Report an issue with ${q.subjectCode} ${q.year} Q${q.questionNumber}`}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filteredQuestions.length > visibleLimit && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setVisibleLimit((v) => v + 40)}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            Load more questions ({filteredQuestions.length - visibleLimit} remaining)
          </button>
        </div>
      )}
    </div>
  );
};
